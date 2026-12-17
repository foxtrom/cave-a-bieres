/**
 * Couleurs de l'appli au choix (Réglages › Apparence › Couleurs), depuis la 2.2.0.
 * Palettes toutes faites, chacune en clair et en sombre : leurs couleurs sont dans
 * css/palettes.css. Design 3.0 « Registre de cave » : chaque palette est un registre (toile de
 * la couverture, titre doré, encre, réglure et marge). La couleur des styles et les étiquettes
 * imprimées gardent les leurs.
 *
 * Les identifiants sont enregistrés dans les données : ils ne changent jamais (« etiquette »
 * reste celui de la palette de base, renommée « Registre » en 3.0).
 */

export const PALETTE_DEFAUT = 'etiquette';

export const PALETTES = [
  { id: 'etiquette', nom: 'Registre', description: 'Encre bleue, marge rouge' },
  { id: 'source', nom: 'Source', description: 'Bleu-vert, eau de source' },
  { id: 'houblon', nom: 'Houblon', description: 'Vert houblon, soleil d’or' },
  { id: 'lavande', nom: 'Lavande', description: 'Violet de Provence' },
  { id: 'framboise', nom: 'Framboise', description: 'Rose, bière aux fruits' },
  { id: 'stout', nom: 'Stout', description: 'Graphite et ambre' },
];

export const paletteValide = (id) => PALETTES.some((p) => p.id === id);
