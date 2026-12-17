// Couleurs de l'appli au choix (css/palettes.css, js/palettes.js) : palettes complètes, lisibles,
// sombre écrit à l'identique deux fois, « Registre » (id « etiquette ») fidèle aux couleurs de base.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PALETTES, PALETTE_DEFAUT, paletteValide } from '../../js/palettes.js';
import { donneesVides, normaliserDonnees } from '../../js/donnees.js';

const lire = (chemin) => readFileSync(new URL(`../../${chemin}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const PALETTES_CSS = lire('css/palettes.css');
const SYSTEME_CSS = lire('css/systeme.css');
const REGISTRE_CSS = lire('css/registre.css');

/** Jetons --e-… du bloc qui commence par ce sélecteur (seul sur sa ligne ou suivi d'une virgule). */
function jetons(css, selecteur) {
  const debut = css.indexOf(selecteur);
  assert.ok(debut >= 0, `bloc introuvable : ${selecteur}`);
  const corps = css.slice(css.indexOf('{', debut) + 1, css.indexOf('}', debut));
  return Object.fromEntries([...corps.matchAll(/--e-([\w-]+):\s*([^;]+);/g)].map(([, nom, valeur]) => [nom, valeur.trim()]));
}

const clair = (id) => jetons(PALETTES_CSS, `\n[data-palette="${id}"] {`);
const sombreManuel = (id) => jetons(PALETTES_CSS, `[data-theme="sombre"][data-palette="${id}"],`);
const sombreIphone = (id) => jetons(PALETTES_CSS, `:root:not([data-theme="clair"])[data-palette="${id}"],`);

// Contraste WCAG entre deux couleurs #rrggbb
const luminance = (hex) =>
  [0, 2, 4]
    .map((i) => parseInt(hex.slice(1 + i, 3 + i), 16) / 255)
    .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
    .reduce((somme, c, i) => somme + c * [0.2126, 0.7152, 0.0722][i], 0);
const contraste = (a, b) => {
  const [l1, l2] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (l1 + 0.05) / (l2 + 0.05);
};

// Couleurs communes à toutes les palettes (css/systeme.css, css/app.css)
const FIXES = {
  clair: { alerte: '#9a5006', erreur: '#a74632', message: '#f7ecd9' },
  sombre: { alerte: '#f3ba5e', erreur: '#f0907c', message: '#f7ecd9' },
};
// [texte, fonds, contraste minimal] ; « @… » : couleur commune
const PAIRES = [
  ['texte', ['fond', 'surface', 'surface-2'], 7],
  ['texte-2', ['fond', 'surface', 'surface-2'], 4.5],
  ['cuivre', ['fond', 'surface'], 4.5], // liens et boutons secondaires
  ['cuivre', ['surface-2'], 3], // contour du champ actif
  ['sur-cuivre', ['cuivre', 'cuivre-presse'], 4.5], // texte des boutons principaux
  ['cuivre-texte', ['cuivre-doux'], 4.5],
  ['segment-texte', ['segment-actif'], 4.5],
  ['entete-texte', ['entete'], 7],
  ['entete-doux', ['entete'], 4.5],
  ['dorure', ['entete'], 4.5], // titre doré sur la couverture
  ['@message', ['message-fond'], 4.5],
  ['@alerte', ['fond', 'surface'], 4.5],
  ['@erreur', ['fond', 'surface'], 4.5],
];

test('palettes : la liste des Réglages et le CSS se correspondent, la palette de base en premier', () => {
  assert.equal(PALETTES[0].id, PALETTE_DEFAUT);
  assert.equal(new Set(PALETTES.map((p) => p.id)).size, PALETTES.length);
  const dansLeCss = [...PALETTES_CSS.matchAll(/\n\[data-palette="([a-z]+)"\] \{/g)].map(([, id]) => id);
  assert.deepEqual(dansLeCss, PALETTES.map((p) => p.id));
  for (const p of PALETTES) {
    assert.match(p.id, /^[a-z]+$/); // relu tel quel avant l'affichage (index.html)
    assert.ok(p.nom && p.description, p.id);
  }
});

test('palettes : mêmes jetons en clair et en sombre, sombre identique (choix manuel et iPhone)', () => {
  const reference = Object.keys(clair(PALETTE_DEFAUT));
  for (const { id } of PALETTES) {
    assert.deepEqual(Object.keys(clair(id)), reference, `${id} clair`);
    assert.deepEqual(Object.keys(sombreManuel(id)), reference, `${id} sombre`);
    assert.deepEqual(sombreIphone(id), sombreManuel(id), `${id} : sombre de l'iPhone différent du sombre choisi`);
    for (const valeur of [...Object.values(clair(id)), ...Object.values(sombreManuel(id))]) assert.match(valeur, /^#[0-9a-f]{6}$/);
  }
});

test('palettes : textes, liens et boutons lisibles en clair et en sombre', () => {
  const echecs = [];
  for (const { id } of PALETTES) {
    for (const [mode, j] of [
      ['clair', clair(id)],
      ['sombre', sombreManuel(id)],
    ]) {
      for (const [texte, fonds, minimum] of PAIRES) {
        for (const fond of fonds) {
          const couleur = texte.startsWith('@') ? FIXES[mode][texte.slice(1)] : j[texte];
          const r = contraste(couleur, j[fond]);
          if (r < minimum) echecs.push(`${id} ${mode} : ${texte} sur ${fond} ${r.toFixed(2)} < ${minimum}`);
        }
      }
    }
  }
  assert.deepEqual(echecs, []);
});

test('palette de base « Registre » : mêmes couleurs que css/systeme.css et css/registre.css', () => {
  const baseClair = { ...jetons(SYSTEME_CSS, ':root {'), ...jetons(REGISTRE_CSS, ':root {') };
  const baseSombre = {
    ...baseClair,
    ...jetons(SYSTEME_CSS, ':root[data-theme="sombre"] {'),
    ...jetons(REGISTRE_CSS, ':root[data-theme="sombre"] {'),
  };
  for (const [nom, valeur] of Object.entries(clair(PALETTE_DEFAUT))) assert.equal(valeur, baseClair[nom], `clair --e-${nom}`);
  for (const [nom, valeur] of Object.entries(sombreManuel(PALETTE_DEFAUT))) assert.equal(valeur, baseSombre[nom], `sombre --e-${nom}`);
});

test('réglage des couleurs : palette de base d’office, palette inconnue remplacée', () => {
  assert.equal(donneesVides().reglages.palette, PALETTE_DEFAUT);
  const lu = (reglages) => normaliserDonnees({ version: 4, brassins: [], reglages }).reglages.palette;
  assert.equal(lu({}), PALETTE_DEFAUT); // données d'avant la 2.2.0
  assert.equal(lu({ palette: 'lavande' }), 'lavande');
  assert.equal(lu({ palette: 'turquoise' }), PALETTE_DEFAUT);
  assert.equal(lu({ palette: 42 }), PALETTE_DEFAUT);
  assert.equal(paletteValide('stout'), true);
  assert.equal(paletteValide('__proto__'), false);
});
