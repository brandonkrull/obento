//! XDG base directories. Absolute values are honored; empty or relative ones are ignored.

use std::env;
use std::ffi::OsString;
use std::path::PathBuf;

pub const APP_DIR: &str = "kids-typing";
pub const SYSTEM_CONFIG: &str = "/etc/kids-typing/config.toml";

pub fn data_dir() -> Option<PathBuf> {
    base_dir(
        env::var_os("XDG_DATA_HOME"),
        env::var_os("HOME"),
        ".local/share",
    )
    .map(|dir| dir.join(APP_DIR))
}

pub fn config_dir() -> Option<PathBuf> {
    base_dir(
        env::var_os("XDG_CONFIG_HOME"),
        env::var_os("HOME"),
        ".config",
    )
    .map(|dir| dir.join(APP_DIR))
}

/// Config files in search order: the user's own settings first, then the system-wide default.
pub fn config_files() -> Vec<PathBuf> {
    config_dir()
        .map(|dir| dir.join("config.toml"))
        .into_iter()
        .chain([PathBuf::from(SYSTEM_CONFIG)])
        .collect()
}

fn base_dir(xdg: Option<OsString>, home: Option<OsString>, fallback: &str) -> Option<PathBuf> {
    absolute(xdg).or_else(|| absolute(home).map(|home| home.join(fallback)))
}

fn absolute(value: Option<OsString>) -> Option<PathBuf> {
    value.map(PathBuf::from).filter(|path| path.is_absolute())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn os(value: &str) -> Option<OsString> {
        Some(OsString::from(value))
    }

    #[test]
    fn an_absolute_xdg_value_wins_over_home() {
        assert_eq!(
            base_dir(os("/data"), os("/home/kid"), ".local/share"),
            Some(PathBuf::from("/data"))
        );
    }

    #[test]
    fn empty_or_relative_xdg_values_fall_back_to_home() {
        let expected = Some(PathBuf::from("/home/kid/.local/share"));
        assert_eq!(base_dir(os(""), os("/home/kid"), ".local/share"), expected);
        assert_eq!(
            base_dir(os("relative/dir"), os("/home/kid"), ".local/share"),
            expected
        );
        assert_eq!(base_dir(None, os("/home/kid"), ".local/share"), expected);
    }

    #[test]
    fn no_usable_location_gives_none() {
        assert_eq!(base_dir(None, None, ".config"), None);
        assert_eq!(base_dir(os("x"), os("relative-home"), ".config"), None);
    }
}
