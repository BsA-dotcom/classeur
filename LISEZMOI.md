# Classeur

App web installable (PC + Android) pour ranger ses fichiers de prépa dans OneDrive.

L'app n'a accès qu'à UN dossier : `OneDrive/Applications/Classeur`.
Permission Microsoft `Files.ReadWrite.AppFolder` : Microsoft lui interdit tout le reste du OneDrive.

## Rangement

```
Classeur/
  Mathématiques/
    Cours/
    TD/   Énoncés/  Corrigés/
    TP/   Énoncés/  Corrigés/
    DL/   Énoncés/  Corrigés/
    DS/   Énoncés/  Corrigés/
    Colles/ Énoncés/ Corrigés/
    Livres/
    Ressources externes/
    Autres/
  Physique/ …
  .classeur/donnees.json   ← lycée et année de chaque fichier, réglages
```

Les dossiers sont créés au fur et à mesure des ajouts. Tout reste lisible sans l'app.
Tout dossier créé à la racine de `Classeur` devient une matière dans l'app.

## Accès par les IA (Claude, ChatGPT/Codex)

Sur le PC, le dossier est `<dossier OneDrive>\Applications\Classeur`, synchronisé par OneDrive.
Une IA qui travaille sur ce PC (Claude Code / Cowork, Codex) peut y créer, déplacer, renommer :
OneDrive synchronise, l'app se met à jour seule (synchro toutes les 60 s et à chaque retour sur l'app).
Consignes de rangement : `ia/AGENTS.md` et `ia/CLAUDE.md`, à copier à la racine du dossier `Classeur`
(ils sont cachés dans l'app).

## Relier l'app à OneDrive (une seule fois)

1. https://portal.azure.com → se connecter avec le compte Microsoft du OneDrive.
2. « Inscriptions d'applications » → « Nouvelle inscription » :
   - Nom : **Classeur** (c'est le nom du dossier créé dans OneDrive)
   - Types de comptes : « Comptes Microsoft personnels uniquement »
   - URI de redirection : « Application monopage (SPA) », `http://localhost:5173/redirect.html`
3. Copier l'« ID d'application (client) » (pas secret) et le coller dans l'app au premier lancement,
   ou dans `src/config.js` (`clientId`).
4. Une fois l'app en ligne, ajouter l'adresse en ligne + `redirect.html` dans « Authentification ».

## Lancer en local (PC)

```
python -m http.server 5173 --bind 127.0.0.1
```
puis ouvrir http://localhost:5173

## Code

- `src/config.js` : matières, couleurs, catégories, années (données faciles à changer)
- `src/drive-graph.js` : accès OneDrive (Microsoft Graph), limité au dossier de l'app
- `src/drive-demo.js` : faux OneDrive pour le mode démo
- `src/store.js` : copie locale de l'arborescence (synchro incrémentale)
- `src/meta.js` : lycée / année par fichier, synchronisés via OneDrive
- `src/main.js` : interface
- `sw.js` : hors ligne + réception des fichiers partagés depuis Android
- `vendor/` : bibliothèque officielle Microsoft MSAL (connexion)

Aucune compilation : HTML, CSS et JavaScript standards.
