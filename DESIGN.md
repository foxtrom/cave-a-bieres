# DESIGN.md — Brasserie Ensen, design 3.0 « Registre de cave »

Contrat de l'apparence de l'appli, à relire avant toute retouche visuelle. Si le CSS s'en écarte, c'est ce fichier qui fait foi. Couche de style : `css/registre.css` (chargée après `css/systeme.css`) ; couleurs au choix : `css/palettes.css`.

## Contexte

- **Ce que c'est** : une appli iPhone (PWA installée) qui tient le registre de cave d'une brasserie amateur : brassins, fermentation, garde, bouteilles, stock d'ingrédients.
- **Pour qui** : le brasseur, à la cave ou en cuisine, une main occupée ; parfois un ami à qui il montre ses bières.
- **Actions principales** : voir où en est chaque brassin ; prendre ou offrir une bouteille.
- **Mots retenus** : précis, artisanal, tenu, lisible, local.
- **Ce qui gênait dans le design 2.0** : « ça fait appli générique », les couleurs (crème et brun), envie de nouveauté.
- **Forme empruntée** : le registre de cave d'une brasserie française vers 1900-1930. Couverture toilée, titre doré au fer, papier réglé (lignes bleues), double marge rouge, numéros de ligne, têtes de colonnes imprimées, encre bleu-noir, totaux sous double filet, tampons encreurs.

## Esthétique

Un registre de cave bien tenu, pas une reconstitution d'époque : la structure du registre (marge, réglure, colonnes, tampons) sert à lire, la typographie reste nette et moderne pour le texte courant.

**Signature** : la page réglée à double marge rouge. Les lignes de la Cave sont numérotées dans la marge, sous des têtes de colonnes en italique (« N° », « Brassin », « Bouteilles ») et un double filet rouge. Elle se reconnaît en un coup d'œil et ne ressemble à aucune liste de cartes.

**Cadre** : la couverture toilée (bleu nuit dans la palette de base) en haut et en bas de l'écran. Elle prolonge la barre d'état noire de l'appli installée, qu'on ne peut pas changer sans réinstaller. Le titre est doré au fer dans un double filet, avec la crête du Puy de Naouri gravée au trait (le tracé de l'icône et des étiquettes, `js/naouri.js`).

## Typographie

- **Old Standard TT** (`--e-police-titre`) : titres, nom de la brasserie, noms des brassins, titres de section, têtes de colonnes et numéros de ligne (italique). C'est le caractère des registres et des livres imprimés vers 1900. Gras pour les noms, italique pour les intitulés.
- **Archivo** (`--e-police`, `--e-police-arrondie`) : tout le reste. C'est une linéale grotesque, nette, avec des chiffres alignés et de même largeur (`tabular-nums`) pour les stocks et les dates. La chasse est variable : 80 à 90 % pour les gros chiffres, les codes et les tampons ; 100 % pour le texte.
- Polices dans `fonts/` (hors ligne), réduites aux caractères du français. Licence OFL : `fonts/LICENCES.txt`.
- Les tailles sont en rem et suivent la taille du texte réglée sur l'iPhone (Dynamic Type).
- Josefin Sans et Courgette restent réservées aux étiquettes imprimées et au PDF.

## Couleurs

Palette de base « Registre » (identifiant `etiquette`, gardé parce qu'il est enregistré dans les données) :

| Rôle | Jeton | Clair | Sombre |
|---|---|---|---|
| Papier (fond) | `--e-fond` | `#f2f3ed` | `#11151c` |
| Papier des blocs | `--e-surface` | `#fbfcf8` | `#181d26` |
| Champs, tuiles | `--e-surface-2` | `#e4e8df` | `#283040` |
| Filets | `--e-bordure` | `#c8d3df` | `#2a3445` |
| Encre | `--e-texte` | `#1a2130` | `#e8ecf2` |
| Encre secondaire | `--e-texte-2` | `#4b5566` | `#a5afbe` |
| Encre bleue (actions, liens) | `--e-cuivre` | `#1f4f8f` | `#8db4ec` |
| Toile de couverture | `--e-entete` | `#1b2433` | `#0d1118` |
| Dorure | `--e-dorure` | `#d8b66a` | `#c9a85e` |
| Réglure | `--e-reglure` | `#b7cbe2` | `#26344a` |
| Marge rouge | `--e-marge` | `#c4473b` | `#c35a50` |
| Prête (sauge) | `--e-sauge-texte` | `#3d5a2f` | `#b5cca4` |
| Alerte, erreur | `--e-alerte-texte`, `--e-erreur` | inchangées | inchangées |

- Le jeton de l'accent s'appelle toujours `--e-cuivre` : il est utilisé partout, et son nom ne change rien à l'écran.
- Les cinq autres palettes (Source, Houblon, Lavande, Framboise, Stout) sont cinq registres. Chacun a sa toile, sa dorure, son encre, sa réglure et sa marge.
- La couleur de chaque style de bière reste celle de l'étiquette imprimée (pastille carrée devant le style) : on reconnaît toujours une bière à sa couleur.
- Contrastes vérifiés par `dev/tests/palettes.test.mjs` :
  - texte : 7:1 ;
  - texte secondaire, liens, boutons et dorure : 4,5:1 ;
  - réglure et marge : décor seulement, elles ne portent jamais seules une information.

## Espacements, rayons, ombres

- Espacements : 4, 8, 12, 16, 24 et 32 px (`--e-1` à `--e-6`), serrés dans un groupe et plus larges entre les groupes.
- Deux rayons : 6 px pour les blocs, les champs et les boutons ; 3 px pour les tampons, les segments et les aperçus.
- Aucune ombre : les bords sont des filets nets.

## Mise en page

- **Cave et Historique** : une page de registre pleine largeur, sans cartes.
  - Les colonnes sont : marge (n° de ligne), brassin (code, tampons, nom, style · degré · âge, note) et bouteilles (gros chiffre à droite).
  - Une réglure sépare chaque ligne.
  - Aux très grandes tailles de texte, le stock passe sous le nom.
- **Autres pages** : barre de titre en toile, titre doré, double filet doré dessous ; blocs de papier à filet fin.
- **Barre d'onglets** : toile de couverture, double filet doré en haut ; l'onglet actif est doré et souligné d'un trait ; « Ajouter » est un cachet doré.

## Composants et états

- **Ligne du registre** :
  - au repos, transparente sur le papier ;
  - à l'appui, surlignée en bleu pâle (`--e-cuivre-doux`), comme sous une règle posée sur la page ;
  - au focus clavier, cadre bleu de 2 px à l'intérieur.
- **Tampons (statuts)** : cadre et texte de la même encre, en capitales étroites, avec leur icône (jamais la couleur seule).
  - Encre bleue : en garde.
  - Sauge : prête.
  - Encre secondaire : en fermentation, terminé.
  - Orange : stock bas.
- **Boutons** : principal en encre bleue pleine, secondaire en filet bleu, discret en texte bleu, suppression en rouge. Ils sont rangés par importance, pas par sens.
- **Champs** : fond `--e-surface-2`, sans bordure ; au focus, papier clair et contour bleu.

## Mouvement

- Mouvement réduit au retour d'appui : surlignage de la ligne et léger enfoncement des boutons, en 120 ms.
- Rien n'est animé si l'iPhone demande moins d'animations.

## Icônes

Icônes maison au trait (24 × 24, trait de 1,75 à 2, extrémités arrondies), inchangées.

## Images

Une seule illustration : la crête du Naouri gravée au trait. Pas de photo ni de dessin décoratif.

## Mode sombre

« Le registre à la lampe » : papier bleu nuit, encre claire, encre bleue éclaircie, dorure un peu éteinte, réglure à peine visible. Il n'est pas inversé : chaque couleur est choisie.

## Accessibilité

- Contrastes testés.
- Cibles de 44 px au moins.
- Focus visible partout.
- Statut et stock bas toujours accompagnés d'une icône et d'un mot.
- Têtes de colonnes et lettrage décoratif cachés à VoiceOver : chaque ligne se lit seule (« IPA-2611-2, Naouri IPA, 60 bouteilles… »).

## Jetons

Source : `css/systeme.css` (couleurs, espacements, polices) et `css/registre.css` (dorure, réglure, marge, rayons, ombres, police des titres). Palettes : `css/palettes.css`.

## Audit

Audit du 17 décembre 2026, version 3.0.0, sur les captures du test de bout en bout : Cave, Historique, fiche, Réglages, palette Source, clair et sombre.

- **Évité** :
  - fond crème ;
  - violet ;
  - pile de cartes arrondies avec ombre douce ;
  - Inter ou police système en police principale ;
  - capitales espacées au-dessus des titres ;
  - dégradés.
- **Structure nue** : la Cave n'est plus « en-tête + pile de cartes + barre d'onglets ». C'est un tableau réglé à marge numérotée, entre deux couvertures.
- **À reprendre aux étapes suivantes** :
  - **3.0.1** : la fiche (stock en colonnes, cycle en journal daté, courbe de la Pill sur papier millimétré) ;
  - **3.0.2** : Stock, Réglages et fenêtres.

## Historique

- **3.0.0** (17 décembre 2026) : nouveau design « Registre de cave » :
  - polices Old Standard et Archivo ;
  - couverture et titre doré ;
  - Cave et Historique en page de registre ;
  - tampons ;
  - six palettes adaptées.

  Il remplace le design 2.0 « Étiquette », gardé sous `v2.2.4`.
