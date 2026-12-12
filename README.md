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

Dans **Configuration**, saisir l’adresse et le port TCP d’Aurora et définir une position par ligne, par exemple `PARIS_APP = LFPG, LFPO, LFPB`. Une liste vide accepte tous les aéroports. Choisir la position dans le tableau pour afficher les vols au départ ou à destination des aéroports associés.

**Connecter** ouvre la connexion avec les paramètres enregistrés. **+ Simuler un vol** permet d’utiliser le tableau hors ligne. Les nouveaux strips rejoignent la colonne **Non traité**. Glisser un strip dans une case libre ou double-cliquer dessus pour changer sa largeur. Lorsque les huit cases de la colonne sont occupées, le tableau indique le nombre de vols en attente et les affiche à mesure que des places se libèrent.

La version Rust relit directement `settings.json` et `layout.json` dans `%APPDATA%\IVAO Strip Board`, le dossier de la version Python. La disposition est réappliquée lorsque les indicatifs réapparaissent.

## Protocole Aurora

L’adaptateur attend un objet JSON UTF-8 par ligne. Exemple de création ou de mise à jour suivi d’une suppression :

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
