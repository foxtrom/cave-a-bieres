// Statistiques d'utilisation : Cloudflare Web Analytics (gratuit, facultatif).
//
// Compte les ouvertures de l'appli, avec le pays, le type d'appareil et le navigateur.
// Ni cookie, ni rien d'enregistré sur le téléphone, ni identifiant : une ouverture n'est
// pas reliée à une personne. Aucune donnée de brassage n'est envoyée.
// Chaque utilisateur peut refuser d'être compté (Réglages › À propos).
// Mise en place : README, section 8.

/**
 * Jeton du site, donné par Cloudflare (Web Analytics › Add a site).
 * Il n'est pas secret : il figure dans toute page qui l'utilise.
 * Vide : rien n'est chargé et la case « Compter mes ouvertures » n'apparaît pas.
 */
export const JETON_STATISTIQUES = '2d2513c728de49fa98608faa1dba4b55';

export const SCRIPT_STATISTIQUES = 'https://static.cloudflareinsights.com/beacon.min.js';

/** Copie sur l'ordinateur (essais, tests) : jamais comptée. */
const HOTE_LOCAL = /^(localhost|127(\.\d+){3}|\[::1\])?$/;

/** Forme d'un jeton Cloudflare : lettres et chiffres, sans espace. */
export const jetonValide = (jeton) => /^[0-9a-z]{16,64}$/i.test(String(jeton ?? ''));

/** Compteur proposé : un jeton est réglé et l'appli est servie en ligne (pas une copie locale). */
export function statistiquesProposees(adresse, jeton = JETON_STATISTIQUES) {
  return jetonValide(jeton) && adresse?.protocol === 'https:' && !HOTE_LOCAL.test(adresse.hostname ?? '');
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
