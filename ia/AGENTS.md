# Dossier Classeur : consignes pour les IA (Claude, ChatGPT, Codex…)

Ce dossier (`OneDrive/Applications/Classeur`, sur le PC : `<dossier OneDrive>\Applications\Classeur`)
est affiché par l'app « Classeur » (PC + téléphone). C'est le SEUL dossier que l'app peut lire ou modifier.
L'app lit directement l'arborescence : tout ce que tu crées, déplaces ou renommes ici apparaît dans l'app
en moins d'une minute. Tu peux réorganiser librement, en respectant les règles ci-dessous.

## Arborescence

```
Classeur/
  <Matière>/
    Cours/
    TD/       Énoncés/   Corrigés/
    TP/       Énoncés/   Corrigés/
    DL/       Énoncés/   Corrigés/
    DS/       Énoncés/   Corrigés/
    Colles/   Énoncés/   Corrigés/
    Annales/
    Livres/
    Ressources externes/
    Autres/
```

- Matières reconnues (noms exacts des dossiers) : `Mathématiques`, `Physique`, `Chimie`,
  `Sciences de l'ingénieur`, `Anglais`, `Français`, `Informatique`, `TIPE`, `Arabe`, `Général`.
- Catégories (noms exacts) : `Cours`, `TD`, `TP`, `DL`, `DS`, `Colles`, `Annales`, `Livres`, `Ressources externes`, `Autres`.
- Seuls TD, TP, DL, DS et Colles ont les sous-dossiers `Énoncés` et `Corrigés` (avec accents).
- Sous-dossiers libres autorisés en dessous (ex. `Mathématiques/TD/Énoncés/Ch. 03 Suites/`).
- Documents d'un autre professeur ou d'un autre lycée : `<Matière>/Ressources externes/<Nom du prof>/<Ch. NN Titre>/`,
  énoncé et corrigé côte à côte dans le dossier du chapitre (corrigé nommé `Corrigé - <titre>.pdf`).
- Programme officiel : `<Matière>/Ressources externes/Programme officiel/`.
- Annales de concours : `<Matière>/Annales/<Concours>/<Session> - <Épreuve> - <Titre>/` avec `Énoncé.pdf`
  et `Corrigé - <Auteur>.pdf` côte à côte. Leurs infos (concours, session, thèmes) sont dans
  `.classeur/donnees.json` > `chemins` > `"<chemin du fichier>"` : `{"concours": "CCINP", "session": "2024", "themes": [...]}`
  (filtres de l'app). Quand tu ranges une annale, ajoute ces infos.
- Tout est modifiable : matières et catégories peuvent être renommées ou supprimées (réglages dans
  `donnees.json` > `settings.layout`). Respecte la structure existante plutôt que ce modèle.
- Chapitres : `Ch. NN Titre` (numéro sur deux chiffres, pour un tri correct).
- Chemins courts : moins de 250 caractères au total (limite de Windows).
- Nouvelle matière : crée simplement un dossier à la racine de `Classeur` ; l'app l'affiche automatiquement.
- Ne range rien en dehors de ce dossier : l'app ne le verrait pas.

## Noms de fichiers

Court et explicite, numéro en premier : `DL4 - Continuité uniforme.pdf`, `TD2 - Corrigé.pdf`,
`Ch3 - Suites réelles.pdf`. Pas de caractères `" * : < > ? / \ | # %`.

## Lycée et année (facultatif)

Stockés dans `.classeur/donnees.json`. Pour les renseigner, ajoute ou complète la clé `"chemins"`
(chemin relatif au dossier Classeur) sans toucher au reste du fichier :

```json
"chemins": {
  "Mathématiques/DL/Énoncés/DL4 - Continuité uniforme.pdf": { "lycee": "Mon lycée", "year": "MPSI" }
}
```

Les valeurs de `lycee` doivent faire partie de `settings.lycees`, et `year` de `settings.years`
(par défaut `MPSI`, `MP`). Si tu déplaces ou renommes un fichier, mets son chemin à jour ici.

## À ne pas faire

- Ne supprime pas et ne renomme pas `.classeur/`, `AGENTS.md`, `CLAUDE.md`.
- Ne supprime rien définitivement sans l'accord de l'utilisateur.
- Ne renomme pas un dossier de matière ou de catégorie sans le lui demander.
