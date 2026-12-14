//! Tab completion for command names and file names.

use super::commands::COMMANDS;
use super::files::{Files, Kind};
use super::path::HomePath;

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Completion {
    Nothing,
    /// The whole line with the last word finished.
    Line(String),
    /// Several possibilities; show them so the child can type more.
    Choices(Vec<String>),
}

pub fn complete(line: &str, cwd: &HomePath, files: &dyn Files) -> Completion {
    let (before, word) = match line.rfind(' ') {
        Some(space) => line.split_at(space + 1),
        None => ("", line),
    };
    let candidates: Vec<(String, &str)> = if before.trim().is_empty() {
        COMMANDS
            .iter()
            .filter(|command| command.starts_with(word))
            .map(|command| (command.to_string(), " "))
            .collect()
    } else {
        file_candidates(word, cwd, files)
    };
    match candidates.as_slice() {
        [] => Completion::Nothing,
        [(only, ending)] => Completion::Line(format!("{before}{only}{ending}")),
        many => {
            let shared = common_prefix(many.iter().map(|(candidate, _)| candidate.as_str()));
            if shared.chars().count() > word.chars().count() {
                return Completion::Line(format!("{before}{shared}"));
            }
            Completion::Choices(
                many.iter()
                    .map(|(candidate, ending)| shown(candidate, ending))
                    .collect(),
            )
        }
    }
}

fn shown(candidate: &str, ending: &str) -> String {
    let name = candidate
        .rsplit('/')
        .find(|part| !part.is_empty())
        .unwrap_or(candidate);
    if ending == "/" {
        format!("{name}/")
    } else {
        name.to_string()
    }
}

fn file_candidates(word: &str, cwd: &HomePath, files: &dyn Files) -> Vec<(String, &'static str)> {
    let (folder_part, stem) = match word.rfind('/') {
        Some(slash) => word.split_at(slash + 1),
        None => ("", word),
    };
    let folder = if folder_part.is_empty() {
        Ok(cwd.clone())
    } else {
        cwd.resolve(folder_part)
    };
    let Ok(folder) = folder else {
        return Vec::new();
    };
    let Ok(entries) = files.list(&folder) else {
        return Vec::new();
    };
    entries
        .into_iter()
        .filter(|entry| entry.name.starts_with(stem))
        .map(|entry| {
            let ending = if entry.kind == Kind::Folder { "/" } else { " " };
            (format!("{folder_part}{}", entry.name), ending)
        })
        .collect()
}

fn common_prefix<'a>(mut words: impl Iterator<Item = &'a str>) -> String {
    let Some(first) = words.next() else {
        return String::new();
    };
    let mut prefix: Vec<char> = first.chars().collect();
    for word in words {
        let shared = prefix
            .iter()
            .zip(word.chars())
            .take_while(|(a, b)| **a == *b)
            .count();
        prefix.truncate(shared);
    }
    prefix.into_iter().collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::shell::files::MemoryFiles;

    fn files() -> MemoryFiles {
        let mut files = MemoryFiles::default();
        let at = |path: &str| HomePath::home().resolve(path).unwrap();
        files.make_folder(&at("garden")).unwrap();
        files.write(&at("garden/flower.txt"), "", false).unwrap();
        files.write(&at("garden/fly.txt"), "", false).unwrap();
        files.write(&at("hello.txt"), "", false).unwrap();
        files
    }

    #[test]
    fn commands_complete_at_the_start() {
        let files = files();
        assert_eq!(
            complete("pw", &HomePath::home(), &files),
            Completion::Line("pwd ".into())
        );
        assert_eq!(
            complete("c", &HomePath::home(), &files),
            Completion::Choices(vec!["cd".into(), "cat".into(), "clear".into()])
        );
    }

    #[test]
    fn names_complete_with_a_slash_for_folders() {
        let files = files();
        assert_eq!(
            complete("cd g", &HomePath::home(), &files),
            Completion::Line("cd garden/".into())
        );
        assert_eq!(
            complete("cat garden/fl", &HomePath::home(), &files),
            Completion::Choices(vec!["flower.txt".into(), "fly.txt".into()])
        );
        assert_eq!(
            complete("cat garden/flo", &HomePath::home(), &files),
            Completion::Line("cat garden/flower.txt ".into())
        );
        assert_eq!(
            complete("cat zzz", &HomePath::home(), &files),
            Completion::Nothing
        );
    }

    #[test]
    fn a_shared_beginning_is_filled_in() {
        let mut files = files();
        let at = |path: &str| HomePath::home().resolve(path).unwrap();
        files.write(&at("garden/frog-one.txt"), "", false).unwrap();
        files.write(&at("garden/frog-two.txt"), "", false).unwrap();
        assert_eq!(
            complete("cat garden/fr", &HomePath::home(), &files),
            Completion::Line("cat garden/frog-".into())
        );
    }
}
