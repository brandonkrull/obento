//! Choosing a player, the home menu, the lesson list and turning off.

use ratatui::Frame;
use ratatui::layout::{Constraint, Layout, Rect};
use ratatui::text::{Line, Span};
use ratatui::widgets::{List, ListItem, ListState, Paragraph, Wrap};

use super::centered;
use super::style::{DIM, OOPS, PLAIN, SELECTED, STAR, STRONG, TITLE};
use std::time::Instant;

use super::pip::waving_lines;
use super::{clock_millis, rainbow_title};
use crate::app::App;
use crate::domain::attempt::MAX_STARS;
use crate::domain::lesson::LESSONS;
use crate::domain::progress::{MAX_NAME_LENGTH, NameProblem, Player};

fn choice_line(label: &str, chosen: bool) -> Line<'static> {
    if chosen {
        return Line::styled(format!("  > {label} <  "), SELECTED);
    }
    Line::styled(format!("    {label}    "), PLAIN)
}

pub fn pick_player(frame: &mut Frame, area: Rect, app: &App, selected: usize, now: Instant) {
    let mut lines = waving_lines(clock_millis(now));
    lines.extend([
        Line::raw(""),
        rainbow_title("Hello! Who's here today?", now),
        Line::raw(""),
    ]);
    let players = &app.roster().players;
    lines.extend(
        players
            .iter()
            .enumerate()
            .map(|(index, player)| choice_line(&player.name, index == selected)),
    );
    lines.push(choice_line("+ New player", selected == players.len()));
    centered(frame, area, lines);
}

pub fn new_player(
    frame: &mut Frame,
    area: Rect,
    name: &str,
    problem: Option<&NameProblem>,
    now: Instant,
) {
    let field = format!("{name:<width$}", width = MAX_NAME_LENGTH);
    let mut lines = waving_lines(clock_millis(now));
    lines.extend([
        Line::raw(""),
        rainbow_title("Hi! I'm Pip. What's your name?", now),
        Line::raw(""),
        Line::from(vec![
            Span::raw("[ "),
            Span::styled(field, STRONG),
            Span::styled("_", SELECTED),
            Span::raw(" ]"),
        ]),
        Line::raw(""),
    ]);
    if let Some(problem) = problem {
        lines.push(Line::styled(name_problem_text(problem), OOPS));
    }
    centered(frame, area, lines);
}

fn name_problem_text(problem: &NameProblem) -> &'static str {
    match problem {
        NameProblem::Empty => "Type your name first, then press Enter.",
        NameProblem::TooLong => "That name is a bit long. Try a shorter one.",
        NameProblem::NotLetters => "Names can only have letters.",
        NameProblem::Taken => "Someone already has that name. Try another one!",
    }
}

pub fn lessons(frame: &mut Frame, area: Rect, app: &App, selected: usize, locked_hint: bool) {
    let [heading, list_area, details] = Layout::vertical([
        Constraint::Length(2),
        Constraint::Min(3),
        Constraint::Length(4),
    ])
    .areas(area);
    frame.render_widget(
        Paragraph::new(Line::styled("Pick a lesson", TITLE).centered()),
        heading,
    );
    let Some(player) = app.player() else { return };
    let items: Vec<ListItem> = LESSONS
        .iter()
        .enumerate()
        .map(|(index, lesson)| lesson_item(player, index, lesson.title))
        .collect();
    let list = List::new(items)
        .highlight_style(SELECTED)
        .highlight_symbol("> ");
    let width = list_area.width.min(44);
    let list_area = Rect {
        x: list_area.x + (list_area.width - width) / 2,
        width,
        ..list_area
    };
    frame.render_stateful_widget(
        list,
        list_area,
        &mut ListState::default().with_selected(Some(selected)),
    );
    let lesson = &LESSONS[selected];
    let mut lines = vec![Line::styled(lesson.tip, PLAIN)];
    if locked_hint {
        lines.push(Line::styled(
            "Get two stars on the lesson before this one to open it.",
            OOPS,
        ));
    }
    frame.render_widget(
        Paragraph::new(lines).centered().wrap(Wrap { trim: true }),
        details,
    );
}

fn lesson_item(player: &Player, index: usize, title: &str) -> ListItem<'static> {
    let label = format!("{:>2}. {title:<20}", index + 1);
    if !player.is_unlocked(index) {
        return ListItem::new(Line::from(vec![
            Span::styled(label, DIM),
            Span::styled("  locked", DIM),
        ]));
    }
    let earned = player.stars(index);
    let stars: Vec<Span> = (0..MAX_STARS)
        .map(|star| {
            if star < earned {
                Span::styled(" *", STAR)
            } else {
                Span::styled(" .", DIM)
            }
        })
        .collect();
    let mut spans = vec![Span::styled(label, PLAIN), Span::raw(" ")];
    spans.extend(stars);
    ListItem::new(Line::from(spans))
}

pub fn confirm_power_off(frame: &mut Frame, area: Rect, yes: bool) {
    let button = |label: &str, chosen: bool| {
        if chosen {
            Span::styled(format!(" {label} "), SELECTED)
        } else {
            Span::styled(format!(" {label} "), PLAIN)
        }
    };
    let lines = vec![
        Line::styled("Turn off the computer?", TITLE),
        Line::raw(""),
        Line::from(vec![
            button("No, keep playing", !yes),
            Span::raw("     "),
            button("Yes, turn off", yes),
        ]),
    ];
    centered(frame, area, lines);
}

pub fn goodbye(frame: &mut Frame, area: Rect, now: Instant) {
    let mut lines = waving_lines(clock_millis(now));
    lines.extend([
        Line::raw(""),
        rainbow_title("Bye bye! See you next time.", now),
        Line::raw(""),
        Line::styled(
            "The computer is turning off. Wait until the screen goes dark.",
            PLAIN,
        ),
    ]);
    centered(frame, area, lines);
}
