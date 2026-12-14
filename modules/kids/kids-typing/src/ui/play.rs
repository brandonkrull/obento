//! The typing lesson, its results, letter rain and the letter explorer.

use std::cmp::Ordering;
use std::ops::Range;
use std::time::Instant;

use ratatui::Frame;
use ratatui::layout::Rect;
use ratatui::style::Modifier;
use ratatui::text::{Line, Span};
use ratatui::widgets::{Block, Paragraph};

use super::keyboard::{
    BIG_HEIGHT, KEYBOARD_HEIGHT, big_lines, block_row, keyboard_lines, keyboard_width,
};
use super::style::{
    CURSOR, DIM, GOOD, OOPS, PLAIN, SLIPPED, STAR, STRONG, TITLE, finger_fg, rainbow,
};
use super::{centered, rainbow_title};
use crate::app::{App, ResultsState, TypingState};
use crate::domain::attempt::{Attempt, MAX_STARS};
use crate::domain::bigfont;
use crate::domain::keyboard::{KeyHint, hint};
use crate::domain::lesson::{LESSONS, keys_through};
use crate::domain::progress::PASSING_STARS;
use crate::domain::rain::{Rain, STARTING_LIVES};

const PROGRESS_WIDTH: usize = 30;
const STAR_POP_MILLIS: u128 = 450;

pub fn typing(frame: &mut Frame, area: Rect, state: &TypingState) {
    let lesson = &LESSONS[state.lesson];
    let attempt = &state.attempt;
    let expected = attempt.expected();
    let mut lines = vec![Line::styled(lesson.title, TITLE), Line::raw("")];
    // Letters are spaced out for young readers, so each takes two columns.
    let columns = usize::from(area.width.saturating_sub(4) / 2).max(10);
    lines.extend(spaced_text(attempt, columns));
    lines.push(Line::raw(""));
    lines.extend(feedback(state.last_wrong, expected));
    lines.push(Line::raw(""));
    let mut room = area.height.saturating_sub(lines.len() as u16 + 1);
    let target = expected.and_then(hint);
    let mut pictures: Vec<Line<'static>> = Vec::new();
    if room > KEYBOARD_HEIGHT && area.width >= keyboard_width() {
        room -= KEYBOARD_HEIGHT + 1;
        let known = keys_through(state.lesson);
        pictures.extend(keyboard_lines(target, Some(&known)));
        pictures.push(Line::raw(""));
    }
    if let (Some(hint), Some(c)) = (target, expected)
        && room > BIG_HEIGHT
    {
        let mut big = big_lines(c, finger_fg(hint.finger).add_modifier(Modifier::BOLD));
        if !big.is_empty() {
            big.push(Line::raw(""));
            pictures.splice(0..0, big);
        }
    }
    lines.extend(pictures);
    lines.push(progress_bar(attempt.completed_ratio()));
    centered(frame, area, lines);
}

fn spaced_text(attempt: &Attempt, columns: usize) -> Vec<Line<'static>> {
    let target = attempt.target();
    let position = attempt.position();
    wrap(target, columns)
        .into_iter()
        .map(|range| {
            let spans: Vec<Span> = range
                .flat_map(|index| {
                    let c = target[index];
                    let (shown, style) = match index.cmp(&position) {
                        Ordering::Less if attempt.slipped_at(index) => (c, SLIPPED),
                        Ordering::Less => (c, GOOD),
                        Ordering::Equal if c == ' ' => ('_', CURSOR),
                        Ordering::Equal => (c, CURSOR),
                        Ordering::Greater => (c, STRONG),
                    };
                    [Span::styled(shown.to_string(), style), Span::raw(" ")]
                })
                .collect();
            Line::from(spans)
        })
        .collect()
}

/// Splits text into lines of at most `columns` characters, breaking after spaces when it can.
pub(super) fn wrap(text: &[char], columns: usize) -> Vec<Range<usize>> {
    let columns = columns.max(1);
    let mut lines = Vec::new();
    let mut start = 0;
    while start < text.len() {
        let limit = (start + columns).min(text.len());
        if limit == text.len() {
            lines.push(start..limit);
            break;
        }
        let end = (start..limit)
            .rev()
            .find(|&index| text[index] == ' ')
            .map_or(limit, |space| space + 1);
        let end = if end <= start { limit } else { end };
        lines.push(start..end);
        start = end;
    }
    lines
}

/// Always two lines tall, so the picture below doesn't jump around as hints change.
fn feedback(last_wrong: Option<char>, expected: Option<char>) -> Vec<Line<'static>> {
    let mut lines: Vec<Line<'static>> = match (expected, last_wrong) {
        (None, _) => Vec::new(),
        (Some(expected), Some(wrong)) => vec![Line::styled(
            format!(
                "Oops, that was {}. Try {}!",
                key_name(wrong),
                key_name(expected)
            ),
            OOPS,
        )],
        (Some(expected), None) => instructions(expected)
            .into_iter()
            .map(|text| Line::styled(text, PLAIN))
            .collect(),
    };
    lines.resize(2, Line::raw(""));
    lines
}

fn key_name(c: char) -> String {
    match c {
        ' ' => "space".to_string(),
        c if c.is_ascii_lowercase() => c.to_ascii_uppercase().to_string(),
        c if c.is_ascii_uppercase() => format!("big {c}"),
        c => c.to_string(),
    }
}

/// How to type `c`, one short sentence per line.
fn instructions(c: char) -> Vec<String> {
    let Some(KeyHint {
        key,
        hand,
        finger,
        shift,
    }) = hint(c)
    else {
        return vec![format!("Type {}.", key_name(c))];
    };
    let Some(hand) = hand else {
        return vec!["Press the space bar with your thumb.".to_string()];
    };
    let key = key_name(key);
    let finger = format!("your {} {}", hand.name(), finger.name());
    if shift {
        return vec![
            format!(
                "Hold Shift with your {} little finger,",
                hand.other().name()
            ),
            format!("then press {key} with {finger}."),
        ];
    }
    vec![format!("Press {key} with {finger}.")]
}

fn progress_bar(ratio: f64) -> Line<'static> {
    let filled = ((ratio * PROGRESS_WIDTH as f64).round() as usize).min(PROGRESS_WIDTH);
    Line::from(vec![
        Span::styled("[", DIM),
        Span::styled("=".repeat(filled), GOOD),
        Span::raw(" ".repeat(PROGRESS_WIDTH - filled)),
        Span::styled("]", DIM),
    ])
}

pub fn results(frame: &mut Frame, area: Rect, app: &App, state: &ResultsState, now: Instant) {
    let popped =
        (now.saturating_duration_since(state.shown_at).as_millis() / STAR_POP_MILLIS) as u8;
    let results = &state.results;
    let name = app.player().map_or("friend", |player| player.name.as_str());
    let heading = match results.stars {
        3 => format!("Amazing, {name}!"),
        2 => format!("Great job, {name}!"),
        _ => format!("Nice try, {name}! Practice makes perfect."),
    };
    let title = if results.stars == MAX_STARS {
        rainbow_title(&heading, now)
    } else {
        Line::styled(heading, TITLE)
    };
    let mut lines = vec![title, Line::raw("")];
    if area.height > BIG_HEIGHT + 9 {
        lines.extend(big_stars(results.stars, popped));
        lines.push(Line::raw(""));
    } else {
        lines.push(small_stars(results.stars.min(popped)));
    }
    lines.push(Line::styled(
        format!(
            "Right keys: {}%     Speed: {} words a minute",
            results.accuracy_percent, results.words_per_minute
        ),
        PLAIN,
    ));
    if !results.tricky_keys.is_empty() {
        let keys: Vec<String> = results
            .tricky_keys
            .iter()
            .map(|&key| key_name(key))
            .collect();
        lines.push(Line::styled(
            format!("Keys to practice: {}", keys.join("  ")),
            SLIPPED,
        ));
    }
    lines.push(Line::raw(""));
    let next = LESSONS.get(state.lesson + 1);
    match next {
        Some(lesson) if state.unlocked_next => lines.push(Line::styled(
            format!("You opened a new lesson: {}!", lesson.title),
            STAR,
        )),
        Some(_)
            if results.stars < PASSING_STARS
                && !app
                    .player()
                    .is_some_and(|player| player.is_unlocked(state.lesson + 1)) =>
        {
            lines.push(Line::styled(
                "Get two stars to open the next lesson. You can do it!",
                PLAIN,
            ));
        }
        None => lines.push(Line::styled(
            "You finished every lesson. You are a typing star!",
            STAR,
        )),
        Some(_) => {}
    }
    centered(frame, area, lines);
}

fn big_stars(earned: u8, popped: u8) -> Vec<Line<'static>> {
    let Some(rows) = bigfont::glyph('*') else {
        return Vec::new();
    };
    rows.iter()
        .map(|row| {
            let spans: Vec<Span> = (0..MAX_STARS)
                .flat_map(|star| {
                    [
                        Span::styled(
                            block_row(row),
                            if star < earned.min(popped) {
                                rainbow(usize::from(star) * 2)
                            } else {
                                DIM
                            },
                        ),
                        Span::raw("  "),
                    ]
                })
                .collect();
            Line::from(spans)
        })
        .collect()
}

fn small_stars(earned: u8) -> Line<'static> {
    let spans: Vec<Span> = (0..MAX_STARS)
        .map(|star| {
            if star < earned {
                Span::styled(" * ", STAR)
            } else {
                Span::styled(" . ", DIM)
            }
        })
        .collect();
    Line::from(spans)
}

pub fn rain(frame: &mut Frame, area: Rect, game: &Rain) {
    let hearts = "<3 ".repeat(usize::from(game.lives()))
        + &"   ".repeat(usize::from(STARTING_LIVES - game.lives()));
    let status = Line::from(vec![
        Span::styled(format!("Caught: {:<4}", game.caught()), STRONG),
        Span::styled(format!("   Hearts: {hearts}"), OOPS),
        Span::styled(format!("  Time: {:>2}", game.seconds_left()), STRONG),
    ]);
    frame.render_widget(
        Paragraph::new(status).centered(),
        Rect { height: 1, ..area },
    );
    let width = (game.width() + 2).min(area.width);
    let height = (game.depth() + 2).min(area.height.saturating_sub(2));
    let field = Rect {
        x: area.x + (area.width - width) / 2,
        y: area.y + 2,
        width,
        height,
    };
    let block = Block::bordered().border_style(DIM);
    let inner = block.inner(field);
    frame.render_widget(block, field);
    let buffer = frame.buffer_mut();
    let mut put = |column: u16, row: u16, text: &str, style| {
        if column < inner.width && row < inner.height {
            buffer.set_string(inner.x + column, inner.y + row, text, style);
        }
    };
    for pop in game.pops() {
        put(pop.column, pop.row, "*", STAR);
    }
    for drop in game.drops() {
        let style = hint(drop.letter).map_or(STRONG, |hint| {
            finger_fg(hint.finger).add_modifier(Modifier::BOLD)
        });
        put(
            drop.column,
            drop.height as u16,
            &drop.letter.to_string(),
            style,
        );
    }
}

pub fn rain_over(
    frame: &mut Frame,
    area: Rect,
    app: &App,
    caught: u32,
    new_best: bool,
    now: Instant,
) {
    let mut lines = vec![
        Line::styled("The rain stopped!", TITLE),
        Line::raw(""),
        Line::styled(format!("You caught {caught} letters."), STRONG),
    ];
    if new_best {
        lines.push(rainbow_title("That's your best ever!", now));
    } else if let Some(player) = app.player() {
        lines.push(Line::styled(
            format!("Your best is {}.", player.rain_best),
            PLAIN,
        ));
    }
    centered(frame, area, lines);
}

pub fn explorer(frame: &mut Frame, area: Rect, last: Option<char>) {
    let Some(c) = last else {
        let mut lines = vec![
            Line::styled("Press any key on the keyboard!", TITLE),
            Line::raw(""),
        ];
        lines.extend(keyboard_lines(None, None));
        centered(frame, area, lines);
        return;
    };
    let target = hint(c);
    let style = target.map_or(STRONG, |hint| {
        finger_fg(hint.finger).add_modifier(Modifier::BOLD)
    });
    let mut lines = big_lines(c, style);
    lines.push(Line::raw(""));
    lines.push(Line::styled(explorer_caption(c), TITLE));
    lines.extend(
        instructions(c)
            .into_iter()
            .map(|text| Line::styled(text, PLAIN)),
    );
    lines.push(Line::raw(""));
    if area.height >= lines.len() as u16 + KEYBOARD_HEIGHT && area.width >= keyboard_width() {
        lines.extend(keyboard_lines(target, None));
    }
    centered(frame, area, lines);
}

fn explorer_caption(c: char) -> String {
    if let Some(word) = bigfont::word_for(c) {
        return format!("{} is for {word}", c.to_ascii_uppercase());
    }
    if let Some(count) = c.to_digit(10) {
        let dots = vec!["*"; count as usize].join(" ");
        return if count == 0 {
            "0 is zero: nothing at all!".to_string()
        } else {
            format!("{c}:  {dots}")
        };
    }
    if c == ' ' {
        return "That's the space bar!".to_string();
    }
    format!("That's {c}")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn chars(text: &str) -> Vec<char> {
        text.chars().collect()
    }

    #[test]
    fn wrapping_breaks_after_spaces_and_keeps_every_character() {
        let text = chars("fff jjj fjjf jffj");
        let lines = wrap(&text, 9);
        assert_eq!(lines, vec![0..8, 8..17]);
        assert!(lines.iter().all(|line| line.len() <= 9));
    }

    #[test]
    fn a_word_longer_than_a_line_is_split() {
        assert_eq!(wrap(&chars("abcdefgh"), 3), vec![0..3, 3..6, 6..8]);
    }

    #[test]
    fn instructions_name_the_key_hand_and_finger() {
        assert_eq!(
            instructions('f'),
            ["Press F with your left pointer finger."]
        );
        assert_eq!(instructions(' '), ["Press the space bar with your thumb."]);
        assert_eq!(
            instructions('K'),
            [
                "Hold Shift with your left little finger,",
                "then press K with your right middle finger."
            ]
        );
    }

    #[test]
    fn feedback_is_always_two_lines() {
        assert_eq!(feedback(Some('d'), Some('f')).len(), 2);
        assert_eq!(feedback(None, Some('K')).len(), 2);
        assert_eq!(feedback(None, None).len(), 2);
    }
}
