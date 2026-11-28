// Statistiques d'utilisation (Cloudflare Web Analytics) : quand le compteur est proposé, et son chargement.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JETON_STATISTIQUES, SCRIPT_STATISTIQUES, chargerStatistiques, jetonValide, statistiquesProposees } from '../../js/statistiques.js';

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
