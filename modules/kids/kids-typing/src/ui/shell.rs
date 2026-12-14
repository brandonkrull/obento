//! The shell screen: what has been typed and answered, the prompt, and Pip's corner.

use std::time::Instant;

use ratatui::Frame;
use ratatui::layout::{Constraint, Layout, Rect};
use ratatui::style::Style;
use ratatui::text::{Line, Span};
use ratatui::widgets::{Block, Paragraph};

use super::clock_millis;
use super::pip::{
    CAT_HEIGHT, CAT_WIDTH, bubble_lines, cat_lines, floaters, hop, quest_meter, sparkles,
    wrap_words,
};
use super::play::wrap;
use super::style::{CURSOR, DIM, PLAIN, TITLE, tone};
use crate::app::App;
use crate::domain::pet::{Need, Pet};
use crate::shell::commands::{Piece, Tone};

const PANEL_WIDTH: u16 = 28;
const WIDE_ENOUGH_FOR_PIP: u16 = 72;
const CURSOR_BLINK_MILLIS: u128 = 530;

pub fn draw(frame: &mut Frame, area: Rect, app: &App, now: Instant) {
    if area.width < WIDE_ENOUGH_FOR_PIP {
        shell_box(frame, area, app, now, true);
        return;
    }
    let [shell, panel] =
        Layout::horizontal([Constraint::Min(0), Constraint::Length(PANEL_WIDTH)]).areas(area);
    shell_box(frame, shell, app, now, false);
    pip_panel(frame, panel, app, now);
}

fn shell_box(frame: &mut Frame, area: Rect, app: &App, now: Instant, pip_inline: bool) {
    let block = Block::bordered()
        .border_style(DIM)
        .title(Line::styled(format!(" {} ", app.cwd()), tone(Tone::Folder)));
    let inner = block.inner(area);
    frame.render_widget(block, area);
    let width = usize::from(inner.width).max(1);
    let mut lines: Vec<Line<'static>> = app
        .scrollback()
        .iter()
        .flat_map(|output| wrap_styled(&styled(output), width))
        .collect();
    lines.extend(wrap_styled(&prompt_with_cursor(app, now), width));
    let mut height = usize::from(inner.height);
    if pip_inline && height > 1 {
        height -= 1;
        let speech = app.pip().speech(now);
        let pip_line = Line::from(vec![
            Span::styled("=^.^= ", super::style::CAT),
            Span::styled(speech.to_string(), PLAIN),
        ]);
        let bottom = Rect {
            y: inner.bottom() - 1,
            height: 1,
            ..inner
        };
        frame.render_widget(Paragraph::new(pip_line), bottom);
    }
    let start = lines.len().saturating_sub(height);
    let shown = Rect {
        height: height as u16,
        ..inner
    };
    frame.render_widget(Paragraph::new(lines[start..].to_vec()), shown);
}

fn styled(output: &[Piece]) -> Vec<(String, Style)> {
    output
        .iter()
        .map(|piece| (piece.text.clone(), tone(piece.tone)))
        .collect()
}

fn prompt_with_cursor(app: &App, now: Instant) -> Vec<(String, Style)> {
    let mut pieces = styled(&app.prompt());
    let text: Vec<char> = app.editor().text().chars().collect();
    let cursor = app.editor().cursor().min(text.len());
    let blink_on = (clock_millis(now) / CURSOR_BLINK_MILLIS).is_multiple_of(2);
    pieces.push((text[..cursor].iter().collect(), PLAIN));
    let under = text.get(cursor).copied().unwrap_or(' ');
    pieces.push((under.to_string(), if blink_on { CURSOR } else { PLAIN }));
    if cursor < text.len() {
        pieces.push((text[cursor + 1..].iter().collect(), PLAIN));
    }
    pieces
}

/// Breaks styled text into screen rows of `width` characters, at spaces where it can.
fn wrap_styled(pieces: &[(String, Style)], width: usize) -> Vec<Line<'static>> {
    let cells: Vec<(char, Style)> = pieces
        .iter()
        .flat_map(|(text, style)| text.chars().map(move |c| (c, *style)))
        .collect();
    if cells.is_empty() {
        return vec![Line::raw("")];
    }
    let chars: Vec<char> = cells.iter().map(|(c, _)| *c).collect();
    wrap(&chars, width)
        .into_iter()
        .map(|range| {
            let mut spans: Vec<Span<'static>> = Vec::new();
            for &(c, style) in &cells[range] {
                match spans.last_mut() {
                    Some(span) if span.style == style => span.content.to_mut().push(c),
                    _ => spans.push(Span::styled(c.to_string(), style)),
                }
            }
            Line::from(spans)
        })
        .collect()
}

fn pip_panel(frame: &mut Frame, area: Rect, app: &App, now: Instant) {
    let block = Block::bordered()
        .border_style(DIM)
        .title(Line::styled(" Pip ", TITLE));
    let inner = block.inner(area);
    frame.render_widget(block, area);
    let pip = app.pip();
    let cat_x = inner.x + inner.width.saturating_sub(CAT_WIDTH) / 2;
    let cat_y = inner.y + 2 - hop(pip, now);
    if let Some((act, elapsed)) = pip.acting(now) {
        floaters(
            frame.buffer_mut(),
            inner,
            (cat_x + CAT_WIDTH / 2, cat_y),
            act,
            elapsed,
        );
    }
    if let Some(elapsed) = pip.celebration(now) {
        sparkles(
            frame.buffer_mut(),
            inner,
            (cat_x + CAT_WIDTH / 2, cat_y + 1),
            elapsed,
        );
    }
    frame.render_widget(
        Paragraph::new(cat_lines(pip, now)),
        Rect {
            x: cat_x,
            y: cat_y,
            width: CAT_WIDTH,
            height: CAT_HEIGHT,
        },
    );
    let width = usize::from(inner.width);
    let mut y = inner.y + CAT_HEIGHT + 4;
    let place = |frame: &mut Frame, lines: Vec<Line<'static>>, y: &mut u16| {
        for line in lines {
            if *y >= inner.bottom() {
                return;
            }
            frame.render_widget(
                Paragraph::new(line),
                Rect {
                    x: inner.x + 1,
                    y: *y,
                    width: inner.width.saturating_sub(1),
                    height: 1,
                },
            );
            *y += 1;
        }
    };
    place(
        frame,
        bubble_lines(pip.words(), pip.speech(now), width.saturating_sub(1)),
        &mut y,
    );
    y += 1;
    if let Some(pet) = app.pet() {
        place(frame, need_lines(pet), &mut y);
        y += 1;
    }
    let mut quest = Vec::new();
    if let Some(chapter) = app.chapter() {
        quest.push(Line::styled(
            format!("Chapter {}: {}", chapter.number, chapter.title),
            TITLE,
        ));
        quest.push(quest_meter(chapter.done, chapter.total));
    }
    match app.current_quest() {
        Some(current) => {
            quest.push(Line::styled(current.title, tone(Tone::Cute)));
            quest.extend(
                wrap_words(current.hint, width.saturating_sub(2))
                    .into_iter()
                    .map(|row| Line::styled(row, DIM)),
            );
            quest.push(Line::styled("Stuck? Type hint", DIM));
        }
        None => quest.push(Line::styled("All quests done!", tone(Tone::Cute))),
    }
    place(frame, quest, &mut y);
}

/// Two short rows of meters: how Pip's tummy, fun, energy and cleanliness are doing.
fn need_lines(pet: &Pet) -> Vec<Line<'static>> {
    let meter = |label: &str, need: Need| -> Vec<Span<'static>> {
        let value = pet.need(need);
        let filled = usize::from(value).div_ceil(20);
        let style = match value {
            60.. => tone(Tone::Strong),
            30.. => tone(Tone::Warn),
            _ => tone(Tone::Oops),
        };
        vec![
            Span::styled(format!("{label:<6}"), PLAIN),
            Span::styled("#".repeat(filled), style),
            Span::styled(".".repeat(5 - filled), DIM),
        ]
    };
    let row = |left: (&str, Need), right: (&str, Need)| {
        let mut spans = meter(left.0, left.1);
        spans.push(Span::raw(" "));
        spans.extend(meter(right.0, right.1));
        Line::from(spans)
    };
    vec![
        row(("Tummy", Need::Food), ("Fun", Need::Fun)),
        row(("Sleep", Need::Energy), ("Clean", Need::Clean)),
    ]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn styled_text_wraps_at_the_width_and_keeps_every_character() {
        let pieces = vec![("abc".to_string(), PLAIN), ("defg".to_string(), DIM)];
        let rows = wrap_styled(&pieces, 3);
        let text: Vec<String> = rows
            .iter()
            .map(|row| row.spans.iter().map(|span| span.content.as_ref()).collect())
            .collect();
        assert_eq!(text, ["abc", "def", "g"]);
        assert_eq!(wrap_styled(&[], 5).len(), 1);
    }

    #[test]
    fn styled_text_breaks_at_spaces() {
        let pieces = vec![
            ("look around ".to_string(), PLAIN),
            ("now".to_string(), DIM),
        ];
        let rows = wrap_styled(&pieces, 9);
        let text: Vec<String> = rows
            .iter()
            .map(|row| row.spans.iter().map(|span| span.content.as_ref()).collect())
            .collect();
        assert_eq!(text, ["look ", "around ", "now"]);
    }
}
