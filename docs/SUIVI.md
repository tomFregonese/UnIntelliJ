# Suivi — points à revoir

Liste des points ouverts à reprendre avec Tom une fois les lots terminés.
Cocher et dater quand c'est réglé.

## Lot 1 — Socle

- [x] **Identifiant d’éditeur** : `TomFregonese` (id `TomFregonese.UnIntelliJ`, depuis 0.6.0). La migration qui désinstalle l’ancien `unintellij.unintellij` (`src/extension.ts`) est à retirer plus tard.
- [ ] **Licence** MIT choisie par défaut — à confirmer.
- [ ] **Nom public** : « IntelliJ » est une marque JetBrains ; trouver un display name pour le Marketplace (plus tard).
- [x] **Réglages déclarés mais encore inactifs** : `keymap.*`, `searchEverywhere.*`, `vcs.*`, `appearance.islandsPlus.enabled` — chacun prend effet avec son lot ; vérifier qu'aucun ne reste inerte à la fin. — **les 16 réglages déclarés sont lus par le code (relu le 2026-12-22).**
- [ ] **Poste de travail** : extensions autorisées au travail ? Droits admin ou « user setup » possible (conditionne Islands+) ?

## Lot 2 — Thèmes

- [x] ~~**Calibrage visuel non fait**~~ — fait le 2026-11-25 par captures d'écran (DevTools) : éditeur, Search Everywhere, Commit, Git log, Structure, Recent Files, Settings. **Calibrage visuel** : capture d'écran impossible depuis la session (écran noir). Comparer côte à côte Rider (Islands Dark / Light) et VS Code sur le même fichier, puis corriger.
- [ ] Couleurs les plus incertaines : fond du **cadre** autour des îles (`frame`), **résultats de recherche** / identifiant sous le curseur, et l'ensemble du **thème clair** (gutter, diff, ANSI).
- [ ] Vérifier la coloration **Angular** (templates, bindings) et **Java** avec jdtls installé (semantic tokens).

## Lot 3 — Icônes

- [x] **Rendu non vérifié dans VS Code** (même raison que le lot 2) : vérifier les icônes de fichiers dans l'explorateur et surtout l'**alignement vertical** des icônes d'interface (police générée). — **vu à l'écran, captures du README (relu le 2026-12-22).**
- [ ] **Dossiers reconnus par leur nom seulement** (limite de VS Code) : un dossier `java` est toujours « source root » bleu, même sous `src/test/` (vert dans IntelliJ). Pas de marquage par chemin possible avec un thème d'icônes.
- [ ] **Tous les `.java` ont l'icône de classe** « C » : VS Code ne sait pas si le fichier contient une interface, un enum ou un record.
- [ ] **Icônes absentes du pack New UI de la plateforme** : Maven (`pom.xml`), Angular (component/service/module), Spring, Terminal, npm. Elles sont dans les plugins JetBrains, à chercher dans `intellij-community/plugins/*` (licence à vérifier pour chacune).
- [ ] **Icônes d'interface monochromes** (contrainte des polices d'icônes) : Run vert, Debug, etc. perdent leur couleur ; `pinned` ressemble à `pin`.

## Lot 4 — Keymap

- [ ] **Raccourcis jamais testés au clavier réel** : la table est générée et validée (syntaxe, conflits, commandes existantes) mais pas pressée touche par touche. À essayer au travail sous Windows, en priorité `Shift Shift`, `Ctrl+W`, `Alt+Enter`, `Ctrl+E`, `Alt+1`.
- [ ] **`Ctrl+K` (Commit) écrase le préfixe des raccourcis à deux temps de VS Code** (`Ctrl+K Ctrl+S`, `Ctrl+K Ctrl+0`…). Voulu pour coller à IntelliJ, mais ces commandes ne restent accessibles que par `Ctrl+Shift+A`.
- [ ] **Équivalences approximatives** : Move Statement = Move Line ; Introduce Variable ouvre le menu « Extract » ; la tool window Run = Debug Console ; Paste from History absent (pas d'API presse-papiers).
- [ ] Les raccourcis VS Code par défaut qui n'existent pas dans IntelliJ restent actifs (ex. `Ctrl+Shift+P`) — à décider : les laisser ou les neutraliser.

## Lot 5 — Search Everywhere et popups

- [x] **Rendu non vérifié** : les onglets sont affichés dans le titre du popup (`[All]   Classes   Files…`) faute d'API d'onglets ; vérifier que c'est lisible et que l'ordre des résultats est bien le nôtre (propriété `sortByLabel` non documentée). — **vu à l'écran, captures du README (relu le 2026-12-22).**
- [ ] **Surlignage des caractères trouvés** : c'est VS Code qui surligne, avec son propre algorithme, pas toujours les mêmes lettres que notre matcher (pas d'API stable pour fournir les positions).
- [ ] **Ouvrir à côté** : bouton sur chaque ligne ; pas de `Shift+Enter` (l'API ne transmet pas les modificateurs).
- [x] **Abréviations de classes sur très gros projets** — réglé le 2026-12-11 par l'index du projet : les classes et symboles sont cherchés dans notre propre index, plus de troncature par le serveur de langage.
- [ ] **Actions** : les commandes internes de VS Code n'ont pas de titre accessible aux extensions ; l'entrée « All Commands… » ouvre la palette native pour elles.
- [x] **Java** : Classes/Symbols ne dépendent plus de jdtls pour les classes du projet (index du projet, 2026-12-11) ; jdtls n'apporte plus que les classes des bibliothèques (« Include non-project items »).
- [ ] **Index du projet** : déclarations lues par nos propres analyseurs (Java, Kotlin, TypeScript/JavaScript, C#, Go, Swift, Python), validés sur le JDK, la bibliothèque Python, nos projets TS et C#. Autres langages (Rust, PHP, C/C++…) : seulement par leur serveur de langage. Fichiers non enregistrés : indexés à l'enregistrement. À essayer au travail sous Windows (gros projet Angular + Spring).

## Lot 6 — Fenêtre Settings

- [x] **Rendu non vérifié à l'écran** (testé dans un DOM simulé : arbre, champs, recherche, modifications en attente, keymap, plugins). — **vu à l'écran, captures du README (relu le 2026-12-22).**
- [ ] **Onglet d'éditeur, pas une vraie fenêtre modale** : VS Code ne permet pas aux extensions d'ouvrir un dialogue modal personnalisé.
- [x] **Réassigner un raccourci** : fait (Settings › Keymap, bouton ✎, écrit dans `keybindings.json` sans toucher à tes propres entrées).
- [ ] **JetBrains Mono** doit être installée sur le poste (Windows : installation « pour moi » possible sans droits admin) ; le préréglage la met en premier avec repli sur Consolas.
- [x] Sauvegarde auto : le préréglage passe en sauvegarde continue (`afterDelay`, 100 ms), comme ton réglage actuel.

## Lot 7 — Structure, npm, Run

- [ ] **Widget Run dans la barre d'état** (en bas à gauche) : la barre de titre n'est pas accessible sans Islands+. Avec Islands+ (lot 10), à déplacer en haut comme dans IntelliJ si faisable.
- [ ] **npm : pas de double-clic pour lancer** (les arbres VS Code n'ont pas d'événement double-clic) : bouton ▶ en ligne, clic = afficher le script dans package.json.
- [ ] **Options de Structure** (tri, champs, autoscroll) dans le menu « … » de la vue, avec ✓ dans le titre : VS Code n'a pas de boutons à bascule pour les extensions.
- [ ] **Java (Run/Debug, Spring Boot, JUnit, Maven, Services)** : reporté en v2 comme prévu. Les configurations `launch.json` existantes apparaissent déjà dans le widget Run.
- [ ] Debug d'un script npm = « JavaScript Debug Terminal » de VS Code : à essayer avec `ng serve` (le debug Angular se fait surtout côté navigateur).

## Lot 8 — Git : Commit, changelists, branches, Push

- [ ] **Rendu non vérifié à l'écran** (testé : logique, dépôt Git réel temporaire, interface sous jsdom).
- [ ] **Pas de commit partiel de lignes** (IntelliJ permet de cocher des morceaux de fichier dans le diff) : on committe des fichiers entiers.
- [ ] **La zone de staging est réécrite au commit** (comme IntelliJ qui l'ignore) : si tu utilises `git add -p` à côté, ce staging est remplacé par les fichiers cochés.
- [ ] **Fichiers renommés** : à vérifier qu'un renommage se committe bien en un seul « rename » (on stage le nouveau chemin ; l'ancien doit suivre).
- [x] **Vue Source Control native** : masquée — la Commit tool window est dans le conteneur Source Control, les vues natives sont cachées dès que Commit s'affiche (Alt+0 ou clic). Commande « Show VS Code's Source Control Views Again » pour revenir en arrière.
- [ ] **Widget de branche dans la barre d'état** (en bas) en plus de celui de VS Code ; avec Islands+, le placer en haut comme dans IntelliJ.
- [ ] **Push** = popup de confirmation (liste des commits + Push / Force Push) plutôt qu'un vrai dialogue ; suppression de branche distante via la commande native de VS Code.

## Lot 9 — Git log, diff, conflits

- [x] **Rendu du graphe non vérifié à l'écran** (testé : placement des lignes, rendu SVG sous jsdom, dépôt réel temporaire). — **vu à l'écran, captures du README (relu le 2026-12-22).**
- [ ] **Log limité à 500 commits par page** (bouton « Load more ») ; sur un très gros dépôt, vérifier la fluidité.
- [ ] **Diff et merge = éditeurs natifs de VS Code** aux couleurs IntelliJ (pas une réimplémentation du diff IntelliJ) ; F7 / Shift+F7 pour naviguer entre les différences.
- [ ] **Conflits** : « Yours/Theirs » suivent Git (`--ours/--theirs`) ; pendant un rebase le sens est inversé, c'est rappelé dans le dialogue.
- [x] **Undo Commit, Edit Commit Message (F2), Squash Commits** dans le menu du log, avec sélection de plusieurs commits (Ctrl+clic, Maj+clic, Maj+flèches) — fait le 2026-12-21.
- [ ] **Annotate (blame)** = décoration native de VS Code activée depuis VCS Operations (pas la colonne de gouttière d'IntelliJ).

## Lot 10 — Islands+

- [ ] **Pas utilisable sur ton poste de travail en l'état** : VS Code y est installé en « System setup » (Program Files) → droits admin requis. Le message d'erreur le dit et propose de désactiver. Pistes : version « User setup », ou lancer VS Code une fois en administrateur.
- [x] **Rendu non vérifié visuellement** : vérifié que le VS Code patché démarre et fonctionne (toute la suite de tests y passe) et que le retrait est exact à l'octet près ; mais l'aspect (îles arrondies, widgets en haut) reste à voir sur ton Mac. — **vu à l'écran, captures du README (relu le 2026-12-22).**
- [ ] **Widgets dans la barre de titre** (projet, branche, Run) : déplacés par script depuis la barre d'état — expérimental, à surveiller (VS Code peut les remettre en bas, le script les re-déplace).
- [ ] **Limites assumées** : pas de changement de hauteur des onglets/lignes d'arbre (VS Code calcule ces tailles en JS) ; police Inter seulement si installée.
- [ ] **Après chaque mise à jour de VS Code** : ré-application automatique au démarrage + demande de rechargement de la fenêtre.
- [x] Les copies de sécurité `*.unintellij-backup` sont supprimées quand Islands+ est désactivé.

## Lot 11 — Documentation et packaging

- [x] **Release GitHub** : le `.vsix` est publié automatiquement à chaque tag `v*` (workflow Release). Première version : 0.1.0. — **en service jusqu'à la 0.9.9 (relu le 2026-12-22).**
- [ ] **Icône de l'extension** dessinée pour l'occasion (îles + couleurs Islands) : à remplacer si tu préfères autre chose.
- [x] **Publication sur le Marketplace** : faite le 2026-12-16 (0.9.0, `TomFregonese.UnIntelliJ`), automatique à chaque tag `v*` par publication de confiance OIDC (voir `docs/PUBLICATION.md`). Reste : le **nom public** (le nom « UnIntelliJ » est gardé pour l'instant ; marque JetBrains à surveiller) et la fiche (section ci-dessous).

## Retours du 2026-11-25 (après captures)

- [x] Icônes de symboles colorées (SVG New UI) dans Search Everywhere, File Structure et Structure.
- [x] Icônes de type de fichier dans la Commit tool window ; icônes propres à chaque tool window dans Recent Files.
- [x] Fichiers modifiés qui restaient rouges à cause des erreurs : le préréglage désactive cette coloration (ils restent bleus).
- [ ] **Premier clic sur l'icône Source Control** (au lieu d'Alt+0) : tant que la section Commit n'a jamais été dépliée, VS Code affiche encore ses vues ; elles disparaissent dès que Commit s'affiche, et ce choix est mémorisé.
- [ ] **Deux widgets de branche** dans la barre d'état (celui de VS Code et le nôtre) : masquer celui de VS Code par clic droit sur la barre d'état si tu veux.

## Itération 2 — à faire (détail : cahier des charges §14)

- [x] Police et taille — §14.1 : JetBrains Mono embarquée et installable « pour moi » (sans admin), 14 px Windows / 13 px macOS. **À calibrer sur le poste Windows** (capture côte à côte IntelliJ / VS Code).
- [x] Couleurs exactes importées d'intellij-community — §14.2 (valeurs des thèmes ManyIslands Light/Dark et des schémas Light / Islands Dark)
- [x] Cases à cocher / boutons radio IntelliJ dans les webviews — §14.3 (`media/controls.css`)
- [x] Widget de branche avec flèches verte/bleue + Fetch / Update / Push — §14.4 (barre d'état, fetch périodique `vcs.backgroundFetchMinutes`, boutons aussi sur Commit et Git ; bouton de synchro natif coupé par `configurationDefaults`). **Limite** : l'entrée de branche native de VS Code ne peut pas être masquée par une extension → clic droit sur la barre d'état › décocher « Source Control » (Islands+ la masque).
- [x] Widget Run unique + fenêtre Edit Configurations, suppression de la tool window npm — §14.5 (configurations npm enregistrées par espace de travail : script, arguments, variables d'environnement ; launch.json listé et ouvert depuis la fenêtre). Reste : Java / Spring Boot / JUnit / SQL quand ces lots seront faits.
- [x] Disposition : Project + Commit en haut à gauche, exécutions en bas — §14.6 (tool windows npm et Structure supprimées ; Alt+7 → Outline natif, Ctrl+F12 conservé ; `panel.alignment: left` dans le préréglage ; Recherche / Run & Debug / Extensions / Remote / Testing masqués sous Islands+). **Limite** sans Islands+ : VS Code ne laisse pas une extension retirer ses icônes natives → clic droit sur la barre d'activité › décocher.
- [x] Vue Project avec sélecteur « Project ▾ » (Project / Packages / Project Files / Open Files / Changed Files) — §15.1 : conteneur « Project » (icône IntelliJ), modules avec chemin grisé, racines source/test/ressources/exclues avec icônes IntelliJ, nouveau / renommer (refactoring) / supprimer (corbeille) / glisser-déposer / copier le chemin / Select Opened File (Alt+F1). **Limite** : le panneau « Folders » natif ne peut pas être masqué (VS Code l'interdit) → la vue Project est un conteneur séparé, à glisser une fois en haut de la barre (Islands+ masque l'Explorateur natif).
- [x] Barre de gauche : Project, Commit, Git séparé (en bas si possible, sinon sous Commit) ; Structure et npm retirés — §15.2 — **fait (relu le 2026-12-22).**
- [x] Proposition automatique des réglages IntelliJ + vérification JetBrains Mono + choix Light/Dark au premier lancement — §15.3
- [x] Calibrer d'abord **Islands Light** (thème utilisé au travail) — §15
- [x] Barre de navigation en bas à gauche (projet › dossiers › fichier › classe › méthode, clic = sélection dans la vue Project), widget d'inspection en haut à droite de l'éditeur (✓ vert / avertissement / erreur, icônes IntelliJ, clic = Problems), cadenas lecture seule, fil d'Ariane du haut coupé par le préréglage — §15.4. **Limite** : sans Islands+, les entrées natives à droite (langage, notifications…) ne peuvent pas être retirées par une extension ; Islands+ les masque.
- [ ] **Base de données PostgreSQL façon IntelliJ** : tool window Database, sources de données (mots de passe sécurisés, couleur par source), sélecteur source/schéma dans les fichiers `.sql`, `Ctrl+Entrée`, résultats en grille — §16 (PostgreSQL uniquement)
- [x] **Triangles verts ▶ dans la gouttière** : scripts `package.json`, tests Java (méthode et classe, via Maven si « Test Runner for Java » est absent), `main` / `@SpringBootApplication`, tests TS/JS (Vitest, Jest ; Karma = fichier entier), ✓/✗ après exécution — §17. Reste : instructions SQL (avec §16).
- [x] **Résultats test par test** et **Rerun Failed Tests** : lus dans le rapport de Surefire, Jest ou Vitest (durée, message et ligne de l'échec, tests ignorés), dans la gouttière et l'onglet Test Results. Karma n'a pas de rapport : code de sortie. — fait le 2026-12-22.
- [x] **Run All Tests / Debug All Tests** dans la vue Project (clic droit ou `Ctrl+Shift+F10` / `Ctrl+Shift+F9` sur un dossier, un paquet, un fichier de test ou une sélection) : tests Java (Maven), Vitest, Jest et Karma, résultats test par test. **Debug des tests Java** sans « Test Runner for Java » : la JVM de Maven attend « Debugger for Java » sur un port local. Stop de l'onglet Testing arrête vraiment le lancement. Un module Maven seul est lancé depuis la racine du projet (`-pl … -am`). Onglet **Tests** du panneau du bas : résultats par module et classe, erreur, pile cliquable, double-clic vers la ligne en échec, surlignée dans l'éditeur. — fait le 2026-12-22.
- [x] ▶ **dans la gouttière à gauche de la ligne**, pas au-dessus (API Testing pour tous les cas) — §17.5
- [x] Barre Git **pleine** (pas hachurée) dans la gouttière, réglée automatiquement — §18.1 (`configurationDefaults`)
- [x] Popup de modification au clic — §18.2 : aperçu natif de VS Code (option 1 du cahier des charges) avec ancien contenu, Précédent / Suivant / Rollback natifs + **Show Diff** et **Copier l'original** ajoutés ; raccourcis IntelliJ (Ctrl+Alt+Z, Ctrl+Alt+Shift+↑/↓). **Écart** : c'est un panneau intégré sous la ligne, pas un popup flottant (VS Code ne donne pas le clic de gouttière aux extensions).
- [x] Diff complet façon IntelliJ — §18.3 : en-tête « HEAD <révision> ↔ Your version », côte à côte, flèches de revert par bloc, espaces non ignorés, fichier entier (préréglage). **Limite** : VS Code ne colore qu'ajout (vert) / suppression, pas le bleu « modifié » d'IntelliJ ; couleurs exactes du schéma Default d'IntelliJ à importer (fichier absent du clone partiel).
- [x] Commit : simple clic = aperçu du diff à droite avec le focus qui reste dans la liste, flèches = l'aperçu suit, Espace = coche, double-clic / Entrée = ouvre avec le curseur dans l'éditeur — §19.1
- [x] JetBrains Mono installée par « Apply », sans repli Courier — §19.2
- [x] Fond de l'éditeur vide sans logo VS Code (Islands+) — §19.4
- [x] Base de données PostgreSQL (§16) : sources de données (fenêtre Data Sources, mot de passe dans le trousseau, couleur, lecture seule, Test Connection), tool window Database (à gauche), fichiers `.sql` et consoles (source › schéma, Ctrl/Cmd+Entrée, ▶ par instruction, erreurs positionnées, teinte, complétion, auto-commit / Commit / Rollback, confirmation sans WHERE), panneau Services › Database (grille, NOTICE, annulation, copie, CSV, données de table filtrées et paginées), édition des données de table (éditeur par type, calendrier, ajout / suppression de lignes, Submit en une transaction), tests sur PostgreSQL réel en CI. Plus tard : tunnel SSH, pgpass.
- [x] **H2** (0.7.0) : pilote au choix dans Data Sources (URL JDBC), via un pont Java (`java/JdbcBridge.java`) et le pilote H2 des caches Maven / Gradle (sinon téléchargé depuis Maven Central après accord). Arbre, consoles, résultats, édition de table (`_ROWID_` sans clé primaire), transactions, annulation. Limites : pas de lecture seule côté serveur (refus côté UnIntelliJ), pas de choix de version du pilote (le plus récent trouvé ; une base H2 1.4 demande un pilote 1.4).
- [x] Interface en anglais par défaut, français en option (`unintellij.appearance.language`), contrôle `check:i18n` en CI — §20. **Limite** : titres des commandes dans la palette = langue d'affichage de VS Code.

## Retours du 2026-11-25 (après installation au travail) — à faire, point par point

- [x] **1. Tout s'applique tout seul, et se retire tout seul** :
  - les réglages du préréglage (police, taille, minimap…) et le thème passent en `configurationDefaults` : VS Code les applique tant que l'extension est active et les retire de lui-même quand elle est désactivée ou désinstallée ;
  - **on ne touche jamais à ce que l'utilisateur a déjà réglé**, y compris les valeurs écrites par l'ancien bouton « Apply » : une valeur posée par l'utilisateur garde toujours la priorité, et rien n'est retiré ni désactivé à sa place (« Revert » reste disponible dans Settings) ;
  - Islands+ actif par défaut, sauf si l'utilisateur l'a explicitement désactivé ; il est retiré à la désactivation (`deactivate`) et à la désinstallation (`vscode:uninstall`) ;
  - vérifié : thème, polices et réglages d'éditeur sont acceptés ; `window.titleBarStyle` est refusé (portée « application ») et reste celui de VS Code. Le patch automatique attend 20 s pour passer après le contrôle d'intégrité de VS Code. Sans UnIntelliJ, Islands+ se coupe au bout de 30 s au démarrage, tout de suite si on le désactive en cours de route.
  - **Écarts** : la taille de police par défaut est 14 sur tous les OS (une valeur par défaut ne peut pas dépendre de l'OS) ; JetBrains Mono reste installée après désinstallation (inoffensif).
  - **Limite** : avec le VS Code « System setup » du travail, Islands+ ne peut rien modifier sans droits admin. Il faut passer au « User setup », ou masquer à la main la branche native (clic droit sur la barre d'état, une seule fois).
- [x] **2. Vue Commit** : fichiers triés par ordre alphabétique du nom (insensible à la casse, file2 avant file10), puis par dossier, dans chaque changelist et dans Unversioned Files.
- [x] **3. Database : choix des bases et des schémas** (source › base › schéma ; clic droit ou icône ✓☰ sur la source › « Choose Databases… », sur une base › « Choose Schemas… » ; une session par base ; l'ancien champ « Schemas » du formulaire est repris automatiquement) :
  - afficher toutes les bases du serveur, pas seulement celle de la connexion ;
  - choisir par cases à cocher les bases affichées (pas forcément toutes) ;
  - pour chaque base, choisir les schémas affichés par clic droit (« N of M », sélection par cases à cocher, comme IntelliJ) ;
  - le sélecteur des fichiers `.sql` suit ce choix.
- [x] **4. Maven** : tool window Maven comme IntelliJ :
  - Lifecycle (clean, validate, compile, test, package, verify, install…) ;
  - Plugins et Dependencies ;
  - double-clic pour lancer, Reload, options Offline et Skip Tests ;
  - goals dans le widget Run.
  - Fait : Profiles à cocher, projets et modules imbriqués, Lifecycle, Plugins (goals des plugins courants), Dependencies directes, double-clic ou ▶ pour lancer, « Execute Maven Goal… », Reload, Offline, Skip Tests, wrapper `mvnw` utilisé s'il existe. Chaque goal lancé devient une configuration temporaire du widget Run (5 dernières, comme IntelliJ). **Écarts** : pas de pom effectif (plugins hérités du parent non listés), dépendances directes seulement (pas d'arbre transitif), le bouton Debug lance le goal sans débogueur.
- [x] **5. Widget de branche en un seul bloc** : branche, ↙ entrants, ↗ sortants et icône de fetch dans une seule entrée cliquable. Le clic ouvre le popup Git : Update, Commit, Push, Fetch, nouvelle branche, branches locales et distantes. Fait ; **écart** : sans Islands+, les compteurs ↙/↗ ne sont plus colorés (une entrée de barre d'état n'a qu'une couleur) ; avec Islands+, ils restent bleu / vert.
- [x] **6. Proposer les extensions Java officielles, et seulement elles** :
  - quand un projet Java / Maven est ouvert, une fenêtre propose une petite liste à cocher, jamais une installation forcée ;
  - **Language Support for Java** (Red Hat) : complétion, navigation, erreurs ;
  - **Debugger for Java** (Microsoft) : lancement et débogage, nécessaire au point 7 ;
  - ~~Spring Boot Tools~~ : retiré des recommandations (lourd, souvent bloqué au boulot ; la complétion `application.properties` est faite par UnIntelliJ) ;
  - pas d'« Extension Pack for Java », ni d'IntelliCode, ni de Maven for Java (la tool window Maven est la nôtre, elle appelle `mvn`).
  - Fait : proposition à l'ouverture d'un projet Java (pom.xml, build.gradle ou .java), boutons Choisir… / Pas maintenant / Ne plus demander ; commande « Install Java Extensions… ».
- [x] **7. Lancer les configurations Eclipse du dépôt** (`*.launch`) depuis le widget Run et avec ▶, sans rien écrire dans le dépôt :
  - Java Application : classe main, arguments, VM args, variables d'environnement, dossier de travail ;
  - Maven (m2e) : goals et profils ;
  - JUnit ;
  - variables Eclipse (`${workspace_loc:…}`, `${project_loc}`…) traduites ; les éléments non pris en charge sont signalés.
  - Fait et vérifié : groupe « Eclipse Launch Configurations » dans le widget Run ; Java Application et Spring Boot (profil ajouté), Remote Java Application (attache du débogueur), Maven m2e, JUnit (via Surefire). Le projet Java est retrouvé via le débogueur (le nom Eclipse peut différer de l'artifactId). **Écarts** : types serveur (Tomcat…) non pris en charge (message) ; Debug d'un launch Maven/JUnit lance sans débogueur.
  - Sans Debugger for Java : lanceur intégré (Maven `compile dependency:build-classpath`, `-pl … -am`, puis `java`), aussi pour le ▶ de `main` ; Debug = port JDWP 5005 ouvert, sans points d'arrêt dans VS Code. **Écarts** : dépendances `provided` absentes du classpath ; classpath > 24 000 caractères passé par fichier `@args` (Java 9+) ; plugin `maven-dependency-plugin` récupéré par Maven au premier lancement (dépôt d'entreprise).
- [x] **8. Git (historique) à gauche** : tool window Git déplacée du panneau du bas vers la barre de gauche, icône Git d'IntelliJ, Alt+9 / ⌘9 ; mise en page compacte dans la colonne (commits en haut, fichiers et message dessous).

## Fiche Marketplace (décidé le 2026-12-16, publié en 0.9.7)

Nom conservé : « UnIntelliJ ». Plan validé par Tom :

- [x] **Phrase courte** (`description` de `package.json`) : « IntelliJ IDEA's New UI for VS Code: Islands themes, IntelliJ keymaps, Search Everywhere, Commit, Git, Maven and Database tool windows. »
- [x] **README** : garder l'accroche (« for when you have to use VS Code but your fingers still think in JetBrains shortcuts »). Ajouter dans la liste du haut la fenêtre **Database** (éditeur de tables), le **lecteur de PDF local** et les **packs d'extensions**. Regrouper en blocs : recherche et navigation · look (thèmes, icônes) · Git et Commit · outils (Maven, npm, Database) · réglages.
- [x] **Section Install** : « Install from the Marketplace » en premier, le `.vsix` en repli.
- [x] **Mention de marque** en bas du README : « UnIntelliJ is an independent project. It is not affiliated with or endorsed by JetBrains. IntelliJ IDEA is a trademark of JetBrains s.r.o. »
- [x] **Images** (aucune aujourd'hui). Clips filmés sur un profil VS Code vierge de test (aucun nom ni fichier de travail), convertis en **GIF** légers, rangés dans le dépôt et référencés en chemin relatif (vsce les réécrit avec l'URL du dépôt) ; les exclure du `.vsix` via `.vscodeignore`. Ordre : 1. Islands Dark/Light + icônes (avant/après) · 2. Search Everywhere (double Shift, `USvc`) · 3. Commit et changelists · 4. Git log avec graphe · 5. Fenêtre Settings · 6. Database et éditeur de tables · 7. Lecteur de PDF (zoom, recherche) · 8. Notifications des packs d'extensions · 9. Islands+ activé (optionnel).
- [x] Vérifier avant de publier : poids du README et des GIF, rendu sur la page du Marketplace, fait en 0.9.7.

## À vérifier (signalé le 2026-12-21)

- [x] Vue Projet « qui bugge avec deux fichiers ouverts » : en fait le premier clic était perdu dès que le focus était ailleurs (éditeur, terminal). Corrigé, test ajouté, vérifié dans VS Code ; publié en 0.9.7.

- [ ] Vue Projet vide au travail : cause trouvée et corrigée (rafraîchissement bloqué si un fichier changeait avant l'ouverture de la vue), à confirmer sur le poste après publication. Retour à l'ancienne vue seulement si ça persiste.

- [ ] Update Project (méthode « merge ») : échoue sur une branche qui a divergé quand `pull.rebase` n'est pas configuré dans Git (constaté dans la démo le 2026-12-21, message « Git: From … »). IntelliJ fusionne. À corriger.

- [ ] Push rejeté (en retard sur le distant) : simple notification d'erreur ; IntelliJ propose Merge / Rebase. À discuter.

- [ ] Merge en conflit : deux notifications UnIntelliJ pour le même conflit (« Merge stopped on conflicts » et « Merge conflicts in 1 file »).

- [x] Redémarrage qui rouvre l'Explorer : c'est VS Code (il ne restaure la barre latérale qu'au rechargement de la fenêtre). UnIntelliJ rouvre maintenant la vue laissée (Projet, Commit, Database, Maven). Vérifié par redémarrages dans VS Code 1.151.1 ; publié en 0.9.9, à confirmer sous Windows. L'Explorer peut apparaître un court instant avant.

- [ ] Islands+ : erreurs VS Code « insertBefore … not a child of this node » (renderer.log) : déplacer les entrées de la barre d'état vers la barre de titre casse l'ajout des entrées suivantes (le fil d'Ariane et le compteur d'erreurs manquent).
