// Statistiques d'utilisation : Cloudflare Web Analytics (quand il est proposé, son chargement) et compteur d'appareils.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ADRESSE_COMPTEUR, CLE_APPAREIL, CLE_APPAREIL_VU, JETON_STATISTIQUES, SCRIPT_STATISTIQUES, adresseCompteurValide,
  chargerStatistiques, compterAppareil, enLigne, identifiantAppareil, infosNavigateur, jetonValide, jourLocal, numeroAppareil,
  numeroAppareilEnregistre, statistiquesProposees,
} from '../../js/statistiques.js';

const JETON = '0123456789abcdef0123456789abcdef';
const adresse = (url) => new URL(url);

/** Page réduite au strict nécessaire : les scripts ajoutés dans <head>. */
function fausseDocument() {
  const scripts = [];
  return {
    scripts,
    head: { append: (element) => scripts.push(element) },
    createElement: () => {
      const attributs = {};
      return { attributs, setAttribute: (nom, valeur) => { attributs[nom] = valeur; } };
    },
    querySelector: (selecteur) => scripts.find((s) => selecteur === `script[src="${s.src}"]`) ?? null,
  };
}

test('statistiques : jeton Cloudflare en place et bien formé, forme contrôlée', () => {
  assert.equal(jetonValide(JETON_STATISTIQUES), true, 'jeton recopié de Cloudflare');
  assert.equal(jetonValide(JETON), true);
  for (const mauvais of ['', null, undefined, 'court', `${JETON} `, '<script>', 'a'.repeat(65)]) {
    assert.equal(jetonValide(mauvais), false, String(mauvais));
  }
});

test('statistiques : proposées seulement en ligne (https) et avec un jeton', () => {
  assert.equal(statistiquesProposees(adresse('https://foxtrom.github.io/cave-a-bieres/'), JETON), true);
  assert.equal(statistiquesProposees(adresse('https://foxtrom.github.io/cave-a-bieres/'), ''), false);
  // Copie sur l'ordinateur (essais, tests de bout en bout) : jamais comptée
  for (const url of ['http://localhost:8765/ensen/', 'https://localhost/', 'https://127.0.0.1/', 'http://foxtrom.github.io/', 'file:///C:/ensen/index.html']) {
    assert.equal(statistiquesProposees(adresse(url), JETON), false, url);
  }
  assert.equal(statistiquesProposees(undefined, JETON), false);
});

test('statistiques : script Cloudflare ajouté une seule fois, une mesure par ouverture', () => {
  const doc = fausseDocument();
  assert.equal(chargerStatistiques(doc, ''), false); // pas de jeton : rien
  assert.equal(doc.scripts.length, 0);
  assert.equal(chargerStatistiques(doc, JETON), true);
  assert.equal(chargerStatistiques(doc, JETON), false); // déjà là : pas de doublon
  assert.equal(doc.scripts.length, 1);
  const [script] = doc.scripts;
  assert.equal(script.src, SCRIPT_STATISTIQUES);
  assert.equal(script.type, 'module');
  assert.deepEqual(JSON.parse(script.attributs['data-cf-beacon']), { token: JETON, spa: false });
});

/* ---------- Compteur d'appareils (utilisateurs uniques) ---------- */

/** localStorage réduit à getItem / setItem. */
function fauxStockage(initial = {}) {
  const valeurs = new Map(Object.entries(initial));
  return { valeurs, getItem: (cle) => (valeurs.has(cle) ? valeurs.get(cle) : null), setItem: (cle, valeur) => valeurs.set(cle, String(valeur)) };
}

const COMPTEUR = 'https://compteur.exemple.workers.dev';

test('compteur d’appareils : en ligne seulement, adresse vide tant que le Worker n’existe pas', () => {
  assert.equal(enLigne(adresse('https://foxtrom.github.io/cave-a-bieres/')), true);
  for (const url of ['http://localhost:8765/ensen/', 'https://127.0.0.1/', 'http://foxtrom.github.io/']) assert.equal(enLigne(adresse(url)), false, url);
  assert.equal(ADRESSE_COMPTEUR === '' || adresseCompteurValide(ADRESSE_COMPTEUR), true, 'adresse du compteur bien formée');
  assert.equal(adresseCompteurValide(COMPTEUR), true);
  assert.equal(adresseCompteurValide(`${COMPTEUR}/`), true);
  for (const mauvaise of ['', null, 'compteur.exemple.workers.dev', `http://compteur.exemple.workers.dev`, `${COMPTEUR}/vu`, `${COMPTEUR}/?cle=x`]) {
    assert.equal(adresseCompteurValide(mauvaise), false, String(mauvaise));
  }
});

test('compteur d’appareils : identifiant tiré une fois puis gardé', () => {
  const stockage = fauxStockage();
  const id = identifiantAppareil(stockage);
  assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal(stockage.getItem(CLE_APPAREIL), id);
  assert.equal(identifiantAppareil(stockage), id);
  // Valeur abîmée : remplacée
  const abime = fauxStockage({ [CLE_APPAREIL]: '<rien>' });
  assert.notEqual(identifiantAppareil(abime), '<rien>');
});

test('compteur d’appareils : un envoi par jour, noté seulement une fois reçu', async () => {
  const stockage = fauxStockage();
  const envois = [];
  let enLigneReseau = false;
  const envoyer = async (url, options) => {
    envois.push({ url, ...options });
    if (!enLigneReseau) throw new TypeError('Failed to fetch');
    return { ok: true, status: 204 };
  };
  const lundi = new Date(2026, 11, 7, 9, 0);
  const compter = (maintenant) => compterAppareil({ stockage, envoyer, adresse: COMPTEUR, maintenant });
  // Pas d'adresse : rien
  assert.equal(await compterAppareil({ stockage, envoyer, adresse: '', maintenant: lundi }), false);
  assert.equal(envois.length, 0);
  // Sans réseau : tenté, pas noté
  assert.equal(await compter(lundi), false);
  assert.equal(envois.length, 1);
  assert.equal(stockage.getItem(CLE_APPAREIL_VU), null);
  // Réseau revenu : envoyé et noté
  enLigneReseau = true;
  assert.equal(await compter(new Date(2026, 11, 7, 18, 0)), true);
  assert.equal(envois.length, 2);
  const [, envoi] = envois;
  assert.equal(envoi.url, `${COMPTEUR}/vu`);
  assert.equal(envoi.method, 'POST');
  assert.equal(envoi.headers['Content-Type'], 'text/plain;charset=UTF-8');
  assert.equal(envoi.credentials, 'omit');
  assert.equal(envoi.keepalive, true);
  assert.deepEqual(JSON.parse(envoi.body), { id: stockage.getItem(CLE_APPAREIL) });
  assert.equal(stockage.getItem(CLE_APPAREIL_VU), '2026-12-07');
  // Même jour : plus rien
  assert.equal(await compter(new Date(2026, 11, 7, 23, 59)), false);
  assert.equal(envois.length, 2);
  // Lendemain : de nouveau, même identifiant
  assert.equal(await compter(new Date(2026, 11, 8, 7, 0)), true);
  assert.equal(envois.length, 3);
  assert.equal(JSON.parse(envois[2].body).id, JSON.parse(envoi.body).id);
  // Réponse en erreur : pas noté
  const autre = fauxStockage();
  assert.equal(await compterAppareil({ stockage: autre, envoyer: async () => ({ ok: false, status: 503 }), adresse: COMPTEUR, maintenant: lundi }), false);
  assert.equal(autre.getItem(CLE_APPAREIL_VU), null);
  // Stockage indisponible (navigation privée) : aucune erreur
  const casse = { getItem: () => { throw new Error('SecurityError'); }, setItem: () => {} };
  assert.equal(await compterAppareil({ stockage: casse, envoyer, adresse: COMPTEUR, maintenant: lundi }), false);
});

test('compteur d’appareils : informations de l’appli envoyées, et de nouveau le même jour si elles changent', async () => {
  const stockage = fauxStockage();
  const envois = [];
  const envoyer = async (url, options) => {
    envois.push(JSON.parse(options.body));
    return { ok: true };
  };
  let version = '2.2.3';
  const infos = async () => ({ version, brasserie: 'Brasserie Ensen', palette: 'source', installee: true });
  const matin = new Date(2026, 11, 8, 8, 0);
  assert.equal(await compterAppareil({ stockage, envoyer, adresse: COMPTEUR, maintenant: matin, infos }), true);
  const id = stockage.getItem(CLE_APPAREIL);
  assert.deepEqual(envois[0], { version: '2.2.3', brasserie: 'Brasserie Ensen', palette: 'source', installee: true, id });
  // Rien de changé : pas d'autre envoi ce jour-là
  assert.equal(await compterAppareil({ stockage, envoyer, adresse: COMPTEUR, maintenant: new Date(2026, 11, 8, 12, 0), infos }), false);
  // Mise à jour de l'appli dans la journée : de nouveau envoyé
  version = '2.2.4';
  assert.equal(await compterAppareil({ stockage, envoyer, adresse: COMPTEUR, maintenant: new Date(2026, 11, 8, 18, 0), infos }), true);
  assert.equal(envois.length, 2);
  assert.equal(envois[1].version, '2.2.4');
  assert.equal(envois[1].id, id);
  // L'identifiant ne peut pas être remplacé par les informations
  await compterAppareil({ stockage, envoyer, adresse: COMPTEUR, maintenant: new Date(2026, 11, 9, 8, 0), infos: { id: 'autre' } });
  assert.equal(envois[2].id, id);
});

test('compteur d’appareils : ce que le navigateur dit de l’appareil', async () => {
  const media = (installee) => (requete) => ({ matches: installee && requete === '(display-mode: standalone)' });
  // iPhone, appli installée sur l'écran d'accueil
  assert.deepEqual(await infosNavigateur({ language: 'fr-FR', maxTouchPoints: 5, standalone: true }, media(false)),
    { installee: true, langue: 'fr-FR', tactile: true });
  // Chrome sur Android, dans le navigateur : modèle et version du système en plus
  const chrome = {
    language: 'fr', maxTouchPoints: 5,
    userAgentData: { getHighEntropyValues: async (cles) => (cles.includes('model') ? { platformVersion: '15.0.0', model: 'Pixel 8' } : {}) },
  };
  assert.deepEqual(await infosNavigateur(chrome, media(false)), { installee: false, langue: 'fr', tactile: true, versionPlateforme: '15.0.0', modele: 'Pixel 8' });
  // Ordinateur, appli installée ; navigateur qui refuse les précisions : pas d'erreur
  const refus = { language: 'en-GB', maxTouchPoints: 0, userAgentData: { getHighEntropyValues: async () => { throw new Error('refusé'); } } };
  assert.deepEqual(await infosNavigateur(refus, media(true)), { installee: true, langue: 'en-GB', tactile: false });
  assert.deepEqual(await infosNavigateur(null, null), { installee: false, langue: '', tactile: false });
});

test('compteur d’appareils : numéro affiché dans les Réglages, le même que sur la page des chiffres', () => {
  assert.equal(numeroAppareil('3b241101-e2bb-4255-8caf-4136c566a962'), '3B241101');
  // Pas encore d'identifiant (copie locale, comptage refusé) : rien à afficher, et aucun n'est tiré pour l'occasion
  const vide = fauxStockage();
  assert.equal(numeroAppareilEnregistre(vide), '');
  assert.equal(vide.getItem(CLE_APPAREIL), null);
  assert.equal(numeroAppareilEnregistre(fauxStockage({ [CLE_APPAREIL]: '<rien>' })), '');
  const stockage = fauxStockage();
  const id = identifiantAppareil(stockage);
  assert.equal(numeroAppareilEnregistre(stockage), id.slice(0, 8).toUpperCase());
  assert.equal(numeroAppareilEnregistre({ getItem: () => { throw new Error('SecurityError'); } }), '');
});

test('compteur d’appareils : jour local', () => {
  assert.equal(jourLocal(new Date(2026, 0, 5, 23, 59)), '2026-01-05');
  assert.equal(jourLocal(new Date(2026, 11, 31, 0, 0)), '2026-12-31');
});
