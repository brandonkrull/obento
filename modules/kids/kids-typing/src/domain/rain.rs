//! Letter rain: letters fall and the player types them before they land.

use rand::Rng;
use rand::seq::SliceRandom;

pub const ROUND_SECONDS: f32 = 60.0;
pub const STARTING_LIVES: u8 = 5;
const MAX_DROPS: usize = 6;
const POP_SECONDS: f32 = 0.4;
const FALLBACK_LETTERS: [char; 2] = ['f', 'j'];

#[derive(Clone, Debug, PartialEq)]
pub struct Drop {
    pub letter: char,
    pub column: u16,
    pub height: f32,
}

/// A spot where a letter was just caught, shown briefly as a little burst.
#[derive(Clone, Debug, PartialEq)]
pub struct Pop {
    pub column: u16,
    pub row: u16,
    pub age: f32,
}

#[derive(Debug)]
pub struct Rain {
    letters: Vec<char>,
    width: u16,
    depth: u16,
    drops: Vec<Drop>,
    pops: Vec<Pop>,
    until_spawn: f32,
    elapsed: f32,
    caught: u32,
    lives: u8,
}

impl Rain {
    pub fn new(letters: Vec<char>, width: u16, depth: u16) -> Self {
        let letters = if letters.is_empty() {
            FALLBACK_LETTERS.to_vec()
        } else {
            letters
        };
        Self {
            letters,
            width: width.max(1),
            depth: depth.max(2),
            drops: Vec::new(),
            pops: Vec::new(),
            until_spawn: 0.0,
            elapsed: 0.0,
            caught: 0,
            lives: STARTING_LIVES,
        }
    }

    pub fn width(&self) -> u16 {
        self.width
    }

    pub fn depth(&self) -> u16 {
        self.depth
    }

    pub fn drops(&self) -> &[Drop] {
        &self.drops
    }

    pub fn pops(&self) -> &[Pop] {
        &self.pops
    }

    pub fn caught(&self) -> u32 {
        self.caught
    }

    pub fn lives(&self) -> u8 {
        self.lives
    }

    pub fn seconds_left(&self) -> u32 {
        (ROUND_SECONDS - self.elapsed).max(0.0).ceil() as u32
    }

    pub fn is_over(&self) -> bool {
        self.lives == 0 || self.elapsed >= ROUND_SECONDS
    }

    pub fn tick(&mut self, seconds: f32, rng: &mut impl Rng) {
        if self.is_over() {
            return;
        }
        self.elapsed += seconds;
        let speed = 1.0 + self.elapsed / 30.0;
        for drop in &mut self.drops {
            drop.height += speed * seconds;
        }
        let before = self.drops.len();
        let floor = f32::from(self.depth);
        self.drops.retain(|drop| drop.height < floor);
        let landed = (before - self.drops.len()).min(usize::from(u8::MAX)) as u8;
        self.lives = self.lives.saturating_sub(landed);
        self.age_pops(seconds);
        self.until_spawn -= seconds;
        if self.until_spawn <= 0.0 && self.drops.len() < MAX_DROPS {
            self.spawn(rng);
            self.until_spawn = (2.2 - self.elapsed / 40.0).max(0.9);
        }
    }

    /// Catches the lowest falling copy of `typed`; returns whether one was caught.
    pub fn press(&mut self, typed: char) -> bool {
        let lowest = self
            .drops
            .iter()
            .enumerate()
            .filter(|(_, drop)| drop.letter == typed)
            .max_by(|a, b| a.1.height.total_cmp(&b.1.height))
            .map(|(index, _)| index);
        let Some(index) = lowest else { return false };
        let drop = self.drops.remove(index);
        self.pops.push(Pop {
            column: drop.column,
            row: drop.height as u16,
            age: 0.0,
        });
        self.caught += 1;
        true
    }

    fn age_pops(&mut self, seconds: f32) {
        for pop in &mut self.pops {
            pop.age += seconds;
        }
        self.pops.retain(|pop| pop.age < POP_SECONDS);
    }

    fn spawn(&mut self, rng: &mut impl Rng) {
        let Some(&letter) = self.letters.choose(rng) else {
            return;
        };
        let free: Vec<u16> = (0..self.width)
            .filter(|&column| {
                !self
                    .drops
                    .iter()
                    .any(|drop| drop.column.abs_diff(column) < 2 && drop.height < 3.0)
            })
            .collect();
        let Some(&column) = free.choose(rng) else {
            return;
        };
        self.drops.push(Drop {
            letter,
            column,
            height: 0.0,
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use rand::SeedableRng;
    use rand::rngs::StdRng;

    #[test]
    fn letters_appear_fall_and_cost_a_life_when_they_land() {
        let mut rng = StdRng::seed_from_u64(1);
        let mut rain = Rain::new(vec!['a'], 10, 4);
        rain.tick(0.1, &mut rng);
        assert_eq!(rain.drops().len(), 1);
        for _ in 0..60 {
            rain.tick(0.1, &mut rng);
        }
        assert!(rain.lives() < STARTING_LIVES);
    }

    #[test]
    fn typing_a_falling_letter_catches_it() {
        let mut rng = StdRng::seed_from_u64(2);
        let mut rain = Rain::new(vec!['k'], 10, 20);
        rain.tick(0.1, &mut rng);
        assert!(!rain.press('j'));
        assert!(rain.press('k'));
        assert_eq!(
            (rain.caught(), rain.drops().len(), rain.pops().len()),
            (1, 0, 1)
        );
        assert!(!rain.press('k'));
    }

    #[test]
    fn the_round_ends_after_a_minute() {
        let mut rng = StdRng::seed_from_u64(3);
        let mut rain = Rain::new(vec!['a'], 10, 10_000);
        for _ in 0..61 {
            rain.tick(1.0, &mut rng);
        }
        assert!(rain.is_over());
        assert_eq!(rain.seconds_left(), 0);
        assert_eq!(rain.lives(), STARTING_LIVES);
    }

    #[test]
    fn an_empty_letter_set_falls_back_to_home_keys() {
        let mut rng = StdRng::seed_from_u64(4);
        let mut rain = Rain::new(vec![], 10, 10);
        rain.tick(0.1, &mut rng);
        assert!(FALLBACK_LETTERS.contains(&rain.drops()[0].letter));
    }
}
