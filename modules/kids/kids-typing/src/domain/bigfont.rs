//! A 5x5 block font for showing one letter, number or star very large.

pub const HEIGHT: usize = 5;

pub fn glyph(c: char) -> Option<[&'static str; HEIGHT]> {
    let rows = match c.to_ascii_uppercase() {
        'A' => [" ### ", "#   #", "#####", "#   #", "#   #"],
        'B' => ["#### ", "#   #", "#### ", "#   #", "#### "],
        'C' => [" ####", "#    ", "#    ", "#    ", " ####"],
        'D' => ["#### ", "#   #", "#   #", "#   #", "#### "],
        'E' => ["#####", "#    ", "#### ", "#    ", "#####"],
        'F' => ["#####", "#    ", "#### ", "#    ", "#    "],
        'G' => [" ####", "#    ", "#  ##", "#   #", " ### "],
        'H' => ["#   #", "#   #", "#####", "#   #", "#   #"],
        'I' => ["#####", "  #  ", "  #  ", "  #  ", "#####"],
        'J' => ["#####", "   # ", "   # ", "#  # ", " ##  "],
        'K' => ["#   #", "#  # ", "###  ", "#  # ", "#   #"],
        'L' => ["#    ", "#    ", "#    ", "#    ", "#####"],
        'M' => ["#   #", "## ##", "# # #", "#   #", "#   #"],
        'N' => ["#   #", "##  #", "# # #", "#  ##", "#   #"],
        'O' => [" ### ", "#   #", "#   #", "#   #", " ### "],
        'P' => ["#### ", "#   #", "#### ", "#    ", "#    "],
        'Q' => [" ### ", "#   #", "# # #", "#  # ", " ## #"],
        'R' => ["#### ", "#   #", "#### ", "#  # ", "#   #"],
        'S' => [" ####", "#    ", " ### ", "    #", "#### "],
        'T' => ["#####", "  #  ", "  #  ", "  #  ", "  #  "],
        'U' => ["#   #", "#   #", "#   #", "#   #", " ### "],
        'V' => ["#   #", "#   #", "#   #", " # # ", "  #  "],
        'W' => ["#   #", "#   #", "# # #", "## ##", "#   #"],
        'X' => ["#   #", " # # ", "  #  ", " # # ", "#   #"],
        'Y' => ["#   #", " # # ", "  #  ", "  #  ", "  #  "],
        'Z' => ["#####", "   # ", "  #  ", " #   ", "#####"],
        '0' => [" ### ", "#  ##", "# # #", "##  #", " ### "],
        '1' => ["  #  ", " ##  ", "  #  ", "  #  ", " ### "],
        '2' => [" ### ", "#   #", "  ## ", " #   ", "#####"],
        '3' => ["#### ", "    #", " ### ", "    #", "#### "],
        '4' => ["#   #", "#   #", "#####", "    #", "    #"],
        '5' => ["#####", "#    ", "#### ", "    #", "#### "],
        '6' => [" ### ", "#    ", "#### ", "#   #", " ### "],
        '7' => ["#####", "    #", "   # ", "  #  ", "  #  "],
        '8' => [" ### ", "#   #", " ### ", "#   #", " ### "],
        '9' => [" ### ", "#   #", " ####", "    #", " ### "],
        '*' => ["  #  ", "# # #", " ### ", "# # #", "  #  "],
        _ => return None,
    };
    Some(rows)
}

/// The word an explorer shows for a letter, like "apple" for A.
pub fn word_for(c: char) -> Option<&'static str> {
    const WORDS: [&str; 26] = [
        "apple", "ball", "cat", "dog", "egg", "fish", "goat", "hat", "igloo", "jam", "kite",
        "lion", "moon", "nest", "owl", "pig", "queen", "rain", "sun", "tree", "umbrella", "van",
        "whale", "x-ray", "yak", "zebra",
    ];
    let lower = c.to_ascii_lowercase();
    if !lower.is_ascii_lowercase() {
        return None;
    }
    WORDS.get(usize::from(lower as u8 - b'a')).copied()
}

#[cfg(test)]
mod tests {
    use super::*;

    const WIDTH: usize = 5;

    #[test]
    fn every_letter_and_digit_has_a_glyph_of_the_right_size() {
        for c in ('a'..='z').chain('0'..='9').chain(['*']) {
            let rows = glyph(c).unwrap_or_else(|| panic!("no glyph for {c}"));
            assert!(
                rows.iter().all(|row| row.chars().count() == WIDTH),
                "bad width for {c}"
            );
        }
        assert!(glyph('?').is_none());
    }

    #[test]
    fn letters_have_explorer_words() {
        assert_eq!(word_for('A'), Some("apple"));
        assert_eq!(word_for('z'), Some("zebra"));
        assert_eq!(word_for('5'), None);
    }
}
