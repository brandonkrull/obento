//! Paths inside the child's home. `~` is the top: nothing above it, and nothing hidden, can be reached.

use std::fmt;

pub const MAX_NAME_LENGTH: usize = 40;

#[derive(Clone, Debug, Default, PartialEq, Eq, PartialOrd, Ord)]
pub struct HomePath {
    parts: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum PathProblem {
    AboveHome,
    Hidden,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum NameProblem {
    Empty,
    TooLong,
    HasSpace,
    Hidden,
    OddCharacter(char),
}

impl HomePath {
    pub fn home() -> Self {
        Self::default()
    }

    pub fn parts(&self) -> &[String] {
        &self.parts
    }

    pub fn is_home(&self) -> bool {
        self.parts.is_empty()
    }

    pub fn name(&self) -> Option<&str> {
        self.parts.last().map(String::as_str)
    }

    pub fn parent(&self) -> Option<HomePath> {
        let (_, rest) = self.parts.split_last()?;
        Some(HomePath {
            parts: rest.to_vec(),
        })
    }

    pub fn child(&self, name: &str) -> HomePath {
        let mut parts = self.parts.clone();
        parts.push(name.to_string());
        HomePath { parts }
    }

    pub fn starts_with(&self, other: &HomePath) -> bool {
        self.parts.starts_with(&other.parts)
    }

    /// Resolves what a child typed (`garden`, `../pond`, `~/treehouse`) against this folder.
    pub fn resolve(&self, input: &str) -> Result<HomePath, PathProblem> {
        let (mut parts, rest) = if input == "~" {
            (Vec::new(), "")
        } else if let Some(rest) = input.strip_prefix("~/") {
            (Vec::new(), rest)
        } else if input.starts_with('/') {
            return Err(PathProblem::AboveHome);
        } else {
            (self.parts.clone(), input)
        };
        for piece in rest.split('/') {
            match piece {
                "" | "." => {}
                ".." => {
                    if parts.pop().is_none() {
                        return Err(PathProblem::AboveHome);
                    }
                }
                hidden if hidden.starts_with('.') => return Err(PathProblem::Hidden),
                name => parts.push(name.to_string()),
            }
        }
        Ok(HomePath { parts })
    }
}

impl fmt::Display for HomePath {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "~")?;
        for part in &self.parts {
            write!(f, "/{part}")?;
        }
        Ok(())
    }
}

/// Names for new files and folders: short, no spaces, and simple characters.
pub fn check_new_name(name: &str) -> Result<(), NameProblem> {
    if name.is_empty() {
        return Err(NameProblem::Empty);
    }
    if name.starts_with('.') {
        return Err(NameProblem::Hidden);
    }
    if name.chars().count() > MAX_NAME_LENGTH {
        return Err(NameProblem::TooLong);
    }
    if let Some(odd) = name
        .chars()
        .find(|c| !(c.is_alphanumeric() || matches!(c, '-' | '_' | '.')))
    {
        return Err(if odd == ' ' {
            NameProblem::HasSpace
        } else {
            NameProblem::OddCharacter(odd)
        });
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at(path: &str) -> HomePath {
        HomePath::home().resolve(path).unwrap()
    }

    #[test]
    fn relative_and_home_paths_resolve() {
        let garden = at("garden");
        assert_eq!(garden.to_string(), "~/garden");
        assert_eq!(
            garden.resolve("pond/../pond/./").unwrap().to_string(),
            "~/garden/pond"
        );
        assert_eq!(garden.resolve("..").unwrap(), HomePath::home());
        assert_eq!(
            garden.resolve("~/treehouse").unwrap().to_string(),
            "~/treehouse"
        );
        assert_eq!(garden.resolve("~").unwrap(), HomePath::home());
    }

    #[test]
    fn nothing_above_home_or_hidden_can_be_reached() {
        assert_eq!(HomePath::home().resolve(".."), Err(PathProblem::AboveHome));
        assert_eq!(at("garden").resolve("../.."), Err(PathProblem::AboveHome));
        assert_eq!(
            HomePath::home().resolve("/etc"),
            Err(PathProblem::AboveHome)
        );
        assert_eq!(
            HomePath::home().resolve(".local/share"),
            Err(PathProblem::Hidden)
        );
        assert_eq!(
            HomePath::home().resolve("garden/.secret"),
            Err(PathProblem::Hidden)
        );
    }

    #[test]
    fn parents_children_and_names() {
        let pond = at("garden/pond");
        assert_eq!(pond.name(), Some("pond"));
        assert_eq!(pond.parent(), Some(at("garden")));
        assert_eq!(HomePath::home().parent(), None);
        assert!(pond.starts_with(&at("garden")));
        assert_eq!(at("garden").child("pond"), pond);
    }

    #[test]
    fn new_names_are_simple() {
        assert_eq!(check_new_name("my-toys_2.txt"), Ok(()));
        assert_eq!(check_new_name(""), Err(NameProblem::Empty));
        assert_eq!(check_new_name(".hidden"), Err(NameProblem::Hidden));
        assert_eq!(check_new_name("my toys"), Err(NameProblem::HasSpace));
        assert_eq!(check_new_name("a*b"), Err(NameProblem::OddCharacter('*')));
        assert_eq!(check_new_name(&"a".repeat(41)), Err(NameProblem::TooLong));
    }
}
