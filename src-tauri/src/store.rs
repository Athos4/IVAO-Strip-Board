use serde::{de::DeserializeOwned, Deserialize, Serialize};
use std::{collections::BTreeMap, fs, io, path::PathBuf};

#[derive(Serialize, Deserialize)]
pub struct Position {
    pub name: String,
    pub airports: Vec<String>,
}

#[derive(Serialize, Deserialize)]
pub struct Settings {
    pub selected_position: String,
    pub positions: Vec<Position>,
}
impl Default for Settings {
    fn default() -> Self {
        Self {
            selected_position: "PARIS_APP".into(),
            positions: vec![Position {
                name: "PARIS_APP".into(),
                airports: ["LFPG", "LFPO", "LFPB"].map(String::from).to_vec(),
            }],
        }
    }
}
impl Settings {
    pub fn valid(&self) -> bool {
        self.positions
            .iter()
            .any(|p| p.name == self.selected_position)
            && self.positions.iter().all(|p| !p.name.trim().is_empty())
    }
}
fn one() -> u8 {
    1
}
#[derive(Serialize, Deserialize, Debug, PartialEq)]
pub struct Placement {
    pub row: u8,
    pub column: u8,
    #[serde(default = "one")]
    pub span: u8,
}
pub type Layout = BTreeMap<String, Placement>;
pub struct Store(pub PathBuf);
impl Store {
    pub fn profile() -> io::Result<Self> {
        if let Some(dir) = std::env::var_os("APPDATA") {
            return Ok(Self(PathBuf::from(dir).join("IVAO Strip Board")));
        }
        std::env::home_dir()
            .map(|dir| Self(dir.join(".ivao-strip-board")))
            .ok_or_else(|| io::Error::other("Profil utilisateur introuvable"))
    }
    pub fn load<T: DeserializeOwned + Default>(&self, name: &str) -> io::Result<T> {
        match fs::File::open(self.0.join(name)) {
            Ok(file) => Ok(serde_json::from_reader(file).unwrap_or_default()),
            Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(T::default()),
            Err(e) => Err(e),
        }
    }
    pub fn save(&self, name: &str, data: &impl Serialize) -> io::Result<()> {
        fs::create_dir_all(&self.0)?;
        let mut file = tempfile::NamedTempFile::new_in(&self.0)?;
        serde_json::to_writer_pretty(&mut file, data)?;
        file.as_file().sync_all()?;
        file.persist(self.0.join(name))?;
        Ok(())
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn ignore_legacy_connection_settings() {
        let settings: Settings = serde_json::from_str(r#"{"host":"other","port":8000,"positions":[{"name":"LFPG","airports":["LFPG"]}],"selected_position":"LFPG"}"#).unwrap();
        assert!(settings.valid());
        let saved = serde_json::to_value(settings).unwrap();
        assert!(saved.get("port").is_none() && saved.get("host").is_none());
    }
    #[test]
    fn legacy_layout_round_trip() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store(dir.path().into());
        fs::write(
            dir.path().join("layout.json"),
            r#"{"AFR1":{"row":2,"column":1}}"#,
        )
        .unwrap();
        let mut layout: Layout = store.load("layout.json").unwrap();
        assert_eq!(layout["AFR1"].span, 1);
        layout.get_mut("AFR1").unwrap().span = 2;
        store.save("layout.json", &layout).unwrap();
        assert_eq!(store.load::<Layout>("layout.json").unwrap(), layout);
    }
}
