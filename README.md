# IVAO Strip Board

Tableau de strips pour Windows. Tauri 2 embarque une interface HTML, CSS et JavaScript. Le backend Rust lit le flux TCP d’Aurora avec Tokio et enregistre la configuration et les placements.

## Lancer sous Windows

Installer Rust stable avec la cible MSVC, les outils de compilation Visual Studio pour C++ et le runtime Microsoft Edge WebView2. Voir les [prérequis Tauri pour Windows](https://v2.tauri.app/start/prerequisites/).

Depuis la racine du dépôt, ouvrir `run_stripboard.bat` ou exécuter :

```powershell
cargo run --locked --manifest-path src-tauri/Cargo.toml
```

Pour produire le binaire Windows, utiliser `cargo build --release --locked --manifest-path src-tauri/Cargo.toml`. Il se trouve dans `src-tauri/target/release/ivao-strip-board.exe`. Pour générer un installateur NSIS, installer la CLI avec `cargo install tauri-cli --version "^2" --locked` puis lancer `cargo tauri build` depuis la racine.

## Utilisation

Chaque nouveau tableau est vierge. Cliquer sur **Configurer ce tableau**, puis **+ Colonne** et **+ BAY**. Le bouton **+** près des onglets crée un autre tableau. Dans **Profils**, sélectionnez une page pour la modifier, utilisez **+ Page** pour en ajouter une ou **Supprimer la page** pour la retirer. Confirmez la suppression puis cliquez sur **Enregistrer**. **Annuler** abandonne les changements du profil. La dernière page reste disponible et peut être vidée. Chaque tableau conserve sa disposition et sa source de trafic, aérodrome ou volume iATFM. Les anciens tableaux configurés restent disponibles.

Dans **Profils**, choisir **+ Aéroport** puis saisir le code OACI pour copier la disposition affichée. Chaque terrain retrouve ses onglets, ses volumes et sa dernière page. Aurora fournit la station via `#CONN`. Par exemple, `LFPG_TWR` ouvre LFPG. Pour une station régionale, saisir son indicatif complet dans le profil. Le changement manuel reste actif jusqu’au prochain changement de station ou à la reconnexion. Le serveur utilisé est [iATFM](http://panel.multiblock.fr:25585/fmp). Le tableau utilise les routes FMP catalogue, volume-info et flights. Il interroge les prévisions toutes les 30 secondes et vérifie chaque seconde les seuils d’impression en UTC.

Les tableaux acceptent quatre colonnes de cinq BAY chacune. Glisser les séparateurs pour régler les hauteurs. Chaque BAY possède un nom et un filtre facultatif.

- **EVL** accueille les vols en attente à H−30. La première EVL sans filtre reçoit les vols sans correspondance. Sans cette BAY, seuls les vols filtrés ou placés manuellement apparaissent.
- **RWY** garde un fond rouge et une hauteur de strip.
- **Libre** permet de classer les strips par déplacement manuel ou par filtre.
- **Aurora** passe au vert une fois la connexion TCP établie. En cas de coupure, le bouton redevient rouge et le client réessaie après cinq secondes. **+ Simuler** ajoute un vol de démonstration hors ligne.

### Partager avec une tablette ou un PC

Le partage démarre automatiquement avec Strip Board. Cliquer sur **Partage actif** pour afficher le lien. Le serveur utilise toujours le port TCP 8080. En cas d’indisponibilité du réseau ou du port, le partage réessaie toutes les cinq secondes. Sur la tablette ou le PC du même réseau, ouvrir le lien complet affiché ou saisir l’adresse locale (par exemple `http://192.168.1.25:8080/`) puis saisir le code à six chiffres affiché dans **Partage actif**. Après cinq erreurs, les tentatives de cet appareil sont suspendues pendant une minute.

Le navigateur pilote la même session que le PC. Les changements de page, les menus et les fenêtres de saisie sont communs. Les demandes SSR, les transferts et les autres commandes Aurora sont exécutés sur le PC. Sur écran tactile, déplacer un strip depuis une zone sans bouton, par exemple la route. Un appui long sur une case remplace le clic droit. Les sons restent sur le PC.

Le lien reste valable après redémarrage si l’adresse IP du PC reste identique. Toute personne disposant du lien peut piloter la session et ses réglages. Le trafic HTTP est en clair. Utiliser uniquement un réseau privé de confiance, sans redirection de port Internet. Vérifier si nécessaire que le pare-feu autorise l’application sur le réseau privé et que les appareils peuvent communiquer. La fermeture de Strip Board arrête le serveur.

À la première apparition de chaque strip sur un tableau, Windows joue le son intégré `hor.wav`. Les arrivées simultanées sont jouées successivement. Un déplacement, une actualisation ou une restauration ne déclenche pas de nouvelle lecture.

Un nouveau plan ou une révision du plan pour un même indicatif déclenche une nouvelle impression dans la fenêtre H−30. L’identifiant complet et la révision sont pris en compte. Les impressions précédentes restent consultables dans les archives.

Au premier chargement de chaque tableau, les vols déjà sortis du volume selon iATFM, ou déjà décollés au départ et posés à l’arrivée sur une source aérodrome, vont directement dans les archives sans son. Une entrée ultérieure dans le même volume reste éligible. L’état au sol seul ne suffit pas à confirmer un atterrissage.

### Archives de la session

Déposer un strip n’importe où sur le bandeau inférieur le retire du tableau courant. Un clic sur la poubelle en bas à droite ouvre les copies des strips affichés depuis l’ouverture de la fenêtre, y compris les vols sortis des prévisions. Chaque copie conserve la dernière BAY et les annotations. Un vol présent sur deux tableaux a une copie par tableau. Rechercher un indicatif, un terrain ou une BAY, ou filtrer par page et par état. Le bouton **Restaurer** est disponible depuis le tableau d’origine si le strip est encore éligible. Les archives résistent au rechargement de la fenêtre et expirent à sa fermeture.

### Approche et strips français

Dans **Profils**, saisir l’aéroport de la page, choisir son volume terminal ou la source aérodrome et enregistrer. Chaque page peut utiliser un terrain différent du profil Aurora actif. Le champ filtre de chaque BAY accepte un terrain avec ARR ou DEP et des points séparés par des espaces ou virgules. `LFPGARR, MOPAR LORNI` sélectionne les arrivées à LFPG via MOPAR ou LORNI. `LFPGDEP` sélectionne tous les départs de LFPG présents dans la source. Le premier filtre correspondant dans l’ordre des colonnes puis des BAY gagne. Un déplacement manuel est prioritaire.

Les cinq derniers chiffres du FPL ID figurent sous la WTC quand il est disponible. L’heure de première impression en UTC est affichée sous le niveau initial. Les points du profil iATFM se lisent de droite à gauche, avec le départ à droite ou la destination à gauche. La route affiche les cinq premiers points au départ, les cinq derniers à l’arrivée, terrain compris. Les points développés des procédures sont inclus même en l’absence de libellé SID ou STAR. Les points identifiés explicitement par la source portent un repère turquoise.

Le code SSR observé figure à droite de l’indicatif. Un clic demande un nouveau code à IVAO pour le terrain de la position (départ prioritaire). Configurer la variable d’environnement `IVAO_API_KEY` ou `IVAO_ACCESS_TOKEN` avant le lancement. Un clic droit permet la saisie manuelle ou le retour au code observé en vidant le champ. Le code demandé est partagé entre les pages pour le même vol, sans modification du transpondeur du pilote.

 Cliquer sur une estimée ou une case horaire pour inscrire l’heure UTC réelle soulignée. Le clic droit efface cette saisie. Les heures de transit utilisent entrée, contact, sortie et transfert. Le régime I, V ou S, la turbulence de sillage, la coordination, le cap ou point, le niveau autorisé, l’ATIS, le parking, la fréquence et la piste se saisissent en cliquant sur leur case. Les annotations restent locales à la position et au volume.

### Clairances et pistes

Saisir la coordination directement sur le strip. Entrée ou un clic ailleurs valide le texte, Échap annule. Les menus VIT, CAP et ALT proposent un crayon pour le texte libre. Les valeurs sont des annotations locales.

- **VIT** propose 160 à 300 kt par pas de 10, mLisse et mApp.
- **CAP** propose 005° à 360° par pas de 5 et les approches ILS, RNP, VOR et NDB. Pour un départ, choisir la piste entourée sur le strip puis ouvrir CAP. Les SID de cette piste qui rejoignent le premier point en route sont proposées entre les caps et les approches. Le catalogue est un instantané de la base locale iATFM, régénérable avec `python tests/build_sids.py chemin/vers/db_sid.json`. Le centrage suit la route sol Aurora ou le cap IVAO disponible.
- **ALT** utilise la TA et le TL de l’ATIS IVAO. Si les deux valeurs ne sont pas disponibles, saisir les limites de secours par terrain dans Profils. Les valeurs entre les limites sont barrées et indisponibles. Le niveau en vigueur est entouré. Un écart maximal de 100 ft sur un relevé Aurora marque le niveau comme atteint et le souligne. Tous les anciens niveaux restent visibles, entourés si atteints et barrés sinon. Les anciens caps et vitesses sont barrés. La molette permet de remonter dans une case lorsque son historique dépasse la hauteur disponible.
- **RWY** liste les sens de piste du terrain du vol. La BAY RUNWAY garde la hauteur d’un seul strip, quel que soit le nombre de pistes. Source des pistes ouvertes avec identifiants numériques, [OurAirports](https://ourairports.com/data/), extraction du 22 décembre 2026.

Le clic sur l’indicatif propose Assume et Release. L’application attend une confirmation Aurora. Le bouton Reset des menus CAP, ALT et VIT efface la valeur et son historique. Le menu parking repose sur les postes des fichiers de secteur Aurora France. Il écarte les places connues comme attribuées ou occupées par les autres vols du tableau, sans garantie de disponibilité réelle.

Fréq. liste les positions du terrain et les centres de sa FIR à partir des données Aurora et IVAO. Sélectionner un contrôleur déclenche immédiatement le transfert Aurora (#TRTR). Le strip affiche la fréquence et l’heure UTC après confirmation de la commande. En cas de refus, les valeurs précédentes sont conservées.

## Protocole Aurora

Activer **F7 → Other → 3rd Party Software Access → Yes** dans Aurora. Strip Board utilise automatiquement le protocole natif Aurora sur `127.0.0.1:1130`. Cette connexion locale est fixe. Le partage web utilise le port 8080.

Le décodage et les alias de champs se trouvent dans `src-tauri/src/aurora.rs`, la persistance dans `store.rs` et les commandes Tauri dans `main.rs`. L’interface et les règles de placement sont dans `ui/`.

## Tableau ADI/ENAC de Toulouse

La version Python intégrant le tableau LFBO et le protocole natif d’Aurora se trouve dans `legacy/`. Depuis la racine du dépôt, exécuter `cd legacy` puis `python -m stripboard` avec Python 3.11 ou supérieur et Tkinter. Dans Aurora, activer **F7 → Other → 3rd Party Software Access → Yes**, puis renseigner le port **1130** dans la configuration de cette version. Sélectionner une position associée à LFBO puis cliquer sur **Tableau de strip**. Depuis `legacy/`, lancer les tests avec `python -m unittest discover -s tests -v`.

Le tableau LFBO et ses interactions sont décrits dans [la documentation ADI/ENAC](docs/ADI_BOARD.md).

## Tests

```powershell
cargo test --locked --manifest-path src-tauri/Cargo.toml
node --test tests/board.test.mjs
```

Node.js sert uniquement aux tests du tableau.
