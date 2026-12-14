//! Looking after Pip. Pip's needs slowly go down over real time and come back up with care.
//! Pip is gentle company: Pip gets hungry or sleepy, but never sick, and never goes away.

use serde::{Deserialize, Serialize};

pub const FULL: u8 = 100;
/// Below this, Pip mentions the need.
pub const LOW: u8 = 30;
/// Needs never drop below this, even after a long time away.
const FLOOR: u8 = 5;
/// Time away counts for at most half a day, so coming back is never too sad.
const MAX_AWAY_SECONDS: u64 = 12 * 60 * 60;
const HOUR: u64 = 60 * 60;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Need {
    Food,
    Fun,
    Energy,
    Clean,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Food {
    Fish,
    Milk,
    Cake,
    Carrot,
}

impl Food {
    pub const ALL: [Food; 4] = [Food::Fish, Food::Milk, Food::Cake, Food::Carrot];

    pub fn name(self) -> &'static str {
        match self {
            Food::Fish => "fish",
            Food::Milk => "milk",
            Food::Cake => "cake",
            Food::Carrot => "carrot",
        }
    }

    pub fn from_name(name: &str) -> Option<Food> {
        Food::ALL
            .into_iter()
            .find(|food| food.name() == name.to_lowercase())
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Care {
    Feed(Food),
    Pet,
    /// Playing, optionally with a toy the child has found.
    Play {
        with_toy: bool,
    },
    Nap,
    Bath,
}

/// What happened when the child looked after Pip.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Cared {
    Ate(Food),
    TooFull,
    Purred,
    Played { with_toy: bool },
    TooTired,
    Slept,
    NotSleepy,
    Bathed,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Pet {
    pub food: u8,
    pub fun: u8,
    pub energy: u8,
    pub clean: u8,
    /// Seconds since 1970 when the needs were last brought up to date; 0 means never.
    pub updated: u64,
}

impl Default for Pet {
    fn default() -> Self {
        Self {
            food: 80,
            fun: 80,
            energy: 80,
            clean: 80,
            updated: 0,
        }
    }
}

impl Pet {
    pub fn need(&self, need: Need) -> u8 {
        match need {
            Need::Food => self.food,
            Need::Fun => self.fun,
            Need::Energy => self.energy,
            Need::Clean => self.clean,
        }
    }

    /// Lets the time since the last update pass.
    pub fn catch_up(&mut self, now: u64) {
        if self.updated == 0 || now <= self.updated {
            self.updated = self.updated.max(now);
            return;
        }
        let away = (now - self.updated).min(MAX_AWAY_SECONDS);
        let fade = |value: u8, per_hour: u64| -> u8 {
            let lost = away * per_hour / HOUR;
            let kept = u64::from(value).saturating_sub(lost).max(u64::from(FLOOR));
            u8::try_from(kept).unwrap_or(FULL).min(value.max(FLOOR))
        };
        self.food = fade(self.food, 6);
        self.fun = fade(self.fun, 5);
        self.energy = fade(self.energy, 4);
        self.clean = fade(self.clean, 3);
        self.updated = now;
    }

    pub fn care(&mut self, care: Care) -> Cared {
        match care {
            Care::Feed(_) if self.food >= 95 => Cared::TooFull,
            Care::Feed(food) => {
                let (fed, fun, clean) = match food {
                    Food::Fish => (30, 0, 0),
                    Food::Milk => (15, 5, 0),
                    Food::Cake => (10, 15, -5),
                    Food::Carrot => (20, 0, 0),
                };
                self.food = add(self.food, fed);
                self.fun = add(self.fun, fun);
                self.clean = add(self.clean, clean);
                Cared::Ate(food)
            }
            Care::Pet => {
                self.fun = add(self.fun, 10);
                Cared::Purred
            }
            Care::Play { .. } if self.energy < 20 => Cared::TooTired,
            Care::Play { with_toy } => {
                self.fun = add(self.fun, if with_toy { 35 } else { 25 });
                self.energy = add(self.energy, -15);
                self.food = add(self.food, -5);
                self.clean = add(self.clean, -5);
                Cared::Played { with_toy }
            }
            Care::Nap if self.energy >= 90 => Cared::NotSleepy,
            Care::Nap => {
                self.energy = FULL;
                Cared::Slept
            }
            Care::Bath => {
                self.clean = FULL;
                self.fun = add(self.fun, -5);
                Cared::Bathed
            }
        }
    }

    /// The need Pip would most like help with, if any is low.
    pub fn most_needed(&self) -> Option<Need> {
        [Need::Food, Need::Energy, Need::Fun, Need::Clean]
            .into_iter()
            .filter(|need| self.need(*need) < LOW)
            .min_by_key(|need| self.need(*need))
    }
}

fn add(value: u8, change: i16) -> u8 {
    (i16::from(value) + change).clamp(i16::from(FLOOR), i16::from(FULL)) as u8
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pet(food: u8, fun: u8, energy: u8, clean: u8) -> Pet {
        Pet {
            food,
            fun,
            energy,
            clean,
            updated: 1_000,
        }
    }

    #[test]
    fn needs_fade_over_time_but_never_too_far() {
        let mut pip = pet(80, 80, 80, 80);
        pip.catch_up(1_000 + 2 * HOUR);
        assert_eq!((pip.food, pip.fun, pip.energy, pip.clean), (68, 70, 72, 74));
        pip.catch_up(1_000 + 1_000 * HOUR);
        assert!(
            [pip.food, pip.fun, pip.energy, pip.clean]
                .iter()
                .all(|need| *need >= FLOOR)
        );
        let mut away = pet(80, 80, 80, 80);
        away.catch_up(1_000 + 100 * HOUR);
        assert_eq!(away.food, 80 - 72);
    }

    #[test]
    fn the_first_update_and_clocks_that_go_backwards_change_nothing() {
        let mut fresh = Pet::default();
        fresh.catch_up(5_000);
        assert_eq!((fresh.food, fresh.updated), (80, 5_000));
        fresh.catch_up(4_000);
        assert_eq!((fresh.food, fresh.updated), (80, 5_000));
    }

    #[test]
    fn feeding_fills_the_tummy_until_pip_is_full() {
        let mut pip = pet(50, 50, 50, 50);
        assert_eq!(pip.care(Care::Feed(Food::Fish)), Cared::Ate(Food::Fish));
        assert_eq!(pip.food, 80);
        pip.care(Care::Feed(Food::Cake));
        assert_eq!((pip.food, pip.fun, pip.clean), (90, 65, 45));
        pip.care(Care::Feed(Food::Fish));
        assert_eq!(pip.care(Care::Feed(Food::Milk)), Cared::TooFull);
    }

    #[test]
    fn playing_is_fun_and_tiring_and_toys_are_better() {
        let mut pip = pet(50, 40, 50, 50);
        assert_eq!(
            pip.care(Care::Play { with_toy: true }),
            Cared::Played { with_toy: true }
        );
        assert_eq!((pip.fun, pip.energy, pip.food), (75, 35, 45));
        let mut sleepy = pet(50, 40, 15, 50);
        assert_eq!(sleepy.care(Care::Play { with_toy: false }), Cared::TooTired);
        assert_eq!(sleepy.care(Care::Nap), Cared::Slept);
        assert_eq!(sleepy.energy, FULL);
        assert_eq!(sleepy.care(Care::Nap), Cared::NotSleepy);
    }

    #[test]
    fn pip_says_what_is_needed_most() {
        assert_eq!(pet(80, 80, 80, 80).most_needed(), None);
        assert_eq!(pet(25, 80, 10, 80).most_needed(), Some(Need::Energy));
        assert_eq!(pet(80, 80, 80, 20).most_needed(), Some(Need::Clean));
    }

    #[test]
    fn foods_are_found_by_name() {
        assert_eq!(Food::from_name("Fish"), Some(Food::Fish));
        assert_eq!(Food::from_name("pizza"), None);
    }

    #[test]
    fn older_saves_without_a_pet_still_load() {
        let pip: Pet =
            serde_json::from_str(r#"{"food":1,"fun":2,"energy":3,"clean":4,"updated":5}"#).unwrap();
        assert_eq!(pip.clean, 4);
    }
}
