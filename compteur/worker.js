// Compteur d'appareils de l'appli Brasserie Ensen, à déployer gratuitement sur
// Cloudflare Workers avec une base D1 (mode d'emploi : README.md, section 8 d).
//
// Pourquoi : Cloudflare Web Analytics compte les ouvertures, pas les personnes.
// Ici, chaque appareil tire au hasard un identifiant, gardé dans l'appli, et le
// signale au compteur au plus une fois par jour (ou dès qu'une information change,
// par exemple après une mise à jour).
//
// Le compteur garde, pour chaque appareil :
//  • son identifiant, son premier et son dernier jour, son nombre de jours d'utilisation ;
//  • le dernier lieu connu (pays, région, ville) et le réseau (opérateur), que Cloudflare
//    déduit de la connexion : l'adresse IP elle-même n'est pas enregistrée ;
//  • l'appareil (iPhone, Android…), son système et son navigateur, lus dans la demande ;
//  • ce que l'appli envoie : sa version, le nom de la brasserie (Réglages), la langue,
//    les couleurs choisies, et si elle est installée sur l'écran d'accueil.
// Aucune donnée de brassage.
//
// Liaison (Worker › Settings › Bindings › D1 database) : DB.
// Variables (Worker › Settings › Variables and Secrets) :
//   CLE_STATS (Secret)  mot de passe de la page des chiffres
//   ORIGINE   (Text, facultatif) adresse de l'appli, par exemple https://foxtrom.github.io :
//             seuls les appareils qui ouvrent l'appli depuis cette adresse sont comptés
//             (plusieurs adresses possibles, séparées par des virgules)
//
// Adresses :
//   POST /vu            reçoit {"id": "…", "version": "…", …} (texte brut, sans pré-vérification CORS)
//   GET  /stats?cle=…   page des chiffres : appareils, actifs, nouveaux, par pays, par appareil,
//                       par version, et la fiche de chaque appareil par son numéro (le même que
//                       dans l'appli, Réglages › À propos)
//   GET  /              état du compteur (en service, ou ce qui manque)
// La table « visiteurs » se crée d'elle-même au premier appel, et reçoit les colonnes
// ajoutées depuis (les appareils déjà comptés sont gardés).

const JOUR = 86_400_000;
const FUSEAU = 'Europe/Paris'; // les jours changent à minuit, heure de Monaco
const ID_VALIDE = /^[0-9a-f-]{16,64}$/i;
const TAILLE_MAX = 2048; // octets : le corps attendu tient en quelques lignes
const APPAREILS_AFFICHES = 200;

/** Colonnes ajoutées après la première version du compteur (2.2.1), avec leur type. */
const COLONNES_INFOS = {
  pays: 'TEXT', region: 'TEXT', ville: 'TEXT', reseau: 'TEXT',
  appareil: 'TEXT', modele: 'TEXT', systeme: 'TEXT', navigateur: 'TEXT', installee: 'INTEGER',
  version: 'TEXT', brasserie: 'TEXT', langue: 'TEXT', palette: 'TEXT',
};
const NOMS_INFOS = Object.keys(COLONNES_INFOS);

const CREER_TABLE = `CREATE TABLE IF NOT EXISTS visiteurs (
  id TEXT PRIMARY KEY,
  premier TEXT NOT NULL,
  dernier TEXT NOT NULL,
  jours INTEGER NOT NULL DEFAULT 1,
  ${NOMS_INFOS.map((nom) => `${nom} ${COLONNES_INFOS[nom]}`).join(',\n  ')}
)`;

// Un jour de plus seulement à la première venue du jour ; les informations sont toujours les dernières reçues.
const NOTER_VISITE = `INSERT INTO visiteurs (id, premier, dernier, jours, ${NOMS_INFOS.join(', ')})
  VALUES (?1, ?2, ?2, 1, ${NOMS_INFOS.map((_, i) => `?${i + 3}`).join(', ')})
  ON CONFLICT(id) DO UPDATE SET
    jours = visiteurs.jours + (visiteurs.dernier < excluded.dernier),
    dernier = excluded.dernier,
    ${NOMS_INFOS.map((nom) => `${nom} = excluded.${nom}`).join(', ')}`;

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

/** Répartition des appareils selon une colonne (nom fixe, jamais venu de l'extérieur). */
const lireRepartition = (colonne) => `SELECT COALESCE(${colonne}, '') AS valeur, COUNT(*) AS n
  FROM visiteurs GROUP BY valeur ORDER BY n DESC, valeur DESC LIMIT 10`;

// Numéro d'un appareil : les 8 premiers caractères de son identifiant, en capitales (comme dans l'appli).
const LIRE_APPAREILS = `SELECT upper(substr(id, 1, 8)) AS numero, premier, dernier, jours, ${NOMS_INFOS.join(', ')}
  FROM visiteurs ORDER BY dernier DESC, premier DESC, id LIMIT ${APPAREILS_AFFICHES}`;

/** Jour au format AAAA-MM-JJ, à l'heure de Monaco. */
export const jourDe = (date) => new Intl.DateTimeFormat('en-CA', { timeZone: FUSEAU }).format(date);

const basesPretes = new WeakSet();

/** Crée la table, ou lui ajoute les colonnes qui manquent (compteur installé avant la 2.2.4). */
async function preparerBase(db) {
  if (basesPretes.has(db)) return;
  await db.prepare(CREER_TABLE).run();
  const { results } = await db.prepare('PRAGMA table_info(visiteurs)').all();
  const presentes = new Set((results ?? []).map((colonne) => colonne.name));
  for (const nom of NOMS_INFOS) {
    if (!presentes.has(nom)) await db.prepare(`ALTER TABLE visiteurs ADD COLUMN ${nom} ${COLONNES_INFOS[nom]}`).run();
  }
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

/** Texte reçu, nettoyé et raccourci ; null s'il est vide ou d'une forme inattendue. */
function court(valeur, longueur = 60, forme = null) {
  if (typeof valeur !== 'string') return null;
  const propre = valeur.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, longueur);
  if (!propre || (forme && !forme.test(propre))) return null;
  return propre;
}

/**
 * Appareil, système et navigateur, d'après l'en-tête User-Agent et les précisions de l'appli
 * (écran tactile, et pour Chrome ou Edge : modèle et version du système).
 */
export function decrireAppareil(ua, precisions = {}) {
  const agent = String(ua ?? '');
  const lire = (motif) => (agent.match(motif)?.[1] ?? '').replace(/_/g, '.');
  const versionPlateforme = court(precisions.versionPlateforme, 20, /^[0-9.]+$/);
  const modele = court(precisions.modele, 40);
  // Un iPad se présente comme un Mac ; l'écran tactile le trahit.
  const ios = /iPhone|iPad|iPod/.test(agent) || (/Macintosh/.test(agent) && precisions.tactile === true);
  if (ios) {
    const appareil = /iPhone|iPod/.test(agent) ? 'iPhone' : 'iPad';
    // Depuis iOS 26, l'en-tête fige « OS 18_6 » ; « Version/26… » de Safari donne la vraie version quand il est là.
    const safari = lire(/Version\/(\d+(?:\.\d+)?)/);
    const os = lire(/OS (\d+(?:_\d+)?)/);
    let systeme = appareil === 'iPad' ? 'iPadOS' : 'iOS';
    if (safari && Number.parseFloat(safari) >= 26) systeme += ` ${safari}`;
    else if (os === '18.6') systeme += ' 18.6 ou plus';
    else if (os && !/Macintosh/.test(agent)) systeme += ` ${os}`;
    else if (safari) systeme += ` ${safari}`;
    const navigateur = /CriOS/.test(agent) ? 'Chrome' : /FxiOS/.test(agent) ? 'Firefox' : /EdgiOS/.test(agent) ? 'Edge' : 'Safari';
    return { appareil, modele: null, systeme, navigateur };
  }
  const navigateur = /Edg\//.test(agent) ? 'Edge' : /SamsungBrowser/.test(agent) ? 'Samsung Internet' : /OPR\//.test(agent) ? 'Opera'
    : /Firefox\//.test(agent) ? 'Firefox' : /Chrome\//.test(agent) ? 'Chrome' : /Safari\//.test(agent) ? 'Safari' : null;
  if (/Android/.test(agent)) {
    // Chrome fige « Android 10; K » : la vraie version et le modèle viennent de l'appli quand le navigateur les donne.
    const figee = /Android 10; K\)/.test(agent);
    const version = versionPlateforme ? versionPlateforme.split('.')[0] : figee ? '' : lire(/Android (\d+(?:\.\d+)?)/);
    return { appareil: 'Android', modele, systeme: version ? `Android ${version}` : 'Android', navigateur };
  }
  if (/Windows NT/.test(agent)) {
    const systeme = versionPlateforme ? (Number.parseInt(versionPlateforme, 10) >= 13 ? 'Windows 11' : 'Windows 10') : 'Windows';
    return { appareil: 'Ordinateur Windows', modele: null, systeme, navigateur };
  }
  if (/Macintosh/.test(agent)) return { appareil: 'Mac', modele: null, systeme: 'macOS', navigateur };
  if (/CrOS/.test(agent)) return { appareil: 'Chromebook', modele: null, systeme: 'ChromeOS', navigateur };
  if (/Linux/.test(agent)) return { appareil: 'Ordinateur Linux', modele: null, systeme: 'Linux', navigateur };
  return { appareil: agent ? 'Autre' : null, modele: null, systeme: null, navigateur };
}

/** Informations gardées pour un appareil : lieu (Cloudflare), appareil (User-Agent) et appli (corps reçu). */
export function infosVisite(requete, corps) {
  const cf = requete.cf ?? {};
  const appareil = decrireAppareil(requete.headers.get('User-Agent'), corps);
  return {
    pays: court(cf.country, 2, /^[A-Z]{2}$/),
    region: court(cf.region),
    ville: court(cf.city),
    reseau: court(cf.asOrganization),
    ...appareil,
    installee: typeof corps.installee === 'boolean' ? Number(corps.installee) : null,
    version: court(corps.version, 16, /^\d[0-9a-z.-]*$/i),
    brasserie: court(corps.brasserie, 60),
    langue: court(corps.langue, 20, /^[a-z]{2,3}(-[a-z0-9]{2,8})*$/i),
    palette: court(corps.palette, 20, /^[a-z]+$/),
  };
}

async function noterVisite(requete, env) {
  if (!origineAcceptee(requete, env)) return texte(403, 'Adresse de l’appli non acceptée.', ENTETES_CORS);
  const brut = await requete.text();
  let corps;
  try {
    if (brut.length > TAILLE_MAX) throw new Error('trop long');
    corps = JSON.parse(brut);
    if (!corps || typeof corps !== 'object') throw new Error('pas un objet');
  } catch {
    return texte(400, 'Demande illisible.', ENTETES_CORS);
  }
  const { id } = corps;
  if (typeof id !== 'string' || !ID_VALIDE.test(id)) return texte(400, 'Identifiant invalide.', ENTETES_CORS);
  const infos = infosVisite(requete, corps);
  await preparerBase(env.DB);
  await env.DB.prepare(NOTER_VISITE).bind(id.toLowerCase(), jourDe(new Date()), ...NOMS_INFOS.map((nom) => infos[nom] ?? null)).run();
  return new Response(null, { status: 204, headers: ENTETES_CORS });
}

/* ------------------------------------------------------------------ */
/* Page des chiffres                                                    */
/* ------------------------------------------------------------------ */

const nombre = (n) => new Intl.NumberFormat('fr-FR').format(Number(n) || 0);
const INCONNU = 'Pas encore connu';

/** Texte sûr dans la page (le nom de la brasserie, par exemple, vient de l'appli). */
const echapper = (valeur) => String(valeur ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const majuscule = (texte) => texte.charAt(0).toUpperCase() + texte.slice(1);

function nomDuMois(mois) {
  const [annee, numero] = mois.split('-').map(Number);
  return majuscule(new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(annee, numero - 1, 1))));
}

/** Nom en français d'un pays (MC → Monaco) ou d'une langue (fr-FR → français (France)). */
function nomFrancais(code, type) {
  if (!code) return '';
  try {
    return new Intl.DisplayNames(['fr'], { type }).of(code) ?? code;
  } catch {
    return code;
  }
}
const nomDuPays = (code) => nomFrancais(code, 'region');

const NOMS_PALETTES = { etiquette: 'Étiquette', source: 'Source', houblon: 'Houblon', lavande: 'Lavande', framboise: 'Framboise', stout: 'Stout' };
const nomDePalette = (id) => (id ? NOMS_PALETTES[id] ?? majuscule(id) : '');

/** Lit les chiffres du jour : total, actifs, nouveaux, répartitions, et les appareils récents. */
export async function lireChiffres(db, maintenant = new Date()) {
  await preparerBase(db);
  const ilYa = (jours) => jourDe(new Date(maintenant.getTime() - jours * JOUR));
  const chiffres = await db.prepare(LIRE_CHIFFRES).bind(jourDe(maintenant), ilYa(6), ilYa(29)).first();
  const tout = async (sql) => (await db.prepare(sql).all()).results ?? [];
  return {
    ...chiffres,
    parMois: await tout(LIRE_PAR_MOIS),
    parPays: await tout(lireRepartition('pays')),
    parAppareil: await tout(lireRepartition('appareil')),
    parVersion: await tout(lireRepartition('version')),
    appareils: await tout(LIRE_APPAREILS),
  };
}

/** Jour AAAA-MM-JJ lisible : « aujourd’hui », « le 8 déc. », « le 20 sept. 2025 » (l'année seulement si ce n'est pas la même). */
function jourLisible(jour, aujourdhui) {
  if (jour === aujourdhui) return 'aujourd’hui';
  const [annee, mois, quantieme] = jour.split('-').map(Number);
  const options = { day: 'numeric', month: 'short', timeZone: 'UTC', ...(jour.slice(0, 4) !== aujourdhui.slice(0, 4) && { year: 'numeric' }) };
  return `le ${new Intl.DateTimeFormat('fr-FR', options).format(new Date(Date.UTC(annee, mois - 1, quantieme)))}`;
}

/** Morceaux non vides, sans doublon, séparés par des virgules. */
const liste = (...morceaux) => [...new Set(morceaux.filter(Boolean))].join(', ');

/** Fiche d'un appareil : numéro, brasserie, nombre de jours, puis lieu, réseau, appareil, appli et venues. */
function ficheAppareil(a, aujourdhui) {
  const connu = (valeur) => (valeur ? echapper(valeur) : `<span class="inconnu">${INCONNU}</span>`);
  const usage = a.installee === 1 ? 'appli installée' : a.installee === 0 ? `dans ${a.navigateur ?? 'le navigateur'}` : '';
  const appareil = a.appareil ? liste(a.modele ? `${a.appareil} (${a.modele})` : a.appareil, a.systeme, usage) : '';
  const appli = liste(a.version && `version ${a.version}`, a.palette && `couleurs ${nomDePalette(a.palette)}`, nomFrancais(a.langue, 'language'));
  const venues = a.premier === a.dernier
    ? `Premier et dernier jour ${jourLisible(a.dernier, aujourdhui)}`
    : `Premier jour ${jourLisible(a.premier, aujourdhui)}, dernier ${jourLisible(a.dernier, aujourdhui)}`;
  const numero = String(a.numero).replace(/[^0-9A-F]/g, '');
  return `<li class="appareil">
<div class="tete"><b class="numero">${numero}</b>${a.brasserie ? `<span class="nom">${echapper(a.brasserie)}</span>` : ''}<span class="jours">${nombre(a.jours)} ${Number(a.jours) > 1 ? 'jours' : 'jour'}</span></div>
<dl>
<dt>Lieu</dt><dd>${connu(liste(a.ville, a.region, nomDuPays(a.pays)))}</dd>
<dt>Réseau</dt><dd>${connu(a.reseau)}</dd>
<dt>Appareil</dt><dd>${connu(appareil)}</dd>
<dt>Appli</dt><dd>${connu(appli)}</dd>
<dt>Venues</dt><dd>${venues}</dd>
</dl>
</li>`;
}

function pageChiffres(chiffres, maintenant) {
  const ligne = (libelle, valeur) => `<tr><th scope="row">${libelle}</th><td>${nombre(valeur)}</td></tr>`;
  const aucun = '<tr><td colspan="2">Aucun appareil pour l’instant.</td></tr>';
  const tableau = (lignes, libelle) => (lignes.length
    ? lignes.map((l) => ligne(l.valeur ? echapper(libelle(l.valeur)) : INCONNU, l.n)).join('')
    : aucun);
  const mois = chiffres.parMois.length ? chiffres.parMois.map((m) => ligne(nomDuMois(m.mois), m.nouveaux)).join('') : aucun;
  const heure = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'long', timeStyle: 'short', timeZone: FUSEAU }).format(maintenant);
  const aujourdhui = jourDe(maintenant);
  const appareils = chiffres.appareils.length
    ? `<ul class="appareils">${chiffres.appareils.map((a) => ficheAppareil(a, aujourdhui)).join('')}</ul>`
    : '<p class="inconnu">Aucun appareil pour l’instant.</p>';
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
  .appareils { list-style: none; margin: 0; padding: 0; }
  .appareil { padding: .9rem 0; border-bottom: 1px solid var(--trait); }
  .tete { display: flex; align-items: baseline; gap: .6rem; margin-bottom: .4rem; }
  .numero { font-weight: 700; letter-spacing: .04em; font-variant-numeric: tabular-nums; }
  .nom { color: var(--accent); font-weight: 600; overflow-wrap: anywhere; }
  .jours { margin-left: auto; color: var(--doux); font-size: .9rem; white-space: nowrap; }
  .appareil dl { display: grid; grid-template-columns: 5.25rem 1fr; gap: .2rem .75rem; margin: 0; font-size: .9rem; }
  .appareil dt { color: var(--doux); }
  .appareil dd { margin: 0; overflow-wrap: anywhere; }
  .inconnu { color: var(--doux); }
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
<h2>Par pays</h2>
<table>
${tableau(chiffres.parPays, nomDuPays)}
</table>
<h2>Par appareil</h2>
<table>
${tableau(chiffres.parAppareil, (v) => v)}
</table>
<h2>Par version de l’appli</h2>
<table>
${tableau(chiffres.parVersion, (v) => `Version ${v}`)}
</table>
<h2>Nouveaux appareils par mois</h2>
<table>
${mois}
</table>
<h2>Appareils</h2>
${appareils}
${limite}
<p class="note">Un appareil est un téléphone ou un ordinateur où l’appli a été ouverte, avec du réseau. Il compte une seule fois, même s’il ouvre l’appli tous les jours. Son numéro se lit dans l’appli, Réglages › À propos. Le lieu et le réseau sont ceux de sa dernière venue, déduits de la connexion par Cloudflare : la ville est approximative. Chiffres du ${heure}.</p>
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
