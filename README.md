> BUG : l'export marche pas !
> [Ici](https://ouaisfieu.github.io/offre/) ça marche https://ouaisfieu.github.io/offre/

# Recrue-Zone — Markdown Workstation

Un atelier Markdown qui tourne **entièrement dans le navigateur**. Pas de compte,
pas de serveur, pas de build, pas une seule dépendance externe. Vous ouvrez la
page, vous écrivez. Vous coupez le réseau, vous écrivez toujours.

→ **[Ouvrir l'atelier](https://yannkeep.github.io/offre/)**

![Recrue-Zone en thème sombre](assets/screenshot-dark.png)

---

## Ce qui change par rapport à la version précédente

| Avant | Maintenant |
|:------|:-----------|
| 5 copies quasi identiques de l'éditeur (`index`, `update`, `mobile`, `document`, `smokeme`) | 1 seule application, 1 seule base de code |
| `marked` + `highlight.js` + `mermaid` depuis 3 CDN | moteur Markdown et coloration syntaxique écrits ici, **0 dépendance tierce** |
| casse dès que le Wi-Fi tombe | PWA installable, fonctionne hors-ligne |
| tout dans un fichier HTML de 39 ko avec le CSS en ligne | modules séparés, commentés, testables |
| aucune sauvegarde réelle | IndexedDB en continu + écriture directe sur le disque |
| contraste et animations non maîtrisés | thèmes clair/sombre, `prefers-reduced-motion`, navigation clavier complète |

## Fonctionnalités

**Édition**

- continuation automatique des listes, des cases à cocher et des citations
- `Tab` / `Maj+Tab` indentent la sélection, `Alt+↑/↓` déplacent une ligne, `Ctrl+D` la duplique
- taper `*`, `(`, `[`, `` ` `` sur une sélection l'entoure au lieu de l'écraser
- coller une URL sur du texte sélectionné crée le lien
- annulation native préservée (`Ctrl+Z` fonctionne comme dans n'importe quel champ)
- recherche et remplacement, palette de commandes (`Ctrl+K`), mode concentration

**Markdown pris en charge**

Titres ATX et setext, emphases imbriquées, ~~barré~~, ==surlignage==, code en ligne
et blocs clôturés, listes imbriquées serrées ou lâches, cases à cocher **cliquables
depuis l'aperçu** (elles réécrivent la source), tableaux avec alignement, citations
imbriquées, encarts `> [!NOTE]` / `[!WARNING]` / `[!TIP]`, liens et images, liens de
référence, autoliens, notes de bas de page numérotées automatiquement, frontmatter
YAML, HTML brut **assaini** par liste blanche.

**Fichiers**

- plusieurs documents ouverts en onglets, indicateur de modification
- **les 16 documents de `markdown/` sont listés dans le panneau latéral** et
  s'ouvrent d'un clic — le dossier se décrit lui-même dans `markdown/index.json`,
  puisque GitHub Pages ne liste pas les répertoires
- glisser-déposer de `.md` depuis le bureau
- avec Chrome, Edge ou Opera : ouverture d'un **vrai dossier du disque**,
  `Ctrl+S` écrit directement dans le fichier, l'autorisation est mémorisée entre
  deux visites
- ailleurs : `<input type=file>` à l'ouverture, téléchargement à l'enregistrement
- sauvegarde continue dans IndexedDB — fermez l'onglet, tout est là au retour

**Sortie**

- `.md`
- page HTML autonome (styles embarqués, lisible sans rien d'autre)
- PDF via l'impression, avec une feuille de style dédiée (serif, liens explicités,
  pas de coupure au milieu d'un tableau ou d'un bloc de code)
- archive `.zip` de tous les documents — l'écrivain ZIP est dans `assets/storage.js`,
  87 lignes, sans bibliothèque
- copie en HTML ou en texte enrichi (collable dans un traitement de texte)

## Raccourcis

| | |
|:--|:--|
| `Ctrl+K` | palette de commandes (ou lien, si du texte est sélectionné) |
| `Ctrl+P` | aller à un fichier |
| `Ctrl+S` / `Ctrl+Maj+S` | enregistrer / tout enregistrer |
| `Ctrl+O` | ouvrir des fichiers |
| `Ctrl+F` | rechercher et remplacer |
| `Ctrl+B` `Ctrl+I` `Ctrl+H` | gras, italique, niveau de titre |
| `Ctrl+1/2/3` | vue partagée, éditeur, aperçu |
| `Ctrl+\` | panneau latéral |
| `Alt+↑/↓`, `Ctrl+D` | déplacer, dupliquer une ligne |
| `F1` | aide |

## Structure

```
index.html                 coquille de l'application
assets/
  app.css                  design system, thèmes, responsive, impression
  app.js                   assemblage : documents, vues, palette, exports
  editor.js                surcouche d'édition du <textarea>
  markdown.js              moteur Markdown (CommonMark + GFM) et sanitiseur
  highlight.js             coloration syntaxique (12 langages + alias)
  storage.js               IndexedDB, File System Access, écrivain ZIP
manifest.webmanifest       installation PWA
sw.js                      cache hors-ligne
markdown/                  documents du dépôt (dossier CCPLC d'origine)
  index.json               manifeste du dossier, lu par le panneau latéral
tests/parser.html          suite de tests, à ouvrir dans un navigateur
archive/                   pages de la version précédente, conservées telles quelles
```

Aucune étape de compilation. Un `git clone` suffit ; ouvrir `index.html` marche
déjà, mais servir le dossier en HTTP active en plus le mode hors-ligne :

```bash
python3 -m http.server 8000     # puis http://localhost:8000
```

## Tests

`tests/parser.html` s'ouvre dans un navigateur et exécute une centaine
d'assertions sur le moteur Markdown, la coloration et l'assainissement du HTML —
y compris une batterie d'injections (`javascript:`, `onerror=`, `<script>`,
`data:text/html`, casse mélangée). Le résultat s'affiche dans la page. Pas de
runner, pas de `node_modules`.

## Compatibilité

L'application fonctionne partout où `IndexedDB` existe. Les fonctions liées au
système de fichiers (`Dossier`, écriture en place) dépendent de la File System
Access API : Chrome, Edge et Opera l'ont, Firefox et Safari non — l'interface
s'adapte et masque ce qui n'est pas disponible plutôt que de proposer un bouton
mort.

## Vie privée

Aucune requête vers un tiers, jamais : pas de mesure d'audience, pas de police
distante, pas de CDN. Les seules requêtes possibles après chargement visent la
même origine — les documents de `markdown/`, téléchargés uniquement quand vous
en ouvrez un, et mis en cache ensuite. Vos documents restent dans
IndexedDB et, si vous le demandez, sur votre disque. Le bouton *Vider la mémoire
du navigateur* (palette de commandes) efface tout.

## Licence

MIT — voir [LICENSE](LICENSE).
