//! A picture of the keyboard with the next key lit up in its finger's color.

use ratatui::text::{Line, Span};

use super::style::{DIM, finger_bg, finger_fg};
use crate::domain::bigfont;
use ratatui::style::Style;

use crate::domain::keyboard::{Finger, Hand, KeyHint, ROWS, hint};

const ROW_INDENT: [usize; 3] = [0, 2, 3];
const SHIFT: &str = "[shift]";
const SPACE_INDENT: usize = 12;
const SPACE_WIDTH: usize = 25;

/// `known` dims keys the player hasn't learned yet; `None` shows every key in color.
pub fn keyboard_lines(target: Option<KeyHint>, known: Option<&[char]>) -> Vec<Line<'static>> {
    let mut lines: Vec<Vec<Span<'static>>> = ROWS[..3]
        .iter()
        .zip(ROW_INDENT)
        .map(|(row, indent)| {
            let mut spans = vec![Span::raw(" ".repeat(indent))];
            spans.extend(row.chars().flat_map(|key| key_spans(key, target, known)));
            spans
        })
        .collect();
    let shift_style = |hand: Hand| match target {
        Some(hint) if hint.shift && hint.hand == Some(hand.other()) => finger_bg(Finger::Little),
        _ => DIM,
    };
    let mut bottom = vec![Span::styled(SHIFT, shift_style(Hand::Left)), Span::raw(" ")];
    bottom.extend(
        ROWS[3]
            .chars()
            .flat_map(|key| key_spans(key, target, known)),
    );
    bottom.push(Span::styled(SHIFT, shift_style(Hand::Right)));
    lines.push(bottom);
    let space_style = match target {
        Some(hint) if hint.key == ' ' => finger_bg(hint.finger),
        _ => finger_fg(Finger::Thumb),
    };
    lines.push(vec![
        Span::raw(" ".repeat(SPACE_INDENT)),
        Span::styled(
            format!("[{:^width$}]", "space", width = SPACE_WIDTH - 2),
            space_style,
        ),
    ]);
    pad_to_same_width(lines)
}

fn key_spans(key: char, target: Option<KeyHint>, known: Option<&[char]>) -> [Span<'static>; 2] {
    let label = format!("[{key}]");
    let finger = hint(key).map(|hint| hint.finger);
    let style = match (target, finger) {
        (Some(hint), _) if hint.key == key => finger_bg(hint.finger),
        (_, Some(finger)) if known.is_none_or(|known| known.contains(&key)) => finger_fg(finger),
        _ => DIM,
    };
    [Span::styled(label, style), Span::raw(" ")]
}

/// Equal widths keep the rows lined up when the whole picture is centered.
fn pad_to_same_width(rows: Vec<Vec<Span<'static>>>) -> Vec<Line<'static>> {
    let width_of = |spans: &[Span]| {
        spans
            .iter()
            .map(|span| span.content.chars().count())
            .sum::<usize>()
    };
    let widest = rows.iter().map(|spans| width_of(spans)).max().unwrap_or(0);
    rows.into_iter()
        .map(|mut spans| {
            let missing = widest - width_of(&spans);
            spans.push(Span::raw(" ".repeat(missing)));
            Line::from(spans)
        })
        .collect()
}

pub const KEYBOARD_HEIGHT: u16 = 5;

pub fn keyboard_width() -> u16 {
    let bottom = SHIFT.len() * 2 + 1 + ROWS[3].len() * 4;
    let top = ROWS[0].len() * 4;
    u16::try_from(bottom.max(top)).unwrap_or(u16::MAX)
}

/// A letter, number or star drawn five rows tall with solid blocks.
pub fn big_lines(c: char, style: Style) -> Vec<Line<'static>> {
    let Some(rows) = bigfont::glyph(c) else {
        return Vec::new();
    };
    rows.iter()
        .map(|row| Line::styled(block_row(row), style))
        .collect()
}

pub fn block_row(row: &str) -> String {
    row.chars()
        .map(|pixel| {
            if pixel == '#' {
                "\u{2588}\u{2588}"
            } else {
                "  "
            }
        })
        .collect()
}

pub const BIG_HEIGHT: u16 = bigfont::HEIGHT as u16;
