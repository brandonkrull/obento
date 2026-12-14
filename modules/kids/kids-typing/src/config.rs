//! Grown-up settings, read from the first config file that exists.

use std::fs;
use std::io;
use std::path::PathBuf;

use serde::Deserialize;

#[derive(Clone, Debug, Default, PartialEq, Eq, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct Config {
    /// Show a "Turn off the computer" choice that runs `systemctl poweroff`.
    pub power_off: bool,
}

pub struct LoadedConfig {
    pub config: Config,
    pub notice: Option<String>,
}

pub fn load(candidates: &[PathBuf]) -> LoadedConfig {
    for path in candidates {
        let text = match fs::read_to_string(path) {
            Ok(text) => text,
            Err(error) if error.kind() == io::ErrorKind::NotFound => continue,
            Err(error) => {
                return with_notice(format!(
                    "Settings in {} could not be read: {error}",
                    path.display()
                ));
            }
        };
        return match toml::from_str(&text) {
            Ok(config) => LoadedConfig {
                config,
                notice: None,
            },
            Err(error) => with_notice(format!(
                "Settings in {} were ignored: {}",
                path.display(),
                error.message()
            )),
        };
    }
    LoadedConfig {
        config: Config::default(),
        notice: None,
    }
}

fn with_notice(notice: String) -> LoadedConfig {
    LoadedConfig {
        config: Config::default(),
        notice: Some(notice),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_first_existing_file_wins() {
        let dir = tempfile::tempdir().unwrap();
        let user = dir.path().join("user.toml");
        let system = dir.path().join("system.toml");
        fs::write(&system, "power_off = true").unwrap();
        assert!(load(&[user.clone(), system.clone()]).config.power_off);
        fs::write(&user, "power_off = false").unwrap();
        assert!(!load(&[user, system]).config.power_off);
    }

    #[test]
    fn no_file_means_defaults() {
        let loaded = load(&[PathBuf::from("/nonexistent/kids-typing.toml")]);
        assert_eq!(loaded.config, Config::default());
        assert!(loaded.notice.is_none());
    }

    #[test]
    fn invalid_settings_fall_back_to_defaults_with_a_notice() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("config.toml");
        fs::write(&path, "power_of = true").unwrap();
        let loaded = load(&[path]);
        assert_eq!(loaded.config, Config::default());
        assert!(loaded.notice.unwrap().contains("ignored"));
    }
}
