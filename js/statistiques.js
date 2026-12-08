// Statistiques d'utilisation, deux outils gratuits de Cloudflare (mise en place : README, section 8).
//
// 1. Cloudflare Web Analytics compte les ouvertures de l'appli, avec le pays, le type
//    d'appareil et le navigateur. Ni cookie, ni identifiant : une ouverture n'est pas
//    reliée à une personne.
// 2. Le compteur d'appareils (compteur/worker.js) donne le nombre d'utilisateurs uniques.
//    L'appli tire au hasard un identifiant, gardé sur le téléphone (hors des sauvegardes),
//    et le signale au compteur au plus une fois par jour, avec sa version, le nom de la
//    brasserie, la langue, les couleurs choisies et le type d'appareil. Cloudflare y
//    ajoute le lieu approximatif (pays, ville) et le réseau, sans garder l'adresse IP.
// Aucune donnée de brassage n'est envoyée. Actif d'office, sans case dans les Réglages
// (depuis la 2.0.5) ; un refus enregistré en 2.0.3 ou 2.0.4 reste respecté.

/**
 * Jeton du site, donné par Cloudflare (Web Analytics › Add a site).
 * Il n'est pas secret : il figure dans toute page qui l'utilise.
 * Vide : rien n'est chargé.
 */
export const JETON_STATISTIQUES = '2d2513c728de49fa98608faa1dba4b55';

export const SCRIPT_STATISTIQUES = 'https://static.cloudflareinsights.com/beacon.min.js';

/**
 * Adresse du compteur d'appareils (le Worker de compteur/worker.js), par exemple
 * https://compteur-ensen.exemple.workers.dev. Vide : rien n'est envoyé.
 */
export const ADRESSE_COMPTEUR = 'https://compteur-whereareu.mylovingbeers.workers.dev';

/** Identifiant de l'appareil, dernier jour signalé et informations envoyées ce jour-là, gardés sur le téléphone. */
export const CLE_APPAREIL = 'ensen-appareil';
export const CLE_APPAREIL_VU = 'ensen-appareil-vu';
export const CLE_APPAREIL_INFOS = 'ensen-appareil-infos';
const ID_VALIDE = /^[0-9a-f-]{16,64}$/i;

/** Copie sur l'ordinateur (essais, tests) : jamais comptée. */
const HOTE_LOCAL = /^(localhost|127(\.\d+){3}|\[::1\])?$/;

/** Appli servie en ligne (https), pas une copie sur l'ordinateur. */
export function enLigne(adresse) {
  return adresse?.protocol === 'https:' && !HOTE_LOCAL.test(adresse.hostname ?? '');
}

/** Forme d'un jeton Cloudflare : lettres et chiffres, sans espace. */
export const jetonValide = (jeton) => /^[0-9a-z]{16,64}$/i.test(String(jeton ?? ''));

/** Compteur proposé : un jeton est réglé et l'appli est servie en ligne (pas une copie locale). */
export function statistiquesProposees(adresse, jeton = JETON_STATISTIQUES) {
  return jetonValide(jeton) && enLigne(adresse);
}

/**
 * Ajoute le script de Cloudflare à la page, une seule fois par ouverture.
 * Rend true s'il vient d'être ajouté. Sans réseau, il échoue sans bruit.
 */
export function chargerStatistiques(doc, jeton = JETON_STATISTIQUES) {
  if (!jetonValide(jeton) || doc.querySelector(`script[src="${SCRIPT_STATISTIQUES}"]`)) return false;
  const script = doc.createElement('script');
  script.type = 'module'; // comme le code fourni par Cloudflare
  script.src = SCRIPT_STATISTIQUES;
  // spa: false : une mesure par ouverture de l'appli, pas une à chaque écran visité.
  script.setAttribute('data-cf-beacon', JSON.stringify({ token: jeton, spa: false }));
  doc.head.append(script);
  return true;
}

/** Adresse du compteur utilisable : https, sans chemin ni paramètre. */
export function adresseCompteurValide(adresse) {
  try {
    const url = new URL(String(adresse ?? ''));
    return url.protocol === 'https:' && (url.pathname === '/' || url.pathname === '') && !url.search && !url.hash;
  } catch {
    return false;
  }
}

/** Jour local au format AAAA-MM-JJ. */
export function jourLocal(date = new Date()) {
  const deux = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${deux(date.getMonth() + 1)}-${deux(date.getDate())}`;
}

/** Numéro de l'appareil, comme sur la page des chiffres du compteur : 8 premiers caractères de l'identifiant, en capitales. */
export const numeroAppareil = (id) => String(id ?? '').slice(0, 8).toUpperCase();

/** Numéro de cet appareil s'il a déjà un identifiant (jamais tiré pour l'occasion), sinon ''. */
export function numeroAppareilEnregistre(stockage = globalThis.localStorage) {
  try {
    const id = stockage.getItem(CLE_APPAREIL);
    return ID_VALIDE.test(id ?? '') ? numeroAppareil(id) : '';
  } catch {
    return '';
  }
}

/** Identifiant de l'appareil, tiré au hasard la première fois puis gardé. */
export function identifiantAppareil(stockage, tirer = () => crypto.randomUUID()) {
  let id = stockage.getItem(CLE_APPAREIL);
  if (!ID_VALIDE.test(id ?? '')) {
    id = tirer();
    stockage.setItem(CLE_APPAREIL, id);
  }
  return id;
}

/**
 * Ce que le navigateur dit de l'appareil : appli installée sur l'écran d'accueil, langue,
 * écran tactile (un iPad se présente comme un Mac) et, avec Chrome ou Edge, le modèle et
 * la version du système (l'en-tête User-Agent de ces navigateurs les cache).
 */
export async function infosNavigateur(nav = globalThis.navigator, media = globalThis.matchMedia) {
  const infos = {
    installee: Boolean(media?.('(display-mode: standalone)')?.matches || nav?.standalone === true),
    langue: String(nav?.language ?? ''),
    tactile: Number(nav?.maxTouchPoints ?? 0) > 1,
  };
  try {
    const indices = await nav?.userAgentData?.getHighEntropyValues?.(['platformVersion', 'model']);
    if (indices?.platformVersion) infos.versionPlateforme = String(indices.platformVersion);
    if (indices?.model) infos.modele = String(indices.model);
  } catch {
    // navigateur qui refuse : l'en-tête User-Agent suffira
  }
  return infos;
}

/**
 * Signale l'appareil au compteur, avec les informations de l'appli (version, brasserie…) :
 * au plus une fois par jour, ou de nouveau le même jour si une information a changé
 * (mise à jour de l'appli, par exemple). L'identifiant est tiré tout de suite, avant
 * toute attente, pour que les Réglages puissent afficher le numéro dès la première ouverture.
 * Le jour n'est noté qu'une fois l'envoi reçu : sans réseau, l'appareil sera signalé à
 * l'ouverture suivante. Rend une promesse de true si le compteur l'a reçu ; jamais d'erreur.
 * infos : objet, ou fonction (même asynchrone) qui le rend.
 */
export async function compterAppareil({ stockage, envoyer = globalThis.fetch, adresse = ADRESSE_COMPTEUR, maintenant = new Date(), infos = {} } = {}) {
  if (!adresseCompteurValide(adresse)) return false;
  try {
    const memoire = stockage ?? globalThis.localStorage;
    const id = identifiantAppareil(memoire);
    const jour = jourLocal(maintenant);
    const details = (typeof infos === 'function' ? await infos() : infos) ?? {};
    const signature = JSON.stringify(details);
    if (memoire.getItem(CLE_APPAREIL_VU) === jour && memoire.getItem(CLE_APPAREIL_INFOS) === signature) return false;
    const reponse = await envoyer(new URL('/vu', adresse).href, {
      method: 'POST',
      // Texte brut : envoi direct, sans pré-vérification CORS.
      headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
      body: JSON.stringify({ ...details, id }),
      credentials: 'omit',
      keepalive: true,
    });
    if (!reponse?.ok) return false;
    memoire.setItem(CLE_APPAREIL_VU, jour);
    memoire.setItem(CLE_APPAREIL_INFOS, signature);
    return true;
  } catch {
    return false; // sans réseau, ou stockage indisponible : rien à signaler
  }
}
