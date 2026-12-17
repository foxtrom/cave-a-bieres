// Test de bout en bout des étapes 1 à 4, dans Edge en taille iPhone.
//
// Il a besoin de playwright-core (pilote d'Edge, aucun navigateur à télécharger),
// à installer HORS du projet pour ne pas synchroniser node_modules :
//   mkdir C:\temp\ensen-e2e ; cd C:\temp\ensen-e2e ; npm init -y ; npm install playwright-core
//   copy <projet>\dev\e2e.mjs .
//   node e2e.mjs <projet> C:\temp\ensen-e2e\sortie
// Le test travaille sur une copie du projet ; captures d'écran dans <sortie>\captures.
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const [projet, sortie] = process.argv.slice(2);
process.on('unhandledRejection', (e) => { if (e?.name !== 'TargetClosedError') throw e; }); // bruit de fermeture Playwright
const copie = join(sortie, 'copie');
const captures = join(sortie, 'captures');
await rm(copie, { recursive: true, force: true });
await mkdir(captures, { recursive: true });
await cp(projet, copie, { recursive: true });

const PORT = 8765;
const BASE = `http://localhost:${PORT}/ensen/`;
const serveur = spawn(process.execPath, [join(copie, 'dev', 'serveur.mjs')], { env: { ...process.env, PORT: String(PORT) } });
await new Promise((ok) => serveur.stdout.once('data', ok));

// Dates relatives à aujourd'hui (même horloge que le navigateur).
const pad = (n) => String(n).padStart(2, '0');
const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const decaler = (jours) => { const d = new Date(); d.setDate(d.getDate() + jours); return iso(d); };
const aamm = (date) => date.slice(2, 4) + date.slice(5, 7);
const AUJ = decaler(0);
const A = { nom: 'Naouri IPA', brassage: decaler(-42), embouteillage: decaler(-28) };
const Bb = { nom: 'Foux Session', brassage: decaler(-11), embouteillage: decaler(-2) };
const C = { nom: 'Blonde du Baou', brassage: AUJ };
A.code = `IPA-${aamm(A.brassage)}-1`;
Bb.code = `IPA-${aamm(Bb.brassage)}-2`;
C.code = `BLD-${aamm(C.brassage)}-1`;

const navigateur = await chromium.launch({ channel: 'msedge', headless: true });
const contexte = await navigateur.newContext({
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
  locale: 'fr-FR',
  colorScheme: 'light',
  acceptDownloads: true,
});
// Sur ordinateur, on force le repli « téléchargement » au lieu de la feuille de partage.
await contexte.addInitScript(() => {
  delete Navigator.prototype.share;
  delete Navigator.prototype.canShare;
});

const erreursPage = [];
let page;
async function nouvellePage() {
  const p = await contexte.newPage();
  p.on('pageerror', (e) => erreursPage.push(`pageerror: ${e.message}`));
  p.on('console', (m) => { if (m.type() === 'error') erreursPage.push(`console: ${m.text()}`); });
  return p;
}

let numero = 0;
async function etape(nom, fn) {
  numero += 1;
  try {
    await fn();
    console.log(`✔ ${numero}. ${nom}`);
  } catch (erreur) {
    console.log(`✖ ${numero}. ${nom}\n   ${erreur.message.split('\n').slice(0, 6).join('\n   ')}`);
    await page?.screenshot({ path: join(captures, `ECHEC-${numero}.png`) }).catch(() => {});
    throw erreur;
  }
}
const capture = (nom) => page.screenshot({ path: join(captures, `${nom}.png`) });
const texte = (sel) => page.locator(sel).first().innerText();
async function attendreTexte(sel, attendu, delai = 5000) {
  await page.waitForFunction(
    ([s, a]) => [...document.querySelectorAll(s)].some((e) => e.textContent.replace(/\s+/g, ' ').includes(a)),
    [sel, attendu],
    { timeout: delai },
  );
}
async function attendreNombre(p, sel, n) {
  await p.waitForFunction(([s, k]) => document.querySelectorAll(s).length === k, [sel, n], { timeout: 5000 }).catch(async () => {
    throw new Error(`Attendu ${n} × ${sel}, trouvé ${await p.locator(sel).count()}`);
  });
}
async function attendreToast(motif) {
  await page
    .waitForFunction(([source, drapeaux]) => {
      const p = document.querySelector('#toast.visible p');
      return Boolean(p) && new RegExp(source, drapeaux).test(p.textContent);
    }, [motif.source, motif.flags], { timeout: 5000 })
    .catch(async () => {
      throw new Error(`Message attendu ${motif}, affiché : « ${await page.locator('#toast p').textContent().catch(() => '')} »`);
    });
}
const toastTexte = async () => { await page.locator('#toast.visible').waitFor(); return texte('#toast p'); };
/** Fenêtre « J'en prends » ou « J'en offre » ouverte : nombre de bouteilles de chaque format (format absent : ignoré). */
async function regler({ b33 = 0, b66 = 0 } = {}) {
  for (const [f, n] of [['33', b33], ['66', b66]]) {
    const champ = page.locator(`#feuille input[name="n${f}"]`);
    if (await champ.count()) await champ.fill(String(n));
  }
}
/** « J'en prends » : fenêtre, compteurs réglés, validée. */
async function prendreBouteilles(nombres) {
  await page.click('#barre-actions [data-action="prendre"]');
  await page.locator('#feuille[open] form[data-form="prendre"]').waitFor();
  await regler(nombres);
  await page.click('#feuille button[type="submit"]');
}

async function creerBrassin({ style, nom, brassage, embouteillage, abv, b33, b66, codeAttendu }) {
  await page.goto(`${BASE}#/nouveau`);
  await page.locator('#form-brassin').waitFor();
  await page.selectOption('select[name="style"]', style);
  await page.fill('input[name="nom"]', nom);
  await page.fill('input[name="dateBrassage"]', brassage);
  await page.dispatchEvent('input[name="dateBrassage"]', 'change');
  assert.equal(await page.inputValue('#champ-code'), codeAttendu, 'code généré');
  if (abv) await page.fill('input[name="abv"]', abv);
  if (embouteillage) await page.fill('input[name="dateEmbouteillage"]', embouteillage);
  if (b33) await page.fill('input[name="depart33"]', b33);
  if (b66) await page.fill('input[name="depart66"]', b66);
  await page.click('button[form="form-brassin"]');
  await page.waitForURL(new RegExp(`#/brassin/${codeAttendu}$`));
}

try {
  page = await nouvellePage();

  await etape('Accueil vide au premier lancement', async () => {
    await page.goto(BASE);
    await attendreTexte('#vue', 'La cave est vide');
    assert.equal(await texte('.e-marque h1'), 'Ma brasserie'); // nom par défaut, sans devise
    assert.equal(await page.locator('.e-marque-devise').count(), 0);
    await capture('01-accueil-vide');
  });

  await etape('Réglages › Ma brasserie : nom et devise dans l’en-tête et l’onglet', async () => {
    await page.goto(`${BASE}#/reglages`);
    const marque = async (cle, valeur) => {
      await page.fill(`input[data-reglage="${cle}"]`, valeur);
      await page.dispatchEvent(`input[data-reglage="${cle}"]`, 'change');
    };
    await marque('nomBrasserie', '   ');
    await attendreToast(/Indiquer le nom de la brasserie/);
    assert.equal(await page.inputValue('input[data-reglage="nomBrasserie"]'), 'Ma brasserie');
    await marque('nomBrasserie', '  Brasserie   Ensen ');
    await attendreToast(/Réglage enregistré/);
    await marque('devise', 'Vence · brassée avec l’eau de la Foux');
    await attendreToast(/Réglage enregistré/);
    assert.equal(await page.inputValue('input[data-reglage="nomBrasserie"]'), 'Brasserie Ensen');
    await attendreTexte('.e-reglages', 'Brasserie Ensen'); // « À propos »
    assert.equal(await page.title(), 'Réglages · Brasserie Ensen');
    assert.equal(await page.getAttribute('meta[name="apple-mobile-web-app-title"]', 'content'), 'Brasserie Ensen');
    await page.waitForTimeout(300);
    await capture('55-reglages-ma-brasserie');
    await page.goto(BASE);
    assert.equal(await texte('.e-marque h1'), 'Brasserie Ensen');
    assert.equal(await texte('.e-marque-devise'), 'Vence · brassée avec l’eau de la Foux');
  });

  await etape('Formulaire : erreurs si champs manquants', async () => {
    await page.click('#onglets a[data-onglet="nouveau"]');
    await page.fill('input[name="dateEmbouteillage"]', AUJ);
    await page.click('button[form="form-brassin"]');
    await attendreTexte('.erreur', 'Indiquer le nom de la bière');
    await attendreTexte('.erreur', 'nombre de bouteilles');
    await capture('02-formulaire-erreurs');
    await page.click('.lien-entete'); // Annuler
    await page.waitForURL(/#\/$/);
  });

  await etape(`Création ${A.code} (code auto, embouteillée, prête)`, async () => {
    await creerBrassin({ style: 'IPA', nom: A.nom, brassage: A.brassage, embouteillage: A.embouteillage, abv: '6,2', b33: '60', codeAttendu: A.code });
    assert.equal(await texte('.e-stock-total b'), '60');
    await attendreTexte('.e-etat', 'Prête à boire');
    await attendreTexte('.e-caracteristiques', '6,2');
    await attendreTexte('.e-caracteristiques', A.code.replace(/-(\d\d)(\d\d)-/, '-$1/$2-')); // code étiquette avec barre
  });

  await etape(`Création ${Bb.code} (2e IPA de l’année, 33 + 66 cl, en garde)`, async () => {
    await creerBrassin({ style: 'IPA', nom: Bb.nom, brassage: Bb.brassage, embouteillage: Bb.embouteillage, abv: '4,5', b33: '58', b66: '4', codeAttendu: Bb.code });
    assert.equal(await texte('.e-stock-total b'), '62');
    await attendreTexte('.e-etat', 'de garde');
    // Frise : embouteillée il y a 2 jours, donc garde en cours et « prête à boire » encore à venir.
    await attendreTexte('.e-frise-etape--faite', 'Embouteillage');
    await attendreTexte('.e-frise-etape--en-cours', 'Garde');
    await attendreTexte('.e-frise-etape--a-venir', 'Prête à boire');
    assert.equal(await page.locator('.e-frise [aria-current="step"]').count(), 1, 'une seule étape en cours');
    await attendreTexte('.e-formats', '66 cl');
  });

  await etape(`Création ${C.code} (en fermentation)`, async () => {
    await creerBrassin({ style: 'BLD', nom: C.nom, brassage: C.brassage, codeAttendu: C.code });
    await attendreTexte('.e-etat', 'En fermentation');
    await attendreTexte('#barre-actions', 'Embouteiller');
  });

  await etape('Accueil : 3 brassins, total des bouteilles, statuts', async () => {
    await page.click('.lien-entete');
    await page.waitForURL(/#\/$/);
    await attendreNombre(page, '.e-carte', 3);
    await attendreTexte('.e-marque-resume', '3 brassins en cave · 122 bouteilles');
    await attendreTexte('.e-carte', 'En fermentation');
    await attendreTexte('.e-carte', 'Prête dans');
    await capture('03-accueil');
  });

  await etape('Recherche par code tapé en minuscules + Entrée → fiche', async () => {
    await page.fill('#recherche', Bb.code.toLowerCase());
    await attendreNombre(page, '.e-carte', 1);
    await page.press('#recherche', 'Enter');
    await page.waitForURL(new RegExp(`#/brassin/${Bb.code}$`));
  });

  await etape('Recherche avec l’écriture étiquette (barre) et par nom', async () => {
    await page.goto(`${BASE}#/`);
    await page.fill('#recherche', Bb.code.replace(/-(\d\d)(\d\d)-/, '-$1/$2-'));
    await attendreNombre(page, '.e-carte', 1);
    await page.fill('#recherche', 'baou');
    await attendreNombre(page, '.e-carte', 1);
    await page.fill('#recherche', 'zzz');
    await attendreTexte('#liste', 'Aucun brassin ne correspond');
    await page.fill('#recherche', '');
    await attendreNombre(page, '.e-carte', 3);
  });

  await etape('Tri : le bouton à côté de la recherche change l’ordre', async () => {
    const premiere = () => page.locator('.e-carte').first().textContent();
    const nomTri = (nom) => page.waitForFunction((n) => document.querySelector('.e-tri span')?.textContent === n, nom);
    await page.selectOption('.e-tri select', 'stock');
    await nomTri('Stock');
    assert.ok((await premiere()).includes(Bb.code), 'le plus gros stock en premier');
    await page.selectOption('.e-tri select', 'recent');
    await nomTri('Récents');
    assert.ok((await premiere()).includes(C.code), 'le plus récent en premier');
  });

  await etape('« J’en prends » : compteurs 33 et 66 cl, plusieurs d’un coup, puis Annuler', async () => {
    await page.goto(`${BASE}#/brassin/${Bb.code}`);
    await page.click('#barre-actions [data-action="prendre"]');
    await page.locator('#feuille[open] form[data-form="prendre"]').waitFor();
    // 1 × 33 cl préréglé ; chaque compteur reste entre 0 et les bouteilles restantes
    assert.equal(await page.inputValue('#feuille input[name="n33"]'), '1');
    assert.equal(await page.inputValue('#feuille input[name="n66"]'), '0');
    await attendreTexte('#feuille button[type="submit"]', 'Prendre 1 bouteille');
    await page.click('#feuille [aria-label="Une bouteille de 66 cl de moins"]');
    assert.equal(await page.inputValue('#feuille input[name="n66"]'), '0');
    for (let i = 0; i < 6; i++) await page.click('#feuille [aria-label="Une bouteille de 66 cl de plus"]');
    assert.equal(await page.inputValue('#feuille input[name="n66"]'), '4'); // 4 restantes
    await page.click('#feuille [aria-label="Une bouteille de 33 cl de plus"]');
    await attendreTexte('#feuille button[type="submit"]', 'Prendre 6 bouteilles');
    await page.waitForTimeout(400);
    await capture('05-choix-format');
    // Aucune bouteille : refusé
    await regler({ b33: 0, b66: 0 });
    await attendreTexte('#feuille button[type="submit"]', 'Prendre');
    await page.click('#feuille button[type="submit"]');
    await attendreTexte('#feuille [data-erreur]', 'Choisir au moins une bouteille.');
    // 2 × 33 cl et 1 × 66 cl d'un coup, puis Annuler : les trois reviennent en stock
    await regler({ b33: 2, b66: 1 });
    await page.click('#feuille button[type="submit"]');
    await attendreToast(/Santé\s! 3 bouteilles prises, il en reste 59\./);
    assert.equal(await texte('.e-stock-total b'), '59');
    await attendreTexte('.e-formats', '3 / 4');
    await capture('04-fiche-apres-prise');
    await page.click('#toast button'); // Annuler
    await attendreToast(/3 bouteilles remises en stock/);
    await page.waitForFunction(() => document.querySelector('.e-stock-total b').textContent === '62');
    // Une seule : le message habituel
    await prendreBouteilles({ b33: 1 });
    await attendreToast(/Il reste 61 bouteilles/);
    await page.click('#toast button'); // Annuler
    await page.waitForFunction(() => document.querySelector('.e-stock-total b').textContent === '62');
    await attendreToast(/remise en stock/);
  });

  await etape('Prise d’une 66 cl, puis annulation depuis la liste', async () => {
    await prendreBouteilles({ b66: 1 });
    await attendreTexte('.e-formats', '3 / 4');
    await attendreTexte('.bloc', 'Bouteilles bues');
    await page.click('[data-action="annuler-mouvement"]');
    await attendreTexte('.e-formats', '4 / 4');
    await prendreBouteilles({ b66: 1 });
    await attendreTexte('.e-formats', '3 / 4');
  });

  await etape('« J’en offre une » à Pierre, puis ajout de son avis', async () => {
    await page.click('#barre-actions [data-action="offrir"]');
    await page.locator('#feuille[open] form[data-form="offrir"]').waitFor();
    await page.click('#feuille button[type="submit"]');
    await attendreTexte('#feuille [data-erreur]', 'Indiquer à qui');
    await page.fill('#feuille input[name="a"]', 'Pierre');
    await page.click('#feuille button[type="submit"]');
    await attendreToast(/Offerte à Pierre\. Il reste 60 bouteilles/);
    await attendreTexte('.ligne-bouton', 'Ajouter son avis');
    await page.click('[data-action="modifier-don"]');
    await page.fill('#feuille textarea[name="avis"]', 'Belle amertume, à refaire');
    await page.click('#feuille button[type="submit"]');
    await attendreTexte('.ligne-avis', 'Belle amertume, à refaire');
    // Plusieurs d'un coup : 2 × 33 cl et 1 × 66 cl à Marie (trois dons), son avis noté une fois ; puis Annuler
    await page.click('#barre-actions [data-action="offrir"]');
    await page.locator('#feuille[open] form[data-form="offrir"]').waitFor();
    await regler({ b33: 2, b66: 1 });
    await attendreTexte('#feuille button[type="submit"]', 'Offrir 3 bouteilles');
    await page.fill('#feuille input[name="a"]', 'Marie');
    await page.fill('#feuille textarea[name="avis"]', 'Très fruitée');
    await page.waitForTimeout(300);
    await capture('54-offrir-plusieurs');
    await page.click('#feuille button[type="submit"]');
    await attendreToast(/3 bouteilles offertes à Marie\. Il en reste 57\./);
    assert.equal(await page.locator('[data-action="modifier-don"]', { hasText: 'Marie' }).count(), 3);
    assert.equal(await page.locator('.ligne-avis', { hasText: 'Très fruitée' }).count(), 1);
    await page.click('#toast button'); // Annuler
    await attendreToast(/3 bouteilles remises en stock/);
    assert.equal(await page.locator('[data-action="modifier-don"]', { hasText: 'Marie' }).count(), 0);
    assert.equal(await texte('.e-stock-total b'), '60');
  });

  await etape('Note sur 5 et notes de dégustation enregistrées', async () => {
    await page.click('[data-action="noter"][data-note="4"]');
    await page.waitForFunction(() => document.querySelectorAll('.e-note-edition .pleine').length === 4);
    await page.fill('#notes', 'Agrumes, finale sèche.');
    await page.locator('#notes').blur();
    await attendreTexte('#notes-etat', 'Notes enregistrées');
    await page.reload();
    assert.equal(await page.inputValue('#notes'), 'Agrumes, finale sèche.');
    await attendreNombre(page, '.e-note-edition .pleine', 4);
    await capture('06-fiche-complete');
    await page.evaluate(() => window.scrollTo(0, 99999));
    await capture('06b-fiche-bas');
  });

  await etape(`Embouteillage de ${C.code} : 5 bouteilles → stock bas`, async () => {
    await page.goto(`${BASE}#/brassin/${C.code}`);
    await page.click('#barre-actions [data-action="embouteiller"]');
    await page.waitForTimeout(400);
    await capture('07-feuille-embouteiller');
    await page.fill('#feuille input[name="b33"]', '5');
    await page.fill('#feuille input[name="garde"]', '0');
    await page.click('#feuille button[type="submit"]');
    assert.equal(await texte('.e-stock-total b'), '5');
    await attendreTexte('.e-bloc-stock', 'Stock bas');
    await attendreTexte('.e-bloc-stock', 'moins de 6 bouteilles');
  });

  await etape('Dernière bouteille → le brassin passe dans l’historique', async () => {
    await prendreBouteilles({ b33: 4 });
    await attendreToast(/Santé\s! 4 bouteilles prises, il en reste 1\./);
    await prendreBouteilles({ b33: 1 });
    await attendreToast(/Dernière bouteille/);
    await attendreTexte('.e-etat', 'Terminé');
    await attendreNombre(page, '#barre-actions button', 0);
    await page.click('#toast button'); // Annuler la dernière
    await attendreTexte('.e-bloc-stock', 'Stock bas');
    await prendreBouteilles({ b33: 1 });
    await page.goto(`${BASE}#/historique`);
    await attendreTexte('.e-carte', C.code);
    await attendreTexte('.e-carte--terminee', '5 bues');
    await attendreTexte('.e-carte--terminee', 'Terminé');
    await capture('08-historique');
    await page.goto(`${BASE}#/`);
    await attendreNombre(page, '.e-carte', 2);
  });

  await etape('Modification : stock restant corrigé → indicateur stock bas', async () => {
    await page.goto(`${BASE}#/brassin/${A.code}/modifier`);
    assert.equal(await page.inputValue('input[name="restant33"]'), '60');
    await page.fill('input[name="restant33"]', '4');
    await page.click('button[form="form-brassin"]');
    await page.waitForURL(new RegExp(`#/brassin/${A.code}$`));
    await page.goto(`${BASE}#/`);
    await attendreNombre(page, '.e-carte--alerte', 1);
    await attendreTexte('.e-carte--alerte', 'Stock bas');
  });

  await etape('Garde réduite → alerte « prête à boire » sur l’accueil, puis OK', async () => {
    await page.goto(`${BASE}#/brassin/${Bb.code}/modifier`);
    await page.fill('input[name="gardeSemaines"]', '0');
    await page.click('button[form="form-brassin"]');
    await page.waitForURL(new RegExp(`#/brassin/${Bb.code}$`));
    await page.goto(`${BASE}#/`);
    await attendreTexte('.e-banniere--ok', 'est prête à boire');
    await capture('09-alerte-prete');
    await page.click('.e-banniere--ok [data-action="prete-vue"]');
    await attendreNombre(page, '.e-banniere--ok', 0);
  });

  await etape('Réglages : seuil de stock bas modifiable', async () => {
    await page.goto(`${BASE}#/reglages`);
    await page.fill('input[data-reglage="seuilStockBas"]', '3');
    await page.locator('input[data-reglage="seuilStockBas"]').blur();
    await page.goto(`${BASE}#/`);
    await attendreNombre(page, '.e-carte--alerte', 0);
    await page.goto(`${BASE}#/reglages`);
    await page.fill('input[data-reglage="seuilStockBas"]', '6');
    await page.locator('input[data-reglage="seuilStockBas"]').blur();
  });

  await etape('Thème sombre forcé, puis retour en automatique', async () => {
    await page.click('.segments label:has(input[value="sombre"])');
    assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'sombre');
    assert.equal(await page.evaluate(() => localStorage.getItem('ensen-theme')), 'sombre');
    await capture('10-reglages-sombre');
    await page.goto(`${BASE}#/`);
    await capture('11-accueil-sombre');
    await page.goto(`${BASE}#/brassin/${Bb.code}`);
    await capture('12-fiche-sombre');
    await page.goto(`${BASE}#/reglages`);
    await page.click('.segments label:has(input[value="auto"])');
    assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), undefined);
  });

  await etape('Thème auto qui suit le réglage sombre du téléphone', async () => {
    await page.emulateMedia({ colorScheme: 'dark' });
    const fond = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    assert.equal(fond, 'rgb(17, 21, 28)'); // --e-fond du thème sombre (#11151c)
    await page.emulateMedia({ colorScheme: 'light' });
  });

  await etape('Couleurs : palette « Source » choisie, gardée à la réouverture, en clair et en sombre, puis retour à « Registre »', async () => {
    const fond = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    const palette = () => page.evaluate(() => document.documentElement.dataset.palette);
    await page.goto(`${BASE}#/reglages`);
    assert.equal(await page.locator('.e-palette').count(), 6);
    assert.equal(await page.locator('input[data-reglage="palette"][value="etiquette"]').isChecked(), true);
    await page.click('.e-palette:has(input[value="source"])');
    assert.equal(await palette(), 'source');
    assert.equal(await page.evaluate(() => localStorage.getItem('ensen-palette')), 'source');
    assert.equal(await fond(), 'rgb(233, 240, 239)'); // --e-fond de « Source » (#e9f0ef)
    assert.equal(await page.evaluate(() => document.querySelector('meta[name="theme-color"]').content), '#12282c');
    await page.locator('#titre-palettes').scrollIntoViewIfNeeded();
    await capture('57-reglages-couleurs');
    await page.reload();
    await page.waitForSelector('.e-reglages');
    assert.equal(await palette(), 'source'); // posée avant l'affichage (index.html)
    assert.equal(await page.locator('input[data-reglage="palette"][value="source"]').isChecked(), true);
    await page.goto(`${BASE}#/`);
    await capture('58-cave-source');
    await page.emulateMedia({ colorScheme: 'dark' });
    assert.equal(await fond(), 'rgb(13, 22, 23)'); // sombre de « Source » (#0d1617)
    await capture('59-cave-source-sombre');
    await page.goto(`${BASE}#/brassin/${Bb.code}`);
    await capture('60-fiche-source-sombre');
    await page.goto(`${BASE}#/reglages`);
    await page.locator('#titre-palettes').scrollIntoViewIfNeeded();
    await capture('61-reglages-couleurs-sombre');
    await page.emulateMedia({ colorScheme: 'light' });
    await page.click('.e-palette:has(input[value="etiquette"])');
    assert.equal(await palette(), undefined);
    assert.equal(await fond(), 'rgb(242, 243, 237)'); // --e-fond de « Registre », la palette de base (#f2f3ed)
  });

  let fichierSauvegarde;
  await etape('Exporter : fichier JSON complet', async () => {
    await page.goto(`${BASE}#/reglages`);
    const [telechargement] = await Promise.all([page.waitForEvent('download'), page.click('[data-action="exporter"]')]);
    assert.match(telechargement.suggestedFilename(), /^brasserie-ensen-\d{4}-\d{2}-\d{2}\.json$/);
    fichierSauvegarde = join(sortie, telechargement.suggestedFilename());
    await telechargement.saveAs(fichierSauvegarde);
    const contenu = JSON.parse(await readFile(fichierSauvegarde, 'utf8'));
    assert.equal(contenu.application, 'brasserie-ensen');
    assert.equal(contenu.donnees.brassins.length, 3);
    const b = contenu.donnees.brassins.find((x) => x.code === Bb.code);
    assert.equal(b.note, 4);
    assert.equal(b.mouvements.find((m) => m.type === 'offerte').avis, 'Belle amertume, à refaire');
    await attendreTexte('#vue', 'Dernier export');
  });

  await etape('Suppression d’un brassin (avec confirmation)', async () => {
    await page.goto(`${BASE}#/brassin/${A.code}/modifier`);
    await page.click('[data-action="supprimer"]');
    await page.click('#feuille [data-reponse="oui"]');
    await page.waitForURL(/#\/$/);
    await attendreToast(/supprimé/);
    await attendreNombre(page, '.e-carte', 1);
  });

  await etape('Importer : restauration de la sauvegarde', async () => {
    await page.goto(`${BASE}#/reglages`);
    const [selecteur] = await Promise.all([page.waitForEvent('filechooser'), page.click('[data-action="importer"]')]);
    await selecteur.setFiles(fichierSauvegarde);
    await attendreTexte('#feuille', 'Restaurer cette sauvegarde');
    await page.waitForTimeout(400);
    await capture('13-import-confirmation');
    await page.click('#feuille [data-reponse="oui"]');
    await attendreToast(/Sauvegarde restaurée\s:\s3 brassins/);
    await page.goto(`${BASE}#/`);
    await attendreNombre(page, '.e-carte', 2);
  });

  await etape('Import d’un fichier étranger refusé', async () => {
    const intrus = join(sortie, 'intrus.json');
    await writeFile(intrus, '{"bonjour": true}');
    await page.goto(`${BASE}#/reglages`);
    const [selecteur] = await Promise.all([page.waitForEvent('filechooser'), page.click('[data-action="importer"]')]);
    await selecteur.setFiles(intrus);
    await attendreToast(/pas une sauvegarde de la cave à bières/);
  });

  await etape('Rappel d’export après 30 jours, puis « Plus tard »', async () => {
    await page.evaluate(async () => {
      const db = await new Promise((ok, ko) => { const r = indexedDB.open('brasserie-ensen', 1); r.onsuccess = () => ok(r.result); r.onerror = () => ko(r.error); });
      const lire = () => new Promise((ok) => { const r = db.transaction('donnees').objectStore('donnees').get('donnees'); r.onsuccess = () => ok(r.result); });
      const d = await lire();
      d.meta.derniereSauvegarde = new Date(Date.now() - 40 * 86400000).toISOString();
      await new Promise((ok) => { const tx = db.transaction('donnees', 'readwrite'); tx.objectStore('donnees').put(d, 'donnees'); tx.oncomplete = ok; });
      db.close();
    });
    await page.goto(`${BASE}#/`);
    await page.reload();
    await attendreTexte('.e-banniere--discrete', 'Dernière sauvegarde il y a 40 jours');
    await capture('14-rappel-sauvegarde');
    await page.click('[data-action="reporter-rappel"]');
    await attendreNombre(page, '.e-banniere--discrete', 0);
  });

  await etape('Données conservées dans un nouvel onglet', async () => {
    const autre = await nouvellePage();
    await autre.goto(`${BASE}#/`);
    await autre.locator('.e-carte').first().waitFor();
    await attendreNombre(autre, '.e-carte', 2);
    await autre.close();
  });

  await etape('Hors ligne : l’appli et les données s’affichent sans réseau', async () => {
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.reload();
    assert.ok(await page.evaluate(() => Boolean(navigator.serviceWorker.controller)), 'page contrôlée par le service worker');
    await contexte.setOffline(true);
    await page.reload();
    await page.locator('.e-carte').first().waitFor();
    await attendreNombre(page, '.e-carte', 2);
    await page.goto(`${BASE}#/brassin/${Bb.code}`);
    await attendreTexte('.e-fiche-nom', Bb.nom);
    await capture('15-hors-ligne');
    await contexte.setOffline(false);
  });

  await etape('Mise à jour : nouvelle version proposée puis appliquée', async () => {
    const chemin = join(copie, 'sw.js');
    const sw = await readFile(chemin, 'utf8');
    await writeFile(chemin, sw.replace(/const VERSION = '[^']+'/, "const VERSION = '1.0.1-test'"));
    await page.goto(`${BASE}#/reglages`);
    await page.evaluate(() => navigator.serviceWorker.getRegistration().then((r) => r.update()));
    await page.locator('#maj:not([hidden])').waitFor({ timeout: 10000 });
    await capture('16-mise-a-jour');
    await Promise.all([page.waitForEvent('load'), page.click('#maj button')]);
    await attendreTexte('#version', '1.0.1-test');
  });

  /* ---------- Étape 2 : recettes Grainfather (BeerXML) ---------- */

  const RECETTE = join(projet, 'dev', 'tests', 'grainfather-exemple.xml');
  const D = { code: `IPA-${aamm(AUJ)}-${[A, Bb].filter((x) => x.brassage.slice(0, 4) === AUJ.slice(0, 4)).length + 1}` };
  const choisirFichierRecette = async (chemin) => {
    const [selecteur] = await Promise.all([page.waitForEvent('filechooser'), page.click('[data-action="importer-recette"]')]);
    await selecteur.setFiles(chemin);
  };

  await etape(`Nouveau brassin depuis la recette Grainfather → ${D.code}`, async () => {
    await page.goto(`${BASE}#/nouveau`);
    await page.locator('#form-brassin').waitFor();
    await capture('17-formulaire-avant-import');
    await choisirFichierRecette(RECETTE);
    await attendreTexte('.recette-jointe', 'IPA Exemple');
    await attendreToast(/Recette\s«\sIPA Exemple\s»\simportée/);
    assert.equal(await page.inputValue('input[name="nom"]'), 'IPA Exemple');
    assert.equal(await page.inputValue('select[name="style"]'), 'IPA');
    assert.equal(await page.inputValue('input[name="abv"]'), '5,4');
    assert.equal(await page.inputValue('input[name="ibu"]'), '35');
    assert.equal(await page.inputValue('input[name="ebc"]'), '7');
    assert.equal(await page.inputValue('#champ-code'), D.code, 'code calculé d’après le style de la recette');
    await capture('18-formulaire-recette-importee');
    await page.screenshot({ path: join(captures, '18b-formulaire-complet.png'), fullPage: true });
    await page.click('button[form="form-brassin"]');
    await page.waitForURL(new RegExp(`#/brassin/${D.code}$`));
  });

  await etape('Fiche : IBU, EBC, fin de fermentation et composition de la recette', async () => {
    await attendreTexte('.e-caracteristiques', '35 IBU');
    await attendreTexte('.e-caracteristiques', '7 EBC');
    await attendreTexte('.e-etat', 'Fin de fermentation prévue dans 5 jours');
    for (const t of [
      'Specialty IPA: Belgian IPA', '23 L · DI 1,051 · DF 1,010', 'Malts5,45 kg', 'Pilsner', '3,6 kg66 %', 'Corn, Flaked', 'Rice Hulls 250 g',
      'Houblons113 g', 'Magnum', '12 % alpha · Ébullition 60 min', 'Sabro', 'Whirlpool 20 min', '100 g', 'LALBREW® VOSS KVEIK ALE YEAST', 'atténuation 75 %',
    ]) {
      await attendreTexte('.bloc-recette', t);
    }
    await page.click('.bloc-recette summary');
    await attendreTexte('.bloc-recette details', 'Arrêt d’activité enzymatique (Mash out) 72 °C · 35 min');
    await attendreTexte('.bloc-recette details', '5 jours à 35 °C');
    await attendreTexte('.bloc-recette', 'depuis grainfather-exemple.xml');
    await page.screenshot({ path: join(captures, '19-fiche-recette.png'), fullPage: true });
    await page.locator('.bloc-recette').screenshot({ path: join(captures, '20-bloc-recette.png') });
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.locator('.bloc-recette').screenshot({ path: join(captures, '21-bloc-recette-sombre.png') });
    await page.emulateMedia({ colorScheme: 'light' });
  });

  await etape(`Dry hop dans la composition de la recette (${D.code}), puis supprimé`, async () => {
    // Stock pas encore ouvert : aucun houblon suivi, « Autre houblon » est proposé d'office
    await page.click('.bloc-dry-hop [data-action="ajouter-dry-hop"]');
    await page.locator('#feuille form[data-form="dry-hop"]').waitFor();
    assert.equal(await page.inputValue('#feuille select[name="article"]'), '-autre');
    await page.fill('#feuille input[name="nom"]', 'Citra');
    await page.fill('#feuille input[name="g"]', '80');
    await page.click('#feuille button[type="submit"]');
    await attendreToast(/Dry hop noté : Citra, 80\sg\. Pas dans le stock/);
    await attendreTexte('.bloc-recette', 'Houblons193 g'); // 113 g de la recette + 80 g de dry hop
    await attendreTexte('.bloc-recette', 'CitraDry hop · ajouté le');
    await page.locator('.bloc-recette h4', { hasText: 'Houblons' }).evaluate((h) => h.scrollIntoView({ block: 'start' }));
    await capture('53-dry-hop-recette');
    await page.click('.bloc-dry-hop [data-action="modifier-dry-hop"]');
    await page.click('#feuille [data-action="supprimer-dry-hop"]');
    await attendreToast(/Dry hop supprimé : Citra, 80\sg\.$/);
    await attendreTexte('.bloc-recette', 'Houblons113 g');
    await attendreNombre(page, '.bloc-dry-hop .ligne-bouton', 0);
  });

  const DEUX_RECETTES = join(sortie, 'deux-recettes.xml');
  await writeFile(
    DEUX_RECETTES,
    `<?xml version="1.0" encoding="UTF-8"?>
<RECIPES>
<RECIPE><NAME>Blanche du Baou</NAME><STYLE><NAME>Witbier</NAME></STYLE><OG>1.048</OG><FG>1.010</FG><IBU>15</IBU></RECIPE>
<RECIPE><NAME>IPA Exemple v2</NAME><STYLE><NAME>Specialty IPA: Belgian IPA</NAME></STYLE><OG>1.055</OG><FG>1.010</FG><IBU>40</IBU><EST_COLOR>3.5</EST_COLOR>
<HOPS><HOP><NAME>Citra</NAME><AMOUNT>0.08</AMOUNT><USE>Dry Hop</USE><TIME>4320</TIME><ALPHA>12</ALPHA></HOP></HOPS></RECIPE>
</RECIPES>`,
  );

  await etape('Modifier : recette remplacée (fichier à deux recettes), nom saisi conservé', async () => {
    await page.goto(`${BASE}#/brassin/${D.code}/modifier`);
    await attendreTexte('.recette-jointe', 'IPA Exemple');
    await page.fill('input[name="nom"]', 'Naouri Cold');
    await choisirFichierRecette(DEUX_RECETTES);
    await attendreTexte('#feuille', 'Quelle recette importer');
    await page.waitForTimeout(400);
    await capture('22-choix-recette');
    await page.click('#feuille [data-choix="1"]');
    await attendreTexte('.recette-jointe', 'IPA Exemple v2');
    assert.equal(await page.inputValue('input[name="nom"]'), 'Naouri Cold', 'nom saisi à la main conservé');
    assert.equal(await page.inputValue('input[name="ibu"]'), '40', 'IBU de la nouvelle recette');
    assert.equal(await page.inputValue('input[name="abv"]'), '5,9', 'degré de la nouvelle recette');
    assert.equal(await page.inputValue('select[name="style"]'), 'IPA');
    await page.click('button[form="form-brassin"]');
    await page.waitForURL(new RegExp(`#/brassin/${D.code}$`));
    await attendreTexte('.e-fiche-nom', 'Naouri Cold');
    await attendreTexte('.bloc-recette', 'Dry hop 3 jours');
    await attendreTexte('.e-caracteristiques', '40 IBU');
  });

  await etape('Fichier qui n’est pas une recette refusé, puis recette retirée', async () => {
    await page.goto(`${BASE}#/brassin/${D.code}/modifier`);
    await choisirFichierRecette(join(sortie, 'intrus.json'));
    await attendreToast(/Aucune recette dans ce fichier/);
    await attendreTexte('.recette-jointe', 'IPA Exemple v2');
    await page.click('[data-action="retirer-recette"]');
    await attendreTexte('#recette-formulaire', 'Importer une recette Grainfather');
    await page.click('button[form="form-brassin"]');
    await page.waitForURL(new RegExp(`#/brassin/${D.code}$`));
    await attendreNombre(page, '.bloc-recette', 0);
    await attendreTexte('.e-caracteristiques', '40 IBU'); // les valeurs du brassin restent
  });

  /* ---------- Étape 3 : étiquettes et planche PDF ---------- */

  const codeEtiquetteBb = Bb.code.replace(/-(\d\d)(\d\d)-/, '-$1/$2-');

  await etape('Étiquettes : vignette sur la fiche, aperçu et nombre de planches', async () => {
    await page.goto(`${BASE}#/brassin/${Bb.code}`);
    await page.locator('.lien-etiquettes svg.etiquette').waitFor();
    await page.click('.lien-etiquettes');
    await page.waitForURL(new RegExp(`#/brassin/${Bb.code}/etiquettes$`));
    await attendreTexte('#apercu-etiquette', 'FOUX SESSION');
    await attendreTexte('#apercu-etiquette', codeEtiquetteBb);
    await attendreTexte('#apercu-etiquette', '4,5 %');
    assert.equal(await page.inputValue('input[name="style"]'), 'IPA');
    assert.equal(await page.inputValue('input[name="n33"]'), '58');
    assert.equal(await page.inputValue('input[name="n66"]'), '4');
    await attendreTexte('#nombre-planches', '62 étiquettes : 8 planches A4 de 9');
    await page.evaluate(() => document.fonts.ready);
    await capture('23-etiquettes');
  });

  await etape('Textes retouchés : aperçu mis à jour, conservés après rechargement', async () => {
    await page.fill('input[name="style"]', 'Session IPA');
    await page.fill('input[name="malts"]', 'Pilsner, maïs floconné');
    await page.fill('input[name="houblons"]', 'Citra, Mosaic');
    await attendreTexte('#apercu-etiquette', 'Session IPA');
    await attendreTexte('#apercu-etiquette', 'Citra, Mosaic');
    await page.waitForTimeout(900); // enregistrement différé
    await page.reload();
    assert.equal(await page.inputValue('input[name="style"]'), 'Session IPA');
    assert.equal(await page.inputValue('input[name="houblons"]'), 'Citra, Mosaic');
    await page.locator('[data-action="etiquette-textes-proposes"]').waitFor();
    await page.evaluate(() => document.fonts.ready);
    await page.locator('#apercu-etiquette svg').screenshot({ path: join(captures, '24-apercu-etiquette.png') });
  });

  let fichierPdf;
  await etape('Créer le PDF : planches A4 téléchargées', async () => {
    await page.fill('input[name="n33"]', '0');
    await page.fill('input[name="n66"]', '0');
    await page.click('button[form="form-etiquettes"]');
    await attendreToast(/au moins une étiquette/);
    await page.fill('input[name="n33"]', '12');
    await page.fill('input[name="n66"]', '4');
    await attendreTexte('#nombre-planches', '16 étiquettes : 3 planches A4');
    const [telechargement] = await Promise.all([page.waitForEvent('download'), page.click('button[form="form-etiquettes"]')]);
    assert.equal(telechargement.suggestedFilename(), `etiquettes-${Bb.code}.pdf`);
    fichierPdf = join(sortie, telechargement.suggestedFilename());
    await telechargement.saveAs(fichierPdf);
    const pdf = (await readFile(fichierPdf)).toString('latin1');
    assert.ok(pdf.startsWith('%PDF-1.7') && pdf.endsWith('%%EOF\n'), 'en-tête et fin de PDF');
    assert.match(pdf, /\/Count 3 >>/);
    assert.equal(pdf.match(/\/FontFile2/g).length, 4, 'polices intégrées');
    assert.ok(pdf.includes('(Session IPA) Tj') && pdf.includes('(Citra, Mosaic) Tj'), 'textes retouchés dans le PDF');
    await attendreToast(/PDF prêt\s:\s3 planches A4/);
  });

  await etape('Revenir aux textes proposés, étiquettes en thème sombre', async () => {
    await page.click('[data-action="etiquette-textes-proposes"]');
    await page.waitForFunction(() => document.querySelector('input[name="style"]').value === 'IPA');
    assert.equal(await page.inputValue('input[name="malts"]'), '');
    await attendreNombre(page, '[data-action="etiquette-textes-proposes"]', 0);
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.evaluate(() => window.scrollTo(0, 0));
    await capture('25-etiquettes-sombre');
    await page.goto(`${BASE}#/brassin/${Bb.code}`);
    await page.locator('.lien-etiquettes').evaluate((e) => e.scrollIntoView({ block: 'center' }));
    await page.waitForFunction(() => !document.querySelector('#toast.visible'), null, { timeout: 10000 });
    await capture('26-fiche-vignette-sombre');
    await page.emulateMedia({ colorScheme: 'light' });
  });

  /* ---------- Étape 4 : inventaire et liste de courses ---------- */

  async function ajouterArticle({ categorie, nom, quantite, unite, seuil, peremption }) {
    await page.click('[data-action="ajouter-article"]');
    await page.locator('#feuille form[data-form="article"]').waitFor();
    await page.selectOption('#feuille select[name="categorie"]', categorie);
    await page.fill('#feuille input[name="nom"]', nom);
    await page.fill('#feuille input[name="quantite"]', quantite);
    if (unite) await page.selectOption('#feuille select[name="unite"]', unite);
    if (seuil) await page.fill('#feuille input[name="seuil"]', seuil);
    if (peremption) await page.fill('#feuille input[name="peremption"]', peremption);
    await page.click('#feuille button[type="submit"]');
    await page.waitForFunction(() => !document.getElementById('feuille').open);
  }
  const ligneArticle = (nom) => page.locator('.e-article', { has: page.locator('.e-article-nom', { hasText: new RegExp(`^${nom}$`) }) });
  const quantiteArticle = async (nom) => (await ligneArticle(nom).locator('.e-article-quantite').textContent()).replace(/\s+/g, ' ').trim();
  /** Onglet du stock (Ingrédients, sinon Bouteilles) qui contient cet article. */
  async function allerArticle(nom) {
    for (const onglet of ['ingredients', 'bouteilles']) {
      await page.goto(`${BASE}#/stock/${onglet}`);
      await page.locator(`.e-segment[aria-current="page"][href$="${onglet}"]`).waitFor();
      if (await page.evaluate((n) => [...document.querySelectorAll('.e-article-nom')].some((e) => e.textContent.trim() === n), nom)) return;
    }
  }
  async function attendreQuantite(nom, attendu) {
    await allerArticle(nom);
    await page.waitForFunction(
      ([n, a]) => {
        const ligne = [...document.querySelectorAll('.e-article')].find((b) => b.querySelector('.e-article-nom')?.textContent.trim() === n);
        return ligne?.querySelector('.e-article-quantite').textContent.replace(/\s+/g, ' ').trim() === a;
      },
      [nom, attendu],
      { timeout: 5000 },
    ).catch(async () => {
      throw new Error(`${nom} : attendu « ${attendu} », affiché « ${await quantiteArticle(nom).catch(() => '?')} »`);
    });
  }
  async function modifierQuantite(nom, quantite) {
    await allerArticle(nom);
    await ligneArticle(nom).click();
    await page.fill('#feuille input[name="quantite"]', quantite);
    await page.click('#feuille button[type="submit"]');
    await page.waitForFunction(() => !document.getElementById('feuille').open);
  }

  await etape('Stock : matériel de base et sucre blanc créés à la première visite', async () => {
    await page.goto(`${BASE}#/`);
    await page.click('#onglets a[data-onglet="stock"]');
    await page.waitForURL(/#\/stock$/);
    await page.locator('.e-segment[aria-current="page"]', { hasText: 'Ingrédients' }).waitFor(); // premier passage
    await page.click('.e-segment[href$="bouteilles"]');
    await page.waitForURL(/#\/stock\/bouteilles$/);
    await attendreTexte('#vue', 'Matériel et consommables');
    for (const nom of ['Bouteilles vides 33 cl', 'Bouteilles vides 66 cl à clapet', 'Capsules', 'Joints de clapets']) {
      assert.equal(await quantiteArticle(nom), '0', nom);
    }
    // Sucre de refermentation : dans les ingrédients, épuisé tant que sa quantité n'est pas saisie
    await attendreQuantite('Sucre blanc', '0 g');
    await attendreTexte('#vue', 'Autres ingrédients');
    await attendreTexte('#pastille-stock', '1');
    await modifierQuantite('Sucre blanc', '200');
    await attendreQuantite('Sucre blanc', '200 g');
    await page.goto(`${BASE}#/stock/bouteilles`);
    await page.waitForURL(/#\/stock\/bouteilles$/);
    await attendreTexte('.e-lien-courses', 'Rien à acheter');
  });

  await etape('Ajout d’ingrédients : stock bas et levure périmée signalés', async () => {
    await ajouterArticle({ categorie: 'malt', nom: 'Pilsner', quantite: '5' });
    await ajouterArticle({ categorie: 'malt', nom: 'Carapils', quantite: '0,3', seuil: '0,5' });
    await ajouterArticle({ categorie: 'houblon', nom: 'Sabro', quantite: '60' });
    await ajouterArticle({ categorie: 'houblon', nom: 'Magnum', quantite: '50' });
    await ajouterArticle({ categorie: 'levure', nom: 'Voss Kveik', quantite: '2', peremption: decaler(-30) });
    await page.waitForURL(/#\/stock\/ingredients$/); // ajoutés depuis Bouteilles : l'appli passe à l'onglet Ingrédients
    assert.equal(await quantiteArticle('Pilsner'), '5 kg');
    await attendreTexte('.e-segment[href$="ingredients"] .e-segment-alerte', '2');
    assert.equal(await quantiteArticle('Sabro'), '60 g');
    assert.equal(await quantiteArticle('Voss Kveik'), '2 sachets');
    await attendreTexte('.e-article', 'Stock bas');
    await attendreTexte('.e-article', 'Périmé le');
    await attendreTexte('#pastille-stock', '2');
    await modifierQuantite('Bouteilles vides 33 cl', '30');
    await modifierQuantite('Capsules', '100');
    await capture('27-stock');
  });

  await etape('Bouteille bue → une bouteille vide de plus (et annulation)', async () => {
    await page.goto(`${BASE}#/brassin/${Bb.code}`);
    await prendreBouteilles({ b33: 1 });
    await attendreToast(/Il reste/);
    await page.click('#toast button'); // Annuler
    await attendreToast(/remise en stock/);
    await attendreQuantite('Bouteilles vides 33 cl', '30');
    await page.goto(`${BASE}#/brassin/${Bb.code}`);
    await prendreBouteilles({ b33: 1 });
    await attendreToast(/Il reste/);
    await attendreQuantite('Bouteilles vides 33 cl', '31');
  });

  await etape('Bouteille offerte rendue vide → une bouteille vide de plus (annuler, rétablir, annuler le retour)', async () => {
    const ouvrirDon = async () => {
      await page.goto(`${BASE}#/brassin/${Bb.code}`); // don à Pierre
      await page.click('[data-action="modifier-don"]');
      await page.locator('#feuille[open] form[data-form="don"]').waitFor();
    };
    await ouvrirDon();
    await attendreTexte('#feuille', 'Une bouteille vide de 33 cl de plus dans le stock');
    await page.waitForTimeout(300);
    await capture('47-don-bouteille-rendue');
    await page.click('#feuille [data-action="bouteille-rendue"]');
    await attendreToast(/Bouteille vide rendue par Pierre : une 33 cl de plus dans le stock/);
    await attendreTexte('.ligne-rendue', 'Bouteille vide rendue le');
    await attendreTexte('.bilan-retours', 'Bouteille vide rendue.');
    await page.locator('.bilan-retours').evaluate((p) => p.scrollIntoView({ block: 'center' }));
    await capture('48-don-rendu-fiche');
    await page.click('#toast button'); // Annuler
    await page.waitForFunction(() => !document.querySelector('.ligne-rendue'));
    await attendreTexte('.bilan-retours', '1 encore chez des amis');
    await attendreQuantite('Bouteilles vides 33 cl', '31');
    await ouvrirDon();
    await page.click('#feuille [data-action="bouteille-rendue"]');
    await attendreToast(/Bouteille vide rendue/);
    await attendreQuantite('Bouteilles vides 33 cl', '32');
    // Retour noté par erreur : annulé depuis la feuille du don
    await ouvrirDon();
    await attendreTexte('#feuille .e-message--ok', 'Bouteille vide rendue le');
    await page.click('#feuille [data-action="annuler-retour"]');
    await attendreToast(/Retour annulé/);
    await attendreQuantite('Bouteilles vides 33 cl', '31');
  });

  await etape('Bouteilles à récupérer : par ami, « Rendue », « Les 2 sont rendues », puis annulé', async () => {
    await page.goto(`${BASE}#/stock/bouteilles`);
    await attendreTexte('.e-lien-recuperer', '1 bouteille chez 1 ami');
    // Une deuxième bouteille pour « pierre » (même ami, écrit en minuscules)
    await page.goto(`${BASE}#/brassin/${Bb.code}`);
    await page.click('#barre-actions [data-action="offrir"]');
    await page.fill('#feuille input[name="a"]', 'pierre');
    await page.click('#feuille button[type="submit"]');
    await attendreToast(/Offerte à pierre/);
    await page.goto(`${BASE}#/stock/bouteilles`);
    await attendreTexte('.e-lien-recuperer', '2 bouteilles chez 1 ami');
    await page.click('.e-lien-recuperer');
    await attendreTexte('.e-ami-nom', 'Pierre');
    await attendreTexte('.e-ami-total', '2 × 33 cl');
    await attendreNombre(page, '.e-don-a-rendre', 2);
    await page.waitForTimeout(300);
    await capture('49-bouteilles-a-recuperer');
    // Une seule rendue, puis Annuler
    await page.click('.e-don-a-rendre [data-action="bouteille-rendue"]');
    await attendreToast(/Bouteille vide rendue par/);
    await attendreNombre(page, '.e-don-a-rendre', 1);
    await page.click('#toast button');
    await attendreNombre(page, '.e-don-a-rendre', 2);
    // Les deux d'un coup, puis Annuler
    await page.click('[data-action="tout-rendu"]');
    await attendreToast(/2 bouteilles vides rendues par Pierre : 2 de plus dans le stock/);
    await attendreTexte('#vue', 'Aucune bouteille à récupérer');
    await page.click('#toast button');
    await attendreNombre(page, '.e-don-a-rendre', 2);
    await attendreQuantite('Bouteilles vides 33 cl', '31');
    // Le deuxième don est annulé : la bouteille revient en cave
    await page.goto(`${BASE}#/brassin/${Bb.code}`);
    await page.locator('[data-action="modifier-don"]').first().click();
    assert.equal(await page.inputValue('#feuille input[name="a"]'), 'pierre');
    await page.click('#feuille [data-action="supprimer-don"]');
    await attendreToast(/remise en stock/);
    await attendreNombre(page, '[data-action="modifier-don"]', 1);
  });

  await etape('Bouteille offerte jamais rendue : déclarée perdue, stock inchangé, puis annulé', async () => {
    await page.goto(`${BASE}#/stock/recuperer`);
    await page.click('.e-don-a-rendre [data-action="bouteille-perdue"]');
    await attendreToast(/Bouteille offerte à Pierre déclarée perdue/);
    await attendreTexte('#vue', 'Aucune bouteille à récupérer');
    await attendreQuantite('Bouteilles vides 33 cl', '31'); // une bouteille offerte n'y revient que rendue
    await attendreTexte('.e-lien-recuperer', 'Aucune bouteille à récupérer');
    await page.goto(`${BASE}#/brassin/${Bb.code}`);
    await attendreTexte('.ligne-perdue', 'Bouteille perdue');
    await attendreTexte('.bilan-retours', '1 perdue');
    await page.click('[data-action="modifier-don"]');
    await attendreTexte('#feuille .e-message--perdue', 'Déclarée perdue le');
    await page.waitForTimeout(300);
    await capture('50-don-perdu');
    await page.click('#feuille [data-action="annuler-perte"]');
    await attendreToast(/de nouveau à récupérer/);
    assert.equal(await page.locator('.ligne-perdue').count(), 0);
    await page.goto(`${BASE}#/stock/recuperer`);
    await attendreNombre(page, '.e-don-a-rendre', 1);
  });

  await etape('Bouteille cassée en garde : retirée du stock du brassin, sans bouteille vide, puis annulé', async () => {
    await page.goto(`${BASE}#/brassin/${Bb.code}`);
    const avant = Number(await texte('.e-stock-total b'));
    await page.click('.e-bloc-stock [data-action="bouteille-cassee"]');
    await page.locator('#feuille[open] form[data-form="casse"]').waitFor();
    await page.waitForTimeout(300);
    await capture('51-bouteille-cassee');
    await page.click('#feuille button[type="submit"]');
    await attendreToast(new RegExp(`Bouteille cassée retirée du stock\\. Il reste ${avant - 1} bouteilles`));
    assert.equal(await texte('.e-stock-total b'), String(avant - 1));
    await attendreTexte('.bloc-cassees', 'Bouteilles cassées');
    await page.click('#toast button'); // Annuler
    await attendreToast(/remise en stock/);
    assert.equal(await texte('.e-stock-total b'), String(avant));
    assert.equal(await page.locator('.bloc-cassees').count(), 0);
    await attendreQuantite('Bouteilles vides 33 cl', '31');
  });

  await etape('Stock : bouteilles vides, pleines et prêtes à boire, en 33 cl, 66 cl et au total', async () => {
    // Lignes : vides, pleines, dont prêtes, dont en garde, chez des amis, en tout ; colonnes : 33 cl, 66 cl, total
    const lire = () =>
      page.$$eval('.e-tableau-bouteilles tbody tr', (lignes) => lignes.map((tr) => [...tr.querySelectorAll('td')].map((td) => Number(td.textContent))));
    await page.goto(`${BASE}#/stock/bouteilles`);
    await page.locator('.e-tableau-bouteilles').waitFor();
    const avant = await lire();
    assert.equal(avant.length, 6);
    assert.equal(avant[0][0], 31); // vides 33 cl : celles du matériel
    assert.deepEqual(avant[4], [1, 0, 1]); // la 33 cl offerte à Pierre, pas encore rendue
    for (const ligne of avant) assert.equal(ligne[2], ligne[0] + ligne[1]); // total = 33 + 66
    for (let c = 0; c < 3; c++) {
      assert.equal(avant[1][c], avant[2][c] + avant[3][c]); // pleines = prêtes + en garde
      assert.equal(avant[5][c], avant[0][c] + avant[1][c] + avant[4][c]); // en tout = vides + pleines + chez des amis
    }
    assert.ok(avant[2][0] > 0); // des 33 cl prêtes à boire (dont celles de ${Bb.code})
    await capture('52-stock-bouteilles');
    await page.emulateMedia({ colorScheme: 'dark' });
    await capture('52b-stock-bouteilles-sombre');
    await page.emulateMedia({ colorScheme: 'light' });
    // Une 33 cl de ${Bb.code} (prête) bue : une pleine et prête de moins, une vide de plus
    await page.goto(`${BASE}#/brassin/${Bb.code}`);
    await prendreBouteilles({ b33: 1 });
    await attendreToast(/Il reste/);
    await page.goto(`${BASE}#/stock/bouteilles`);
    await page.locator('.e-tableau-bouteilles').waitFor();
    const apres = await lire();
    assert.deepEqual([apres[0][0], apres[1][0], apres[2][0], apres[3][0]], [avant[0][0] + 1, avant[1][0] - 1, avant[2][0] - 1, avant[3][0]]);
    assert.equal(apres[5][0], avant[5][0]); // en tout : la bouteille est toujours là, vide
    // Annulée depuis la fiche : retour au point de départ
    await page.goto(`${BASE}#/brassin/${Bb.code}`);
    await page.locator('[data-action="annuler-mouvement"]').first().click();
    await attendreToast(/remise en stock/);
    await attendreQuantite('Bouteilles vides 33 cl', '31');
    assert.deepEqual(await lire(), avant);
  });

  await etape('Vérifier une recette avant brassage : manques ajoutés aux courses', async () => {
    await page.goto(`${BASE}#/stock/ingredients`);
    const [selecteur] = await Promise.all([page.waitForEvent('filechooser'), page.click('[data-action="verifier-recette"]')]);
    await selecteur.setFiles(RECETTE);
    await attendreTexte('#feuille', 'Il manque 4 ingrédients');
    await attendreTexte('#feuille .statut-ok', 'Pilsner');
    await attendreTexte('#feuille .statut-insuffisant', 'Sabro · 100 gen stock : 60 g, il manque 40 g');
    await attendreTexte('#feuille .statut-absent', 'flocons de maïs');
    await page.waitForTimeout(400);
    await capture('28-verification-recette');
    await page.click('#feuille [data-action="ajouter-manques"]');
    await attendreToast(/4 achats ajoutés/);
    await attendreTexte('#pastille-stock', '5'); // 4 manques + la levure périmée
  });

  await etape('Courses : achat coché → stock mis à jour ; liste partagée', async () => {
    await page.goto(`${BASE}#/stock/courses`);
    await attendreNombre(page, '#vue .e-liste > li', 5);
    await capture('29-courses');
    await page.click('.e-course:has-text("Sabro") [data-action="acheter"]');
    await attendreToast(/Sabro\s:\s100\sg en stock/);
    await attendreNombre(page, '#vue .e-liste > li', 4);
    // Cloche coupée : Voss Kveik reste dans la liste (en dernier) mais sort de la pastille de l'onglet Stock
    await attendreTexte('#pastille-stock', '4');
    await page.click('li:has-text("Voss Kveik") [data-action="basculer-pastille"]');
    await attendreToast(/Voss Kveik ne compte plus dans la pastille du Stock/);
    await attendreTexte('#pastille-stock', '3');
    await attendreNombre(page, '#vue .e-liste > li', 4);
    assert.equal(await page.getAttribute('li:has-text("Voss Kveik") .e-cloche', 'aria-pressed'), 'false');
    assert.match(await page.locator('#vue .e-liste > li').last().textContent(), /Voss Kveik/);
    await capture('29b-courses-cloche');
    await page.goto(`${BASE}#/stock`);
    await attendreTexte('.e-lien-courses', '4 achats à prévoir, dont 1 sans pastille');
    await attendreTexte('.e-lien-courses .e-compte', '3');
    await page.goto(`${BASE}#/stock/courses`);
    await page.click('li:has-text("Voss Kveik") [data-action="basculer-pastille"]');
    await attendreToast(/Voss Kveik compte de nouveau/);
    await attendreTexte('#pastille-stock', '4');
    await contexte.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: `http://localhost:${PORT}` });
    await page.click('[data-action="partager-courses"]');
    await attendreToast(/Liste copiée/);
    const texteCopie = await page.evaluate(() => navigator.clipboard.readText());
    assert.match(texteCopie, /^Courses — Brasserie Ensen\r?\n/); // Windows ajoute des \r dans le presse-papiers
    assert.match(texteCopie, /• flocons de maïs : 1,1\skg/);
    assert.match(texteCopie, /• Voss Kveik : périmé/);
    await attendreQuantite('Sabro', '100 g');
  });

  const F = { code: `IPA-${aamm(AUJ)}-${Number(D.code.split('-')[2]) + 1}` };
  await etape(`Brassage de ${F.code} : manques signalés, ingrédients déduits après confirmation`, async () => {
    await page.goto(`${BASE}#/nouveau`);
    await choisirFichierRecette(RECETTE);
    await attendreTexte('.recette-jointe', 'Stock : il manque flocons de maïs, Carapils, coques de riz');
    await page.click('button[form="form-brassin"]');
    await page.waitForURL(new RegExp(`#/brassin/${F.code}$`));
    await page.locator('#feuille[open] form[data-form="deduction"]').waitFor();
    assert.equal(await page.inputValue('#feuille input[name="quantite0"]'), '3,6'); // Pilsner, en kg
    await page.waitForTimeout(400);
    await capture('30-deduction');
    await page.click('#feuille button[type="submit"]');
    await attendreToast(/5 ingrédients déduits du stock/);
    await attendreTexte('.stock-recette', 'Ingrédients déduits du stock');
    await attendreQuantite('Pilsner', '1,4 kg');
    assert.equal(await quantiteArticle('Sabro'), '0 g');
    assert.equal(await quantiteArticle('Magnum'), '37 g');
    assert.equal(await quantiteArticle('Carapils'), '0 kg'); // 0,3 kg disponibles sur 0,5
    assert.equal(await quantiteArticle('Voss Kveik'), '1 sachet');
  });

  await etape('Remettre les ingrédients en stock, puis les déduire à nouveau', async () => {
    await page.goto(`${BASE}#/brassin/${F.code}`);
    await page.click('[data-action="remettre-ingredients"]');
    await attendreToast(/remis en stock/);
    await attendreQuantite('Pilsner', '5 kg');
    await page.goto(`${BASE}#/brassin/${F.code}`);
    await page.click('[data-action="deduire-ingredients"]');
    await page.click('#feuille button[type="submit"]');
    await attendreToast(/déduits du stock/);
    await attendreQuantite('Pilsner', '1,4 kg');
  });

  await etape('Corriger la déduction : quantité réelle, houblon ajouté hors recette, « Annuler », puis retour', async () => {
    const corriger = async () => {
      await page.goto(`${BASE}#/brassin/${F.code}`);
      await page.click('.stock-recette [data-action="deduire-ingredients"]');
      await attendreTexte('#feuille h2', 'Corriger la déduction');
    };
    const horsRecette = '#feuille [data-hors-recette] .ligne-deduction';
    // 1. Pilsner pesé à 4 kg, et 10 g de Magnum en plus de la recette (houblonnage ajouté).
    await corriger();
    assert.equal(await page.inputValue('#feuille input[name="quantite0"]'), '3,6'); // ce qui avait été retiré
    await page.fill('#feuille input[name="quantite0"]', '4');
    await page.click('[data-action="ajouter-ligne-deduction"]');
    const ajout = page.locator(horsRecette).last();
    const magnum = await ajout.locator('option', { hasText: /^Magnum/ }).getAttribute('value');
    await ajout.locator('select').selectOption(magnum);
    assert.equal(await ajout.locator('[data-unite]').textContent(), 'g');
    await ajout.locator('input').fill('10');
    await page.waitForTimeout(300);
    await capture('31-deduction-corrigee');
    await page.click('#feuille button[type="submit"]');
    await attendreToast(/Déduction corrigée/);
    await attendreTexte('.ingredients-deduits', 'Magnum');
    await attendreQuantite('Pilsner', '1 kg');
    await attendreQuantite('Magnum', '27 g');
    // 2. Nouvelle correction, annulée depuis le message : retour à la correction 1.
    await corriger();
    await attendreNombre(page, horsRecette, 1);
    assert.equal(await page.inputValue(`${horsRecette} input`), '10');
    await page.fill('#feuille input[name="quantite0"]', '4,5');
    await page.click('#feuille button[type="submit"]');
    await attendreToast(/Déduction corrigée/);
    await page.click('#toast button');
    await attendreQuantite('Pilsner', '1 kg');
    // 3. Retour aux quantités de la recette : ligne hors recette retirée, stock d'avant l'étape.
    await corriger();
    await page.fill('#feuille input[name="quantite0"]', '3,6');
    await page.click(`${horsRecette} [data-action="retirer-ligne-deduction"]`);
    await attendreNombre(page, horsRecette, 0);
    await page.click('#feuille button[type="submit"]');
    await attendreToast(/Déduction corrigée/);
    await attendreQuantite('Pilsner', '1,4 kg');
    await attendreQuantite('Magnum', '37 g');
  });

  await etape(`Embouteillage de ${F.code} : bouteilles vides et capsules déduites, puis annulé`, async () => {
    await page.goto(`${BASE}#/brassin/${F.code}`);
    await page.click('#barre-actions [data-action="embouteiller"]');
    await page.fill('#feuille input[name="b33"]', '20');
    // Sucre : le total de l'embouteillage, et ce qu'il restera au stock
    await attendreTexte('#feuille .resultat-sucre', 'Stock « Sucre blanc » : 200 g, il en restera');
    const sucre = Number((await texte('#feuille .resultat-sucre')).match(/soit (\d+)\sg pour 20 bouteilles/)[1]);
    assert.ok(sucre > 20 && sucre < 100, `${sucre} g de sucre pour 20 × 33 cl`);
    await page.click('#feuille button[type="submit"]');
    await attendreToast(new RegExp(`Bouteilles vides et capsules déduites du stock\\. ${sucre}\\sg de sucre retirés du stock`));
    await page.click('#toast button'); // Annuler
    await attendreTexte('.e-etat', 'En fermentation');
    await attendreQuantite('Bouteilles vides 33 cl', '31');
    assert.equal(await quantiteArticle('Capsules'), '100');
    await attendreQuantite('Sucre blanc', '200 g');
    await page.goto(`${BASE}#/brassin/${F.code}`);
    await page.click('#barre-actions [data-action="embouteiller"]');
    await page.fill('#feuille input[name="b33"]', '20');
    await page.click('#feuille button[type="submit"]');
    await attendreToast(/embouteillée/);
    await attendreQuantite('Bouteilles vides 33 cl', '11');
    assert.equal(await quantiteArticle('Capsules'), '80');
    await attendreQuantite('Sucre blanc', `${200 - sucre} g`);
    await page.evaluate(() => document.fonts.ready);
    await capture('31-stock-apres');
    await page.emulateMedia({ colorScheme: 'dark' });
    await capture('32-stock-sombre');
    await page.emulateMedia({ colorScheme: 'light' });
  });

  const TABLEAU_STOCK = [
    'Catégorie\tIngrédient\tQuantité\tUnité\tPéremption\tRemarques',
    'Levure\tSafAle US-05\t3\tsachets\t05/2027\tSachets de 11,5 g',
    'Levure\tVoss Kveik Ale Yeast\t1\tsachets\t08/2028\tSachet de 11 g',
    'Houblon\tMagnum\t90\tg\t\tPesé',
    'Houblon\tSaaz\t150\tg\t\tEnviron',
    'Houblon\tCitra\t500\tg\t\tEnviron',
    'Houblon\tMosaic\t250\tg\t\t',
    'Malt\tPilsner\t6\tkg\t\tEnviron',
    'Malt\tCarapils\t1,5\tkg\t\t',
    'Céréales\tFlocons de blé\t2,5\tkg\t\t',
    'Céréales\tFlocons de maïs\t4,0\tkg\t\t',
    'Auxiliaire\tCoques de riz\t200\tg\t\tEnviron',
    'Auxiliaire\tIrish Moss\t60\tg\t\t',
    'Épice\tGraines de coriandre\t50\tg\t\t',
  ].join('\n');

  const ouvrirImportStock = async () => {
    await page.goto(`${BASE}#/stock/ingredients`);
    await page.click('[data-action="importer-stock"]');
    await page.locator('#feuille[open] form[data-form="import-stock"]').waitFor();
  };

  await etape(`Modifier ${F.code} : ingrédients de la recette changés à la main (Sabro → Citra, Nectaron en dry hop)`, async () => {
    await page.goto(`${BASE}#/brassin/${F.code}/modifier`);
    await page.click('#recette-formulaire [data-action="modifier-ingredients"]');
    await page.locator('#feuille form[data-form="ingredients"]').waitFor();
    const houblons = '#feuille [data-ingredients="houblons"] .ligne-ingredient';
    const sabro = page.locator(houblons).filter({ has: page.locator('input[name="nom"][value="Sabro"]') });
    await sabro.locator('input[name="nom"]').fill('Citra');
    await page.click('#feuille [data-action="ajouter-ingredient"][data-sorte="houblons"]');
    const nectaron = page.locator(houblons).last();
    await nectaron.locator('input[name="nom"]').fill('Nectaron');
    await nectaron.locator('input[name="quantite"]').fill('30');
    await nectaron.locator('select[name="usage"]').selectOption('Dry Hop');
    assert.equal(await nectaron.locator('[data-unite-duree]').textContent(), 'jours');
    await nectaron.locator('input[name="duree"]').fill('3');
    // Ligne au nom vide : refusée, avec un message
    await page.click('#feuille [data-action="ajouter-ingredient"][data-sorte="malts"]');
    await page.locator('#feuille [data-ingredients="malts"] .ligne-ingredient').last().locator('input[name="quantite"]').fill('1');
    await page.click('#feuille button[type="submit"]');
    await attendreTexte('#feuille [data-erreur]', 'Malts : indiquer le nom de la ligne');
    await page.locator('#feuille [data-ingredients="malts"] .ligne-ingredient').last().locator('[data-action="retirer-ingredient"]').click();
    await page.waitForTimeout(300);
    await capture('42-ingredients');
    await page.click('#feuille button[type="submit"]');
    await attendreToast(/Ingrédients modifiés/);
    await attendreTexte('.recette-jointe', 'Citra, Nectaron');
    await page.click('button[form="form-brassin"]');
    await page.waitForURL(new RegExp(`#/brassin/${F.code}$`));
    // Recette modifiée : la fiche propose de mettre le stock à jour d'après la nouvelle recette
    await attendreTexte('#feuille[open] h2', 'Mettre le stock à jour ?');
    const titres = await page.locator('#feuille .ligne-deduction[data-besoin] .libelle').allInnerTexts();
    assert.ok(titres.some((t) => t.startsWith('Citra')) && !titres.some((t) => t.startsWith('Sabro')), titres.join(' | '));
    await capture('43-stock-apres-recette');
    await page.click('#feuille button[type="submit"]');
    await attendreToast(/Déduction corrigée/);
    await attendreTexte('.bloc-recette', 'Nectaron');
    await attendreTexte('.bloc-recette', 'Ingrédients modifiés à la main le');
    // Listes de la recette (pas celle des ingrédients déjà déduits du stock, où le Sabro reste)
    const recette = (await page.locator('.bloc-recette .ingredients:not(.ingredients-deduits)').allInnerTexts()).join(' ');
    assert.match(recette.replace(/\s+/g, ' '), /Dry hop 3 jours/);
    assert.doesNotMatch(recette, /Sabro/);
    // Le Sabro, enlevé de la recette, est rendu au stock ; le Pilsner ne bouge pas
    await attendreQuantite('Pilsner', '1,4 kg');
    assert.notEqual(await quantiteArticle('Sabro'), '0 g');
  });

  await etape('Import d’un tableau collé depuis Excel : aperçu, import, annulation', async () => {
    await ouvrirImportStock();
    assert.ok(await page.isDisabled('#feuille button[type="submit"]'));
    await page.fill('#feuille textarea[name="tableau"]', TABLEAU_STOCK);
    await attendreTexte('#feuille .apercu-import', '10 articles à ajouter, 3 articles à mettre à jour.');
    await attendreTexte('#feuille .apercu-import', 'Pilsner · 6 kgMalts · remplace 1,4 kg · Environ');
    await attendreTexte('#feuille .apercu-import', 'SafAle US-05 · 3 sachetsLevures · nouvel article · avant le');
    assert.equal(await page.textContent('#feuille button[type="submit"]'), 'Importer 13 articles');
    await page.waitForTimeout(400);
    await capture('33-import-apercu');
    await page.click('#feuille button[type="submit"]');
    await attendreToast(/Stock importé\s:\s10 ajoutés, 3 mis à jour/);
    await attendreQuantite('Pilsner', '6 kg');
    assert.equal(await quantiteArticle('Flocons de maïs'), '4 kg');
    assert.match(await page.locator('.e-article:has-text("SafAle US-05")').textContent(), /Sachets de 11,5 g/);
    await page.click('#toast button'); // Annuler
    await attendreQuantite('Pilsner', '1,4 kg');
    assert.equal(await page.locator('.e-article:has-text("Flocons de maïs")').count(), 0);
    await ouvrirImportStock();
    await page.fill('#feuille textarea[name="tableau"]', TABLEAU_STOCK);
    await page.click('#feuille button[type="submit"]');
    await attendreToast(/Stock importé/);
    await attendreQuantite('Pilsner', '6 kg');
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(6500); // le message disparaît
    await capture('34-stock-importe');
  });

  await etape('Import d’un fichier CSV (Excel Windows, points-virgules, accents en Windows-1252)', async () => {
    await ouvrirImportStock();
    const csv = 'Catégorie;Ingrédient;Quantité;Unité\r\nHoublon;Saaz;250;g\r\nÉpice;Graines de coriandre;100;g\r\n';
    const [selecteur] = await Promise.all([page.waitForEvent('filechooser'), page.click('#feuille [data-action="fichier-stock"]')]);
    await selecteur.setFiles({ name: 'stock.csv', mimeType: 'text/csv', buffer: Buffer.from(csv, 'latin1') });
    await attendreTexte('#feuille .apercu-import', '2 articles à mettre à jour.');
    await attendreTexte('#feuille .apercu-import', 'Graines de coriandre · 100 gAutres ingrédients · remplace 50 g');
    await page.click('#feuille button[type="submit"]');
    await attendreToast(/Stock importé\s:\s2 mis à jour/);
    await attendreQuantite('Saaz', '250 g');
  });

  await etape('Modèle de tableau : téléchargé avec le stock actuel, réimporté sans changement', async () => {
    await ouvrirImportStock();
    await attendreTexte('#feuille .colonnes-import', 'Péremption : 09/2027 ou 15/03/2027');
    const [telechargement] = await Promise.all([page.waitForEvent('download'), page.click('#feuille [data-action="modele-stock"]')]);
    assert.equal(telechargement.suggestedFilename(), 'modele-stock-ensen.csv');
    const octets = await readFile(await telechargement.path());
    assert.deepEqual([...octets.subarray(0, 3)], [0xef, 0xbb, 0xbf]); // UTF-8 marqué, pour qu'Excel lise les accents
    const csv = octets.subarray(3).toString('utf8');
    const lignes = csv.split('\r\n').filter(Boolean);
    assert.equal(lignes[0], 'Catégorie;Ingrédient;Quantité;Unité;Péremption;Remarques;Seuil');
    assert.ok(lignes.includes('Houblons;Saaz;250;g;;Environ;'), 'Saaz dans le modèle');
    assert.ok(lignes.includes('Levures;SafAle US-05;3;sachet;31/05/2027;Sachets de 11,5 g;'), 'SafAle dans le modèle');
    await attendreToast(new RegExp(`Modèle prêt, avec ${lignes.length - 1} articles du stock`));
    // Réimporté tel quel : uniquement des mises à jour, sans remarque
    await page.fill('#feuille textarea[name="tableau"]', csv);
    await attendreTexte('#feuille .apercu-import', `${lignes.length - 1} articles à mettre à jour.`);
    assert.equal(await page.locator('#feuille .apercu-import .statut-a-verifier').count(), 0);
    await page.locator('#feuille .colonnes-import').evaluate((e) => e.scrollIntoView({ block: 'start' }));
    await page.waitForTimeout(300);
    await capture('35b-import-colonnes-modele');
    await page.click('#feuille [data-action="fermer-feuille"]');
  });

  await etape('Recette vérifiée avec le stock importé (noms français)', async () => {
    await page.goto(`${BASE}#/stock/ingredients`);
    const [selecteur] = await Promise.all([page.waitForEvent('filechooser'), page.click('[data-action="verifier-recette"]')]);
    await selecteur.setFiles(RECETTE);
    await attendreTexte('#feuille .statut-ok', 'flocons de maïs');
    await attendreTexte('#feuille .statut-insuffisant', 'coques de riz · 0,25 kgen stock : 200 g, il manque 50 g');
    await page.click('#feuille [data-action="fermer-feuille"]');
  });

  const section = (nom) => page.locator('#vue section.e-categorie', { has: page.locator('h2', { hasText: nom }) });

  await etape('Catégorie ajoutée depuis un article, renommée, remplie par un import, supprimée puis rétablie', async () => {
    await page.goto(`${BASE}#/stock/ingredients`);
    await page.click('[data-action="ajouter-article"]');
    await page.locator('#feuille form[data-form="article"]').waitFor();
    assert.ok(await page.isHidden('#feuille [data-champ-categorie]'));
    await page.selectOption('#feuille select[name="categorie"]', '+nouvelle');
    assert.ok(await page.isVisible('#feuille [data-champ-categorie]'));
    await page.fill('#feuille input[name="nom"]', 'Anis étoilé');
    await page.fill('#feuille input[name="quantite"]', '30');
    await page.click('#feuille button[type="submit"]');
    await attendreTexte('#feuille [data-erreur]', 'Indiquer le nom de la nouvelle catégorie.');
    await page.fill('#feuille input[name="nouvelleCategorie"]', 'Épices');
    await page.click('#feuille button[type="submit"]');
    await attendreToast(/Anis étoilé ajouté au stock/);
    assert.match(await section('Épices').textContent(), /Anis étoilé/);
    // Renommée
    await section('Épices').locator('[data-action="modifier-categorie"]').click();
    await page.fill('#feuille input[name="nom"]', 'Épices et aromates');
    await page.click('#feuille button[type="submit"]');
    await attendreToast(/Catégorie\s«\sÉpices et aromates\s»\senregistrée/);
    // Ajoutée vide, puis un doublon refusé
    await page.click('[data-action="ajouter-categorie"]');
    await page.fill('#feuille input[name="nom"]', 'Céréales');
    await page.selectOption('#feuille select[name="unite"]', 'kg');
    await page.click('#feuille button[type="submit"]');
    await attendreToast(/Catégorie\s«\sCéréales\s»\sajoutée/);
    assert.match(await section('Céréales').textContent(), /Aucun article/);
    await page.click('[data-action="ajouter-categorie"]');
    await page.fill('#feuille input[name="nom"]', 'cereale');
    await page.click('#feuille button[type="submit"]');
    await attendreTexte('#feuille [data-erreur]', 'existe déjà');
    await page.click('#feuille [data-action="fermer-feuille"]');
    // Un import range les lignes « Céréales » dans la catégorie du même nom
    await ouvrirImportStock();
    await page.fill('#feuille textarea[name="tableau"]', 'Céréales\tFlocons de blé\t3\tkg\nCéréales\tFlocons d’avoine\t1\tkg');
    await attendreTexte('#feuille .apercu-import', 'Flocons de blé · 3 kgCéréales · remplace 2,5 kg');
    await page.click('#feuille button[type="submit"]');
    await attendreToast(/1 ajouté, 1 mis à jour/);
    assert.match(await section('Céréales').textContent(), /Flocons d’avoine.*Flocons de blé/s);
    await page.waitForTimeout(6500);
    await section('Épices et aromates').evaluate((s) => s.scrollIntoView({ block: 'start' }));
    await capture('35-categories');
    // Supprimée : ses articles passent dans « Autres ingrédients », puis Annuler
    await section('Épices et aromates').locator('[data-action="modifier-categorie"]').click();
    await attendreTexte('#feuille', 'Son article passera dans « Autres ingrédients ».');
    await page.click('#feuille [data-action="supprimer-categorie"]');
    await attendreToast(/supprimée/);
    assert.match(await section('Autres ingrédients').textContent(), /Anis étoilé/);
    await page.click('#toast button'); // Annuler
    await page.waitForFunction(() => [...document.querySelectorAll('#vue .e-categorie h2')].some((h) => h.textContent.includes('Épices et aromates')));
    assert.match(await section('Épices et aromates').textContent(), /Anis étoilé/);
    // Rangée dans l'onglet Bouteilles : l'appli y passe ; puis ramenée dans Ingrédients
    const ranger = async (onglet, texte) => {
      await section('Épices et aromates').locator('[data-action="modifier-categorie"]').click();
      await page.locator('#feuille form[data-form="categorie"]').waitFor();
      await page.click(`#feuille .segments label:has(input[value="${onglet}"])`);
      await page.click('#feuille button[type="submit"]');
      await page.waitForURL(new RegExp(`#/stock/${onglet}$`));
      await page.locator('.e-segment[aria-current="page"]', { hasText: texte }).waitFor();
      assert.match(await section('Épices et aromates').textContent(), /Anis étoilé/);
    };
    assert.equal(await page.locator('#feuille').evaluate((d) => d.open), false);
    await ranger('bouteilles', 'Bouteilles');
    await ranger('ingredients', 'Ingrédients');
  });

  await etape('Feuille ouverte : la page derrière reste figée, puis retrouve sa position', async () => {
    await page.goto(`${BASE}#/stock/ingredients`);
    await page.evaluate(() => window.scrollTo(0, 400));
    await page.waitForFunction(() => window.scrollY === 400);
    await page.evaluate(() => document.querySelector('[data-action="ajouter-article"]').click()); // sans faire défiler jusqu'au bouton
    await page.locator('#feuille[open] form[data-form="article"]').waitFor();
    assert.deepEqual(await page.evaluate(() => [document.body.style.position, document.body.style.top]), ['fixed', '-400px']);
    const zone = await page.locator('#feuille').boundingBox();
    await page.mouse.move(zone.x + zone.width / 2, zone.y + zone.height / 2);
    for (let i = 0; i < 6; i++) await page.mouse.wheel(0, 800); // au-delà du bout de la feuille
    await page.waitForTimeout(300);
    assert.equal(await page.evaluate(() => document.body.style.top), '-400px');
    await page.click('#feuille [data-action="fermer-feuille"]');
    await page.waitForFunction(() => !document.getElementById('feuille').open && document.body.style.position === '');
    assert.equal(await page.evaluate(() => window.scrollY), 400);
    // Une feuille validée qui réaffiche la page : position gardée (même page)
    await ligneArticle('Pilsner').click();
    await page.fill('#feuille input[name="quantite"]', '7');
    await page.click('#feuille button[type="submit"]');
    await attendreToast(/Pilsner/);
    assert.equal(await page.evaluate(() => document.body.style.position), '');
  });

  /* ---------- Étape 5 : suivi RAPT Pill, avec un relais simulé ---------- */

  const G = { nom: 'Stout du Naouri', brassage: decaler(-5) };
  G.code = `STO-${aamm(G.brassage)}-1`;
  const debutG = new Date(`${G.brassage}T00:00:00`).getTime();
  // La courbe part de 5,4 jours avant maintenant (densité plate avant), pas de minuit : le test donne
  // le même résultat à toute heure (parti de minuit, la FG était déjà stable sur 3 jours après 21 h 30).
  const origineG = Date.now() - 5.4 * 86400e3;
  const mesuresG = []; // toutes les 30 min depuis le brassage, densité en points comme chez RAPT
  for (let t = debutG + 2 * 3600e3; t <= Date.now() - 20 * 60e3; t += 30 * 60e3) {
    const jours = Math.max(0, (t - origineG) / 86400e3);
    mesuresG.push({ date: new Date(t).toISOString(), densite: 1010 + 42 * Math.exp(-jours / 0.8), temperature: 19.6 + 0.3 * Math.sin(jours * 6), batterie: 93 });
  }
  // Pill verte posée sur la table : elle envoie, mais sa densité est impossible (1,289)
  const H = { nom: 'Saison du Baou', brassage: AUJ };
  H.code = `SAI-${aamm(H.brassage)}-1`;
  const mesuresVerte = [{ date: new Date(Math.max(Date.now() - 12 * 60e3, Date.parse(`${AUJ}T00:00:30`))).toISOString(), densite: 1289.2, temperature: 23, batterie: 95 }];
  const PILLS = [
    { id: '11111111-2222-3333-4444-555555555555', nom: 'Pill bleue', densite: 1010.1, temperature: 19.6, batterie: 93, derniereMesure: mesuresG.at(-1).date },
    { id: '66666666-2222-3333-4444-555555555555', nom: 'Pill verte', densite: 999.8, temperature: 18.2, batterie: 60, derniereMesure: decaler(-20) },
  ];
  const appelsRelais = []; // lectures des mesures (les copies de sauvegarde sont comptées à part)
  const copiesRelais = new Map(); // semaine → { texte, infos }, comme le relais Cloudflare
  const lundiUtc = (d) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - ((d.getUTCDay() + 6) % 7))).toISOString().slice(0, 10);
  await contexte.route('https://relais.test/**', async (route) => {
    const requete = route.request();
    const entetes = {
      'Access-Control-Allow-Origin': `http://localhost:${PORT}`,
      'Access-Control-Allow-Headers': 'X-Cle, Content-Type',
      'Access-Control-Allow-Methods': 'GET, PUT',
      'Content-Type': 'application/json',
    };
    if (requete.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: entetes });
    const url = new URL(requete.url());
    const repondre = (status, corps) => route.fulfill({ status, headers: entetes, body: typeof corps === 'string' ? corps : JSON.stringify(corps) });
    if (requete.headers()['x-cle'] !== 'secret-ensen') return repondre(401, { erreur: 'Clé d’accès du relais incorrecte.' });
    if (url.pathname === '/sauvegarde' && requete.method() === 'PUT') {
      const texteCopie = requete.postData();
      const { donnees } = JSON.parse(texteCopie);
      const semaine = lundiUtc(new Date());
      const infos = { le: new Date().toISOString(), brassins: donnees.brassins.length, articles: donnees.inventaire.articles.length, octets: texteCopie.length };
      copiesRelais.set(semaine, { texte: texteCopie, infos });
      return repondre(200, { enregistre: true, semaine, ...infos });
    }
    if (url.pathname === '/sauvegardes') return repondre(200, [...copiesRelais].map(([semaine, c]) => ({ semaine, ...c.infos })));
    if (url.pathname === '/sauvegarde') {
      const copie = copiesRelais.get(url.searchParams.get('semaine'));
      return copie ? repondre(200, copie.texte) : repondre(404, { erreur: 'Aucune copie pour cette semaine.' });
    }
    appelsRelais.push(url.pathname + url.search);
    if (url.pathname === '/pills') return repondre(200, PILLS);
    if (url.pathname === '/releves') {
      const [t0, t1] = ['debut', 'fin'].map((k) => Date.parse(url.searchParams.get(k)));
      const source = { [PILLS[0].id]: mesuresG, [PILLS[1].id]: mesuresVerte }[url.searchParams.get('pill')] ?? [];
      const liste = source.filter((m) => Date.parse(m.date) >= t0 && Date.parse(m.date) <= t1);
      return repondre(200, liste);
    }
    return repondre(404, { erreur: 'Adresse inconnue.' });
  });

  await etape('Réglages : relais RAPT (adresse contrôlée, mauvaise clé, puis connexion réussie)', async () => {
    await page.goto(`${BASE}#/reglages`);
    const reglage = async (cle, valeur) => {
      await page.fill(`input[data-reglage="${cle}"]`, valeur);
      await page.dispatchEvent(`input[data-reglage="${cle}"]`, 'change');
    };
    // RAPT Pill décochée au premier lancement : ni relais, ni notifications, ni suivi proposé sur la fiche
    assert.equal(await page.isChecked('input[data-reglage="raptActive"]'), false);
    assert.equal(await page.locator('#rapt-options').isVisible(), false);
    assert.equal(await page.locator('#bloc-notifications').isVisible(), false);
    await page.goto(`${BASE}#/brassin/${D.code}`); // en fermentation
    await page.locator('.bloc-dry-hop').waitFor();
    assert.equal(await page.locator('.bloc-suivi').count(), 0);
    await page.goto(`${BASE}#/reglages`);
    await page.check('input[data-reglage="raptActive"]');
    await attendreToast(/Réglage enregistré/);
    assert.equal(await page.locator('#rapt-options').isVisible(), true);
    assert.equal(await page.locator('#bloc-notifications').isVisible(), true);
    // Lien vers le mode d'emploi du relais (section 7 du README sur GitHub), ouvert dans un nouvel onglet
    assert.equal(await page.locator('#guide-relais').isVisible(), true);
    assert.equal(await page.getAttribute('#guide-relais', 'href'), 'https://github.com/foxtrom/cave-a-bieres#7-relais-rapt-pill-cloudflare-gratuit-une-seule-fois');
    assert.equal(await page.getAttribute('#guide-relais', 'target'), '_blank');
    await reglage('raptRelais', 'relais.test');
    await attendreToast(/Adresse du relais invalide/);
    assert.equal(await page.inputValue('input[data-reglage="raptRelais"]'), '');
    await reglage('raptRelais', 'https://relais.test');
    await reglage('raptCle', 'mauvaise');
    await page.click('[data-action="tester-rapt"]');
    await attendreTexte('#rapt-etat', 'Clé d’accès du relais incorrecte.');
    // Le navigateur signale la réponse 401 dans la console : erreur attendue ici
    await page.waitForTimeout(300);
    for (let i = erreursPage.length - 1; i >= 0; i--) if (/status of 401/.test(erreursPage[i])) erreursPage.splice(i, 1);
    await reglage('raptCle', 'secret-ensen');
    await page.click('[data-action="tester-rapt"]');
    await attendreTexte('#rapt-etat', 'Connexion réussie. Pills connues du relais : Pill bleue, Pill verte.');
    // Relais réglé : le bouton des copies apparaît sans réafficher la page
    assert.equal(await page.locator('#btn-copies-relais').isVisible(), true);
  });

  await etape(`Création ${G.code} (en fermentation depuis 5 jours)`, async () => {
    await creerBrassin({ style: 'STO', nom: G.nom, brassage: G.brassage, codeAttendu: G.code });
  });

  await etape('Suivi RAPT Pill : choix de la Pill, mesures, densité stable, courbe', async () => {
    await page.goto(`${BASE}#/brassin/${G.code}`);
    await page.click('.bloc-suivi [data-action="suivre-pill"]');
    await page.locator('#feuille form[data-form="pill"]').waitFor();
    assert.equal(await page.locator('#feuille .choix-pill').count(), 2);
    assert.equal(await page.inputValue('#feuille input[name="debut"]'), G.brassage);
    await page.click('#feuille button[type="submit"]');
    await attendreToast(/Suivi par Pill bleue/);
    await attendreTexte('.bloc-suivi .mesures', 'Densité1,010');
    assert.equal(appelsRelais.filter((a) => a.startsWith('/releves')).length, 1);
    assert.ok(appelsRelais.at(-1).includes(`pill=${PILLS[0].id}`));
    // FG stable après 3 jours (réglage par défaut) : la densité a encore perdu environ 3 points en 3 jours
    // (courbe simulée calée sur l'heure du test : même phrase à toute heure)
    await page
      .waitForFunction(
        () => /La densité ne baisse presque plus \((0,\d point par jour|stable sur 24 h)\) : moins d’un point d’écart depuis \d j( \d+ h)?, sur les 3 jours demandés — encore \d+ h environ/.test(document.querySelector('.bloc-suivi')?.textContent ?? ''),
        null,
        { timeout: 5000 },
      )
      .catch(async () => {
        throw new Error(`Phrase de la fermentation inattendue : « ${await texte('.bloc-suivi .etat-suivi').catch(() => '')} »`);
      });
    assert.equal(await page.locator('.bloc-suivi', { hasText: 'FG stable : moins' }).count(), 0);
    await attendreTexte('.bloc-suivi', 'mesurée par la Pill');
    assert.ok((await page.getAttribute('.bloc-suivi path.ligne-densite', 'd')).startsWith('M'));
    assert.ok((await page.getAttribute('.bloc-suivi path.ligne-temperature', 'd')).startsWith('M'));
    // Toucher le début de la courbe : lecture de la première mesure
    const avant = await texte('.courbe-lecture');
    await page.locator('.bloc-suivi svg').evaluate((s) => s.scrollIntoView({ block: 'center' }));
    const svg = await page.locator('.bloc-suivi svg').boundingBox();
    await page.mouse.click(svg.x + svg.width * 0.14, svg.y + svg.height / 2);
    assert.notEqual(await texte('.courbe-lecture'), avant);
    // Actualiser tout de suite : rien à demander au relais
    await page.click('.bloc-suivi [data-action="actualiser-pill"]');
    await attendreToast(/Mesures déjà à jour/);
    // Fiche rouverte : pas de nouvel appel avant une heure
    await page.goto(`${BASE}#/`);
    await page.goto(`${BASE}#/brassin/${G.code}`);
    await attendreTexte('.bloc-suivi .mesures', 'Densité');
    assert.equal(appelsRelais.filter((a) => a.startsWith('/releves')).length, 1);
    await page.locator('.bloc-suivi').evaluate((s) => s.scrollIntoView({ block: 'start' }));
    await page.evaluate(() => window.scrollBy(0, -70));
    await page.waitForTimeout(300);
    await capture('36-suivi-pill');
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.waitForTimeout(200);
    await capture('37-suivi-pill-sombre');
    await page.emulateMedia({ colorScheme: 'light' });
  });

  await etape('FG stable : nombre de jours réglé dans Réglages, repère sur la fiche et dans la Cave', async () => {
    const regler = async (jours) => {
      await page.goto(`${BASE}#/reglages`);
      await page.fill('[data-reglage="joursStabilite"]', jours);
      await page.locator('[data-reglage="joursStabilite"]').dispatchEvent('change');
      await attendreToast(/Réglage enregistré/);
    };
    const carteG = () => page.locator('.e-carte', { hasText: G.code });
    // 2 jours : la densité varie de moins d'un point sur les 2 derniers jours → repère « FG stable »
    await regler('2');
    await page.goto(`${BASE}#/brassin/${G.code}`);
    await attendreTexte('.bloc-suivi', 'FG stable : moins d’un point d’écart en 2 jours, repérée le');
    await attendreTexte('.e-etat', 'FG stable (1,010) depuis le');
    await page.goto(BASE);
    await carteG().getByText('FG stable').waitFor();
    await capture('44-fg-stable');
    // Retour à 3 jours : le repère est retiré, la carte redit « En fermentation »
    await regler('3');
    await page.goto(BASE);
    await carteG().getByText('En fermentation').waitFor();
    // Valeur hors bornes refusée
    await page.goto(`${BASE}#/reglages`);
    await page.fill('[data-reglage="joursStabilite"]', '0');
    await page.locator('[data-reglage="joursStabilite"]').dispatchEvent('change');
    await attendreToast(/entre 1 et 14/);
    // Les étapes suivantes (degré noté d'après la Pill) supposent la densité stable : 2 jours
    await regler('2');
  });

  await etape('Suivi RAPT Pill : densité initiale corrigée, degré noté sur le brassin, suivi arrêté puis repris', async () => {
    await page.goto(`${BASE}#/brassin/${G.code}`);
    await page.click('.bloc-suivi [data-action="modifier-di"]');
    await page.fill('#feuille input[name="di"]', '1,052');
    await page.click('#feuille button[type="submit"]');
    await attendreTexte('.bloc-suivi .mesures', 'Alcool5,5 %');
    await attendreTexte('.bloc-suivi', '(corrigée)');
    await page.click('.bloc-suivi [data-action="utiliser-degre"]');
    await attendreToast(/Degré du brassin\s:\s5,5\s%/);
    await attendreTexte('.e-caracteristiques', '5,5 %');
    await page.click('.bloc-suivi [data-action="arreter-suivi"]');
    await attendreToast(/Suivi arrêté/);
    assert.equal(await page.locator('.bloc-suivi [data-action="actualiser-pill"]').count(), 0);
    await page.click('#toast button'); // Annuler
    await page.locator('.bloc-suivi [data-action="actualiser-pill"]').waitFor();
  });

  await etape(`Embouteillage à venir de ${G.code} : volume, bouteilles et sucre suffisants ou manquants, courses`, async () => {
    const volume = '.bloc-embouteillage [data-volume-embouteillage]';
    const saisir = async (valeur) => {
      await page.fill(volume, valeur);
      await page.locator(volume).dispatchEvent('change');
    };
    await page.goto(`${BASE}#/brassin/${G.code}`);
    await attendreTexte('.bloc-embouteillage', 'Indiquer le volume de bière dans le fermenteur'); // brassin sans recette
    await saisir('3,3');
    await attendreTexte('.bloc-embouteillage .e-message--ok', 'Assez de bouteilles');
    // Sucre à prévoir pour ces bouteilles, face au stock : assez, pas d'alerte
    await attendreTexte('.bloc-embouteillage .calcul-embouteillage', 'g de sucre (');
    await attendreTexte('.bloc-embouteillage .calcul-embouteillage', 'g en stock)');
    assert.equal(await page.locator('.bloc-embouteillage .e-message--alerte', { hasText: 'sucre' }).count(), 0);
    await attendreTexte('.bloc-embouteillage', 'Volume mesuré, noté sur ce brassin');
    await attendreTexte('.bloc-embouteillage', 'Proposée : les 33 cl du stock d’abord');
    // Répartition choisie : 5 × 33 cl ne suffisent pas pour 3,3 L → alerte, puis compléter, puis revenir
    const champ33 = '.bloc-embouteillage [data-repartition="33"]';
    await page.fill(champ33, '5');
    await page.locator(champ33).dispatchEvent('change');
    await attendreTexte('.bloc-embouteillage', 'Répartition choisie pour ce brassin');
    await attendreTexte('.bloc-embouteillage .calcul-embouteillage', '5 × 0,33 L = 1,65 L');
    await attendreTexte('.bloc-embouteillage .e-message--alerte', 'Pas assez de bouteilles');
    await attendreTexte('.bloc-embouteillage .e-message--alerte', 'Il manque 1,65 L, soit encore 5 bouteilles de 33 cl ou 3 de 66 cl');
    await page.locator('.bloc-embouteillage').evaluate((s) => s.scrollIntoView({ block: 'center' }));
    await capture('46-embouteillage-repartition-choisie');
    await page.click('[data-action="completer-embouteillage"]');
    await attendreTexte('.bloc-embouteillage .calcul-embouteillage', '10 × 0,33 L = 3,3 L');
    assert.equal(await page.inputValue(champ33), '10');
    assert.equal(await page.locator('.bloc-embouteillage .e-message--alerte', { hasText: 'Pas assez' }).count(), 0);
    await page.click('[data-action="repartition-proposee"]');
    await attendreToast(/Répartition proposée/);
    await attendreTexte('.bloc-embouteillage', 'Proposée : les 33 cl du stock d’abord');
    // 200 L : bien plus que le stock de bouteilles vides et de capsules
    await saisir('200');
    await attendreTexte('.bloc-embouteillage .e-message--alerte', 'Pour 200 L');
    await attendreTexte('.bloc-embouteillage .e-message--alerte', 'il manque');
    await attendreTexte('.bloc-embouteillage .e-message--alerte', 'g de sucre dans le stock');
    await page.locator('.bloc-embouteillage').evaluate((s) => s.scrollIntoView({ block: 'center' }));
    await capture('45-embouteillage-a-venir');
    await page.click('[data-action="courses-embouteillage"]');
    await attendreToast(/liste de courses/);
    await page.goto(`${BASE}#/stock/courses`);
    await attendreTexte('#vue', 'Bouteilles vides 33 cl');
    await attendreTexte('#vue', 'Sucre blanc');
    // Volume effacé : celui de la recette (aucune ici)
    await page.goto(`${BASE}#/brassin/${G.code}`);
    await saisir('');
    await attendreTexte('.bloc-embouteillage', 'Indiquer le volume de bière dans le fermenteur');
  });

  await etape(`Dry hop de ${G.code} : houblon retiré du stock, modifié, autre houblon, supprimé puis rétabli`, async () => {
    const grammes = (t) => Number(t.replace(/\s/g, '').replace(',', '.').replace(/g$/, ''));
    await allerArticle('Mosaic');
    const mosaic = grammes(await quantiteArticle('Mosaic'));
    const ouvrir = async (action) => {
      await page.goto(`${BASE}#/brassin/${G.code}`);
      await page.locator(`.bloc-dry-hop [data-action="${action}"]`).first().click();
      await page.locator('#feuille form[data-form="dry-hop"]').waitFor();
    };
    await page.goto(`${BASE}#/brassin/${G.code}`);
    await attendreTexte('.bloc-dry-hop', 'Houblon ajouté dans le fermenteur');
    // Ajout : Mosaic du stock, 100 g, aujourd'hui ; la fenêtre dit ce qu'il en restera
    await ouvrir('ajouter-dry-hop');
    const valeur = await page.locator('#feuille select[name="article"] option', { hasText: /^Mosaic \(/ }).getAttribute('value');
    await page.selectOption('#feuille select[name="article"]', valeur);
    await page.fill('#feuille input[name="g"]', '100');
    await attendreTexte('#feuille [data-stock-dry-hop]', `${mosaic} g en stock, il en restera ${mosaic - 100} g.`);
    await page.fill('#feuille input[name="g"]', '900');
    await attendreTexte('#feuille .stock-dry-hop.manque', `il en manque ${900 - mosaic} g`);
    await page.fill('#feuille input[name="g"]', '100');
    await page.waitForTimeout(300);
    await capture('50-dry-hop-ajout');
    await page.click('#feuille button[type="submit"]');
    await attendreToast(/Dry hop noté : Mosaic, 100\sg\. 100\sg retirés du stock\./);
    await attendreTexte('.bloc-dry-hop', 'Mosaic · 100 g');
    await attendreTexte('.bloc-dry-hop', 'ajouté aujourd’hui');
    await attendreTexte('.lien-etiquettes', 'Mosaic'); // l'étiquette reprend le houblon du dry hop
    await attendreQuantite('Mosaic', `${mosaic - 100} g`);
    // Modifié : 120 g, il y a 2 jours ; les 100 g sont rendus avant de retirer les 120 g
    await ouvrir('modifier-dry-hop');
    await attendreTexte('#feuille [data-stock-dry-hop]', `${mosaic} g en stock, il en restera ${mosaic - 100} g.`);
    await page.fill('#feuille input[name="g"]', '120');
    await page.fill('#feuille input[name="le"]', decaler(-2));
    await page.click('#feuille button[type="submit"]');
    await attendreToast(/Dry hop modifié : Mosaic, 120\sg\./);
    await attendreTexte('.bloc-dry-hop', 'depuis 2 jours');
    await attendreQuantite('Mosaic', `${mosaic - 120} g`);
    // Houblon qui n'est pas dans le stock : nom saisi, rien de retiré
    await ouvrir('ajouter-dry-hop');
    await page.selectOption('#feuille select[name="article"]', '-autre');
    await attendreTexte('#feuille [data-stock-dry-hop]', 'Pas dans le stock');
    await page.fill('#feuille input[name="nom"]', 'Galaxy');
    await page.fill('#feuille input[name="g"]', '50');
    await page.click('#feuille button[type="submit"]');
    await attendreToast(/Dry hop noté : Galaxy, 50\sg\. Pas dans le stock/);
    await attendreNombre(page, '.bloc-dry-hop .ligne-bouton', 2);
    await attendreTexte('.bloc-dry-hop', '170 g de houblon en tout');
    await attendreTexte('.bloc-dry-hop', 'pas dans le stock');
    await page.waitForFunction(() => !document.querySelector('#toast.visible'), null, { timeout: 10000 });
    await page.locator('.bloc-dry-hop').evaluate((s) => s.scrollIntoView({ block: 'center' }));
    await capture('51-dry-hop-fiche');
    // Saisie refusée : date après aujourd'hui
    await ouvrir('ajouter-dry-hop');
    await page.selectOption('#feuille select[name="article"]', valeur);
    await page.fill('#feuille input[name="g"]', '10');
    await page.fill('#feuille input[name="le"]', decaler(1));
    await page.click('#feuille button[type="submit"]');
    await attendreTexte('#feuille [data-erreur]', 'pas après aujourd’hui');
    await page.click('#feuille [data-action="fermer-feuille"]');
    // Supprimé (Mosaic, le plus ancien) : rendu au stock ; puis Annuler
    await ouvrir('modifier-dry-hop');
    await page.click('#feuille [data-action="supprimer-dry-hop"]');
    await attendreToast(/Dry hop supprimé : Mosaic, 120\sg\. 120\sg rendus au stock\./);
    await attendreNombre(page, '.bloc-dry-hop .ligne-bouton', 1);
    await page.click('#toast button'); // Annuler
    await attendreNombre(page, '.bloc-dry-hop .ligne-bouton', 2);
    await attendreQuantite('Mosaic', `${mosaic - 120} g`);
    // Repères sur la courbe de la Pill : il y a 2 jours (Mosaic) et aujourd'hui (Galaxy)
    await page.goto(`${BASE}#/brassin/${G.code}`);
    await attendreNombre(page, '.bloc-suivi .repere-dry-hop', 2);
    await attendreNombre(page, '.bloc-suivi .etiquette-dry-hop', 2);
    assert.match(await page.locator('.bloc-suivi .courbe svg').getAttribute('aria-label'), /avec 2 repères du dry hop/);
    await page.locator('.bloc-suivi .courbe').evaluate((s) => s.scrollIntoView({ block: 'center' }));
    await capture('52-dry-hop-courbe');
  });

  await etape(`Embouteillage de ${G.code} : le suivi devient un résumé`, async () => {
    await page.goto(`${BASE}#/brassin/${G.code}`);
    await page.click('#barre-actions [data-action="embouteiller"]');
    await page.fill('#feuille input[name="b33"]', '10');
    await page.click('#feuille button[type="submit"]');
    await attendreToast(/embouteillée/);
    await attendreTexte('.bloc-suivi', 'Fermentation suivie');
    // Dry hop : sa durée jusqu'à l'embouteillage, plus d'ajout possible
    await attendreTexte('.bloc-dry-hop', '2 jours avant l’embouteillage');
    await attendreTexte('.bloc-dry-hop', 'le jour de l’embouteillage');
    assert.equal(await page.locator('[data-action="ajouter-dry-hop"]').count(), 0);
    assert.equal(await page.locator('.bloc-suivi [data-action="actualiser-pill"]').count(), 0);
    assert.equal(await page.locator('.bloc-suivi [data-action="arreter-suivi"]').count(), 0);
  });

  await etape(`Pill hors du liquide (${H.code}) : mesures reçues mais densité impossible, signalées`, async () => {
    await creerBrassin({ style: 'SAI', nom: H.nom, brassage: H.brassage, codeAttendu: H.code });
    await page.click('.bloc-suivi [data-action="suivre-pill"]');
    await page.locator('#feuille form[data-form="pill"]').waitFor();
    await page.check(`#feuille input[name="pill"][value="${PILLS[1].id}"]`);
    await page.click('#feuille button[type="submit"]');
    await attendreToast(/Suivi par Pill verte/);
    await attendreTexte('.bloc-suivi .alerte', 'Mesures reçues, mais densité impossible (1,289, il y a');
    await attendreTexte('.bloc-suivi .alerte', 'la Pill flotte-t-elle ?');
    assert.equal(await page.locator('.bloc-suivi .mesures').count(), 0);
    await page.locator('.bloc-suivi').evaluate((s) => s.scrollIntoView({ block: 'center' }));
    await capture('39-pill-hors-liquide');
  });

  await etape(`Capsules de couleur : ${H.code} embouteillée en deux couleurs, retrouvée par sa couleur, corrigée`, async () => {
    await page.goto(`${BASE}#/stock`);
    await ajouterArticle({ categorie: 'materiel', nom: 'Capsules - Argent', quantite: '8' });
    await ajouterArticle({ categorie: 'materiel', nom: 'Capsules - Dorée', quantite: '30' });
    await modifierQuantite('Sucre blanc', '10'); // pas assez de sucre pour cet embouteillage
    const lignes = '#feuille .ligne-capsule';
    const choisir = async (ligne, couleur) => {
      const valeur = await ligne.locator('option', { hasText: new RegExp(`^${couleur} \\(`) }).getAttribute('value');
      await ligne.locator('select').selectOption(valeur);
    };
    // Embouteillage : 8 Argent (tout le lot), puis le reste en Dorée
    await page.goto(`${BASE}#/brassin/${H.code}`);
    await page.click('#barre-actions [data-action="embouteiller"]');
    await page.fill('#feuille input[name="b33"]', '20');
    await attendreNombre(page, lignes, 1);
    assert.equal(await page.inputValue(`${lignes} input`), '20'); // une seule couleur : suit les 33 cl
    await choisir(page.locator(lignes).first(), 'Argent');
    await page.fill(`${lignes} input`, '8');
    await page.click('[data-action="ajouter-ligne-capsule"]');
    await attendreNombre(page, lignes, 2);
    assert.equal(await page.locator(lignes).last().locator('input').inputValue(), '12'); // le reste des 33 cl
    await choisir(page.locator(lignes).last(), 'Dorée');
    // Sucre de refermentation : dose par bouteille, recalculée avec le nombre de bouteilles
    await attendreTexte('#feuille .resultat-sucre', 'par bouteille de 33 cl');
    await attendreTexte('#feuille .resultat-sucre', 'pour 20 bouteilles');
    await page.fill('#feuille input[name="co2"]', '9');
    await attendreTexte('#feuille .resultat-sucre', 'CO₂ visé : entre 1 et 4,5 volumes.');
    await page.fill('#feuille input[name="co2"]', '2,8');
    await attendreTexte('#feuille .resultat-sucre .manque-sucre', 'Stock « Sucre blanc » : 10 g, il en manque');
    await page.waitForTimeout(300);
    await capture('40-embouteillage-capsules');
    await page.click('#feuille button[type="submit"]');
    await attendreToast(/embouteillée.*Sucre blanc\s: \d+\sg pour ces bouteilles, \d+\sg de plus que le stock, mis à zéro\./);
    await attendreTexte('.e-capsules-fiche', 'Argent');
    await attendreTexte('.e-capsules-fiche', 'Dorée');
    await attendreTexte('.e-sucre-fiche', 'par 33 cl');
    await attendreTexte('.e-sucre-fiche', 'CO₂ 2,8');
    await attendreQuantite('Capsules - Argent', '0');
    await attendreQuantite('Capsules - Dorée', '18');
    await attendreQuantite('Sucre blanc', '0 g');
    // Dans la Cave : pastilles à côté du code ; « dorée » retrouve le brassin
    await page.goto(BASE);
    const carte = page.locator('.e-carte', { hasText: H.code });
    assert.equal(await carte.locator('.e-capsule').count(), 2);
    await capture('41-cave-capsules');
    await page.fill('#recherche', 'dorée');
    await page.press('#recherche', 'Enter');
    await page.waitForURL(new RegExp(`#/brassin/${H.code}$`));
    // Correction depuis la fiche : une seule couleur, le stock ne change pas
    await page.click('[data-action="modifier-capsules"]');
    await attendreNombre(page, lignes, 2);
    await page.click(`${lignes} [data-action="retirer-ligne-capsule"]`);
    await attendreNombre(page, lignes, 1);
    await page.fill(`${lignes} input`, '20');
    await page.click('#feuille button[type="submit"]');
    await attendreToast(/Capsules enregistrées/);
    await attendreNombre(page, '.e-capsules-fiche .e-capsule', 1);
    await attendreTexte('.e-capsules-fiche', 'Argent');
    await attendreQuantite('Capsules - Dorée', '18');
  });

  await etape('Copie de sauvegarde automatique sur le relais, puis restauration', async () => {
    // À l'ouverture de l'appli, la copie est déposée d'elle-même. (Elle a pu l'être plus tôt,
    // une minute après une modification : les deux cas conviennent.)
    await page.goto(`${BASE}#/reglages`);
    await page.reload();
    await page.waitForFunction(() => /Dernière copie sur le relais : aujourd’hui à \d+ h \d\d\./.test(document.getElementById('copie-etat')?.textContent ?? ''), null, { timeout: 10000 });
    assert.equal(copiesRelais.size, 1, 'une seule copie pour la semaine');
    const [[semaine, { texte: texteCopie }]] = [...copiesRelais];
    const deposee = JSON.parse(texteCopie);
    assert.equal(deposee.application, 'brasserie-ensen');
    const nbBrassins = deposee.donnees.brassins.length;
    assert.ok(nbBrassins >= 4, `${nbBrassins} brassins dans la copie`);
    assert.ok(deposee.donnees.brassins.some((b) => b.code === G.code), `${G.code} dans la copie`);
    assert.equal(deposee.donnees.reglages.raptCle, 'secret-ensen');
    // Ouverture suivante, moins d'une heure après : pas de nouvelle copie
    await page.reload();
    await page.waitForTimeout(4000);
    assert.equal(copiesRelais.get(semaine).texte, texteCopie);
    // Liste des copies, puis restauration
    await page.click('[data-action="copies-relais"]');
    await attendreNombre(page, '#feuille .liste-copies li', 1);
    await attendreTexte('#feuille .liste-copies', `${nbBrassins} brassins`);
    await capture('38-copies-relais');
    await page.click('#feuille [data-action="restaurer-copie"]');
    await attendreTexte('#feuille h2', 'Restaurer cette copie ?');
    await page.click('#feuille [data-reponse="oui"]');
    await attendreToast(new RegExp(`Copie restaurée : ${nbBrassins} brassins`));
    await page.goto(`${BASE}#/brassin/${G.code}`);
    await attendreTexte('#vue', G.nom);
  });

  await etape('Statistiques : copie locale (localhost) jamais comptée, rien n’est chargé ni proposé', async () => {
    await page.goto(`${BASE}#/reglages`);
    await attendreTexte('#vue', 'À propos');
    assert.equal(await page.locator('input[data-reglage="statistiques"]').count(), 0);
    assert.equal(await page.locator('script[src*="cloudflareinsights"]').count(), 0);
    assert.equal(await page.evaluate(() => localStorage.getItem('ensen-appareil')), null, 'aucun identifiant d’appareil tiré');
    assert.equal(await page.locator('#numero-appareil').count(), 0, 'pas de numéro d’appareil dans À propos');
  });

  await etape('Statistiques : script Cloudflare à chaque ouverture, appareil signalé une fois par jour, sans case dans les Réglages', async () => {
    // Navigateur à part, sans service worker : le module est servi avec un jeton et un compteur d'essai (à la place
    // des vrais) et comme si l'appli était en ligne ; le script de Cloudflare est remplacé par un script vide et le
    // compteur d'appareils par une réponse simulée (rien ne part).
    const JETON = '0123456789abcdef0123456789abcdef';
    const SCRIPT = 'https://static.cloudflareinsights.com/beacon.min.js';
    const COMPTEUR = 'https://compteur.essai.test';
    const source = await readFile(join(copie, 'js', 'statistiques.js'), 'utf8');
    const essai = source
      .replace(/export const JETON_STATISTIQUES = '[^']*';/, `export const JETON_STATISTIQUES = '${JETON}';`)
      .replace(/export const ADRESSE_COMPTEUR = '[^']*';/, `export const ADRESSE_COMPTEUR = '${COMPTEUR}';`)
      .replace("adresse?.protocol === 'https:' && !HOTE_LOCAL.test(adresse.hostname ?? '')", 'true');
    assert.ok(essai.includes(`'${JETON}'`) && essai.includes(`'${COMPTEUR}'`) && !essai.includes('HOTE_LOCAL.test('), 'module des statistiques adapté pour l’essai');
    const ctx = await navigateur.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'fr-FR', serviceWorkers: 'block' });
    const appels = [];
    const signalements = [];
    await ctx.route('**/js/statistiques.js', (route) => route.fulfill({ body: essai, contentType: 'text/javascript; charset=utf-8' }));
    await ctx.route(`${COMPTEUR}/**`, (route) => {
      const requete = route.request();
      signalements.push({ url: requete.url(), methode: requete.method(), type: requete.headers()['content-type'], corps: requete.postData() });
      return route.fulfill({ status: 204, headers: { 'Access-Control-Allow-Origin': '*' } });
    });
    await ctx.route('https://static.cloudflareinsights.com/**', (route) => {
      appels.push(route.request().url());
      return route.fulfill({ body: '', contentType: 'text/javascript', headers: { 'Access-Control-Allow-Origin': '*' } }); // chargé en module : CORS
    });
    const p = await ctx.newPage();
    const erreurs = [];
    p.on('pageerror', (e) => erreurs.push(e.message));
    const attendreAppels = async (n) => {
      for (let i = 0; i < 50 && appels.length < n; i += 1) await p.waitForTimeout(100);
      assert.equal(appels.length, n, 'nombre de chargements du script Cloudflare');
    };
    const attendreSignalements = async (n) => {
      for (let i = 0; i < 50 && signalements.length < n; i += 1) await p.waitForTimeout(100);
      assert.equal(signalements.length, n, 'nombre de signalements au compteur d’appareils');
    };
    const lire = (cle) => p.evaluate((c) => localStorage.getItem(c), cle);
    const attendreJourNote = async () => {
      for (let i = 0; i < 50 && !(await lire('ensen-appareil-vu')); i += 1) await p.waitForTimeout(100);
    };
    try {
      const balise = p.locator(`script[src="${SCRIPT}"]`);
      // Première ouverture : comptée d'office, jeton transmis, une mesure par ouverture, aucune case
      await p.goto(`${BASE}#/reglages`);
      await p.locator('#a-propos-marque').waitFor();
      assert.equal(await p.locator('input[data-reglage="statistiques"]').count(), 0, 'pas de case dans les Réglages');
      await attendreAppels(1);
      assert.equal(await balise.count(), 1);
      assert.deepEqual(JSON.parse(await balise.getAttribute('data-cf-beacon')), { token: JETON, spa: false });
      assert.equal(await balise.getAttribute('type'), 'module');
      // Compteur d'appareils : un signalement, identifiant anonyme gardé sur l'appareil
      await attendreSignalements(1);
      const [premier] = signalements;
      assert.equal(premier.url, `${COMPTEUR}/vu`);
      assert.equal(premier.methode, 'POST');
      assert.match(premier.type, /^text\/plain/);
      const { id, ...infos } = JSON.parse(premier.corps);
      assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
      // Informations de l'appli : brasserie (Réglages), couleurs, langue, appli installée ou non ; aucune donnée de brassage
      assert.equal(infos.brasserie, 'Ma brasserie');
      assert.equal(infos.palette, 'etiquette');
      assert.equal(infos.langue, 'fr-FR');
      assert.equal(infos.installee, false);
      assert.equal(typeof infos.tactile, 'boolean');
      assert.equal(typeof infos.version, 'string');
      assert.deepEqual(Object.keys(infos).filter((cle) => !['version', 'brasserie', 'palette', 'installee', 'langue', 'tactile', 'versionPlateforme', 'modele'].includes(cle)), []);
      assert.equal(await lire('ensen-appareil'), id);
      // Son numéro, dans Réglages › À propos dès la première ouverture : le même que sur la page des chiffres
      assert.equal(await p.locator('#numero-appareil b').textContent(), id.slice(0, 8).toUpperCase());
      await attendreJourNote();
      assert.match(await lire('ensen-appareil-vu'), /^\d{4}-\d{2}-\d{2}$/);
      await p.locator('#a-propos-marque').scrollIntoViewIfNeeded();
      await p.screenshot({ path: join(captures, '56-statistiques.png') });
      // Changement d'écran : pas de second chargement
      await p.goto(`${BASE}#/`);
      await p.goto(`${BASE}#/reglages`);
      await p.locator('#a-propos-marque').waitFor();
      assert.equal(await balise.count(), 1);
      assert.equal(appels.length, 1);
      // Nouvelle ouverture de l'appli : de nouveau comptée, une fois ; l'appareil, déjà signalé ce jour, ne l'est pas
      await p.reload();
      await attendreAppels(2);
      assert.equal(await balise.count(), 1);
      await p.waitForTimeout(300);
      assert.equal(signalements.length, 1, 'un seul signalement par jour');
      // Le lendemain (jour noté effacé) : de nouveau signalé, avec le même identifiant
      await p.evaluate(() => localStorage.removeItem('ensen-appareil-vu'));
      await p.reload();
      await attendreSignalements(2);
      assert.equal(JSON.parse(signalements[1].corps).id, id);
      assert.deepEqual(erreurs, []);
    } finally {
      await ctx.close();
    }
  });

  await etape('Manifeste et icônes accessibles', async () => {
    const manifeste = await (await page.request.get(`${BASE}manifest.webmanifest`)).json();
    assert.equal(manifeste.name, 'Brasserie Ensen');
    for (const url of ['icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon.svg']) {
      assert.equal((await page.request.get(BASE + url)).status(), 200, url);
    }
  });

  await etape('Aucune erreur JavaScript pendant tout le parcours', async () => {
    assert.deepEqual(erreursPage, []);
  });

  console.log('\nTous les tests de bout en bout sont passés.');
} finally {
  await contexte.close().catch(() => {});
  await navigateur.close();
  serveur.kill();
}
