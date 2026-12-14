//! Pip the cat: how Pip feels and what Pip is saying at any moment. Pure timing, no drawing.

use std::time::{Duration, Instant};

const HAPPY_FOR: Duration = Duration::from_millis(1600);
const PUZZLED_FOR: Duration = Duration::from_millis(2200);
const CELEBRATE_FOR: Duration = Duration::from_millis(2600);
const SLEEPY_AFTER: Duration = Duration::from_secs(45);
const LETTER_EVERY: Duration = Duration::from_millis(35);
const BLINK_EVERY: Duration = Duration::from_millis(4200);
const BLINK_FOR: Duration = Duration::from_millis(160);
const WAG_EVERY: Duration = Duration::from_millis(700);
const ACT_FOR: Duration = Duration::from_millis(2800);
const NAP_FOR: Duration = Duration::from_millis(6000);

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Pose {
    Idle,
    Blink,
    Happy,
    Puzzled,
    Sleepy,
    Cheer,
    Sad,
    Act(Act),
}

/// Something Pip is busy doing because the child looked after Pip.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Act {
    Eat,
    Purr,
    Play,
    Nap,
    Splash,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Feeling {
    Happy,
    Puzzled,
}

#[derive(Debug)]
pub struct Pip {
    born: Instant,
    feeling: Option<(Feeling, Instant)>,
    speech: String,
    speech_since: Instant,
    celebrate_since: Option<Instant>,
    last_seen: Instant,
    act: Option<(Act, Instant)>,
    needy: bool,
}

impl Pip {
    pub fn new(now: Instant) -> Self {
        Self {
            born: now,
            feeling: None,
            speech: String::new(),
            speech_since: now,
            celebrate_since: None,
            last_seen: now,
            act: None,
            needy: false,
        }
    }

    pub fn say(&mut self, words: impl Into<String>, now: Instant) {
        self.speech = words.into();
        self.speech_since = now;
    }

    pub fn smile(&mut self, now: Instant) {
        self.feeling = Some((Feeling::Happy, now));
    }

    pub fn puzzle(&mut self, now: Instant) {
        self.feeling = Some((Feeling::Puzzled, now));
    }

    pub fn celebrate(&mut self, now: Instant) {
        self.celebrate_since = Some(now);
    }

    pub fn act(&mut self, act: Act, now: Instant) {
        self.act = Some((act, now));
    }

    /// What Pip is busy doing, and for how long so far.
    pub fn acting(&self, now: Instant) -> Option<(Act, Duration)> {
        let (act, since) = self.act?;
        let elapsed = now.saturating_duration_since(since);
        let lasts = if act == Act::Nap { NAP_FOR } else { ACT_FOR };
        (elapsed < lasts).then_some((act, elapsed))
    }

    /// Whether one of Pip's needs is low, which makes Pip look a little sad.
    pub fn set_needy(&mut self, needy: bool) {
        self.needy = needy;
    }

    /// The child pressed a key, so Pip wakes up.
    pub fn noticed(&mut self, now: Instant) {
        self.last_seen = now;
    }

    pub fn pose(&self, now: Instant) -> Pose {
        if self.celebration(now).is_some() {
            return Pose::Cheer;
        }
        if let Some((act, _)) = self.acting(now) {
            return Pose::Act(act);
        }
        match self.feeling {
            Some((Feeling::Happy, since)) if now.saturating_duration_since(since) < HAPPY_FOR => {
                return Pose::Happy;
            }
            Some((Feeling::Puzzled, since))
                if now.saturating_duration_since(since) < PUZZLED_FOR =>
            {
                return Pose::Puzzled;
            }
            _ => {}
        }
        if now.saturating_duration_since(self.last_seen) >= SLEEPY_AFTER {
            return Pose::Sleepy;
        }
        if self.needy {
            return Pose::Sad;
        }
        let age = now.saturating_duration_since(self.born);
        if age.as_millis() % BLINK_EVERY.as_millis() < BLINK_FOR.as_millis() {
            return Pose::Blink;
        }
        Pose::Idle
    }

    /// Everything Pip is in the middle of saying.
    pub fn words(&self) -> &str {
        &self.speech
    }

    /// The words so far: speech appears one letter at a time.
    pub fn speech(&self, now: Instant) -> &str {
        let shown = (now.saturating_duration_since(self.speech_since).as_millis()
            / LETTER_EVERY.as_millis()) as usize;
        match self.speech.char_indices().nth(shown) {
            Some((end, _)) => &self.speech[..end],
            None => &self.speech,
        }
    }

    pub fn is_talking(&self, now: Instant) -> bool {
        self.speech(now).len() < self.speech.len()
    }

    /// How long the current celebration has been going, if there is one.
    pub fn celebration(&self, now: Instant) -> Option<Duration> {
        let since = self.celebrate_since?;
        let elapsed = now.saturating_duration_since(since);
        (elapsed < CELEBRATE_FOR).then_some(elapsed)
    }

    pub fn tail_up(&self, now: Instant) -> bool {
        (now.saturating_duration_since(self.born).as_millis() / WAG_EVERY.as_millis())
            .is_multiple_of(2)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn speech_appears_letter_by_letter() {
        let start = Instant::now();
        let mut pip = Pip::new(start);
        pip.say("Hello!", start);
        assert_eq!(pip.speech(start), "");
        assert_eq!(pip.speech(start + LETTER_EVERY * 2), "He");
        assert!(pip.is_talking(start + LETTER_EVERY * 2));
        assert_eq!(pip.speech(start + Duration::from_secs(5)), "Hello!");
        assert!(!pip.is_talking(start + Duration::from_secs(5)));
    }

    #[test]
    fn feelings_fade_and_celebrations_win() {
        let start = Instant::now() + BLINK_FOR;
        let mut pip = Pip::new(Instant::now());
        pip.noticed(start);
        pip.puzzle(start);
        assert_eq!(pip.pose(start), Pose::Puzzled);
        assert_ne!(pip.pose(start + PUZZLED_FOR), Pose::Puzzled);
        pip.celebrate(start);
        assert_eq!(pip.pose(start), Pose::Cheer);
        assert!(pip.celebration(start + CELEBRATE_FOR).is_none());
    }

    #[test]
    fn acts_show_for_a_while_and_naps_last_longer() {
        let start = Instant::now();
        let mut pip = Pip::new(start);
        pip.act(Act::Eat, start);
        assert_eq!(pip.pose(start), Pose::Act(Act::Eat));
        assert!(pip.acting(start + ACT_FOR).is_none());
        pip.act(Act::Nap, start);
        assert_eq!(pip.pose(start + ACT_FOR), Pose::Act(Act::Nap));
        pip.set_needy(true);
        pip.noticed(start + NAP_FOR);
        assert_eq!(pip.pose(start + NAP_FOR), Pose::Sad);
    }

    #[test]
    fn pip_falls_asleep_when_nobody_types_and_wakes_up_again() {
        let start = Instant::now();
        let mut pip = Pip::new(start);
        let later = start + SLEEPY_AFTER;
        assert_eq!(pip.pose(later), Pose::Sleepy);
        pip.noticed(later);
        assert_ne!(pip.pose(later), Pose::Sleepy);
    }
}
