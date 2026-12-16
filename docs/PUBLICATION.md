# Publication sur le Visual Studio Marketplace

Le workflow `.github/workflows/release.yml` publie chaque release sur le Marketplace VS Code : après la création de la GitHub Release (`.vsix` attaché), le job `publish-marketplace` reprend ce même `.vsix` et l'envoie avec `vsce publish --oidc --packagePath … --no-dependencies`.

La publication utilise le **Trusted Publishing** (OIDC) : le Marketplace fait confiance au workflow de ce dépôt, il n'y a **ni jeton ni secret** à créer ni à renouveler. Le job tourne à chaque tag `v*`. Tant que l'éditeur et sa règle de confiance n'existent pas, seul ce job échoue : la release GitHub, elle, est déjà publiée.

Pourquoi pas un jeton PAT Azure DevOps : la page de publication de VS Code annonce le retrait des PAT globaux au 1er décembre 2026 (un article de Microsoft dit en revanche que les PAT existants continuent de fonctionner : c'est contradictoire, donc on évite ce chemin).

## Une seule fois, à faire par Tom, avant le tag `v0.9.0`

1. **Éditeur (publisher)** : sur <https://marketplace.visualstudio.com/manage>, se connecter avec un compte Microsoft, puis **Create publisher**. L'**ID** est définitif (il figure dans l'URL de l'extension) et doit valoir `TomFregonese`, l'identifiant déjà déclaré comme `publisher` dans `package.json`.
2. **Règle de confiance** : sur la page de cet éditeur, **Trusted Publishing** → **Create**, avec :
   - Policy name : au choix (ex. « Release workflow ») ;
   - Repository owner : `tomFregonese` ;
   - Repository : `UnIntelliJ` ;
   - Workflow : `release.yml` ;
   - Environment : laisser vide.

Dépôt public : la règle est active tout de suite. (Pour un dépôt privé, il faudrait lancer le workflow dans les 48 h.)

## Déroulement d'une release `vX.Y.Z`

1. Monter `version` dans `package.json` et renommer `## Unreleased` en `## X.Y.Z` dans `CHANGELOG.md` (le workflow vérifie que le tag correspond à `package.json`).
2. `git commit`, `git tag vX.Y.Z`, `git push origin vX.Y.Z`.
3. Le workflow **Release** s'exécute : vérifications, `npm run package`, GitHub Release avec le `.vsix`, puis publication Marketplace du même `.vsix`.
4. Vérifier <https://marketplace.visualstudio.com/items?itemName=TomFregonese.UnIntelliJ>.

Une version déjà publiée ne peut pas être republiée : en cas d'échec après la publication, monter la version.

## Pré-version

Le job publie en version stable. Pour une pré-version, publier à la main (`npx vsce publish --pre-release --packagePath …`) ou ajouter un tag dédié au workflow le jour où on en a besoin.

## Non vérifié

La publication réelle n'a jamais été exécutée (pas encore d'éditeur ni de règle). Le premier tag après l'étape 3 sera le vrai test ; en cas d'erreur d'authentification, relire les champs de la règle (propriétaire, dépôt, nom exact du fichier de workflow).

## Décision en attente avant la première publication

- **Nom public** : `displayName` vaut « UnIntelliJ » ; « IntelliJ » est une marque JetBrains. Décider d'un nom sans « IntelliJ » avant la première mise en ligne (le nom de l'extension sur le Marketplace est difficile à changer ensuite).
