//! The lesson path: home row first, then the top row, the bottom row, capitals, sentences and numbers.

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum LessonKind {
    NewKeys,
    Words,
    Capitals,
    Sentences,
}

#[derive(Debug)]
pub struct Lesson {
    /// Stable identifier stored in saved progress; never rename an existing one.
    pub id: &'static str,
    pub title: &'static str,
    pub tip: &'static str,
    pub new_keys: &'static str,
    pub kind: LessonKind,
}

const fn keys(
    id: &'static str,
    title: &'static str,
    tip: &'static str,
    new_keys: &'static str,
) -> Lesson {
    Lesson {
        id,
        title,
        tip,
        new_keys,
        kind: LessonKind::NewKeys,
    }
}

const fn practice(
    id: &'static str,
    title: &'static str,
    tip: &'static str,
    kind: LessonKind,
) -> Lesson {
    Lesson {
        id,
        title,
        tip,
        new_keys: "",
        kind,
    }
}

pub const LESSONS: &[Lesson] = &[
    keys(
        "home-fj",
        "F and J",
        "Find the little bumps on F and J. Your pointer fingers live there!",
        "fj",
    ),
    keys(
        "home-dk",
        "D and K",
        "Your middle fingers rest next to your pointer fingers.",
        "dk",
    ),
    keys("home-sl", "S and L", "Ring fingers go on S and L.", "sl"),
    keys(
        "home-a",
        "A and ;",
        "Little fingers go on A and ;. Press space with your thumb.",
        "a;",
    ),
    keys(
        "home-gh",
        "G and H",
        "Stretch your pointer fingers to the middle, then come back home.",
        "gh",
    ),
    practice(
        "home-words",
        "Home row words",
        "You can already type real words!",
        LessonKind::Words,
    ),
    keys(
        "top-ei",
        "E and I",
        "Reach up with your middle fingers.",
        "ei",
    ),
    keys(
        "top-ru",
        "R and U",
        "Reach up with your pointer fingers.",
        "ru",
    ),
    keys(
        "top-to",
        "T and O",
        "T is a pointer stretch. O is up from your right ring finger.",
        "to",
    ),
    keys(
        "top-wy",
        "W and Y",
        "W is up from your left ring finger. Y is a right pointer stretch.",
        "wy",
    ),
    keys(
        "top-qp",
        "Q and P",
        "Little fingers reach up for Q and P.",
        "qp",
    ),
    practice(
        "top-words",
        "Top row words",
        "So many words to type now!",
        LessonKind::Words,
    ),
    keys(
        "bottom-nm",
        "N and M",
        "Curl your right pointer finger down.",
        "nm",
    ),
    keys(
        "bottom-cv",
        "C and V",
        "Curl your left middle and pointer fingers down.",
        "cv",
    ),
    keys(
        "bottom-bx",
        "B and X",
        "B is a left pointer stretch. X is down from your left ring finger.",
        "bx",
    ),
    keys(
        "bottom-z",
        "Z",
        "Curl your left little finger down for Z.",
        "z",
    ),
    practice(
        "all-words",
        "All the letters",
        "You know every letter now. Wow!",
        LessonKind::Words,
    ),
    practice(
        "capitals",
        "Big letters",
        "Hold Shift with one hand and press the letter with the other.",
        LessonKind::Capitals,
    ),
    practice(
        "sentences",
        "Little sentences",
        "Sentences start with a big letter and end with a dot.",
        LessonKind::Sentences,
    ),
    keys(
        "numbers",
        "Numbers",
        "Numbers live on the top row. Reach up and come back home.",
        "1234567890",
    ),
];

/// Every key taught up to and including the lesson at `index`.
pub fn keys_through(index: usize) -> Vec<char> {
    let end = index.min(LESSONS.len().saturating_sub(1));
    LESSONS[..=end]
        .iter()
        .flat_map(|lesson| lesson.new_keys.chars())
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;

    #[test]
    fn lesson_ids_are_unique() {
        let ids: HashSet<_> = LESSONS.iter().map(|lesson| lesson.id).collect();
        assert_eq!(ids.len(), LESSONS.len());
    }

    #[test]
    fn every_letter_is_taught_before_the_all_letters_lesson() {
        let all = LESSONS
            .iter()
            .position(|lesson| lesson.id == "all-words")
            .unwrap();
        let known = keys_through(all);
        assert!(('a'..='z').all(|letter| known.contains(&letter)));
    }

    #[test]
    fn keys_accumulate_and_clamp_past_the_end() {
        assert_eq!(keys_through(0), vec!['f', 'j']);
        assert_eq!(keys_through(1), vec!['f', 'j', 'd', 'k']);
        assert_eq!(keys_through(usize::MAX), keys_through(LESSONS.len() - 1));
    }
}
