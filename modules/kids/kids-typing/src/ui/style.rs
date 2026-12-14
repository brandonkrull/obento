//! Colors. Backgrounds stay within the 8 colors a Linux console can show.

use ratatui::style::{Color, Modifier, Style};

use crate::domain::keyboard::Finger;
use crate::shell::commands::Tone;

pub const TITLE: Style = Style::new()
    .fg(Color::LightCyan)
    .add_modifier(Modifier::BOLD);
pub const DIM: Style = Style::new().fg(Color::DarkGray);
pub const PLAIN: Style = Style::new().fg(Color::White);
pub const STRONG: Style = Style::new().fg(Color::White).add_modifier(Modifier::BOLD);
pub const SELECTED: Style = Style::new()
    .fg(Color::Black)
    .bg(Color::Cyan)
    .add_modifier(Modifier::BOLD);
pub const GOOD: Style = Style::new().fg(Color::LightGreen);
pub const SLIPPED: Style = Style::new().fg(Color::Yellow);
pub const OOPS: Style = Style::new()
    .fg(Color::LightRed)
    .add_modifier(Modifier::BOLD);
pub const CURSOR: Style = Style::new()
    .fg(Color::Black)
    .bg(Color::White)
    .add_modifier(Modifier::BOLD);
pub const STAR: Style = Style::new().fg(Color::Yellow).add_modifier(Modifier::BOLD);
pub const NOTICE: Style = Style::new().fg(Color::Yellow);

pub fn finger_fg(finger: Finger) -> Style {
    let color = match finger {
        Finger::Little => Color::LightMagenta,
        Finger::Ring => Color::LightBlue,
        Finger::Middle => Color::LightGreen,
        Finger::Pointer => Color::Yellow,
        Finger::Thumb => Color::LightCyan,
    };
    Style::new().fg(color)
}

pub fn finger_bg(finger: Finger) -> Style {
    let color = match finger {
        Finger::Little => Color::Magenta,
        Finger::Ring => Color::Blue,
        Finger::Middle => Color::Green,
        Finger::Pointer => Color::Yellow,
        Finger::Thumb => Color::Cyan,
    };
    Style::new()
        .fg(Color::Black)
        .bg(color)
        .add_modifier(Modifier::BOLD)
}

pub const CAT: Style = Style::new().fg(Color::Yellow).add_modifier(Modifier::BOLD);
pub const ACCENT: Style = Style::new()
    .fg(Color::LightMagenta)
    .add_modifier(Modifier::BOLD);

const RAINBOW: [Color; 6] = [
    Color::LightRed,
    Color::Yellow,
    Color::LightGreen,
    Color::LightCyan,
    Color::LightBlue,
    Color::LightMagenta,
];

pub fn rainbow(index: usize) -> Style {
    Style::new()
        .fg(RAINBOW[index % RAINBOW.len()])
        .add_modifier(Modifier::BOLD)
}

pub fn tone(tone: Tone) -> Style {
    match tone {
        Tone::Plain => PLAIN,
        Tone::Folder => Style::new()
            .fg(Color::LightBlue)
            .add_modifier(Modifier::BOLD),
        Tone::File => Style::new().fg(Color::White),
        Tone::Oops => Style::new().fg(Color::LightRed),
        Tone::Cute => Style::new()
            .fg(Color::LightMagenta)
            .add_modifier(Modifier::BOLD),
        Tone::Dim => DIM,
        Tone::Strong => Style::new()
            .fg(Color::LightGreen)
            .add_modifier(Modifier::BOLD),
        Tone::Warn => Style::new().fg(Color::Yellow),
    }
}
