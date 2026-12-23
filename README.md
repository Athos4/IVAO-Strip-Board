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

Cliquer sur **+** à côté des onglets, saisir un nom unique et sélectionner SOL, LOC ou APP. La nouvelle page copie les colonnes du modèle et conserve ses propres placements, annotations, filtres et volume. Pour une page APP, sélectionner ensuite le volume. Les pages sont enregistrées localement.

Dans **Profils**, choisir **+ Aéroport** puis saisir le code OACI pour copier la disposition affichée. Chaque terrain retrouve ses onglets, ses volumes et sa dernière page. Aurora fournit la station via `#CONN`. Par exemple, `LFPG_TWR` ouvre LFPG. Pour une station régionale, saisir son indicatif complet dans le profil. Le changement manuel reste actif jusqu’au prochain changement de station ou à la reconnexion. Le serveur utilisé est [iATFM](http://panel.multiblock.fr:25585/fmp). Le tableau utilise les routes FMP catalogue, volume-info et flights. Il interroge les prévisions toutes les 30 secondes et vérifie chaque seconde les seuils d’impression en UTC.

- **SOL** regroupe les arrivées et départs à H−30 dans EVL. La deuxième colonne contient Roulage et Repoussage, la troisième IFR clairé.
- **LOC** regroupe les arrivées et les départs à H−30 dans la colonne EVL. RUNWAY conserve un fond rouge et une hauteur d’un strip.
- **APP** utilise le volume choisi dans la liste iATFM. Les vols apparaissent 30 minutes avant leur entrée prévue. Les départs des terrains de la position apparaissent seulement après confirmation du décollage dans la même BAY EVL que les arrivées et les survols.
- **Profils** permet d’ajouter jusqu’à quatre colonnes de cinq BAY chacune. Glisser la séparation entre deux BAY pour régler leur hauteur. RUNWAY est également disponible sur APP. EVL regroupe tous les vols en attente dans une seule pile.
- **Aurora** passe au vert une fois la connexion TCP établie. En cas de coupure, le bouton redevient rouge et le client réessaie après cinq secondes. **+ Simuler** ajoute un vol de démonstration hors ligne.

### Partager avec une tablette ou un PC

Sur le poste principal, choisir **Partager**, vérifier le port TCP (8080 par défaut), puis **Démarrer le partage**. Le port est mémorisé. Si le port est occupé, choisir un autre numéro. Sur la tablette ou le PC du même réseau, ouvrir le lien complet affiché ou saisir l’adresse locale (par exemple `http://192.168.1.25:8080/`) puis coller la clé située après `#`.

Le navigateur pilote la même session que le PC. Les changements de page, les menus et les fenêtres de saisie sont communs. Les demandes SSR, les transferts et les autres commandes Aurora sont exécutés sur le PC. Sur écran tactile, déplacer un strip depuis une zone sans bouton, par exemple la route. Un appui long sur une case remplace le clic droit. Les sons restent sur le PC.

Le partage est désactivé au démarrage. Toute personne disposant du lien peut piloter la session et ses réglages. Le trafic HTTP est en clair. Utiliser uniquement un réseau privé de confiance, sans redirection de port Internet. Vérifier si nécessaire que le pare-feu autorise l’application sur le réseau privé et que les appareils peuvent communiquer. **Arrêter le partage** invalide le lien.

À la première apparition de chaque strip sur un tableau SOL, LOC ou APP, Windows joue le son intégré `hor.wav`. Les arrivées simultanées sont jouées successivement. Un déplacement, une actualisation ou une restauration ne déclenche pas de nouvelle lecture.

### Archives de la session

Glisser un strip sur la poubelle en bas à droite le retire du tableau courant. Un clic sur cette icône ouvre les copies des strips affichés depuis l’ouverture de la fenêtre, y compris les vols sortis des prévisions. Chaque copie conserve la dernière BAY et les annotations. Un vol présent en LOC et APP a une copie par tableau. Rechercher un indicatif, un terrain ou une BAY, ou filtrer par page et par état. Le bouton **Restaurer** est disponible depuis le tableau d’origine si le strip est encore éligible. Les archives résistent au rechargement de la fenêtre et expirent à sa fermeture.

### Approche et strips français

La sélection APP exige le préfixe OACI du terrain contrôlé, un volume terminal et au moins un secteur élémentaire (ES) confirmé par iATFM. Les restrictions de niveau et les tours identifiées par TWR ou TOWER sont exclues. Le catalogue ne fournit pas de marqueur APP exclusif.

Dans Profils sur APP, saisir `OKIPA, BANOX` dans le champ Points de route pour trier les vols qui passent par l’un de ces points. Le tableau compare les noms complets de la route et du profil ETFMS. La première colonne correspondante reçoit le strip dans sa BAY Pending ou sa première BAY. Les déplacements manuels priment. Les vols sans correspondance restent dans EVL.

La case inférieure gauche indique le niveau maximal déposé, changements de niveau de la route inclus. Les strips utilisent Consolas. Le tableau affiche l’heure de départ du plan IVAO en UTC et le sillage de l’appareil. Les quatre premiers points (quatre derniers en arrivée) se lisent de droite à gauche. Le code OACI de destination apparaît à gauche en arrivée, celui du départ à droite en départ. Le profil ETFMS ne distingue pas les procédures. Seuls les points nommés dans la route déposée sont retenus, ce qui exclut également les points intermédiaires implicites des voies aériennes.

Le code SSR observé figure à droite de l’indicatif. Un clic demande un nouveau code à IVAO pour le terrain de la position (départ prioritaire). Configurer la variable d’environnement `IVAO_API_KEY` ou `IVAO_ACCESS_TOKEN` avant le lancement. Un clic droit permet la saisie manuelle ou le retour au code observé en vidant le champ. Le code demandé est partagé entre LOC et APP pour le même vol, sans modification du transpondeur du pilote.

 Cliquer sur une estimée ou une case horaire pour inscrire l’heure UTC réelle soulignée. Le clic droit efface cette saisie. Les heures de transit utilisent entrée, contact, sortie et transfert. Le régime I, V ou S, la turbulence de sillage, la coordination, le cap ou point, le niveau autorisé, l’ATIS, le parking, la fréquence et la piste se saisissent en cliquant sur leur case. Les annotations restent locales à la position et au volume.

### Clairances et pistes

Saisir la coordination directement sur le strip. Entrée ou un clic ailleurs valide le texte, Échap annule. Les menus VIT, CAP et ALT proposent un crayon pour le texte libre. Les valeurs sont des annotations locales.

- **VIT** propose 160 à 300 kt par pas de 10, mLisse et mApp.
- **CAP** propose 005° à 360° par pas de 5 et les approches ILS, RNP, VOR et NDB. Le centrage suit la route sol Aurora ou le cap IVAO disponible.
- **ALT** utilise la TA et le TL de l’ATIS IVAO. Si les deux valeurs ne sont pas disponibles, saisir les limites de secours par terrain dans Profils. Les valeurs entre les limites sont barrées et indisponibles. Le niveau en vigueur est entouré. Un écart maximal de 100 ft sur un relevé Aurora marque le niveau comme atteint et le souligne. Tous les anciens niveaux restent visibles, entourés si atteints et barrés sinon. Les anciens caps et vitesses sont barrés. La molette permet de remonter dans une case lorsque son historique dépasse la hauteur disponible.
- **RWY** liste les sens de piste du terrain du vol. La BAY RUNWAY garde la hauteur d’un seul strip, quel que soit le nombre de pistes. Source des pistes ouvertes avec identifiants numériques, [OurAirports](https://ourairports.com/data/), extraction du 22 décembre 2026.

Le clic sur l’indicatif propose Assume et Release. L’application attend une confirmation Aurora. Le bouton Reset des menus CAP, ALT et VIT efface la valeur et son historique. Le menu parking repose sur les postes des fichiers de secteur Aurora France. Il écarte les places connues comme attribuées ou occupées par les autres vols du tableau, sans garantie de disponibilité réelle.

Fréq. liste les positions du terrain et les centres de sa FIR à partir des données Aurora et IVAO. Sélectionner un contrôleur déclenche immédiatement le transfert Aurora (#TRTR). Le strip affiche la fréquence et l’heure UTC après confirmation de la commande. En cas de refus, les valeurs précédentes sont conservées.

## Protocole Aurora

Activer **F7 → Other → 3rd Party Software Access → Yes** dans Aurora et choisir le port TCP **1130** dans les options. La connexion est automatique. Le client interroge `#TR` et `#TRPOS` toutes les cinq secondes. Le protocole Aurora fonctionne aussi sur un port personnalisé. Choisir JSON explicitement pour un flux UTF-8 par ligne. Exemple de création ou de mise à jour suivi d’une suppression :

```jsonl
{"type":"strip","callsign":"AFR123","departure":"LFPG","arrival":"LFPO","aircraft":"A320","route":"OKIPA DCT","level":"FL120"}
{"type":"delete","callsign":"AFR123"}
```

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
