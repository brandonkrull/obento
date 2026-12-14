//! The little world a new home starts with. Planting only adds what's missing; it never
//! changes or replaces anything already there.

use super::files::{FileProblem, Files, Kind};
use super::path::HomePath;

const FOLDERS: &[&str] = &["garden", "garden/pond", "treehouse", "treehouse/box"];

const FILES: &[(&str, &str)] = &[
    (
        "hello.txt",
        "Hi! I'm Pip the cat.\nThis is your home. It has folders to explore.\nType ls to look around, and cd to go into a folder.\n",
    ),
    (
        "garden/flower.txt",
        "A big red flower is growing here.\nIt smells like strawberries!\n",
    ),
    (
        "garden/pond/frog.txt",
        "Ribbit! I'm Fred the frog.\nI heard there is treasure in the treehouse...\n",
    ),
    (
        "treehouse/note.txt",
        "Psst! Look inside the box.\nTry: cd box\n",
    ),
    (
        "treehouse/box/treasure.txt",
        "      _________\n     /  * * *  \\\n    |===========|\n    |   $ $ $   |\n    |___________|\n\nYou found the treasure!\nYou are a real explorer!\n",
    ),
];

pub fn plant(files: &mut dyn Files) -> Result<(), FileProblem> {
    let at = |path: &str| {
        HomePath::home()
            .resolve(path)
            .map_err(|_| FileProblem::Protected)
    };
    for folder in FOLDERS {
        let path = at(folder)?;
        if is_free_spot(files, &path) {
            files.make_folder(&path)?;
        }
    }
    for (file, text) in FILES {
        let path = at(file)?;
        if is_free_spot(files, &path) {
            files.write(&path, text, false)?;
        }
    }
    Ok(())
}

/// Nothing is there yet and its folder exists, so planting here changes nothing of the child's.
fn is_free_spot(files: &dyn Files, path: &HomePath) -> bool {
    files.kind(path).is_none()
        && files.kind(&path.parent().unwrap_or_default()) == Some(Kind::Folder)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::shell::files::MemoryFiles;

    #[test]
    fn planting_fills_an_empty_home() {
        let mut files = MemoryFiles::default();
        plant(&mut files).unwrap();
        let treasure = HomePath::home()
            .resolve("treehouse/box/treasure.txt")
            .unwrap();
        assert!(files.read(&treasure).unwrap().contains("treasure"));
    }

    #[test]
    fn planting_never_replaces_what_is_there() {
        let mut files = MemoryFiles::default();
        let hello = HomePath::home().resolve("hello.txt").unwrap();
        files.write(&hello, "my own words", false).unwrap();
        let garden = HomePath::home().resolve("garden").unwrap();
        files.write(&garden, "a file named garden", false).unwrap();
        plant(&mut files).unwrap();
        assert_eq!(files.read(&hello).unwrap(), "my own words");
        assert_eq!(files.read(&garden).unwrap(), "a file named garden");
    }
}
