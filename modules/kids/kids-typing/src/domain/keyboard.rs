//! US QWERTY layout: where each key sits and which finger presses it.

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Hand {
    Left,
    Right,
}

impl Hand {
    pub fn name(self) -> &'static str {
        match self {
            Hand::Left => "left",
            Hand::Right => "right",
        }
    }

    pub fn other(self) -> Hand {
        match self {
            Hand::Left => Hand::Right,
            Hand::Right => Hand::Left,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Finger {
    Little,
    Ring,
    Middle,
    Pointer,
    Thumb,
}

impl Finger {
    pub fn name(self) -> &'static str {
        match self {
            Finger::Little => "little finger",
            Finger::Ring => "ring finger",
            Finger::Middle => "middle finger",
            Finger::Pointer => "pointer finger",
            Finger::Thumb => "thumb",
        }
    }
}

/// How to type one character: the key to press, the finger, and whether Shift is needed.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct KeyHint {
    pub key: char,
    pub hand: Option<Hand>,
    pub finger: Finger,
    pub shift: bool,
}

pub const ROWS: [&str; 4] = ["1234567890-=", "qwertyuiop[]", "asdfghjkl;'", "zxcvbnm,./"];
const SHIFTED_ROWS: [&str; 4] = ["!@#$%^&*()_+", "QWERTYUIOP{}", "ASDFGHJKL:\"", "ZXCVBNM<>?"];

pub fn hint(c: char) -> Option<KeyHint> {
    if c == ' ' {
        return Some(KeyHint {
            key: ' ',
            hand: None,
            finger: Finger::Thumb,
            shift: false,
        });
    }
    for (row, shifted) in ROWS.iter().zip(SHIFTED_ROWS) {
        let found = row
            .chars()
            .position(|k| k == c)
            .map(|column| (column, false))
            .or_else(|| {
                shifted
                    .chars()
                    .position(|k| k == c)
                    .map(|column| (column, true))
            });
        let Some((column, shift)) = found else {
            continue;
        };
        let key = row.chars().nth(column)?;
        let (hand, finger) = finger_for_column(column);
        return Some(KeyHint {
            key,
            hand: Some(hand),
            finger,
            shift,
        });
    }
    None
}

fn finger_for_column(column: usize) -> (Hand, Finger) {
    match column {
        0 => (Hand::Left, Finger::Little),
        1 => (Hand::Left, Finger::Ring),
        2 => (Hand::Left, Finger::Middle),
        3 | 4 => (Hand::Left, Finger::Pointer),
        5 | 6 => (Hand::Right, Finger::Pointer),
        7 => (Hand::Right, Finger::Middle),
        8 => (Hand::Right, Finger::Ring),
        _ => (Hand::Right, Finger::Little),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn home_row_keys_use_the_expected_fingers() {
        let f = hint('f').unwrap();
        assert_eq!(
            (f.hand, f.finger, f.shift),
            (Some(Hand::Left), Finger::Pointer, false)
        );
        let semicolon = hint(';').unwrap();
        assert_eq!(
            (semicolon.hand, semicolon.finger),
            (Some(Hand::Right), Finger::Little)
        );
    }

    #[test]
    fn capitals_and_symbols_need_shift_on_the_base_key() {
        let capital = hint('K').unwrap();
        assert_eq!(
            (capital.key, capital.shift, capital.finger),
            ('k', true, Finger::Middle)
        );
        assert_eq!(hint('?').unwrap().key, '/');
        assert_eq!(hint('!').unwrap().key, '1');
    }

    #[test]
    fn space_is_a_thumb_key_and_unknown_characters_have_no_hint() {
        assert_eq!(hint(' ').unwrap().finger, Finger::Thumb);
        assert!(hint('é').is_none());
    }
}
