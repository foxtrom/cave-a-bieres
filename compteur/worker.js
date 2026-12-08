// Compteur d'appareils de l'appli Brasserie Ensen, à déployer gratuitement sur
// Cloudflare Workers avec une base D1 (mode d'emploi : README.md, section 8 d).
//
// Pourquoi : Cloudflare Web Analytics compte les ouvertures, pas les personnes.
// Ici, chaque appareil tire au hasard un identifiant anonyme, gardé dans l'appli,
// et le signale au compteur au plus une fois par jour. Le compteur ne garde que
// cet identifiant, le jour de la première venue, celui de la dernière, et le
// nombre de jours d'utilisation : ni nom, ni adresse, ni donnée de brassage.
// L'adresse IP n'est pas enregistrée.
//
// Liaison (Worker › Settings › Bindings › D1 database) : DB.
// Variables (Worker › Settings › Variables and Secrets) :
//   CLE_STATS (Secret)  mot de passe de la page des chiffres
//   ORIGINE   (Text, facultatif) adresse de l'appli, par exemple https://foxtrom.github.io :
//             seuls les appareils qui ouvrent l'appli depuis cette adresse sont comptés
//             (plusieurs adresses possibles, séparées par des virgules)
//
// Adresses :
//   POST /vu            reçoit {"id": "…"} (texte brut, sans pré-vérification CORS)
//   GET  /stats?cle=…   page des chiffres : appareils, actifs, nouveaux par mois, et la liste
//                       des appareils par leur numéro (le même que dans l'appli, Réglages › À propos)
//   GET  /              état du compteur (en service, ou ce qui manque)
// La table « visiteurs » se crée d'elle-même au premier appel.

const JOUR = 86_400_000;
const FUSEAU = 'Europe/Paris'; // les jours changent à minuit, heure de Monaco
const ID_VALIDE = /^[0-9a-f-]{16,64}$/i;
const TAILLE_MAX = 512; // octets : le corps attendu tient en une ligne

const CREER_TABLE = `CREATE TABLE IF NOT EXISTS visiteurs (
  id TEXT PRIMARY KEY,
  premier TEXT NOT NULL,
  dernier TEXT NOT NULL,
  jours INTEGER NOT NULL DEFAULT 1
)`;

// Un appareil déjà venu le même jour ne réécrit rien (aucune écriture comptée par D1).
const NOTER_VISITE = `INSERT INTO visiteurs (id, premier, dernier, jours) VALUES (?1, ?2, ?2, 1)
  ON CONFLICT(id) DO UPDATE SET dernier = excluded.dernier, jours = jours + 1
  WHERE visiteurs.dernier < excluded.dernier`;

const LIRE_CHIFFRES = `SELECT COUNT(*) AS total,
  COALESCE(SUM(dernier >= ?1), 0) AS aujourdhui,
  COALESCE(SUM(dernier >= ?2), 0) AS semaine,
  COALESCE(SUM(dernier >= ?3), 0) AS mois,
  COALESCE(SUM(premier >= ?2), 0) AS nouveauxSemaine,
  COALESCE(SUM(premier >= ?3), 0) AS nouveauxMois,
  COALESCE(SUM(jours >= 2), 0) AS revenus
  FROM visiteurs`;

const LIRE_PAR_MOIS = `SELECT substr(premier, 1, 7) AS mois, COUNT(*) AS nouveaux
  FROM visiteurs GROUP BY mois ORDER BY mois DESC LIMIT 12`;

// Numéro d'un appareil : les 8 premiers caractères de son identifiant, en capitales (comme dans l'appli).
const APPAREILS_AFFICHES = 200;
const LIRE_APPAREILS = `SELECT upper(substr(id, 1, 8)) AS numero, premier, dernier, jours
  FROM visiteurs ORDER BY dernier DESC, premier DESC, id LIMIT ${APPAREILS_AFFICHES}`;

/** Jour au format AAAA-MM-JJ, à l'heure de Monaco. */
export const jourDe = (date) => new Intl.DateTimeFormat('en-CA', { timeZone: FUSEAU }).format(date);

const basesPretes = new WeakSet();

async function preparerBase(db) {
  if (basesPretes.has(db)) return;
  await db.prepare(CREER_TABLE).run();
  basesPretes.add(db);
}

const ENTETES_CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Max-Age': '86400',
};

function texte(statut, message, entetes = {}) {
  return new Response(message, { status: statut, headers: { 'Content-Type': 'text/plain; charset=utf-8', ...entetes } });
}

/** Adresses de l'appli acceptées (variable ORIGINE) ; vide : toutes. */
function origineAcceptee(requete, env) {
  const permises = String(env.ORIGINE ?? '').split(',').map((o) => o.trim().replace(/\/+$/, '')).filter(Boolean);
  return permises.length === 0 || permises.includes(requete.headers.get('Origin') ?? '');
}

async function noterVisite(requete, env) {
  if (!origineAcceptee(requete, env)) return texte(403, 'Adresse de l’appli non acceptée.', ENTETES_CORS);
  const corps = await requete.text();
  let id;
  try {
    if (corps.length > TAILLE_MAX) throw new Error('trop long');
    ({ id } = JSON.parse(corps));
  } catch {
    return texte(400, 'Demande illisible.', ENTETES_CORS);
  }
  if (typeof id !== 'string' || !ID_VALIDE.test(id)) return texte(400, 'Identifiant invalide.', ENTETES_CORS);
  await preparerBase(env.DB);
  await env.DB.prepare(NOTER_VISITE).bind(id.toLowerCase(), jourDe(new Date())).run();
  return new Response(null, { status: 204, headers: ENTETES_CORS });
}

/* ------------------------------------------------------------------ */
/* Page des chiffres                                                    */
/* ------------------------------------------------------------------ */

const nombre = (n) => new Intl.NumberFormat('fr-FR').format(Number(n) || 0);

function nomDuMois(mois) {
  const [annee, numero] = mois.split('-').map(Number);
  const nom = new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(annee, numero - 1, 1)));
  return nom.charAt(0).toUpperCase() + nom.slice(1);
}

/** Lit les chiffres du jour : total, actifs, nouveaux, nouveaux appareils par mois, et les appareils récents. */
export async function lireChiffres(db, maintenant = new Date()) {
  await preparerBase(db);
  const ilYa = (jours) => jourDe(new Date(maintenant.getTime() - jours * JOUR));
  const chiffres = await db.prepare(LIRE_CHIFFRES).bind(jourDe(maintenant), ilYa(6), ilYa(29)).first();
  const { results: parMois } = await db.prepare(LIRE_PAR_MOIS).all();
  const { results: appareils } = await db.prepare(LIRE_APPAREILS).all();
  return { ...chiffres, parMois: parMois ?? [], appareils: appareils ?? [] };
}

/** Jour AAAA-MM-JJ lisible : « Aujourd’hui », « 8 déc. », « 20 sept. 2025 » (l'année seulement si ce n'est pas la même). */
function jourLisible(jour, aujourdhui) {
  if (jour === aujourdhui) return 'Aujourd’hui';
  const [annee, mois, quantieme] = jour.split('-').map(Number);
  const options = { day: 'numeric', month: 'short', timeZone: 'UTC', ...(jour.slice(0, 4) !== aujourdhui.slice(0, 4) && { year: 'numeric' }) };
  return new Intl.DateTimeFormat('fr-FR', options).format(new Date(Date.UTC(annee, mois - 1, quantieme)));
}

function pageChiffres(chiffres, maintenant) {
  const ligne = (libelle, valeur) => `<tr><th scope="row">${libelle}</th><td>${nombre(valeur)}</td></tr>`;
  const mois = chiffres.parMois.length
    ? chiffres.parMois.map((m) => ligne(nomDuMois(m.mois), m.nouveaux)).join('')
    : '<tr><td colspan="2">Aucun appareil pour l’instant.</td></tr>';
  const heure = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'long', timeStyle: 'short', timeZone: FUSEAU }).format(maintenant);
  const aujourdhui = jourDe(maintenant);
  const appareils = chiffres.appareils.length
    ? chiffres.appareils.map((a) => `<tr><th scope="row">${String(a.numero).replace(/[^0-9A-F]/g, '')}</th><td>${jourLisible(a.premier, aujourdhui)}</td><td>${jourLisible(a.dernier, aujourdhui)}</td><td>${nombre(a.jours)}</td></tr>`).join('')
    : '<tr><td colspan="4">Aucun appareil pour l’instant.</td></tr>';
  const limite = Number(chiffres.total) > chiffres.appareils.length
    ? `<p class="note">Les ${nombre(chiffres.appareils.length)} appareils venus le plus récemment.</p>`
    : '';
  return `<!DOCTYPE html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Utilisateurs de l’appli</title>
<style>
  :root { color-scheme: light dark; --fond: #f7f3ea; --texte: #2b2118; --doux: #6b5d4f; --trait: #e3d9c6; --accent: #b4561d; }
  @media (prefers-color-scheme: dark) { :root { --fond: #1d1915; --texte: #f2eadc; --doux: #b9ab98; --trait: #3a332b; --accent: #f0a15e; } }
  body { margin: 0; background: var(--fond); color: var(--texte); font: 16px/1.5 system-ui, -apple-system, sans-serif; }
  main { max-width: 34rem; margin: 0 auto; padding: 2rem 1.25rem 3rem; }
  h1 { font-size: 1.5rem; margin: 0 0 1.5rem; }
  h2 { font-size: 1.05rem; margin: 2.25rem 0 .5rem; }
  .total { margin: 0; font-size: 1.05rem; }
  .total strong { display: block; font-size: 3.5rem; line-height: 1.1; color: var(--accent); font-variant-numeric: tabular-nums; }
  table { width: 100%; border-collapse: collapse; }
  th, td { padding: .6rem 0; border-bottom: 1px solid var(--trait); text-align: left; font-weight: 400; }
  td { text-align: right; font-weight: 600; font-variant-numeric: tabular-nums; }
  td[colspan] { text-align: left; font-weight: 400; color: var(--doux); }
  .appareils { font-size: .9rem; }
  .appareils thead th { color: var(--doux); font-size: .8rem; padding-top: 0; }
  .appareils thead th:not(:first-child) { padding-left: .75rem; }
  .appareils th[scope="row"] { font-weight: 600; letter-spacing: .04em; font-variant-numeric: tabular-nums; }
  .appareils td { text-align: left; font-weight: 400; white-space: nowrap; padding-left: .75rem; }
  .appareils td:last-child, .appareils thead th:last-child { text-align: right; font-weight: 600; }
  .note { margin-top: 2.25rem; color: var(--doux); font-size: .9rem; }
</style>
</head>
<body>
<main>
<h1>Utilisateurs de l’appli</h1>
<p class="total"><strong>${nombre(chiffres.total)}</strong> ${Number(chiffres.total) > 1 ? 'appareils ont' : 'appareil a'} ouvert l’appli depuis la mise en service du compteur.</p>
<h2>Appareils actifs</h2>
<table>
${ligne('Aujourd’hui', chiffres.aujourdhui)}
${ligne('Ces 7 derniers jours', chiffres.semaine)}
${ligne('Ces 30 derniers jours', chiffres.mois)}
${ligne('Revenus au moins un autre jour', chiffres.revenus)}
</table>
<h2>Nouveaux appareils</h2>
<table>
${ligne('Ces 7 derniers jours', chiffres.nouveauxSemaine)}
${ligne('Ces 30 derniers jours', chiffres.nouveauxMois)}
</table>
<h2>Nouveaux appareils par mois</h2>
<table>
${mois}
</table>
<h2>Appareils</h2>
<table class="appareils">
<thead><tr><th scope="col">Numéro</th><th scope="col">Premier jour</th><th scope="col">Dernier jour</th><th scope="col">Jours</th></tr></thead>
<tbody>
${appareils}
</tbody>
</table>
${limite}
<p class="note">Un appareil est un téléphone ou un ordinateur où l’appli a été ouverte, avec du réseau. Il compte une seule fois, même s’il ouvre l’appli tous les jours. Son numéro se lit dans l’appli, Réglages › À propos. Chiffres du ${heure}.</p>
</main>
</body>
</html>`;
}

async function afficherChiffres(url, env) {
  if (!env.CLE_STATS) return texte(503, 'Compteur incomplet : ajouter le secret CLE_STATS (Settings › Variables and Secrets).');
  if (url.searchParams.get('cle') !== env.CLE_STATS) return texte(403, 'Clé incorrecte : l’adresse doit finir par /stats?cle= suivi du secret CLE_STATS.');
  const maintenant = new Date();
  const chiffres = await lireChiffres(env.DB, maintenant);
  return new Response(pageChiffres(chiffres, maintenant), {
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
      'X-Robots-Tag': 'noindex',
    },
  });
}

export default {
  async fetch(requete, env) {
    const url = new URL(requete.url);
    if (requete.method === 'OPTIONS') return new Response(null, { status: 204, headers: ENTETES_CORS });
    if (!env.DB) return texte(503, 'Compteur incomplet : relier la base D1 sous le nom DB (Settings › Bindings).', ENTETES_CORS);
    try {
      if (url.pathname === '/vu' && requete.method === 'POST') return await noterVisite(requete, env);
      if (url.pathname === '/stats' && requete.method === 'GET') return await afficherChiffres(url, env);
      if (url.pathname === '/' && requete.method === 'GET') {
        return texte(200, env.CLE_STATS
          ? 'Compteur en service. Les chiffres : /stats?cle= suivi du secret CLE_STATS.'
          : 'Compteur en service, mais sans page des chiffres : ajouter le secret CLE_STATS.');
      }
      return texte(404, 'Adresse inconnue.', ENTETES_CORS);
    } catch (erreur) {
      return texte(500, `Erreur du compteur : ${erreur.message}`, ENTETES_CORS);
    }
  },
};
