//! Drawing. Uses only the 16 basic colors and characters found in Linux console fonts,
//! so it looks right on a Raspberry Pi with no desktop.

mod keyboard;
mod menus;
mod pip;
mod play;
mod shell;
mod style;

use std::sync::OnceLock;
use std::time::Instant;

use ratatui::Frame;
use ratatui::layout::{Alignment, Constraint, Layout, Rect};
use ratatui::text::Line;
use ratatui::widgets::{Block, Paragraph, Wrap};

use crate::app::{App, Screen};
use style::{DIM, NOTICE, TITLE};

const MIN_WIDTH: u16 = 40;
const MIN_HEIGHT: u16 = 14;

/// Milliseconds on one steady clock, so every animation moves in step.
pub fn clock_millis(now: Instant) -> u128 {
    static START: OnceLock<Instant> = OnceLock::new();
    now.saturating_duration_since(*START.get_or_init(|| now))
        .as_millis()
}

pub fn draw(frame: &mut Frame, app: &App, now: Instant) {
    let area = frame.area();
    if area.width < MIN_WIDTH || area.height < MIN_HEIGHT {
        let message =
            Paragraph::new("Please make the screen a little bigger.").wrap(Wrap { trim: true });
        frame.render_widget(message, area);
        return;
    }
    let notice_height = u16::from(app.notice().is_some()) * 2;
    let [body, notice, help] = Layout::vertical([
        Constraint::Min(0),
        Constraint::Length(notice_height),
        Constraint::Length(1),
    ])
    .areas(area);
    if let Some(text) = app.notice() {
        frame.render_widget(
            Paragraph::new(text).style(NOTICE).wrap(Wrap { trim: true }),
            notice,
        );
    }
    frame.render_widget(
        Paragraph::new(help_text(app))
            .style(DIM)
            .alignment(Alignment::Center),
        help,
    );
    if matches!(app.screen(), Screen::Shell) {
        shell::draw(frame, body, app, now);
        return;
    }
    let player = app
        .player()
        .map(|player| format!(" {} ", player.name))
        .unwrap_or_default();
    let block = Block::bordered()
        .border_style(DIM)
        .title(Line::styled(" Pip's Computer ", TITLE))
        .title(Line::styled(player, TITLE).right_aligned());
    let inner = block.inner(body);
    frame.render_widget(block, body);
    match app.screen() {
        Screen::PickPlayer { selected } => menus::pick_player(frame, inner, app, *selected, now),
        Screen::NewPlayer { name, problem } => {
            menus::new_player(frame, inner, name, problem.as_ref(), now)
        }
        Screen::Lessons {
            selected,
            locked_hint,
        } => menus::lessons(frame, inner, app, *selected, *locked_hint),
        Screen::Typing(state) => play::typing(frame, inner, state),
        Screen::Results(state) => play::results(frame, inner, app, state, now),
        Screen::Rain(state) => play::rain(frame, inner, &state.game),
        Screen::RainOver {
            caught, new_best, ..
        } => play::rain_over(frame, inner, app, *caught, *new_best, now),
        Screen::Explorer { last } => play::explorer(frame, inner, *last),
        Screen::ConfirmPowerOff { yes } => menus::confirm_power_off(frame, inner, *yes),
        Screen::Goodbye => menus::goodbye(frame, inner, now),
        Screen::Shell => {}
    }
}

fn help_text(app: &App) -> &'static str {
    match app.screen() {
        Screen::PickPlayer { .. } => "Up/Down: choose    Enter: start",
        Screen::NewPlayer { .. } => "Type your name    Enter: done    Esc: back",
        Screen::Shell => "help: what can I type?    Tab: finish a name    Up: last command",
        Screen::Lessons { .. } => "Up/Down: choose    Enter: start    Esc: back to the shell",
        Screen::Typing(_) => "Esc: back to lessons",
        Screen::Results(state)
            if app
                .player()
                .is_some_and(|player| player.is_unlocked(state.lesson + 1)) =>
        {
            "Enter: next lesson    Space: try again    Esc: lessons"
        }
        Screen::Results(_) => "Enter: try again    Esc: lessons",
        Screen::Rain(_) => "Type the falling letters!    Esc: stop",
        Screen::RainOver { .. } => "Enter: play again    Esc: back to the shell",
        Screen::Explorer { .. } => "Press any key    Esc: back to the shell",
        Screen::ConfirmPowerOff { .. } => "Left/Right: choose    Enter: OK    Esc: back",
        Screen::Goodbye => "",
    }
}

/// Centers a block of lines vertically and each line horizontally within `area`.
fn centered(frame: &mut Frame, area: Rect, lines: Vec<Line<'static>>) {
    let height = u16::try_from(lines.len())
        .unwrap_or(u16::MAX)
        .min(area.height);
    let top = area.y + (area.height - height) / 2;
    let target = Rect {
        y: top,
        height,
        ..area
    };
    frame.render_widget(Paragraph::new(lines).alignment(Alignment::Center), target);
}

/// A title whose letters shimmer through the rainbow.
fn rainbow_title(text: &str, now: Instant) -> Line<'static> {
    let shift = (clock_millis(now) / 150) as usize;
    let spans: Vec<_> = text
        .chars()
        .enumerate()
        .map(|(index, c)| ratatui::text::Span::styled(c.to_string(), style::rainbow(index + shift)))
        .collect();
    Line::from(spans)
}
