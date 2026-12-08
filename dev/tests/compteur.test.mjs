// Tests du compteur d'appareils (compteur/worker.js, Cloudflare Workers + D1) : node --test "dev/tests/*.test.mjs"
// Le Worker est appelé comme le ferait Cloudflare ; la base D1 est une vraie base SQLite en mémoire.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import compteur, { decrireAppareil, jourDe, lireChiffres } from '../../compteur/worker.js';

const ORIGINE = 'https://foxtrom.github.io';
const CLE = 'cle-des-chiffres';
const ID = '3b241101-e2bb-4255-8caf-4136c566a962';

const UA = {
  iphoneSafari: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1',
  iphoneInstallee: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148',
  iphoneAncien: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148',
  ipadOuMac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15',
  androidChrome: 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  androidSamsung: 'Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/25.0 Chrome/121.0.0.0 Mobile Safari/537.36',
  windowsEdge: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
  linuxFirefox: 'Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0',
};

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

/** Appel comme chez Cloudflare ; cf : ce que Cloudflare déduit de la connexion (pays, ville, réseau). */
function appeler(env, chemin, { cf, ...options } = {}) {
  const requete = new Request(`https://compteur.exemple.workers.dev${chemin}`, options);
  if (cf) Object.defineProperty(requete, 'cf', { value: cf });
  return compteur.fetch(requete, env);
}
const signaler = (env, corps, { origine = ORIGINE, ua = '', cf } = {}) => appeler(env, '/vu', {
  method: 'POST',
  headers: { 'Content-Type': 'text/plain;charset=UTF-8', Origin: origine, ...(ua && { 'User-Agent': ua }) },
  body: typeof corps === 'string' ? corps : JSON.stringify(corps),
  cf,
});
const lignes = (env, colonnes = 'id, premier, dernier, jours') => env.DB.base.prepare(`SELECT ${colonnes} FROM visiteurs ORDER BY id`).all().map((l) => ({ ...l }));
const page = async (env) => (await appeler(env, `/stats?cle=${CLE}`)).text();

test('compteur : un appareil compte une fois, et un jour de plus seulement le lendemain', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-08T10:00:00Z') });
  const env = { DB: d1(), CLE_STATS: CLE, ORIGINE };
  const reponse = await signaler(env, { id: ID });
  assert.equal(reponse.status, 204);
  assert.equal(reponse.headers.get('Access-Control-Allow-Origin'), '*');
  assert.deepEqual(lignes(env), [{ id: ID, premier: '2026-12-08', dernier: '2026-12-08', jours: 1 }]);
  // Même jour : pas de jour de plus
  assert.equal((await signaler(env, { id: ID.toUpperCase() })).status, 204);
  assert.deepEqual(lignes(env), [{ id: ID, premier: '2026-12-08', dernier: '2026-12-08', jours: 1 }]);
  // Le lendemain, à l'heure de Monaco (23 h 30 UTC = 0 h 30 à Monaco)
  t.mock.timers.setTime(new Date('2026-12-08T23:30:00Z').getTime());
  await signaler(env, { id: ID });
  assert.deepEqual(lignes(env), [{ id: ID, premier: '2026-12-08', dernier: '2026-12-09', jours: 2 }]);
});

test('compteur : lieu, réseau, appareil et appli gardés, toujours les derniers reçus', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-08T10:00:00Z') });
  const env = { DB: d1(), CLE_STATS: CLE, ORIGINE };
  const cf = { country: 'MC', region: '', city: 'Monaco', asOrganization: 'Monaco Telecom' };
  const appli = { id: ID, version: '2.2.4', brasserie: 'Brasserie Ensen', palette: 'source', langue: 'fr-FR', installee: true, tactile: true };
  assert.equal((await signaler(env, appli, { ua: UA.iphoneInstallee, cf })).status, 204);
  const colonnes = 'jours, pays, region, ville, reseau, appareil, modele, systeme, navigateur, installee, version, brasserie, langue, palette';
  assert.deepEqual(lignes(env, colonnes), [{
    jours: 1, pays: 'MC', region: null, ville: 'Monaco', reseau: 'Monaco Telecom',
    appareil: 'iPhone', modele: null, systeme: 'iOS 18.6 ou plus', navigateur: 'Safari', installee: 1,
    version: '2.2.4', brasserie: 'Brasserie Ensen', langue: 'fr-FR', palette: 'source',
  }]);
  // Même jour, après une mise à jour et depuis Nice : informations remplacées, pas de jour de plus
  await signaler(env, { ...appli, version: '2.2.5' }, { ua: UA.iphoneInstallee, cf: { country: 'FR', region: 'Provence-Alpes-Côte d’Azur', city: 'Nice', asOrganization: 'Orange' } });
  assert.deepEqual(lignes(env, 'jours, pays, region, ville, reseau, version'), [{ jours: 1, pays: 'FR', region: 'Provence-Alpes-Côte d’Azur', ville: 'Nice', reseau: 'Orange', version: '2.2.5' }]);
  // Valeurs d'une forme inattendue : écartées ; textes nettoyés et raccourcis
  await signaler(env, {
    id: ID, version: '<script>', palette: 'Source!', langue: 'français', installee: 'oui', brasserie: `  La\u0007 Brasserie\n${'x'.repeat(80)}`,
  }, { cf: { country: 'Monaco', city: 42 } });
  const [ligne] = lignes(env, 'pays, ville, appareil, installee, version, brasserie, langue, palette');
  assert.deepEqual({ ...ligne, brasserie: undefined }, { pays: null, ville: null, appareil: null, installee: null, version: null, brasserie: undefined, langue: null, palette: null });
  assert.equal(ligne.brasserie, `La Brasserie ${'x'.repeat(47)}`);
  assert.equal(ligne.brasserie.length, 60);
});

test('compteur : base d’avant la 2.2.4 complétée sans perdre les appareils déjà comptés', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-09T10:00:00Z') });
  const db = d1();
  db.base.exec(`CREATE TABLE visiteurs (id TEXT PRIMARY KEY, premier TEXT NOT NULL, dernier TEXT NOT NULL, jours INTEGER NOT NULL DEFAULT 1);
    INSERT INTO visiteurs VALUES ('${ID}', '2026-12-08', '2026-12-08', 1);`);
  const env = { DB: db, CLE_STATS: CLE };
  assert.equal((await signaler(env, { id: ID, version: '2.2.4' }, { cf: { country: 'MC' } })).status, 204);
  assert.deepEqual(lignes(env, 'id, premier, dernier, jours, pays, version'), [{ id: ID, premier: '2026-12-08', dernier: '2026-12-09', jours: 2, pays: 'MC', version: '2.2.4' }]);
  const colonnes = db.base.prepare('PRAGMA table_info(visiteurs)').all().map((c) => c.name);
  assert.deepEqual(colonnes, ['id', 'premier', 'dernier', 'jours', 'pays', 'region', 'ville', 'reseau', 'appareil', 'modele', 'systeme', 'navigateur', 'installee', 'version', 'brasserie', 'langue', 'palette']);
});

test('compteur : appareil, système et navigateur reconnus', () => {
  const cas = [
    [UA.iphoneSafari, {}, { appareil: 'iPhone', modele: null, systeme: 'iOS 26.1', navigateur: 'Safari' }],
    [UA.iphoneInstallee, {}, { appareil: 'iPhone', modele: null, systeme: 'iOS 18.6 ou plus', navigateur: 'Safari' }],
    [UA.iphoneAncien, {}, { appareil: 'iPhone', modele: null, systeme: 'iOS 17.5', navigateur: 'Safari' }],
    [UA.ipadOuMac, { tactile: true }, { appareil: 'iPad', modele: null, systeme: 'iPadOS 26.0', navigateur: 'Safari' }],
    [UA.ipadOuMac, { tactile: false }, { appareil: 'Mac', modele: null, systeme: 'macOS', navigateur: 'Safari' }],
    [UA.androidChrome, { versionPlateforme: '15.0.0', modele: 'Pixel 8' }, { appareil: 'Android', modele: 'Pixel 8', systeme: 'Android 15', navigateur: 'Chrome' }],
    [UA.androidChrome, {}, { appareil: 'Android', modele: null, systeme: 'Android', navigateur: 'Chrome' }],
    [UA.androidSamsung, {}, { appareil: 'Android', modele: null, systeme: 'Android 14', navigateur: 'Samsung Internet' }],
    [UA.windowsEdge, { versionPlateforme: '15.0.0' }, { appareil: 'Ordinateur Windows', modele: null, systeme: 'Windows 11', navigateur: 'Edge' }],
    [UA.windowsEdge, { versionPlateforme: '10.0.0' }, { appareil: 'Ordinateur Windows', modele: null, systeme: 'Windows 10', navigateur: 'Edge' }],
    [UA.windowsEdge, {}, { appareil: 'Ordinateur Windows', modele: null, systeme: 'Windows', navigateur: 'Edge' }],
    [UA.linuxFirefox, {}, { appareil: 'Ordinateur Linux', modele: null, systeme: 'Linux', navigateur: 'Firefox' }],
    ['', {}, { appareil: null, modele: null, systeme: null, navigateur: null }],
  ];
  for (const [ua, precisions, attendu] of cas) assert.deepEqual(decrireAppareil(ua, precisions), attendu, `${ua} ${JSON.stringify(precisions)}`);
});

test('compteur : demandes refusées sans rien écrire', async () => {
  const env = { DB: d1(), CLE_STATS: CLE, ORIGINE };
  for (const corps of ['', 'pas du json', '{}', 'null', '"texte"', JSON.stringify({ id: 42 }), JSON.stringify({ id: 'court' }), JSON.stringify({ id: "x'; DROP TABLE visiteurs; --" }), JSON.stringify({ id: ID, bourrage: 'a'.repeat(2100) })]) {
    const reponse = await signaler(env, corps);
    assert.equal(reponse.status, 400, corps.slice(0, 40));
    assert.equal(reponse.headers.get('Access-Control-Allow-Origin'), '*');
  }
  // Autre adresse que l'appli (variable ORIGINE réglée) : refusée
  assert.equal((await signaler(env, { id: ID }, { origine: 'https://copie.exemple.org' })).status, 403);
  assert.equal((await appeler(env, '/vu', { method: 'POST', body: JSON.stringify({ id: ID }) })).status, 403); // sans Origin
  assert.equal((await appeler(env, '/vu')).status, 404); // GET
  const { n } = { ...env.DB.base.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name = 'visiteurs'").get() };
  if (n) assert.deepEqual(lignes(env), []);
  // Sans ORIGINE : toute adresse est acceptée
  assert.equal((await signaler({ DB: d1() }, { id: ID }, { origine: 'https://copie.exemple.org' })).status, 204);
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
  const reponse = await appeler(env, `/stats?cle=${CLE}`);
  assert.equal(reponse.status, 200);
  assert.match(reponse.headers.get('Content-Type'), /text\/html/);
  assert.equal(reponse.headers.get('Cache-Control'), 'no-store');
  assert.equal(reponse.headers.get('Referrer-Policy'), 'no-referrer');
  const html = await reponse.text();
  assert.match(html, /<html lang="fr">/);
  assert.match(html, /<strong>0<\/strong> appareil a ouvert/);
  assert.match(html, /<td colspan="2">Aucun appareil pour l’instant/); // répartitions et mois
  assert.match(html, /<p class="inconnu">Aucun appareil pour l’instant/); // fiches
});

test('compteur : chiffres du jour, des 7 et 30 derniers jours, et par mois', async () => {
  const db = d1();
  await lireChiffres(db); // crée la table
  const ajouter = db.base.prepare('INSERT INTO visiteurs (id, premier, dernier, jours) VALUES (?, ?, ?, ?)');
  ajouter.run('a'.repeat(32), '2026-12-08', '2026-12-08', 1); // nouveau aujourd'hui
  ajouter.run('b'.repeat(32), '2026-12-03', '2026-12-08', 4); // nouveau cette semaine, revenu
  ajouter.run('c'.repeat(32), '2026-11-15', '2026-12-01', 6); // nouveau ce mois-ci (30 jours), actif il y a 7 jours
  ajouter.run('d'.repeat(32), '2026-09-20', '2026-11-02', 2); // ancien, inactif depuis plus de 30 jours
  const chiffres = await lireChiffres(db, new Date('2026-12-08T10:00:00Z'));
  const { parMois, parPays, parAppareil, parVersion, appareils, ...totaux } = chiffres;
  assert.deepEqual(totaux, { total: 4, aujourdhui: 2, semaine: 2, mois: 3, nouveauxSemaine: 2, nouveauxMois: 3, revenus: 3 });
  assert.deepEqual(parMois, [{ mois: '2026-12', nouveaux: 2 }, { mois: '2026-11', nouveaux: 1 }, { mois: '2026-09', nouveaux: 1 }]);
  assert.deepEqual(parPays, [{ valeur: '', n: 4 }]); // pas encore connu
  // Appareils, du plus récemment venu au plus ancien, avec leur numéro (le même que dans l'appli)
  assert.deepEqual(appareils.map(({ numero, premier, dernier, jours }) => ({ numero, premier, dernier, jours })), [
    { numero: 'AAAAAAAA', premier: '2026-12-08', dernier: '2026-12-08', jours: 1 },
    { numero: 'BBBBBBBB', premier: '2026-12-03', dernier: '2026-12-08', jours: 4 },
    { numero: 'CCCCCCCC', premier: '2026-11-15', dernier: '2026-12-01', jours: 6 },
    { numero: 'DDDDDDDD', premier: '2026-09-20', dernier: '2026-11-02', jours: 2 },
  ]);
});

test('compteur : fiches des appareils et répartitions par pays, appareil et version', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-08T10:00:00Z') });
  const db = d1();
  const env = { DB: db, CLE_STATS: CLE };
  await signaler(env, { id: ID, version: '2.2.4', brasserie: 'Brasserie Ensen', palette: 'source', langue: 'fr-FR', installee: true },
    { ua: UA.iphoneInstallee, cf: { country: 'MC', city: 'Monaco', asOrganization: 'Monaco Telecom' } });
  await signaler(env, { id: 'f'.repeat(32), version: '2.2.3', brasserie: '<img src=x onerror=alert(1)>', langue: 'en-GB', installee: false, versionPlateforme: '15.0.0', modele: 'Pixel 8' },
    { ua: UA.androidChrome, cf: { country: 'FR', region: 'Provence-Alpes-Côte d’Azur', city: 'Nice', asOrganization: 'Orange' } });
  db.base.prepare("INSERT INTO visiteurs (id, premier, dernier, jours) VALUES ('0a1b2c3d4e5f60718293a4b5c6d7e8f9', '2025-09-20', '2025-10-01', 3)").run();
  const html = await page(env);
  assert.match(html, /<strong>3<\/strong> appareils ont ouvert/);
  // Répartitions : les plus nombreux d'abord, « pas encore connu » en dernier
  assert.match(html, /<h2>Par pays<\/h2>\s*<table>\s*<tr><th scope="row">Monaco<\/th><td>1<\/td><\/tr><tr><th scope="row">France<\/th><td>1<\/td><\/tr><tr><th scope="row">Pas encore connu<\/th><td>1<\/td><\/tr>/);
  assert.match(html, /<tr><th scope="row">iPhone<\/th><td>1<\/td><\/tr>/);
  assert.match(html, /<tr><th scope="row">Version 2\.2\.4<\/th><td>1<\/td><\/tr>/);
  // Fiche de l'iPhone
  assert.match(html, /<b class="numero">3B241101<\/b><span class="nom">Brasserie Ensen<\/span><span class="jours">1 jour<\/span>/);
  assert.match(html, /<dt>Lieu<\/dt><dd>Monaco<\/dd>/);
  assert.match(html, /<dt>Réseau<\/dt><dd>Monaco Telecom<\/dd>/);
  assert.match(html, /<dt>Appareil<\/dt><dd>iPhone, iOS 18\.6 ou plus, appli installée<\/dd>/);
  assert.match(html, /<dt>Appli<\/dt><dd>version 2\.2\.4, couleurs Source, français \(France\)<\/dd>/);
  assert.match(html, /<dt>Venues<\/dt><dd>Premier et dernier jour aujourd’hui<\/dd>/);
  // Fiche de l'Android : nom de brasserie piégé rendu inoffensif
  assert.match(html, /<span class="nom">&lt;img src=x onerror=alert\(1\)&gt;<\/span>/);
  assert.doesNotMatch(html, /<img src=x/);
  assert.match(html, /<dd>Nice, Provence-Alpes-Côte d’Azur, France<\/dd>/);
  assert.match(html, /<dd>Android \(Pixel 8\), Android 15, dans Chrome<\/dd>/);
  assert.match(html, /<dd>version 2\.2\.3, anglais britannique<\/dd>/);
  // Appareil compté avant la 2.2.4 : informations pas encore connues, dates avec l'année
  assert.match(html, /<b class="numero">0A1B2C3D<\/b><span class="jours">3 jours<\/span>/);
  assert.match(html, /<dt>Lieu<\/dt><dd><span class="inconnu">Pas encore connu<\/span><\/dd>/);
  assert.match(html, /Premier jour le 20 sept\. 2025, dernier le 1 oct\. 2025/);
  assert.doesNotMatch(html, /venus le plus récemment/);
});

test('compteur : liste limitée aux 200 appareils les plus récents', async () => {
  const db = d1();
  await lireChiffres(db);
  const ajouter = db.base.prepare('INSERT INTO visiteurs (id, premier, dernier, jours) VALUES (?, ?, ?, 1)');
  ajouter.run('e'.repeat(32), '2025-09-20', '2025-10-01');
  for (let i = 0; i < 200; i += 1) ajouter.run(`${i.toString(16).padStart(8, '0')}${'f'.repeat(24)}`, '2026-12-01', '2026-12-02');
  const chiffres = await lireChiffres(db, new Date('2026-12-08T10:00:00Z'));
  assert.equal(chiffres.total, 201);
  assert.equal(chiffres.appareils.length, 200);
  assert.ok(!chiffres.appareils.some((a) => a.numero === 'EEEEEEEE'), 'le plus ancien n’est pas listé');
  assert.match(await page({ DB: db, CLE_STATS: CLE }), /Les 200 appareils venus le plus récemment/);
});

test('compteur : jours à l’heure de Monaco', () => {
  assert.equal(jourDe(new Date('2026-12-08T22:59:00Z')), '2026-12-08');
  assert.equal(jourDe(new Date('2026-12-08T23:01:00Z')), '2026-12-09');
  assert.equal(jourDe(new Date('2026-07-01T21:59:00Z')), '2026-07-01'); // heure d'été
  assert.equal(jourDe(new Date('2026-07-01T22:01:00Z')), '2026-07-02');
});
