/**
 * Couleurs de l'appli au choix (Réglages › Apparence › Couleurs), depuis la 2.2.0.
 * Palettes toutes faites, chacune en clair et en sombre : leurs couleurs sont dans
 * css/palettes.css. Les bandeaux des styles et les étiquettes imprimées gardent les leurs.
 */

export const PALETTE_DEFAUT = 'etiquette';

export const PALETTES = [
  { id: 'etiquette', nom: 'Étiquette', description: 'Brun et cuivre, comme l’étiquette' },
  { id: 'source', nom: 'Source', description: 'Bleu-vert, eau de source' },
  { id: 'houblon', nom: 'Houblon', description: 'Vert houblon, soleil d’or' },
  { id: 'lavande', nom: 'Lavande', description: 'Violet de Provence' },
  { id: 'framboise', nom: 'Framboise', description: 'Rose, bière aux fruits' },
  { id: 'stout', nom: 'Stout', description: 'Graphite et ambre' },
];

export const paletteValide = (id) => PALETTES.some((p) => p.id === id);
