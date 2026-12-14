//! One run through an exercise. A wrong key is counted but never moves the cursor,
//! so a child only ever has to press the right key; no backspacing.

use std::collections::BTreeMap;
use std::time::{Duration, Instant};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum KeyOutcome {
    Correct,
    Wrong { expected: char },
    Finished,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Results {
    pub characters: u32,
    pub mistakes: u32,
    pub accuracy_percent: u8,
    pub words_per_minute: u16,
    pub stars: u8,
    pub tricky_keys: Vec<char>,
}

pub const MAX_STARS: u8 = 3;
const TRICKY_KEY_LIMIT: usize = 3;

pub fn stars_for(accuracy_percent: u8) -> u8 {
    match accuracy_percent {
        95.. => 3,
        85.. => 2,
        _ => 1,
    }
}

#[derive(Debug)]
pub struct Attempt {
    target: Vec<char>,
    position: usize,
    slipped: Vec<bool>,
    keystrokes: u32,
    mistakes: u32,
    misses_by_key: BTreeMap<char, u32>,
    started: Option<Instant>,
    finished: Option<Instant>,
}

impl Attempt {
    pub fn new(text: &str) -> Self {
        let target: Vec<char> = text.chars().collect();
        Self {
            slipped: vec![false; target.len()],
            target,
            position: 0,
            keystrokes: 0,
            mistakes: 0,
            misses_by_key: BTreeMap::new(),
            started: None,
            finished: None,
        }
    }

    pub fn target(&self) -> &[char] {
        &self.target
    }

    pub fn position(&self) -> usize {
        self.position
    }

    pub fn expected(&self) -> Option<char> {
        self.target.get(self.position).copied()
    }

    /// Whether the character at `index` took more than one try.
    pub fn slipped_at(&self, index: usize) -> bool {
        self.slipped.get(index).copied().unwrap_or(false)
    }

    pub fn is_finished(&self) -> bool {
        self.position >= self.target.len()
    }

    pub fn completed_ratio(&self) -> f64 {
        if self.target.is_empty() {
            return 1.0;
        }
        self.position as f64 / self.target.len() as f64
    }

    pub fn press(&mut self, typed: char, now: Instant) -> KeyOutcome {
        let Some(expected) = self.expected() else {
            return KeyOutcome::Finished;
        };
        self.started.get_or_insert(now);
        self.keystrokes += 1;
        if typed != expected {
            self.mistakes += 1;
            self.slipped[self.position] = true;
            *self.misses_by_key.entry(expected).or_default() += 1;
            return KeyOutcome::Wrong { expected };
        }
        self.position += 1;
        if !self.is_finished() {
            return KeyOutcome::Correct;
        }
        self.finished = Some(now);
        KeyOutcome::Finished
    }

    pub fn results(&self) -> Option<Results> {
        if !self.is_finished() {
            return None;
        }
        let characters = self.target.len() as u32;
        let accuracy_percent = if self.keystrokes == 0 {
            100
        } else {
            (u64::from(characters) * 100 / u64::from(self.keystrokes)) as u8
        };
        Some(Results {
            characters,
            mistakes: self.mistakes,
            accuracy_percent,
            words_per_minute: self.words_per_minute(characters),
            stars: stars_for(accuracy_percent),
            tricky_keys: self.tricky_keys(),
        })
    }

    fn words_per_minute(&self, characters: u32) -> u16 {
        let elapsed = match (self.started, self.finished) {
            (Some(start), Some(end)) => end.saturating_duration_since(start),
            _ => Duration::ZERO,
        };
        let minutes = elapsed.max(Duration::from_secs(1)).as_secs_f64() / 60.0;
        let words = f64::from(characters) / 5.0;
        (words / minutes).round().min(f64::from(u16::MAX)) as u16
    }

    fn tricky_keys(&self) -> Vec<char> {
        let mut misses: Vec<(char, u32)> = self
            .misses_by_key
            .iter()
            .map(|(&key, &count)| (key, count))
            .collect();
        misses.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(&b.0)));
        misses
            .into_iter()
            .take(TRICKY_KEY_LIMIT)
            .map(|(key, _)| key)
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn type_all(attempt: &mut Attempt, keys: &str, start: Instant, step: Duration) -> KeyOutcome {
        let mut outcome = KeyOutcome::Correct;
        for (i, key) in keys.chars().enumerate() {
            outcome = attempt.press(key, start + step * i as u32);
        }
        outcome
    }

    #[test]
    fn wrong_keys_do_not_advance_and_are_remembered() {
        let mut attempt = Attempt::new("fj");
        let now = Instant::now();
        assert_eq!(attempt.press('d', now), KeyOutcome::Wrong { expected: 'f' });
        assert_eq!(attempt.position(), 0);
        assert!(attempt.slipped_at(0));
        assert_eq!(attempt.press('f', now), KeyOutcome::Correct);
        assert_eq!(attempt.press('j', now), KeyOutcome::Finished);
        assert!(!attempt.slipped_at(1));
    }

    #[test]
    fn perfect_typing_earns_three_stars() {
        let mut attempt = Attempt::new("fff jjj");
        let start = Instant::now();
        assert_eq!(
            type_all(&mut attempt, "fff jjj", start, Duration::from_millis(500)),
            KeyOutcome::Finished
        );
        let results = attempt.results().unwrap();
        assert_eq!(
            (results.accuracy_percent, results.stars, results.mistakes),
            (100, 3, 0)
        );
        assert!(results.tricky_keys.is_empty());
    }

    #[test]
    fn speed_is_measured_in_five_letter_words_per_minute() {
        let mut attempt = Attempt::new("aaaaaaaaaa");
        let start = Instant::now();
        // Ten characters across 6 seconds = 2 words in 0.1 minutes = 20 words per minute.
        type_all(
            &mut attempt,
            "aaaaaaaaaa",
            start,
            Duration::from_millis(666),
        );
        assert_eq!(attempt.results().unwrap().words_per_minute, 20);
    }

    #[test]
    fn mistakes_lower_stars_and_name_the_tricky_keys() {
        let mut attempt = Attempt::new("dk");
        let now = Instant::now();
        for _ in 0..3 {
            attempt.press('x', now);
        }
        attempt.press('d', now);
        attempt.press('j', now);
        attempt.press('k', now);
        let results = attempt.results().unwrap();
        assert_eq!(results.accuracy_percent, 33);
        assert_eq!(results.stars, 1);
        assert_eq!(results.tricky_keys, vec!['d', 'k']);
    }

    #[test]
    fn results_are_only_available_when_finished_and_extra_keys_are_ignored() {
        let mut attempt = Attempt::new("a");
        assert!(attempt.results().is_none());
        let now = Instant::now();
        attempt.press('a', now);
        assert_eq!(attempt.press('a', now), KeyOutcome::Finished);
        assert_eq!(attempt.results().unwrap().characters, 1);
    }

    #[test]
    fn star_thresholds() {
        assert_eq!(
            (
                stars_for(100),
                stars_for(95),
                stars_for(94),
                stars_for(85),
                stars_for(84)
            ),
            (3, 3, 2, 2, 1)
        );
    }
}
