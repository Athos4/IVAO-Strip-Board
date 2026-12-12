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

Dans **Options**, renseigner les positions (par exemple `LFPG_TWR = LFPG`). Le serveur utilisé est [iATFM](http://panel.multiblock.fr:25585/fmp). Le tableau utilise les routes FMP catalogue, volume-info et flights. Il interroge les prévisions toutes les 30 secondes et vérifie chaque seconde les seuils d’impression en UTC.

- **LOC** utilise les volumes aérodrome des codes OACI de la position. Les départs apparaissent dans PENDING OUTBOUNDS à ETD − 30 min et les arrivées dans PENDING INBOUNDS à ETA − 30 min. Un volume manquant est signalé en bas du tableau.
- **APP** utilise le volume choisi dans la liste iATFM. Les vols apparaissent 30 minutes avant leur entrée prévue. Les départs des terrains de la position vont dans PENDING OUTBOUNDS, les autres vols, survols compris, dans PENDING INBOUNDS.
- **Options** permet de saisir une ligne par colonne (trois maximum par page) et de séparer les BAY avec `|`. Garder les deux noms PENDING obligatoires. Glisser un strip dans une BAY ou entre deux strips de la même pile. Le trait turquoise indique la position de dépôt. Les strips restent au format large. Une barre de défilement horizontale apparaît si nécessaire. Les anciennes colonnes au-delà de la troisième sont regroupées dans celle-ci avec leurs BAY et leurs filtres. Les colonnes sont propres à chaque page, les déplacements à chaque position et volume. Le stockage local de WebView2 conserve ces choix. Les anciennes coordonnées de grille ne sont plus utilisées.
- **Connecter Aurora** complète les strips prévus avec les informations de type, niveau et route. Aurora seul ne fournit pas les horaires iATFM. **+ Simuler** ajoute un vol de démonstration hors ligne.

### Approche et strips français

La sélection APP retient les volumes terminaux avec secteurs, hors restrictions de niveau et tours identifiées par TWR ou TOWER. Le catalogue ne fournit pas de marqueur APP exclusif.

Dans les options APP, préfixer une ligne par `[OKIPA, BANOX]` pour trier les vols qui passent par l’un de ces points. Le tableau compare les noms complets de la route et du profil ETFMS. La première colonne correspondante reçoit le strip dans sa BAY Pending ou sa première BAY. Les déplacements manuels priment. Conserver une colonne sans filtre pour voir aussi les vols sans correspondance.

Les strips utilisent Sometype Mono, police des modèles du dépôt, livrée sous licence OFL. Le tableau affiche l’heure de départ du plan IVAO en UTC et le sillage de l’appareil. Les quatre premiers points (quatre derniers en arrivée) se lisent de droite à gauche. Le profil ETFMS ne distingue pas les procédures. Seuls les points nommés dans la route déposée sont retenus, ce qui exclut également les points intermédiaires implicites des voies aériennes.

Le code SSR observé figure à droite de l’indicatif. Un clic demande un nouveau code à IVAO pour le terrain de la position (départ prioritaire). Configurer la variable d’environnement `IVAO_API_KEY` ou `IVAO_ACCESS_TOKEN` avant le lancement. Un clic droit permet la saisie manuelle ou le retour au code observé en vidant le champ. Le code demandé est partagé entre LOC et APP pour le même vol, sans modification du transpondeur du pilote.

 Cliquer sur une estimée ou une case horaire pour inscrire l’heure UTC réelle soulignée. Le clic droit efface cette saisie. Les heures de transit utilisent entrée, contact, sortie et transfert. Le régime I, V ou S, la turbulence de sillage, la coordination, le cap ou point, le niveau autorisé, l’ATIS, le parking, la fréquence et la piste se saisissent en cliquant sur leur case. Les annotations restent locales à la position et au volume.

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
