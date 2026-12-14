//! The child's files. Commands go through `Files`; `DiskFiles` keeps everything inside
//! the home folder, refuses symbolic links, never overwrites when moving, and puts
//! removed things in a trash a grown-up can restore from.

use std::fs;
use std::io::{self, Write};
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};

use super::path::HomePath;

pub const MAX_READ_BYTES: u64 = 64 * 1024;
pub const MAX_FILE_BYTES: u64 = 16 * 1024;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    Folder,
    File,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Entry {
    pub name: String,
    pub kind: Kind,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum FileProblem {
    Missing,
    NotAFolder,
    NotAFile,
    AlreadyThere,
    TooBig,
    IntoItself,
    Protected,
    Failed(String),
}

impl From<io::Error> for FileProblem {
    fn from(error: io::Error) -> Self {
        match error.kind() {
            io::ErrorKind::NotFound => FileProblem::Missing,
            io::ErrorKind::PermissionDenied => FileProblem::Protected,
            io::ErrorKind::AlreadyExists => FileProblem::AlreadyThere,
            _ => FileProblem::Failed(error.to_string()),
        }
    }
}

pub trait Files {
    fn kind(&self, path: &HomePath) -> Option<Kind>;
    /// Visible entries, folders first, each group sorted by name.
    fn list(&self, path: &HomePath) -> Result<Vec<Entry>, FileProblem>;
    fn read(&self, path: &HomePath) -> Result<String, FileProblem>;
    fn write(&mut self, path: &HomePath, text: &str, append: bool) -> Result<(), FileProblem>;
    fn make_folder(&mut self, path: &HomePath) -> Result<(), FileProblem>;
    /// Moves without ever replacing something that is already at `to`.
    fn rename(&mut self, from: &HomePath, to: &HomePath) -> Result<(), FileProblem>;
    fn trash(&mut self, path: &HomePath) -> Result<(), FileProblem>;
}

fn expect_kind(files: &dyn Files, path: &HomePath, wanted: Kind) -> Result<(), FileProblem> {
    match files.kind(path) {
        Some(kind) if kind == wanted => Ok(()),
        Some(Kind::Folder) => Err(FileProblem::NotAFile),
        Some(Kind::File) => Err(FileProblem::NotAFolder),
        None => Err(FileProblem::Missing),
    }
}

fn expect_free(files: &dyn Files, path: &HomePath) -> Result<(), FileProblem> {
    let parent = path.parent().ok_or(FileProblem::AlreadyThere)?;
    expect_kind(files, &parent, Kind::Folder)?;
    match files.kind(path) {
        Some(_) => Err(FileProblem::AlreadyThere),
        None => Ok(()),
    }
}

fn expect_writable(files: &dyn Files, path: &HomePath) -> Result<(), FileProblem> {
    match files.kind(path) {
        Some(Kind::Folder) => Err(FileProblem::NotAFile),
        Some(Kind::File) => Ok(()),
        None => expect_free(files, path),
    }
}

fn expect_movable(files: &dyn Files, from: &HomePath, to: &HomePath) -> Result<(), FileProblem> {
    if from.is_home() {
        return Err(FileProblem::Protected);
    }
    files.kind(from).ok_or(FileProblem::Missing)?;
    if to.starts_with(from) {
        return Err(FileProblem::IntoItself);
    }
    expect_free(files, to)
}

fn sort_entries(entries: &mut [Entry]) {
    entries.sort_by(|a, b| (a.kind == Kind::File, &a.name).cmp(&(b.kind == Kind::File, &b.name)));
}

pub struct DiskFiles {
    root: PathBuf,
    trash: PathBuf,
}

impl DiskFiles {
    pub fn new(root: PathBuf, trash: PathBuf) -> Self {
        Self { root, trash }
    }

    /// The real location, or `Protected` if any step on the way is a symbolic link.
    fn real(&self, path: &HomePath) -> Result<PathBuf, FileProblem> {
        let mut real = self.root.clone();
        for part in path.parts() {
            real.push(part);
            if fs::symlink_metadata(&real).is_ok_and(|meta| meta.file_type().is_symlink()) {
                return Err(FileProblem::Protected);
            }
        }
        Ok(real)
    }

    fn trash_slot(&self, name: &str) -> PathBuf {
        let stamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_or(0, |elapsed| elapsed.as_secs());
        (0..)
            .map(|n| {
                self.trash.join(if n == 0 {
                    format!("{stamp}-{name}")
                } else {
                    format!("{stamp}-{n}-{name}")
                })
            })
            .find(|slot| !slot.exists())
            .unwrap_or_else(|| self.trash.join(name))
    }
}

impl Files for DiskFiles {
    fn kind(&self, path: &HomePath) -> Option<Kind> {
        let meta = fs::symlink_metadata(self.real(path).ok()?).ok()?;
        if meta.is_dir() {
            return Some(Kind::Folder);
        }
        meta.is_file().then_some(Kind::File)
    }

    fn list(&self, path: &HomePath) -> Result<Vec<Entry>, FileProblem> {
        expect_kind(self, path, Kind::Folder)?;
        let mut entries = Vec::new();
        for item in fs::read_dir(self.real(path)?)? {
            let item = item?;
            let Ok(name) = item.file_name().into_string() else {
                continue;
            };
            if name.starts_with('.') {
                continue;
            }
            let kind = match item.file_type()? {
                kind if kind.is_dir() => Kind::Folder,
                kind if kind.is_file() => Kind::File,
                _ => continue,
            };
            entries.push(Entry { name, kind });
        }
        sort_entries(&mut entries);
        Ok(entries)
    }

    fn read(&self, path: &HomePath) -> Result<String, FileProblem> {
        expect_kind(self, path, Kind::File)?;
        let real = self.real(path)?;
        if fs::metadata(&real)?.len() > MAX_READ_BYTES {
            return Err(FileProblem::TooBig);
        }
        Ok(String::from_utf8_lossy(&fs::read(real)?).into_owned())
    }

    fn write(&mut self, path: &HomePath, text: &str, append: bool) -> Result<(), FileProblem> {
        expect_writable(self, path)?;
        let real = self.real(path)?;
        let existing = if append {
            fs::metadata(&real).map_or(0, |meta| meta.len())
        } else {
            0
        };
        if existing + text.len() as u64 > MAX_FILE_BYTES {
            return Err(FileProblem::TooBig);
        }
        let mut file = fs::OpenOptions::new()
            .create(true)
            .write(true)
            .append(append)
            .truncate(!append)
            .open(real)?;
        file.write_all(text.as_bytes())?;
        Ok(())
    }

    fn make_folder(&mut self, path: &HomePath) -> Result<(), FileProblem> {
        expect_free(self, path)?;
        Ok(fs::create_dir(self.real(path)?)?)
    }

    fn rename(&mut self, from: &HomePath, to: &HomePath) -> Result<(), FileProblem> {
        expect_movable(self, from, to)?;
        Ok(fs::rename(self.real(from)?, self.real(to)?)?)
    }

    fn trash(&mut self, path: &HomePath) -> Result<(), FileProblem> {
        let name = path.name().ok_or(FileProblem::Protected)?;
        self.kind(path).ok_or(FileProblem::Missing)?;
        create_private_dir(&self.trash)?;
        let slot = self.trash_slot(name);
        Ok(fs::rename(self.real(path)?, slot)?)
    }
}

#[cfg(unix)]
fn create_private_dir(dir: &std::path::Path) -> io::Result<()> {
    use std::os::unix::fs::DirBuilderExt;
    fs::DirBuilder::new()
        .recursive(true)
        .mode(0o700)
        .create(dir)
}

#[cfg(not(unix))]
fn create_private_dir(dir: &std::path::Path) -> io::Result<()> {
    fs::create_dir_all(dir)
}

/// Files kept in memory, for tests.
#[cfg(test)]
#[derive(Default)]
pub struct MemoryFiles {
    nodes: std::collections::BTreeMap<HomePath, Option<String>>,
    pub trashed: Vec<HomePath>,
}

#[cfg(test)]
impl Files for MemoryFiles {
    fn kind(&self, path: &HomePath) -> Option<Kind> {
        if path.is_home() {
            return Some(Kind::Folder);
        }
        self.nodes.get(path).map(|node| {
            if node.is_some() {
                Kind::File
            } else {
                Kind::Folder
            }
        })
    }

    fn list(&self, path: &HomePath) -> Result<Vec<Entry>, FileProblem> {
        expect_kind(self, path, Kind::Folder)?;
        let mut entries: Vec<Entry> = self
            .nodes
            .iter()
            .filter(|(child, _)| child.parent().as_ref() == Some(path))
            .map(|(child, node)| Entry {
                name: child.name().unwrap_or_default().to_string(),
                kind: if node.is_some() {
                    Kind::File
                } else {
                    Kind::Folder
                },
            })
            .collect();
        sort_entries(&mut entries);
        Ok(entries)
    }

    fn read(&self, path: &HomePath) -> Result<String, FileProblem> {
        expect_kind(self, path, Kind::File)?;
        Ok(self.nodes[path].clone().unwrap_or_default())
    }

    fn write(&mut self, path: &HomePath, text: &str, append: bool) -> Result<(), FileProblem> {
        expect_writable(self, path)?;
        let existing = if append {
            self.nodes.get(path).cloned().flatten().unwrap_or_default()
        } else {
            String::new()
        };
        if (existing.len() + text.len()) as u64 > MAX_FILE_BYTES {
            return Err(FileProblem::TooBig);
        }
        self.nodes.insert(path.clone(), Some(existing + text));
        Ok(())
    }

    fn make_folder(&mut self, path: &HomePath) -> Result<(), FileProblem> {
        expect_free(self, path)?;
        self.nodes.insert(path.clone(), None);
        Ok(())
    }

    fn rename(&mut self, from: &HomePath, to: &HomePath) -> Result<(), FileProblem> {
        expect_movable(self, from, to)?;
        let moving: Vec<HomePath> = self
            .nodes
            .keys()
            .filter(|path| path.starts_with(from))
            .cloned()
            .collect();
        for old in moving {
            let node = self.nodes.remove(&old).unwrap_or_default();
            let mut new = to.clone();
            for part in &old.parts()[from.parts().len()..] {
                new = new.child(part);
            }
            self.nodes.insert(new, node);
        }
        Ok(())
    }

    fn trash(&mut self, path: &HomePath) -> Result<(), FileProblem> {
        if path.is_home() {
            return Err(FileProblem::Protected);
        }
        self.kind(path).ok_or(FileProblem::Missing)?;
        self.nodes
            .retain(|candidate, _| !candidate.starts_with(path));
        self.trashed.push(path.clone());
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at(path: &str) -> HomePath {
        HomePath::home().resolve(path).unwrap()
    }

    fn disk() -> (tempfile::TempDir, DiskFiles) {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir(dir.path().join("home")).unwrap();
        let files = DiskFiles::new(dir.path().join("home"), dir.path().join("trash"));
        (dir, files)
    }

    #[test]
    fn folders_and_files_can_be_made_listed_and_read() {
        let (_dir, mut files) = disk();
        files.make_folder(&at("garden")).unwrap();
        files
            .write(&at("garden/flower.txt"), "red\n", false)
            .unwrap();
        files
            .write(&at("garden/flower.txt"), "pink\n", true)
            .unwrap();
        files.write(&at("hello.txt"), "hi", false).unwrap();
        let names: Vec<_> = files
            .list(&HomePath::home())
            .unwrap()
            .into_iter()
            .map(|entry| entry.name)
            .collect();
        assert_eq!(names, ["garden", "hello.txt"]);
        assert_eq!(files.read(&at("garden/flower.txt")).unwrap(), "red\npink\n");
        assert_eq!(files.read(&at("garden")), Err(FileProblem::NotAFile));
        assert_eq!(files.list(&at("hello.txt")), Err(FileProblem::NotAFolder));
        assert_eq!(
            files.make_folder(&at("garden")),
            Err(FileProblem::AlreadyThere)
        );
        assert_eq!(
            files.write(&at("nowhere/x.txt"), "x", false),
            Err(FileProblem::Missing)
        );
    }

    #[test]
    fn hidden_files_are_not_listed() {
        let (dir, files) = disk();
        fs::write(dir.path().join("home/.profile"), "secret").unwrap();
        assert!(files.list(&HomePath::home()).unwrap().is_empty());
    }

    #[cfg(unix)]
    #[test]
    fn symbolic_links_lead_nowhere() {
        let (dir, files) = disk();
        std::os::unix::fs::symlink("/", dir.path().join("home/escape")).unwrap();
        assert_eq!(files.kind(&at("escape")), None);
        assert_eq!(files.list(&at("escape")), Err(FileProblem::Missing));
        assert!(files.list(&HomePath::home()).unwrap().is_empty());
    }

    #[test]
    fn moving_never_overwrites_and_never_goes_into_itself() {
        let (_dir, mut files) = disk();
        files.write(&at("a.txt"), "a", false).unwrap();
        files.write(&at("b.txt"), "b", false).unwrap();
        files.make_folder(&at("box")).unwrap();
        assert_eq!(
            files.rename(&at("a.txt"), &at("b.txt")),
            Err(FileProblem::AlreadyThere)
        );
        assert_eq!(files.read(&at("b.txt")).unwrap(), "b");
        assert_eq!(
            files.rename(&at("box"), &at("box/inner")),
            Err(FileProblem::IntoItself)
        );
        files.rename(&at("a.txt"), &at("box/a.txt")).unwrap();
        assert_eq!(files.read(&at("box/a.txt")).unwrap(), "a");
    }

    #[test]
    fn removed_things_go_to_the_trash() {
        let (dir, mut files) = disk();
        files.write(&at("old.txt"), "keep me", false).unwrap();
        files.trash(&at("old.txt")).unwrap();
        assert_eq!(files.kind(&at("old.txt")), None);
        let trashed: Vec<_> = fs::read_dir(dir.path().join("trash"))
            .unwrap()
            .map(|entry| entry.unwrap().path())
            .collect();
        assert_eq!(trashed.len(), 1);
        assert_eq!(fs::read_to_string(&trashed[0]).unwrap(), "keep me");
        assert_eq!(files.trash(&HomePath::home()), Err(FileProblem::Protected));
    }

    #[test]
    fn files_have_a_size_limit() {
        let (_dir, mut files) = disk();
        let big = "x".repeat(MAX_FILE_BYTES as usize + 1);
        assert_eq!(
            files.write(&at("big.txt"), &big, false),
            Err(FileProblem::TooBig)
        );
    }

    #[test]
    fn the_memory_version_follows_the_same_rules() {
        let mut files = MemoryFiles::default();
        files.make_folder(&at("box")).unwrap();
        files.write(&at("box/a.txt"), "a", false).unwrap();
        files.write(&at("b.txt"), "b", false).unwrap();
        assert_eq!(
            files.rename(&at("b.txt"), &at("box/a.txt")),
            Err(FileProblem::AlreadyThere)
        );
        files.rename(&at("box"), &at("crate")).unwrap();
        assert_eq!(files.read(&at("crate/a.txt")).unwrap(), "a");
        files.trash(&at("crate")).unwrap();
        assert_eq!(files.kind(&at("crate/a.txt")), None);
    }
}
