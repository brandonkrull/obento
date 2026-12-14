//! Saving and loading players. The file store writes atomically and never throws away
//! a save it cannot read: it moves it aside and says where it went.

use std::fmt;
use std::fs;
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use crate::domain::progress::{ROSTER_VERSION, Roster};

pub const FILE_NAME: &str = "players.json";

#[derive(Debug)]
pub enum StoreError {
    Io { path: PathBuf, source: io::Error },
    Encode(serde_json::Error),
    NewerVersion { path: PathBuf, version: u32 },
}

impl fmt::Display for StoreError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            StoreError::Io { path, source } => write!(f, "{}: {source}", path.display()),
            StoreError::Encode(source) => write!(f, "could not encode progress: {source}"),
            StoreError::NewerVersion { path, version } => {
                write!(
                    f,
                    "{} was saved by a newer version (format {version})",
                    path.display()
                )
            }
        }
    }
}

impl std::error::Error for StoreError {}

pub struct Loaded {
    pub roster: Roster,
    /// Something a grown-up should know about, such as a save that had to be set aside.
    pub notice: Option<String>,
}

pub trait RosterStore {
    fn load(&mut self) -> Result<Loaded, StoreError>;
    fn save(&mut self, roster: &Roster) -> Result<(), StoreError>;
}

/// Keeps progress only while the program runs; used when nothing can be saved.
#[derive(Default)]
pub struct MemoryStore {
    pub saved: Option<Roster>,
}

impl RosterStore for MemoryStore {
    fn load(&mut self) -> Result<Loaded, StoreError> {
        Ok(Loaded {
            roster: self.saved.clone().unwrap_or_default(),
            notice: None,
        })
    }

    fn save(&mut self, roster: &Roster) -> Result<(), StoreError> {
        self.saved = Some(roster.clone());
        Ok(())
    }
}

pub struct JsonFileStore {
    path: PathBuf,
    /// Set when the file on disk must not be overwritten (for example, a newer format).
    read_only: bool,
}

impl JsonFileStore {
    pub fn in_dir(dir: &Path) -> Self {
        Self {
            path: dir.join(FILE_NAME),
            read_only: false,
        }
    }

    fn set_aside(&self) -> Result<PathBuf, StoreError> {
        let stamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_or(0, |elapsed| elapsed.as_secs());
        let aside = self
            .path
            .with_file_name(format!("{FILE_NAME}.unreadable-{stamp}"));
        fs::rename(&self.path, &aside).map_err(|source| io_error(&self.path, source))?;
        Ok(aside)
    }
}

impl RosterStore for JsonFileStore {
    fn load(&mut self) -> Result<Loaded, StoreError> {
        let text = match fs::read_to_string(&self.path) {
            Ok(text) => text,
            Err(error) if error.kind() == io::ErrorKind::NotFound => {
                return Ok(Loaded {
                    roster: Roster::default(),
                    notice: None,
                });
            }
            Err(source) => return Err(io_error(&self.path, source)),
        };
        if let Some(version) = newer_version(&text) {
            self.read_only = true;
            return Err(StoreError::NewerVersion {
                path: self.path.clone(),
                version,
            });
        }
        match serde_json::from_str::<Roster>(&text) {
            Ok(roster) => Ok(Loaded {
                roster,
                notice: None,
            }),
            Err(_) => {
                let aside = self.set_aside()?;
                let notice = format!(
                    "Saved progress could not be read, so it was kept in {}.",
                    aside.display()
                );
                Ok(Loaded {
                    roster: Roster::default(),
                    notice: Some(notice),
                })
            }
        }
    }

    fn save(&mut self, roster: &Roster) -> Result<(), StoreError> {
        if self.read_only {
            return Err(StoreError::NewerVersion {
                path: self.path.clone(),
                version: roster.version,
            });
        }
        let dir = self.path.parent().unwrap_or(Path::new("."));
        create_private_dir(dir)?;
        let encoded = serde_json::to_vec_pretty(roster).map_err(StoreError::Encode)?;
        let temporary = self.path.with_file_name(format!("{FILE_NAME}.tmp"));
        write_synced(&temporary, &encoded).map_err(|source| io_error(&temporary, source))?;
        fs::rename(&temporary, &self.path).map_err(|source| io_error(&self.path, source))
    }
}

fn newer_version(text: &str) -> Option<u32> {
    let value: serde_json::Value = serde_json::from_str(text).ok()?;
    let version = u32::try_from(value.get("version")?.as_u64()?).ok()?;
    (version > ROSTER_VERSION).then_some(version)
}

fn write_synced(path: &Path, bytes: &[u8]) -> io::Result<()> {
    let mut file = fs::File::create(path)?;
    file.write_all(bytes)?;
    file.sync_all()
}

#[cfg(unix)]
fn create_private_dir(dir: &Path) -> Result<(), StoreError> {
    use std::os::unix::fs::DirBuilderExt;
    fs::DirBuilder::new()
        .recursive(true)
        .mode(0o700)
        .create(dir)
        .map_err(|source| io_error(dir, source))
}

#[cfg(not(unix))]
fn create_private_dir(dir: &Path) -> Result<(), StoreError> {
    fs::create_dir_all(dir).map_err(|source| io_error(dir, source))
}

fn io_error(path: &Path, source: io::Error) -> StoreError {
    StoreError::Io {
        path: path.to_path_buf(),
        source,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn roster_with(name: &str) -> Roster {
        let mut roster = Roster::default();
        roster.add_player(name).unwrap();
        roster
    }

    #[test]
    fn a_missing_file_is_an_empty_roster() {
        let dir = tempfile::tempdir().unwrap();
        let loaded = JsonFileStore::in_dir(&dir.path().join("kids-typing"))
            .load()
            .unwrap();
        assert_eq!(loaded.roster, Roster::default());
        assert!(loaded.notice.is_none());
    }

    #[test]
    fn saved_players_load_again() {
        let dir = tempfile::tempdir().unwrap();
        let mut store = JsonFileStore::in_dir(&dir.path().join("kids-typing"));
        store.save(&roster_with("Mia")).unwrap();
        assert_eq!(store.load().unwrap().roster, roster_with("Mia"));
    }

    #[cfg(unix)]
    #[test]
    fn the_data_directory_is_private() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        let data = dir.path().join("kids-typing");
        JsonFileStore::in_dir(&data)
            .save(&Roster::default())
            .unwrap();
        assert_eq!(
            fs::metadata(&data).unwrap().permissions().mode() & 0o777,
            0o700
        );
    }

    #[test]
    fn an_unreadable_save_is_kept_aside_not_overwritten() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join(FILE_NAME), "{ not json").unwrap();
        let mut store = JsonFileStore::in_dir(dir.path());
        let loaded = store.load().unwrap();
        assert_eq!(loaded.roster, Roster::default());
        assert!(loaded.notice.unwrap().contains("unreadable"));
        let kept: Vec<_> = fs::read_dir(dir.path())
            .unwrap()
            .map(|entry| entry.unwrap().file_name().into_string().unwrap())
            .filter(|name| name.starts_with("players.json.unreadable-"))
            .collect();
        assert_eq!(kept.len(), 1);
        assert_eq!(
            fs::read_to_string(dir.path().join(&kept[0])).unwrap(),
            "{ not json"
        );
    }

    #[test]
    fn a_save_from_a_newer_version_is_never_overwritten() {
        let dir = tempfile::tempdir().unwrap();
        let original = r#"{"version":99,"players":[]}"#;
        fs::write(dir.path().join(FILE_NAME), original).unwrap();
        let mut store = JsonFileStore::in_dir(dir.path());
        assert!(matches!(
            store.load(),
            Err(StoreError::NewerVersion { version: 99, .. })
        ));
        assert!(store.save(&roster_with("Mia")).is_err());
        assert_eq!(
            fs::read_to_string(dir.path().join(FILE_NAME)).unwrap(),
            original
        );
    }

    #[test]
    fn a_leftover_temporary_file_from_an_interrupted_save_is_ignored() {
        let dir = tempfile::tempdir().unwrap();
        let mut store = JsonFileStore::in_dir(dir.path());
        store.save(&roster_with("Mia")).unwrap();
        fs::write(
            dir.path().join(format!("{FILE_NAME}.tmp")),
            "{ half written",
        )
        .unwrap();
        assert_eq!(store.load().unwrap().roster, roster_with("Mia"));
        store.save(&roster_with("Leo")).unwrap();
        assert_eq!(store.load().unwrap().roster, roster_with("Leo"));
    }
}
