//! Drawing Pip: poses, a speech bubble that fills in letter by letter, and sparkles.

use std::time::{Duration, Instant};

use ratatui::buffer::Buffer;
use ratatui::layout::Rect;
use ratatui::style::Style;
use ratatui::text::{Line, Span};

use super::style::{ACCENT, CAT, DIM, PLAIN, rainbow};
use crate::pip::{Act, Pip, Pose};

pub const CAT_WIDTH: u16 = 15;
pub const CAT_HEIGHT: u16 = 3;
const SPARKLES: usize = 14;
const SPARKLE_GLYPHS: [&str; 4] = ["*", "+", ".", "o"];

/// Pip's three lines for a pose. Every line is the same width so Pip doesn't wobble.
pub fn cat_lines(pip: &Pip, now: Instant) -> Vec<Line<'static>> {
    let tick = super::clock_millis(now);
    let tail = if pip.tail_up(now) { "~" } else { "_" };
    let (ears, face, paws) = match pip.pose(now) {
        Pose::Idle if pip.is_talking(now) && (tick / 140).is_multiple_of(2) => {
            (("   /\\_/\\ ", ""), ("  ( owo ) ", ""), ("   > ^ < ", tail))
        }
        Pose::Idle => (("   /\\_/\\ ", ""), ("  ( o.o ) ", ""), ("   > ^ < ", tail)),
        Pose::Blink => (("   /\\_/\\ ", ""), ("  ( -.- ) ", ""), ("   > ^ < ", tail)),
        Pose::Happy => (
            ("   /\\_/\\ ", ""),
            ("  ( ^.^ ) ", "<3"),
            ("   > ^ < ", "~"),
        ),
        Pose::Puzzled => (("   /\\_/\\ ", " ?"), ("  ( o.O ) ", ""), ("   > ^ < ", "")),
        Pose::Sleepy => {
            let z = if (tick / 800).is_multiple_of(2) {
                (" z", "")
            } else {
                ("", " Z")
            };
            (("   /\\_/\\ ", z.0), ("  ( -.- ) ", z.1), ("   > ^ < ", ""))
        }
        Pose::Cheer if (tick / 220).is_multiple_of(2) => {
            (("   /\\_/\\ ", ""), (" \\( ^o^ )/", ""), ("   > ^ < ", ""))
        }
        Pose::Sad => (("   /\\_/\\ ", ""), ("  ( ._. ) ", ""), ("   > ^ < ", "")),
        Pose::Act(Act::Eat) if (tick / 200).is_multiple_of(2) => (
            ("   /\\_/\\ ", ""),
            ("  ( ^o^ ) ", "nom"),
            ("   > ^ < ", tail),
        ),
        Pose::Act(Act::Eat) => (
            ("   /\\_/\\ ", ""),
            ("  ( ^-^ ) ", " nom"),
            ("   > ^ < ", tail),
        ),
        Pose::Act(Act::Purr) => (("   /\\_/\\ ", ""), ("  ( ^w^ ) ", ""), ("   > ^ < ", "~")),
        Pose::Act(Act::Play) if (tick / 250).is_multiple_of(2) => {
            (("   /\\_/\\ ", " o"), ("  ( >o< ) ", ""), ("   > ^ < ", ""))
        }
        Pose::Act(Act::Play) => (("   /\\_/\\ ", ""), ("  ( ^o^ ) ", ""), ("  /> ^ < ", " o")),
        Pose::Act(Act::Nap) => (("   /\\_/\\ ", ""), ("  ( -.- ) ", ""), ("   > ^ < ", "")),
        Pose::Act(Act::Splash) if (tick / 300).is_multiple_of(2) => {
            (("   /\\_/\\ ", ""), ("  ( >.< ) ", ""), ("   > ^ < ", ""))
        }
        Pose::Act(Act::Splash) => (("   /\\_/\\ ", ""), ("  ( o.o ) ", ""), ("   > ^ < ", "")),
        Pose::Cheer => (("   /\\_/\\ ", ""), ("  ( ^o^ ) ", ""), ("  /> ^ <\\ ", "")),
    };
    [ears, face, paws]
        .into_iter()
        .map(|(body, extra)| {
            let pad =
                usize::from(CAT_WIDTH).saturating_sub(body.chars().count() + extra.chars().count());
            Line::from(vec![
                Span::styled(body, CAT),
                Span::styled(extra, ACCENT),
                Span::raw(" ".repeat(pad)),
            ])
        })
        .collect()
}

/// Pip waving hello, for the welcome screens.
pub fn waving_lines(now_millis: u128) -> Vec<Line<'static>> {
    let face = if (now_millis / 400).is_multiple_of(2) {
        "  ( ^.^ )/"
    } else {
        "  ( ^.^ )_"
    };
    ["   /\\_/\\  ", face, "   > ^ <   "]
        .into_iter()
        .map(|text| {
            Line::styled(
                format!("{text:<width$}", width = usize::from(CAT_WIDTH)),
                CAT,
            )
        })
        .collect()
}

/// Whether Pip hops up a row: during a celebration, every other beat.
pub fn hop(pip: &Pip, now: Instant) -> u16 {
    match pip.celebration(now) {
        Some(elapsed) if (elapsed.as_millis() / 220).is_multiple_of(2) => 1,
        _ => 0,
    }
}

/// Sparkles flying out from `center` while Pip celebrates.
pub fn sparkles(buffer: &mut Buffer, area: Rect, center: (u16, u16), elapsed: Duration) {
    let seconds = elapsed.as_secs_f32();
    let frame = (elapsed.as_millis() / 120) as usize;
    for index in 0..SPARKLES {
        let angle = index as f32 / SPARKLES as f32 * std::f32::consts::TAU;
        let distance = 1.5 + seconds * 5.0;
        let x = f32::from(center.0) + angle.cos() * distance * 2.0;
        let y = f32::from(center.1) + angle.sin() * distance;
        if x < f32::from(area.x) || y < f32::from(area.y) {
            continue;
        }
        let (x, y) = (x as u16, y as u16);
        if x >= area.right() || y >= area.bottom() {
            continue;
        }
        let glyph = SPARKLE_GLYPHS[(index + frame) % SPARKLE_GLYPHS.len()];
        buffer.set_string(x, y, glyph, rainbow(index + frame));
    }
}

/// Little things drifting up from Pip: hearts for cuddles, bubbles in the bath, z's for naps.
pub fn floaters(buffer: &mut Buffer, area: Rect, origin: (u16, u16), act: Act, elapsed: Duration) {
    let (glyphs, colors): (&[&str], [usize; 2]) = match act {
        Act::Purr => (&["<3"], [0, 5]),
        Act::Splash => (&["o", "O", "."], [3, 4]),
        Act::Nap => (&["z", "Z"], [4, 3]),
        Act::Eat | Act::Play => return,
    };
    let seconds = elapsed.as_secs_f32();
    for index in 0..6_u16 {
        let age = seconds - f32::from(index) * 0.4;
        if age <= 0.0 {
            continue;
        }
        let rise = (age * 2.5) as u16;
        let sway = ((age * 3.0 + f32::from(index)).sin() * 2.0) as i32;
        let x = i32::from(origin.0) + i32::from(index % 3) * 4 - 4 + sway;
        let Some(y) = origin.1.checked_sub(rise) else {
            continue;
        };
        let Ok(x) = u16::try_from(x) else { continue };
        if x < area.x || y < area.y || x + 1 >= area.right() || y >= area.bottom() {
            continue;
        }
        let glyph = glyphs[usize::from(index) % glyphs.len()];
        buffer.set_string(x, y, glyph, rainbow(colors[usize::from(index) % 2]));
    }
}

/// A speech bubble sized for the whole sentence, filled in as far as Pip has spoken.
pub fn bubble_lines(full: &str, spoken: &str, width: usize) -> Vec<Line<'static>> {
    if full.is_empty() {
        return Vec::new();
    }
    let inner = width.saturating_sub(4).max(4);
    let mut remaining = spoken.chars().count();
    let mut lines = vec![Line::styled(format!(".{}.", "-".repeat(inner + 2)), DIM)];
    for row in wrap_words(full, inner) {
        let count = row.chars().count();
        let shown: String = row.chars().take(remaining).collect();
        remaining = remaining.saturating_sub(count + 1);
        lines.push(Line::from(vec![
            Span::styled("| ", DIM),
            Span::styled(format!("{shown:<inner$}"), PLAIN),
            Span::styled(" |", DIM),
        ]));
    }
    lines.push(Line::styled(format!("'{}'", "-".repeat(inner + 2)), DIM));
    lines
}

pub fn wrap_words(text: &str, width: usize) -> Vec<String> {
    let mut rows: Vec<String> = Vec::new();
    let mut current = String::new();
    for word in text.split_whitespace() {
        let mut word = word.to_string();
        while word.chars().count() > width {
            let head: String = word.chars().take(width).collect();
            word = word.chars().skip(width).collect();
            if !current.is_empty() {
                rows.push(std::mem::take(&mut current));
            }
            rows.push(head);
        }
        if !current.is_empty() && current.chars().count() + 1 + word.chars().count() > width {
            rows.push(std::mem::take(&mut current));
        }
        if !current.is_empty() {
            current.push(' ');
        }
        current.push_str(&word);
    }
    if !current.is_empty() {
        rows.push(current);
    }
    rows
}

pub fn quest_meter(done: usize, total: usize) -> Line<'static> {
    let mut spans = vec![Span::styled("Quests ", PLAIN)];
    spans.extend((0..total).map(|index| {
        if index < done {
            Span::styled("*", Style::new().patch(super::style::STAR))
        } else {
            Span::styled(".", DIM)
        }
    }));
    Line::from(spans)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn words_wrap_and_long_words_are_split() {
        assert_eq!(
            wrap_words("You're in garden now!", 10),
            ["You're in", "garden", "now!"]
        );
        assert_eq!(wrap_words("abcdefghij", 4), ["abcd", "efgh", "ij"]);
        assert!(wrap_words("", 5).is_empty());
    }

    #[test]
    fn the_bubble_keeps_its_size_while_filling_in() {
        let half = bubble_lines("Hello there", "Hel", 12);
        let full = bubble_lines("Hello there", "Hello there", 12);
        assert_eq!(half.len(), full.len());
        let width = |lines: &[Line]| lines.iter().map(Line::width).collect::<Vec<_>>();
        assert_eq!(width(&half), width(&full));
    }

    #[test]
    fn every_pose_has_three_equal_lines() {
        let start = Instant::now();
        let mut pip = Pip::new(start);
        for step in 0..4 {
            match step {
                1 => pip.smile(start),
                2 => pip.puzzle(start),
                3 => pip.celebrate(start),
                _ => {}
            }
            for act in [Act::Eat, Act::Purr, Act::Play, Act::Nap, Act::Splash] {
                let mut busy = Pip::new(start);
                busy.act(act, start);
                let lines = cat_lines(&busy, start);
                assert!(
                    lines
                        .iter()
                        .all(|line| line.width() == usize::from(CAT_WIDTH)),
                    "{act:?}"
                );
            }
            let lines = cat_lines(&pip, start);
            assert_eq!(lines.len(), usize::from(CAT_HEIGHT));
            assert!(
                lines
                    .iter()
                    .all(|line| line.width() == usize::from(CAT_WIDTH)),
                "step {step}"
            );
        }
    }
}
