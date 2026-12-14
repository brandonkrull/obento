//! Players and what they have achieved. A lesson unlocks once the one before it earns two stars.

use std::collections::{BTreeMap, BTreeSet};

use serde::{Deserialize, Serialize};

use super::attempt::Results;
use super::lesson::{LESSONS, keys_through};
use super::pet::Pet;

pub const ROSTER_VERSION: u32 = 1;
pub const PASSING_STARS: u8 = 2;
pub const MAX_NAME_LENGTH: usize = 12;

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct LessonRecord {
    pub best_stars: u8,
    pub best_words_per_minute: u16,
    pub completions: u32,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Player {
    pub name: String,
    #[serde(default)]
    pub lessons: BTreeMap<String, LessonRecord>,
    #[serde(default)]
    pub rain_best: u32,
    #[serde(default)]
    pub quests: BTreeSet<String>,
    #[serde(default)]
    pub pet: Pet,
}

/// What changed when a finished lesson was recorded.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct LessonRecorded {
    pub new_best_stars: bool,
    pub unlocked_next: bool,
}

impl Player {
    pub fn new(name: &str) -> Self {
        Self {
            name: name.to_string(),
            lessons: BTreeMap::new(),
            rain_best: 0,
            quests: BTreeSet::new(),
            pet: Pet::default(),
        }
    }

    pub fn stars(&self, lesson_index: usize) -> u8 {
        LESSONS
            .get(lesson_index)
            .and_then(|lesson| self.lessons.get(lesson.id))
            .map_or(0, |record| record.best_stars)
    }

    pub fn is_unlocked(&self, lesson_index: usize) -> bool {
        if lesson_index >= LESSONS.len() {
            return false;
        }
        lesson_index == 0 || self.stars(lesson_index - 1) >= PASSING_STARS
    }

    /// The first unlocked lesson that still needs practice, or the last unlocked one.
    pub fn suggested_lesson(&self) -> usize {
        let unlocked = self.unlocked_count();
        (0..unlocked)
            .find(|&index| self.stars(index) < PASSING_STARS)
            .unwrap_or(unlocked - 1)
    }

    pub fn unlocked_count(&self) -> usize {
        (0..LESSONS.len())
            .take_while(|&index| self.is_unlocked(index))
            .count()
    }

    /// Letters and digits the player has met so far, for games.
    pub fn practice_keys(&self) -> Vec<char> {
        keys_through(self.unlocked_count() - 1)
            .into_iter()
            .filter(char::is_ascii_alphanumeric)
            .collect()
    }

    pub fn record_lesson(&mut self, lesson_index: usize, results: &Results) -> LessonRecorded {
        let was_unlocked = self.is_unlocked(lesson_index + 1);
        let Some(lesson) = LESSONS.get(lesson_index) else {
            return LessonRecorded {
                new_best_stars: false,
                unlocked_next: false,
            };
        };
        let record = self.lessons.entry(lesson.id.to_string()).or_default();
        let new_best_stars = results.stars > record.best_stars;
        record.best_stars = record.best_stars.max(results.stars);
        record.best_words_per_minute = record.best_words_per_minute.max(results.words_per_minute);
        record.completions += 1;
        LessonRecorded {
            new_best_stars,
            unlocked_next: !was_unlocked && self.is_unlocked(lesson_index + 1),
        }
    }

    /// Returns true the first time a quest is finished.
    pub fn finish_quest(&mut self, id: &str) -> bool {
        self.quests.insert(id.to_string())
    }

    pub fn has_finished_quest(&self, id: &str) -> bool {
        self.quests.contains(id)
    }

    /// Returns true when this is a new best score.
    pub fn record_rain(&mut self, caught: u32) -> bool {
        if caught <= self.rain_best {
            return false;
        }
        self.rain_best = caught;
        true
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum NameProblem {
    Empty,
    TooLong,
    NotLetters,
    Taken,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Roster {
    pub version: u32,
    #[serde(default)]
    pub players: Vec<Player>,
}

impl Default for Roster {
    fn default() -> Self {
        Self {
            version: ROSTER_VERSION,
            players: Vec::new(),
        }
    }
}

impl Roster {
    /// Adds a player and returns their position in the roster.
    pub fn add_player(&mut self, name: &str) -> Result<usize, NameProblem> {
        let name = name.trim();
        if name.is_empty() {
            return Err(NameProblem::Empty);
        }
        if name.chars().count() > MAX_NAME_LENGTH {
            return Err(NameProblem::TooLong);
        }
        if !name.chars().all(|c| c.is_alphabetic() || c == ' ') {
            return Err(NameProblem::NotLetters);
        }
        if self
            .players
            .iter()
            .any(|player| player.name.to_lowercase() == name.to_lowercase())
        {
            return Err(NameProblem::Taken);
        }
        self.players.push(Player::new(name));
        Ok(self.players.len() - 1)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn results(stars: u8) -> Results {
        Results {
            characters: 10,
            mistakes: 0,
            accuracy_percent: 100,
            words_per_minute: 12,
            stars,
            tricky_keys: vec![],
        }
    }

    #[test]
    fn only_the_first_lesson_starts_unlocked() {
        let player = Player::new("Mia");
        assert!(player.is_unlocked(0));
        assert!(!player.is_unlocked(1));
        assert_eq!(player.suggested_lesson(), 0);
        assert_eq!(player.practice_keys(), vec!['f', 'j']);
    }

    #[test]
    fn two_stars_unlock_the_next_lesson_but_one_does_not() {
        let mut player = Player::new("Mia");
        let first = player.record_lesson(0, &results(1));
        assert_eq!(
            first,
            LessonRecorded {
                new_best_stars: true,
                unlocked_next: false
            }
        );
        let second = player.record_lesson(0, &results(2));
        assert_eq!(
            second,
            LessonRecorded {
                new_best_stars: true,
                unlocked_next: true
            }
        );
        assert_eq!(player.suggested_lesson(), 1);
        let again = player.record_lesson(0, &results(3));
        assert!(!again.unlocked_next);
    }

    #[test]
    fn best_scores_never_go_down() {
        let mut player = Player::new("Mia");
        player.record_lesson(0, &results(3));
        player.record_lesson(0, &results(1));
        let record = &player.lessons["home-fj"];
        assert_eq!((record.best_stars, record.completions), (3, 2));
        assert!(player.record_rain(5));
        assert!(!player.record_rain(4));
        assert_eq!(player.rain_best, 5);
    }

    #[test]
    fn names_must_be_short_letters_and_unique() {
        let mut roster = Roster::default();
        assert_eq!(roster.add_player("  Mia "), Ok(0));
        assert_eq!(roster.players[0].name, "Mia");
        assert_eq!(roster.add_player("mia"), Err(NameProblem::Taken));
        assert_eq!(roster.add_player(""), Err(NameProblem::Empty));
        assert_eq!(roster.add_player("R2D2"), Err(NameProblem::NotLetters));
        assert_eq!(
            roster.add_player("Bartholomewxyz"),
            Err(NameProblem::TooLong)
        );
        assert_eq!(roster.add_player("Ana Lu"), Ok(1));
    }

    #[test]
    fn older_saves_without_optional_fields_still_load() {
        let roster: Roster =
            serde_json::from_str(r#"{"version":1,"players":[{"name":"Leo"}]}"#).unwrap();
        assert_eq!(roster.players[0], Player::new("Leo"));
    }
}
