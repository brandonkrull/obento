//! Builds the practice text for a lesson, using only keys the player has learned.

use rand::Rng;
use rand::seq::SliceRandom;

use super::lesson::{LESSONS, LessonKind, keys_through};

const WORDS: &str = "
    a add ads all ask as dad fad fall falls flag flags flash flask gas glad glass had half hall has
    jag lad lag lass sad salad sash shall dash gal hash ash dahl
    is it if his her he she see seed feed field fire fish fit sit kid kids did hid jig dig big rig
    red rid ride side hide like life lake fake rake jail fair hair said sail rail fur us use rush
    sure user just rug dug hug jug hut set the this that these there three tree free fruit treat
    to too toe toes go goes do does dot hot lot got for fort sort out our four door look took food
    good hood room root boot foot shoe told gold old hold road toad oat goat
    we wet way day say stay play yes yet you your why who what what wish wide was we were sweet
    away yard year eye eyes type story party happy write wait white
    quit quiet quilt pet pit pie pig pop top tip up pup paw pool put deep keep sleep apple pear
    and an in on no now not new nine name man men map mom moon noon moose mint mud nut hen ten tent
    can cat cut cup cake car cow cold come cool cute cookie ice nice rice dance voice van vet vote
    love live give five over oven seven very cave
    box fox fix six ox wax bat bed bee bus bug bun bear bird book blue boat brown baby best bike
    zoo zip zoom zero buzz fuzzy lazy zebra
";

const SENTENCES: &[&str] = &[
    "I can type.",
    "The cat sat on a mat.",
    "We like to run and jump!",
    "Is it time to play?",
    "My dog is big, and my cat is small.",
    "The sun is hot today.",
    "Look at the red bird!",
    "Can you see the moon?",
    "I have a blue bike.",
    "The fox can run fast.",
    "We read a good book.",
    "A frog sat on a log.",
];

const DRILL_GROUPS: usize = 4;
const DRILL_WORDS: usize = 3;
const PRACTICE_WORDS: usize = 8;
const CAPITAL_WORDS: usize = 6;
const SENTENCE_COUNT: usize = 2;

pub fn generate(index: usize, rng: &mut impl Rng) -> String {
    let lesson = &LESSONS[index.min(LESSONS.len() - 1)];
    let known = keys_through(index);
    let groups = match lesson.kind {
        LessonKind::NewKeys => new_key_drill(lesson.new_keys, &known, rng),
        LessonKind::Words => practice_words(&known, PRACTICE_WORDS, rng),
        LessonKind::Capitals => capitalize(practice_words(&known, CAPITAL_WORDS, rng)),
        LessonKind::Sentences => pick_sentences(rng),
    };
    groups.join(" ")
}

fn new_key_drill(new_keys: &str, known: &[char], rng: &mut impl Rng) -> Vec<String> {
    let fresh: Vec<char> = new_keys.chars().collect();
    let mut groups: Vec<String> = fresh.iter().map(|key| key.to_string().repeat(3)).collect();
    if fresh.len() > 1 {
        groups.extend((0..2).map(|_| random_group(&fresh, 4, rng)));
    }
    groups.extend((0..DRILL_GROUPS).map(|_| group_featuring(&fresh, known, rng)));
    let words = matching_words(known, &fresh);
    groups.extend(
        words
            .choose_multiple(rng, DRILL_WORDS)
            .map(|word| word.to_string()),
    );
    groups
}

fn practice_words(known: &[char], count: usize, rng: &mut impl Rng) -> Vec<String> {
    let words = matching_words(known, &[]);
    if words.is_empty() {
        return (0..count).map(|_| random_group(known, 4, rng)).collect();
    }
    (0..count)
        .filter_map(|_| words.choose(rng).map(|word| word.to_string()))
        .collect()
}

fn capitalize(words: Vec<String>) -> Vec<String> {
    words
        .into_iter()
        .map(|word| {
            let mut letters = word.chars();
            letters
                .next()
                .map(|first| first.to_ascii_uppercase().to_string() + letters.as_str())
                .unwrap_or_default()
        })
        .collect()
}

fn pick_sentences(rng: &mut impl Rng) -> Vec<String> {
    SENTENCES
        .choose_multiple(rng, SENTENCE_COUNT)
        .map(|sentence| sentence.to_string())
        .collect()
}

fn random_group(keys: &[char], length: usize, rng: &mut impl Rng) -> String {
    (0..length).filter_map(|_| keys.choose(rng)).collect()
}

/// A short group of known keys that always contains at least one new key.
fn group_featuring(fresh: &[char], known: &[char], rng: &mut impl Rng) -> String {
    let length = rng.gen_range(3..=4);
    let mut group: Vec<char> = (0..length)
        .filter_map(|_| known.choose(rng).copied())
        .collect();
    if let Some(&key) = fresh.choose(rng) {
        let slot = rng.gen_range(0..group.len().max(1));
        if let Some(letter) = group.get_mut(slot) {
            *letter = key;
        }
    }
    group.into_iter().collect()
}

/// Words made only of known keys; prefers words using a new key when there are any.
fn matching_words(known: &[char], fresh: &[char]) -> Vec<&'static str> {
    let typeable: Vec<&str> = WORDS
        .split_whitespace()
        .filter(|word| word.chars().all(|c| known.contains(&c)))
        .collect();
    let featuring: Vec<&str> = typeable
        .iter()
        .copied()
        .filter(|word| word.chars().any(|c| fresh.contains(&c)))
        .collect();
    if featuring.is_empty() {
        return typeable;
    }
    featuring
}

#[cfg(test)]
mod tests {
    use super::*;
    use rand::SeedableRng;
    use rand::rngs::StdRng;

    fn only_uses_known_keys(index: usize, text: &str) -> bool {
        let known = keys_through(index);
        text.chars().all(|c| c == ' ' || known.contains(&c))
    }

    #[test]
    fn key_lessons_only_use_keys_that_were_taught() {
        let mut rng = StdRng::seed_from_u64(7);
        for (index, lesson) in LESSONS.iter().enumerate() {
            if lesson.kind != LessonKind::NewKeys && lesson.kind != LessonKind::Words {
                continue;
            }
            for _ in 0..20 {
                let text = generate(index, &mut rng);
                assert!(
                    only_uses_known_keys(index, &text),
                    "{} produced {text:?}",
                    lesson.id
                );
            }
        }
    }

    #[test]
    fn exercises_are_never_empty_and_stay_short() {
        let mut rng = StdRng::seed_from_u64(11);
        for (index, lesson) in LESSONS.iter().enumerate() {
            let text = generate(index, &mut rng);
            assert!(!text.trim().is_empty());
            assert!(
                text.chars().count() <= 90,
                "{} is too long: {text:?}",
                lesson.id
            );
            assert!(!text.contains("  "));
        }
    }

    #[test]
    fn new_key_drills_start_with_each_new_key() {
        let mut rng = StdRng::seed_from_u64(3);
        assert!(generate(0, &mut rng).starts_with("fff jjj "));
    }

    #[test]
    fn capitals_lesson_starts_every_word_with_a_capital() {
        let mut rng = StdRng::seed_from_u64(5);
        let index = LESSONS
            .iter()
            .position(|lesson| lesson.kind == LessonKind::Capitals)
            .unwrap();
        let text = generate(index, &mut rng);
        assert!(
            text.split(' ')
                .all(|word| word.starts_with(|c: char| c.is_ascii_uppercase()))
        );
    }
}
