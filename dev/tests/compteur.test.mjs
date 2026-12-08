// Tests du compteur d'appareils (compteur/worker.js, Cloudflare Workers + D1) : node --test "dev/tests/*.test.mjs"
// Le Worker est appelé comme le ferait Cloudflare ; la base D1 est une vraie base SQLite en mémoire.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import compteur, { jourDe, lireChiffres } from '../../compteur/worker.js';

const ORIGINE = 'https://foxtrom.github.io';
const CLE = 'cle-des-chiffres';
const ID = '3b241101-e2bb-4255-8caf-4136c566a962';

/** Base D1 simulée sur SQLite : prepare().bind().run() / first() / all(), comme env.DB chez Cloudflare. */
function d1() {
  const base = new DatabaseSync(':memory:');
  const brut = (ligne) => (ligne ? { ...ligne } : null);
  const requete = (sql, valeurs = []) => ({
    bind: (...nouvelles) => requete(sql, nouvelles),
    run: async () => ({ success: true, meta: { changes: Number(base.prepare(sql).run(...valeurs).changes) } }),
    first: async () => brut(base.prepare(sql).get(...valeurs)),
    all: async () => ({ success: true, results: base.prepare(sql).all(...valeurs).map(brut) }),
  });
  return { base, prepare: (sql) => requete(sql) };
}

const appeler = (env, chemin, options = {}) => compteur.fetch(new Request(`https://compteur.exemple.workers.dev${chemin}`, options), env);
const signaler = (env, corps, origine = ORIGINE) => appeler(env, '/vu', {
  method: 'POST',
  headers: { 'Content-Type': 'text/plain;charset=UTF-8', Origin: origine },
  body: typeof corps === 'string' ? corps : JSON.stringify(corps),
});
const lignes = (env) => env.DB.base.prepare('SELECT * FROM visiteurs ORDER BY id').all().map((l) => ({ ...l }));

test('compteur : un appareil compte une fois, et un jour de plus seulement le lendemain', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-08T10:00:00Z') });
  const env = { DB: d1(), CLE_STATS: CLE, ORIGINE };
  const reponse = await signaler(env, { id: ID });
  assert.equal(reponse.status, 204);
  assert.equal(reponse.headers.get('Access-Control-Allow-Origin'), '*');
  assert.deepEqual(lignes(env), [{ id: ID, premier: '2026-12-08', dernier: '2026-12-08', jours: 1 }]);
  // Même jour : rien ne change
  assert.equal((await signaler(env, { id: ID.toUpperCase() })).status, 204);
  assert.deepEqual(lignes(env), [{ id: ID, premier: '2026-12-08', dernier: '2026-12-08', jours: 1 }]);
  // Le lendemain, à l'heure de Monaco (23 h 30 UTC = 0 h 30 à Monaco)
  t.mock.timers.setTime(new Date('2026-12-08T23:30:00Z').getTime());
  await signaler(env, { id: ID });
  assert.deepEqual(lignes(env), [{ id: ID, premier: '2026-12-08', dernier: '2026-12-09', jours: 2 }]);
});

test('compteur : demandes refusées sans rien écrire', async () => {
  const env = { DB: d1(), CLE_STATS: CLE, ORIGINE };
  for (const corps of ['', 'pas du json', '{}', JSON.stringify({ id: 42 }), JSON.stringify({ id: 'court' }), JSON.stringify({ id: "x'; DROP TABLE visiteurs; --" }), JSON.stringify({ id: ID, bourrage: 'a'.repeat(600) })]) {
    const reponse = await signaler(env, corps);
    assert.equal(reponse.status, 400, corps.slice(0, 40));
    assert.equal(reponse.headers.get('Access-Control-Allow-Origin'), '*');
  }
  // Autre adresse que l'appli (variable ORIGINE réglée) : refusée
  assert.equal((await signaler(env, { id: ID }, 'https://copie.exemple.org')).status, 403);
  assert.equal((await appeler(env, '/vu', { method: 'POST', body: JSON.stringify({ id: ID }) })).status, 403); // sans Origin
  assert.equal((await appeler(env, '/vu')).status, 404); // GET
  const { n } = { ...env.DB.base.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name = 'visiteurs'").get() };
  if (n) assert.deepEqual(lignes(env), []);
  // Sans ORIGINE : toute adresse est acceptée
  const libre = { DB: d1() };
  assert.equal((await signaler(libre, { id: ID }, 'https://copie.exemple.org')).status, 204);
  assert.equal((await signaler({ DB: d1(), ORIGINE: `${ORIGINE}/ , https://autre.exemple` }, { id: ID })).status, 204);
});

test('compteur : pré-vérification CORS et Worker incomplet', async () => {
  const options = await appeler({ DB: d1() }, '/vu', { method: 'OPTIONS' });
  assert.equal(options.status, 204);
  assert.equal(options.headers.get('Access-Control-Allow-Origin'), '*');
  const sansBase = await signaler({ CLE_STATS: CLE }, { id: ID });
  assert.equal(sansBase.status, 503);
  assert.match(await sansBase.text(), /relier la base D1 sous le nom DB/);
  assert.match(await (await appeler({ DB: d1(), CLE_STATS: CLE }, '/')).text(), /^Compteur en service\./);
  assert.match(await (await appeler({ DB: d1() }, '/')).text(), /ajouter le secret CLE_STATS/);
});

test('compteur : page des chiffres protégée par CLE_STATS', async () => {
  const env = { DB: d1(), CLE_STATS: CLE };
  assert.equal((await appeler(env, '/stats')).status, 403);
  assert.equal((await appeler(env, '/stats?cle=mauvaise')).status, 403);
  assert.equal((await appeler({ DB: d1() }, `/stats?cle=${CLE}`)).status, 503);
  const page = await appeler(env, `/stats?cle=${CLE}`);
  assert.equal(page.status, 200);
  assert.match(page.headers.get('Content-Type'), /text\/html/);
  assert.equal(page.headers.get('Cache-Control'), 'no-store');
  assert.equal(page.headers.get('Referrer-Policy'), 'no-referrer');
  const html = await page.text();
  assert.match(html, /<html lang="fr">/);
  assert.match(html, /<strong>0<\/strong> appareils/);
  assert.match(html, /Aucun appareil pour l’instant/);
});

test('compteur : chiffres du jour, des 7 et 30 derniers jours, et par mois', async () => {
  const db = d1();
  await lireChiffres(db); // crée la table
  const ajouter = db.base.prepare('INSERT INTO visiteurs (id, premier, dernier, jours) VALUES (?, ?, ?, ?)');
  ajouter.run('a'.repeat(32), '2026-12-08', '2026-12-08', 1); // nouveau aujourd'hui
  ajouter.run('b'.repeat(32), '2026-12-03', '2026-12-08', 4); // nouveau cette semaine, revenu
  ajouter.run('c'.repeat(32), '2026-11-15', '2026-12-01', 6); // nouveau ce mois-ci (30 jours), actif il y a 7 jours
  ajouter.run('d'.repeat(32), '2026-09-20', '2026-11-02', 2); // ancien, inactif depuis plus de 30 jours
  const maintenant = new Date('2026-12-08T10:00:00Z');
  const chiffres = await lireChiffres(db, maintenant);
  assert.deepEqual({ ...chiffres, parMois: undefined }, {
    total: 4, aujourdhui: 2, semaine: 2, mois: 3, nouveauxSemaine: 2, nouveauxMois: 3, revenus: 3, parMois: undefined,
  });
  assert.deepEqual(chiffres.parMois, [{ mois: '2026-12', nouveaux: 2 }, { mois: '2026-11', nouveaux: 1 }, { mois: '2026-09', nouveaux: 1 }]);
  const html = await (await appeler({ DB: db, CLE_STATS: CLE }, `/stats?cle=${CLE}`)).text();
  assert.match(html, /<strong>4<\/strong> appareils/);
  assert.match(html, /Décembre 2026<\/th><td>2</);
  assert.match(html, /Septembre 2026<\/th><td>1</);
});

test('compteur : jours à l’heure de Monaco', () => {
  assert.equal(jourDe(new Date('2026-12-08T22:59:00Z')), '2026-12-08');
  assert.equal(jourDe(new Date('2026-12-08T23:01:00Z')), '2026-12-09');
  assert.equal(jourDe(new Date('2026-07-01T21:59:00Z')), '2026-07-01'); // heure d'été
  assert.equal(jourDe(new Date('2026-07-01T22:01:00Z')), '2026-07-02');
});
