//! Which screen is showing and what each key does there. Knows nothing about the terminal.

use std::time::{Duration, Instant};

use rand::rngs::StdRng;

use crate::config::Config;
use crate::domain::attempt::{Attempt, KeyOutcome, Results};
use crate::domain::exercise;
use crate::domain::lesson::LESSONS;
use crate::domain::pet::{Care, Cared, Food, Need, Pet};
use crate::domain::progress::{MAX_NAME_LENGTH, NameProblem, Player, Roster};
use crate::domain::rain::Rain;
use crate::editor::LineEditor;
use crate::pip::Act;
use crate::pip::Pip;
use crate::shell::commands::{
    self, Activity, Context, Effect, OutputLine, Piece, Ran, Tone, line, piece,
};
use crate::shell::complete::{Completion, complete};
use crate::shell::files::Files;
use crate::shell::path::HomePath;
use crate::shell::quests::{self, CHAPTERS, Clues, QUESTS, Quest};
use crate::store::RosterStore;

pub const RAIN_WIDTH: u16 = 40;
pub const RAIN_DEPTH: u16 = 14;
/// Keys pressed right after a lesson ends are ignored, so a fast typist doesn't skip the results.
const SETTLE_TIME: Duration = Duration::from_millis(800);
const MAX_SCROLLBACK: usize = 500;
const MAX_HISTORY: usize = 100;
/// How often Pip may mention a need without being asked.
const NAG_EVERY: Duration = Duration::from_secs(90);

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Input {
    Char(char),
    Enter,
    Back,
    Up,
    Down,
    Left,
    Right,
    Backspace,
    Tab,
    /// Ctrl+C: forget the line being typed.
    Interrupt,
    /// Ctrl+L
    ClearScreen,
    /// Ctrl+D: log out when the line is empty.
    Eof,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Control {
    Continue,
    Quit,
    PowerOff,
}

#[derive(Debug)]
pub struct TypingState {
    pub lesson: usize,
    pub attempt: Attempt,
    pub last_wrong: Option<char>,
}

#[derive(Debug)]
pub struct ResultsState {
    pub lesson: usize,
    pub results: Results,
    pub unlocked_next: bool,
    pub shown_at: Instant,
}

#[derive(Debug)]
pub struct RainState {
    pub game: Rain,
    pub last_tick: Option<Instant>,
}

#[derive(Debug)]
pub enum Screen {
    PickPlayer {
        selected: usize,
    },
    NewPlayer {
        name: String,
        problem: Option<NameProblem>,
    },
    Shell,
    Lessons {
        selected: usize,
        locked_hint: bool,
    },
    Typing(TypingState),
    Results(ResultsState),
    Rain(RainState),
    RainOver {
        caught: u32,
        new_best: bool,
        shown_at: Instant,
    },
    Explorer {
        last: Option<char>,
    },
    ConfirmPowerOff {
        yes: bool,
    },
    Goodbye,
}

pub struct App {
    store: Box<dyn RosterStore>,
    files: Box<dyn Files>,
    rng: StdRng,
    roster: Roster,
    player: Option<usize>,
    config: Config,
    host: String,
    screen: Screen,
    notice: Option<String>,
    cwd: HomePath,
    history: Vec<String>,
    scrollback: Vec<OutputLine>,
    editor: LineEditor,
    pip: Pip,
    clock: Box<dyn Fn() -> u64>,
    last_nag: Option<Instant>,
    repaint: bool,
}

/// Where the child is in the story.
pub struct ChapterStatus {
    pub number: usize,
    pub title: &'static str,
    pub done: usize,
    pub total: usize,
}

pub struct Setup {
    pub store: Box<dyn RosterStore>,
    pub files: Box<dyn Files>,
    pub roster: Roster,
    pub config: Config,
    pub host: String,
    pub rng: StdRng,
    /// Seconds since 1970, for Pip's needs.
    pub clock: Box<dyn Fn() -> u64>,
}

impl App {
    pub fn new(setup: Setup, now: Instant) -> Self {
        let screen = if setup.roster.players.is_empty() {
            Screen::NewPlayer {
                name: String::new(),
                problem: None,
            }
        } else {
            Screen::PickPlayer { selected: 0 }
        };
        Self {
            store: setup.store,
            files: setup.files,
            rng: setup.rng,
            roster: setup.roster,
            player: None,
            config: setup.config,
            host: setup.host,
            screen,
            notice: None,
            cwd: HomePath::home(),
            history: Vec::new(),
            scrollback: Vec::new(),
            editor: LineEditor::default(),
            pip: Pip::new(now),
            clock: setup.clock,
            last_nag: None,
            repaint: true,
        }
    }

    pub fn screen(&self) -> &Screen {
        &self.screen
    }

    pub fn roster(&self) -> &Roster {
        &self.roster
    }

    pub fn player(&self) -> Option<&Player> {
        self.player.and_then(|index| self.roster.players.get(index))
    }

    pub fn notice(&self) -> Option<&str> {
        self.notice.as_deref()
    }

    pub fn set_notice(&mut self, notice: String) {
        self.notice = Some(notice);
    }

    pub fn cwd(&self) -> &HomePath {
        &self.cwd
    }

    pub fn scrollback(&self) -> &[OutputLine] {
        &self.scrollback
    }

    pub fn editor(&self) -> &LineEditor {
        &self.editor
    }

    pub fn pip(&self) -> &Pip {
        &self.pip
    }

    /// `mia@pi:~/garden$ `
    pub fn prompt(&self) -> Vec<Piece> {
        let name = self
            .player()
            .map_or("friend", |player| player.name.as_str())
            .to_lowercase()
            .replace(' ', "-");
        vec![
            piece(format!("{name}@{}", self.host), Tone::Strong),
            piece(":", Tone::Plain),
            piece(self.cwd.to_string(), Tone::Folder),
            piece("$ ", Tone::Plain),
        ]
    }

    pub fn current_quest(&self) -> Option<&'static Quest> {
        quests::current(&self.player()?.quests)
    }

    pub fn chapter(&self) -> Option<ChapterStatus> {
        let finished = &self.player()?.quests;
        let number = quests::current_chapter(finished);
        let (done, total) = quests::chapter_progress(number, finished);
        Some(ChapterStatus {
            number: number + 1,
            title: CHAPTERS[number].title,
            done,
            total,
        })
    }

    pub fn pet(&self) -> Option<&Pet> {
        self.player().map(|player| &player.pet)
    }

    /// Whether the whole screen should be wiped and drawn again, not just what changed.
    /// The Linux console has no separate screen for programs, so leftover boot messages
    /// would otherwise show through anything blank.
    pub fn take_repaint(&mut self) -> bool {
        std::mem::take(&mut self.repaint)
    }

    pub fn power_off_started(&mut self) {
        self.screen = Screen::Goodbye;
    }

    pub fn power_off_failed(&mut self, reason: String) {
        self.notice = Some(format!("The computer could not turn off: {reason}"));
        self.screen = Screen::Shell;
    }

    pub fn handle(&mut self, input: Input, now: Instant) -> Control {
        self.pip.noticed(now);
        let screen = std::mem::replace(&mut self.screen, Screen::Goodbye);
        let was_shell = matches!(screen, Screen::Shell);
        let before = std::mem::discriminant(&screen);
        let (next, control) = match screen {
            Screen::PickPlayer { selected } => {
                (self.on_pick_player(selected, input, now), Control::Continue)
            }
            Screen::NewPlayer { name, problem } => (
                self.on_new_player(name, problem, input, now),
                Control::Continue,
            ),
            Screen::Shell => self.on_shell(input, now),
            Screen::Lessons {
                selected,
                locked_hint,
            } => (
                self.on_lessons(selected, locked_hint, input),
                Control::Continue,
            ),
            Screen::Typing(state) => (self.on_typing(state, input, now), Control::Continue),
            Screen::Results(state) => (self.on_results(state, input, now), Control::Continue),
            Screen::Rain(state) => (self.on_rain(state, input), Control::Continue),
            Screen::RainOver {
                caught,
                new_best,
                shown_at,
            } => (
                self.on_rain_over(caught, new_best, shown_at, input, now),
                Control::Continue,
            ),
            Screen::Explorer { last } => (self.on_explorer(last, input), Control::Continue),
            Screen::ConfirmPowerOff { yes } => self.on_confirm_power_off(yes, input),
            Screen::Goodbye => (Screen::Goodbye, Control::Continue),
        };
        self.screen = next;
        if std::mem::discriminant(&self.screen) != before {
            self.repaint = true;
        }
        if !was_shell && matches!(self.screen, Screen::Shell) {
            self.check_quests(None, now);
        }
        control
    }

    /// Advances anything that moves on its own, such as falling letters.
    pub fn tick(&mut self, now: Instant) {
        let Screen::Rain(state) = &mut self.screen else {
            return;
        };
        let seconds = state.last_tick.map_or(0.0, |last| {
            now.saturating_duration_since(last).as_secs_f32()
        });
        state.last_tick = Some(now);
        state.game.tick(seconds, &mut self.rng);
        if !state.game.is_over() {
            return;
        }
        let caught = state.game.caught();
        let new_best = self
            .current_player_mut()
            .is_some_and(|player| player.record_rain(caught));
        if new_best {
            self.save();
        }
        self.screen = Screen::RainOver {
            caught,
            new_best,
            shown_at: now,
        };
    }

    fn on_pick_player(&mut self, selected: usize, input: Input, now: Instant) -> Screen {
        let choices = self.roster.players.len() + 1;
        match input {
            Input::Up => Screen::PickPlayer {
                selected: selected.saturating_sub(1),
            },
            Input::Down => Screen::PickPlayer {
                selected: (selected + 1).min(choices - 1),
            },
            Input::Enter if selected < self.roster.players.len() => {
                self.player = Some(selected);
                self.enter_shell(now)
            }
            Input::Enter => Screen::NewPlayer {
                name: String::new(),
                problem: None,
            },
            _ => Screen::PickPlayer { selected },
        }
    }

    fn on_new_player(
        &mut self,
        mut name: String,
        problem: Option<NameProblem>,
        input: Input,
        now: Instant,
    ) -> Screen {
        match input {
            Input::Char(c)
                if (c.is_alphabetic() || c == ' ') && name.chars().count() < MAX_NAME_LENGTH =>
            {
                name.push(c);
                Screen::NewPlayer {
                    name,
                    problem: None,
                }
            }
            Input::Backspace => {
                name.pop();
                Screen::NewPlayer {
                    name,
                    problem: None,
                }
            }
            Input::Enter => match self.roster.add_player(&name) {
                Ok(index) => {
                    self.player = Some(index);
                    self.save();
                    self.enter_shell(now)
                }
                Err(problem) => Screen::NewPlayer {
                    name,
                    problem: Some(problem),
                },
            },
            Input::Back if !self.roster.players.is_empty() => Screen::PickPlayer { selected: 0 },
            _ => Screen::NewPlayer { name, problem },
        }
    }

    fn enter_shell(&mut self, now: Instant) -> Screen {
        self.cwd = HomePath::home();
        self.scrollback.clear();
        self.editor = LineEditor::default();
        let name = self
            .player()
            .map_or("friend", |player| player.name.as_str())
            .to_string();
        self.push(line(format!("Hi, {name}! Welcome home."), Tone::Cute));
        self.push(vec![
            piece("Type ", Tone::Plain),
            piece("help", Tone::Strong),
            piece(" to see what you can do.", Tone::Plain),
        ]);
        self.push(Vec::new());
        self.update_pet();
        self.plant_props();
        let greeting = match (self.need_words(), self.current_quest()) {
            (Some(need), _) => format!("I missed you! {need}"),
            (None, Some(quest)) => format!("Let's explore! {}", quest.hint),
            (None, None) => "What shall we do today?".to_string(),
        };
        self.pip.say(greeting, now);
        self.pip.smile(now);
        Screen::Shell
    }

    fn on_shell(&mut self, input: Input, now: Instant) -> (Screen, Control) {
        match input {
            Input::Char(c) => self.editor.insert(c),
            Input::Backspace => self.editor.backspace(),
            Input::Left => self.editor.left(),
            Input::Right => self.editor.right(),
            Input::Up => self.editor.older(&self.history),
            Input::Down => self.editor.newer(&self.history),
            Input::Tab => self.complete_line(),
            Input::Interrupt => {
                let mut echoed = self.prompt();
                echoed.push(piece(self.editor.take(), Tone::Plain));
                echoed.push(piece("^C", Tone::Dim));
                self.push(echoed);
            }
            Input::ClearScreen => {
                self.scrollback.clear();
                self.repaint = true;
            }
            Input::Eof if self.editor.text().is_empty() => {
                return (Screen::Shell, Control::Quit);
            }
            Input::Enter => return self.submit(now),
            Input::Eof | Input::Back => {}
        }
        (Screen::Shell, Control::Continue)
    }

    fn complete_line(&mut self) {
        match complete(&self.editor.text(), &self.cwd, self.files.as_ref()) {
            Completion::Line(text) => self.editor.set(&text),
            Completion::Choices(choices) => {
                let mut echoed = self.prompt();
                echoed.push(piece(self.editor.text(), Tone::Plain));
                self.push(echoed);
                self.push(line(choices.join("  "), Tone::Cute));
            }
            Completion::Nothing => {}
        }
    }

    fn submit(&mut self, now: Instant) -> (Screen, Control) {
        let text = self.editor.take();
        let mut echoed = self.prompt();
        echoed.push(piece(text.clone(), Tone::Plain));
        self.push(echoed);
        let typed = text.trim();
        if typed.is_empty() {
            return (Screen::Shell, Control::Continue);
        }
        if self.history.last().map(String::as_str) != Some(typed) {
            self.history.push(typed.to_string());
            if self.history.len() > MAX_HISTORY {
                self.history.remove(0);
            }
        }
        let name = self
            .player()
            .map_or("friend", |player| player.name.as_str())
            .to_string();
        let context = Context {
            player: &name,
            power_off: self.config.power_off,
            history: &self.history,
        };
        let (reply, ran) = commands::run(typed, &mut self.cwd, self.files.as_mut(), &context);
        self.update_pet();
        let quiet = reply.ok && reply.say.is_none() && reply.effect.is_none();
        for output in reply.output {
            self.push(output);
        }
        if reply.ok {
            self.pip.smile(now);
        } else {
            self.pip.puzzle(now);
        }
        if let Some(words) = reply
            .say
            .or_else(|| (!reply.ok).then(|| "Oops! Let's try again.".to_string()))
        {
            self.pip.say(words, now);
        }
        let outcome = match reply.effect {
            None => (Screen::Shell, Control::Continue),
            Some(effect) => self.apply(effect, now),
        };
        let finished_quest = ran.is_some_and(|ran| self.check_quests(Some(&ran), now));
        if quiet && !finished_quest {
            self.nag(now);
        }
        self.plant_props();
        outcome
    }

    fn apply(&mut self, effect: Effect, now: Instant) -> (Screen, Control) {
        let screen = match effect {
            Effect::Clear => {
                self.scrollback.clear();
                self.repaint = true;
                Screen::Shell
            }
            Effect::Launch(activity) => self.launch(activity),
            Effect::ShowQuest => {
                self.show_quest(now);
                Screen::Shell
            }
            Effect::ListQuests => {
                self.list_quests();
                Screen::Shell
            }
            Effect::ShowHint => {
                self.show_hint(now);
                Screen::Shell
            }
            Effect::ShowPet => {
                self.show_pet(now);
                Screen::Shell
            }
            Effect::Care(care) => {
                self.care(care, now);
                Screen::Shell
            }
            Effect::SwitchPlayer => Screen::PickPlayer {
                selected: self.player.unwrap_or(0),
            },
            Effect::PowerOff => Screen::ConfirmPowerOff { yes: false },
            Effect::Exit => return (Screen::Shell, Control::Quit),
        };
        (screen, Control::Continue)
    }

    fn launch(&mut self, activity: Activity) -> Screen {
        match activity {
            Activity::Lessons => Screen::Lessons {
                selected: self.player().map_or(0, Player::suggested_lesson),
                locked_hint: false,
            },
            Activity::Lesson(index) if index >= LESSONS.len() => {
                self.push(line(
                    format!("There are {} lessons. Try a smaller number.", LESSONS.len()),
                    Tone::Oops,
                ));
                Screen::Shell
            }
            Activity::Lesson(index)
                if self
                    .player()
                    .is_some_and(|player| player.is_unlocked(index)) =>
            {
                self.start_lesson(index)
            }
            Activity::Lesson(index) => Screen::Lessons {
                selected: index,
                locked_hint: true,
            },
            Activity::Rain => self.start_rain(),
            Activity::Explorer => Screen::Explorer { last: None },
        }
    }

    /// Finishes any quests that are now done; returns whether there were some.
    fn check_quests(&mut self, ran: Option<&Ran>, now: Instant) -> bool {
        let Some(index) = self.player else {
            return false;
        };
        let chapter_before = quests::current_chapter(&self.roster.players[index].quests);
        let done = {
            let clues = Clues {
                ran,
                files: self.files.as_ref(),
                player: &self.roster.players[index],
            };
            quests::newly_done(&clues)
        };
        if done.is_empty() {
            return false;
        }
        for quest in &done {
            self.roster.players[index].finish_quest(quest.id);
        }
        self.save();
        for quest in &done {
            self.push(line(
                format!("  * Quest done: {}! *", quest.title),
                Tone::Cute,
            ));
        }
        self.pip.celebrate(now);
        let finished = &self.roster.players[index].quests;
        let chapter_now = quests::current_chapter(finished);
        let cheer = match quests::current(finished) {
            None => "You finished every quest! You're a real explorer!".to_string(),
            Some(next) if chapter_now != chapter_before => {
                let chapter = &CHAPTERS[chapter_now];
                self.push(line(
                    format!("  == Chapter {}: {} ==", chapter_now + 1, chapter.title),
                    Tone::Cute,
                ));
                self.plant_props();
                format!("{} {}", chapter.intro, next.hint)
            }
            Some(next) => format!("Yay, you did it! Next quest: {}. {}", next.title, next.hint),
        };
        self.pip.say(cheer, now);
        true
    }

    fn plant_props(&mut self) {
        let Some(index) = self.player else { return };
        quests::plant_props(self.files.as_mut(), &self.roster.players[index].quests);
    }

    fn list_quests(&mut self) {
        let Some(finished) = self.player().map(|player| player.quests.clone()) else {
            return;
        };
        let reached = quests::current_chapter(&finished);
        let current = quests::current(&finished).map(|quest| quest.id);
        for (number, chapter) in CHAPTERS.iter().enumerate() {
            let (done, total) = quests::chapter_progress(number, &finished);
            if number > reached {
                self.push(line(format!("[ ] Chapter {}: ???", number + 1), Tone::Dim));
                continue;
            }
            let mark = if done == total { "[*]" } else { "[>]" };
            let tone = if done == total {
                Tone::Strong
            } else {
                Tone::Cute
            };
            self.push(line(
                format!(
                    "{mark} Chapter {}: {}  {done}/{total}",
                    number + 1,
                    chapter.title
                ),
                tone,
            ));
            if number != reached || done == total {
                continue;
            }
            for quest in QUESTS.iter().filter(|quest| quest.chapter == number) {
                let output = match (finished.contains(quest.id), Some(quest.id) == current) {
                    (true, _) => vec![
                        piece("    [*] ", Tone::Strong),
                        piece(quest.title, Tone::Plain),
                    ],
                    (false, true) => vec![
                        piece("    [ ] ", Tone::Plain),
                        piece(quest.title, Tone::Strong),
                        piece("  <- now", Tone::Cute),
                    ],
                    (false, false) => {
                        vec![piece("    [ ] ", Tone::Dim), piece(quest.title, Tone::Dim)]
                    }
                };
                self.push(output);
            }
        }
    }

    fn show_hint(&mut self, now: Instant) {
        let Some(quest) = self.current_quest() else {
            self.push(line("No more quests! Try anything you like.", Tone::Cute));
            return;
        };
        let steps: Vec<&str> = quest.answer.split(" then ").collect();
        self.push(line(format!("Quest: {}", quest.title), Tone::Cute));
        for (number, step) in steps.iter().enumerate() {
            let label = if steps.len() > 1 {
                format!("  {}. Type: ", number + 1)
            } else {
                "  Type: ".to_string()
            };
            self.push(vec![piece(label, Tone::Plain), piece(*step, Tone::Strong)]);
        }
        self.pip
            .say(format!("Psst! Type: {}", steps.join(", then ")), now);
    }

    fn update_pet(&mut self) {
        let seconds = (self.clock)();
        if let Some(player) = self.current_player_mut() {
            player.pet.catch_up(seconds);
        }
        let needy = self.pet().and_then(Pet::most_needed).is_some();
        self.pip.set_needy(needy);
    }

    /// What Pip says about the need Pip most wants help with.
    fn need_words(&self) -> Option<String> {
        let words = match self.pet()?.most_needed()? {
            Need::Food => "My tummy is rumbling. Try: feed fish",
            Need::Energy => "I'm so sleepy... Try: nap",
            Need::Fun => "I'm bored! Try: play",
            Need::Clean => "I'm all messy. Try: bath",
        };
        Some(words.to_string())
    }

    fn nag(&mut self, now: Instant) {
        if self
            .last_nag
            .is_some_and(|last| now.saturating_duration_since(last) < NAG_EVERY)
        {
            return;
        }
        let Some(words) = self.need_words() else {
            return;
        };
        self.last_nag = Some(now);
        self.pip.say(words, now);
    }

    fn show_pet(&mut self, now: Instant) {
        self.update_pet();
        let Some(pet) = self.pet().cloned() else {
            return;
        };
        let (heading, words) = match self.need_words() {
            Some(words) => ("Pip needs a little help.", words),
            None => (
                "Pip is feeling great!",
                "I'm happy! Thanks for looking after me.".to_string(),
            ),
        };
        self.push(line(heading, Tone::Cute));
        for (label, need) in [
            ("Tummy", Need::Food),
            ("Fun", Need::Fun),
            ("Energy", Need::Energy),
            ("Clean", Need::Clean),
        ] {
            let value = pet.need(need);
            let filled = usize::from(value) / 10;
            let tone = match value {
                60.. => Tone::Strong,
                30.. => Tone::Warn,
                _ => Tone::Oops,
            };
            self.push(vec![
                piece(format!("  {label:<7}"), Tone::Plain),
                piece("[", Tone::Dim),
                piece("#".repeat(filled), tone),
                piece("-".repeat(10 - filled), Tone::Dim),
                piece("]", Tone::Dim),
            ]);
        }
        self.pip.say(words, now);
    }

    fn care(&mut self, care: Care, now: Instant) {
        let seconds = (self.clock)();
        let Some(player) = self.current_player_mut() else {
            return;
        };
        player.pet.catch_up(seconds);
        let cared = player.pet.care(care);
        self.save();
        let (act, words) = match cared {
            Cared::Ate(Food::Fish) => (Some(Act::Eat), "Nom nom nom! Fish is my favorite!"),
            Cared::Ate(Food::Milk) => (Some(Act::Eat), "Slurp, slurp. Yummy milk!"),
            Cared::Ate(Food::Cake) => (Some(Act::Eat), "Cake! Mmm... I got crumbs everywhere!"),
            Cared::Ate(Food::Carrot) => (
                Some(Act::Eat),
                "Crunch crunch! A cat eating a carrot? Silly!",
            ),
            Cared::TooFull => (None, "I'm too full! Maybe later."),
            Cared::Purred => (Some(Act::Purr), "Purrrrr... I love cuddles!"),
            Cared::Played { with_toy: true } => {
                (Some(Act::Play), "Wheee! This is the best toy ever!")
            }
            Cared::Played { with_toy: false } => {
                (Some(Act::Play), "Chase, chase, pounce! That was fun!")
            }
            Cared::TooTired => (None, "I'm too sleepy to play... maybe a nap?"),
            Cared::Slept => (Some(Act::Nap), "Yawn... zzz... I feel all better now!"),
            Cared::NotSleepy => (None, "I'm not sleepy! Let's play!"),
            Cared::Bathed => (
                Some(Act::Splash),
                "Brr! Cats don't love baths... but now I'm sparkly!",
            ),
        };
        self.push(vec![piece("Pip: ", Tone::Cute), piece(words, Tone::Plain)]);
        self.pip.say(words, now);
        if let Some(act) = act {
            self.pip.act(act, now);
        }
        self.update_pet();
    }

    fn show_quest(&mut self, now: Instant) {
        let Some(quest) = self.current_quest() else {
            self.push(line("You finished every quest. Amazing!", Tone::Cute));
            self.pip
                .say("No more quests. You can explore however you like!", now);
            return;
        };
        self.push(vec![
            piece("Quest: ", Tone::Cute),
            piece(quest.title, Tone::Strong),
        ]);
        self.push(line(quest.hint, Tone::Plain));
        self.pip.say(quest.hint, now);
    }

    fn push(&mut self, output: OutputLine) {
        self.scrollback.push(output);
        if self.scrollback.len() > MAX_SCROLLBACK {
            let extra = self.scrollback.len() - MAX_SCROLLBACK;
            self.scrollback.drain(..extra);
        }
    }

    fn on_lessons(&mut self, selected: usize, locked_hint: bool, input: Input) -> Screen {
        match input {
            Input::Up => Screen::Lessons {
                selected: selected.saturating_sub(1),
                locked_hint: false,
            },
            Input::Down => Screen::Lessons {
                selected: (selected + 1).min(LESSONS.len() - 1),
                locked_hint: false,
            },
            Input::Back => Screen::Shell,
            Input::Enter
                if self
                    .player()
                    .is_some_and(|player| player.is_unlocked(selected)) =>
            {
                self.start_lesson(selected)
            }
            Input::Enter => Screen::Lessons {
                selected,
                locked_hint: true,
            },
            _ => Screen::Lessons {
                selected,
                locked_hint,
            },
        }
    }

    fn on_typing(&mut self, mut state: TypingState, input: Input, now: Instant) -> Screen {
        let typed = match input {
            Input::Back => {
                return Screen::Lessons {
                    selected: state.lesson,
                    locked_hint: false,
                };
            }
            Input::Char(c) => c,
            _ => return Screen::Typing(state),
        };
        match state.attempt.press(typed, now) {
            KeyOutcome::Correct => state.last_wrong = None,
            KeyOutcome::Wrong { .. } => state.last_wrong = Some(typed),
            KeyOutcome::Finished => return self.finish_lesson(state, now),
        }
        Screen::Typing(state)
    }

    fn on_results(&mut self, state: ResultsState, input: Input, now: Instant) -> Screen {
        if now.saturating_duration_since(state.shown_at) < SETTLE_TIME {
            return Screen::Results(state);
        }
        let next = state.lesson + 1;
        let can_go_on = self.player().is_some_and(|player| player.is_unlocked(next));
        match input {
            Input::Enter if can_go_on => self.start_lesson(next),
            Input::Enter | Input::Char(' ') => self.start_lesson(state.lesson),
            Input::Back => Screen::Lessons {
                selected: state.lesson,
                locked_hint: false,
            },
            _ => Screen::Results(state),
        }
    }

    fn on_rain(&mut self, mut state: RainState, input: Input) -> Screen {
        match input {
            Input::Back => Screen::Shell,
            Input::Char(c) => {
                state.game.press(c.to_ascii_lowercase());
                Screen::Rain(state)
            }
            _ => Screen::Rain(state),
        }
    }

    fn on_rain_over(
        &mut self,
        caught: u32,
        new_best: bool,
        shown_at: Instant,
        input: Input,
        now: Instant,
    ) -> Screen {
        if now.saturating_duration_since(shown_at) < SETTLE_TIME {
            return Screen::RainOver {
                caught,
                new_best,
                shown_at,
            };
        }
        match input {
            Input::Enter => self.start_rain(),
            Input::Back => Screen::Shell,
            _ => Screen::RainOver {
                caught,
                new_best,
                shown_at,
            },
        }
    }

    fn on_explorer(&mut self, last: Option<char>, input: Input) -> Screen {
        match input {
            Input::Back => Screen::Shell,
            Input::Char(c) => Screen::Explorer { last: Some(c) },
            _ => Screen::Explorer { last },
        }
    }

    fn on_confirm_power_off(&mut self, yes: bool, input: Input) -> (Screen, Control) {
        match input {
            Input::Left | Input::Right | Input::Up | Input::Down => {
                (Screen::ConfirmPowerOff { yes: !yes }, Control::Continue)
            }
            Input::Enter if yes => (Screen::Goodbye, Control::PowerOff),
            Input::Enter | Input::Back => (Screen::Shell, Control::Continue),
            _ => (Screen::ConfirmPowerOff { yes }, Control::Continue),
        }
    }

    fn start_lesson(&mut self, lesson: usize) -> Screen {
        let text = exercise::generate(lesson, &mut self.rng);
        Screen::Typing(TypingState {
            lesson,
            attempt: Attempt::new(&text),
            last_wrong: None,
        })
    }

    fn start_rain(&mut self) -> Screen {
        let letters = self.player().map(Player::practice_keys).unwrap_or_default();
        Screen::Rain(RainState {
            game: Rain::new(letters, RAIN_WIDTH, RAIN_DEPTH),
            last_tick: None,
        })
    }

    fn finish_lesson(&mut self, state: TypingState, now: Instant) -> Screen {
        let Some(results) = state.attempt.results() else {
            return Screen::Typing(state);
        };
        let recorded = self
            .current_player_mut()
            .map(|player| player.record_lesson(state.lesson, &results));
        self.save();
        let unlocked_next = recorded.is_some_and(|recorded| recorded.unlocked_next);
        Screen::Results(ResultsState {
            lesson: state.lesson,
            results,
            unlocked_next,
            shown_at: now,
        })
    }

    fn current_player_mut(&mut self) -> Option<&mut Player> {
        self.player
            .and_then(|index| self.roster.players.get_mut(index))
    }

    fn save(&mut self) {
        if let Err(error) = self.store.save(&self.roster) {
            self.notice = Some(format!("Progress could not be saved: {error}"));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::shell::files::MemoryFiles;
    use crate::shell::world;
    use crate::store::{MemoryStore, StoreError};
    use rand::SeedableRng;

    struct BrokenStore;

    impl RosterStore for BrokenStore {
        fn load(&mut self) -> Result<crate::store::Loaded, StoreError> {
            unreachable!()
        }

        fn save(&mut self, _: &Roster) -> Result<(), StoreError> {
            Err(StoreError::Io {
                path: "/full-disk".into(),
                source: std::io::Error::other("disk full"),
            })
        }
    }

    fn app_with(store: Box<dyn RosterStore>, config: Config) -> App {
        let mut files = MemoryFiles::default();
        world::plant(&mut files).unwrap();
        let setup = Setup {
            store,
            files: Box::new(files),
            roster: Roster::default(),
            config,
            host: "pi".into(),
            rng: StdRng::seed_from_u64(1),
            clock: Box::new(|| 1_000_000),
        };
        App::new(setup, Instant::now())
    }

    fn new_app() -> App {
        app_with(Box::new(MemoryStore::default()), Config::default())
    }

    fn keys(app: &mut App, text: &str, now: Instant) {
        for c in text.chars() {
            app.handle(Input::Char(c), now);
        }
    }

    fn command(app: &mut App, text: &str, now: Instant) -> Control {
        keys(app, text, now);
        app.handle(Input::Enter, now)
    }

    fn signed_in(name: &str) -> App {
        let mut app = new_app();
        command(&mut app, name, Instant::now());
        app
    }

    fn screen_text(app: &App) -> String {
        app.scrollback()
            .iter()
            .map(|line| {
                line.iter()
                    .map(|piece| piece.text.as_str())
                    .collect::<String>()
            })
            .collect::<Vec<_>>()
            .join("\n")
    }

    fn type_current_lesson(app: &mut App, now: Instant) {
        let Screen::Typing(state) = app.screen() else {
            panic!("not typing: {:?}", app.screen())
        };
        let text: String = state.attempt.target().iter().collect();
        keys(app, &text, now);
    }

    #[test]
    fn a_new_child_lands_in_the_shell_with_a_first_quest() {
        let app = signed_in("Mia");
        assert!(matches!(app.screen(), Screen::Shell));
        assert!(screen_text(&app).contains("Hi, Mia!"));
        assert_eq!(app.current_quest().unwrap().id, "look");
        let prompt: String = app
            .prompt()
            .iter()
            .map(|piece| piece.text.as_str())
            .collect();
        assert_eq!(prompt, "mia@pi:~$ ");
    }

    #[test]
    fn commands_run_and_finish_quests() {
        let now = Instant::now();
        let mut app = signed_in("Mia");
        command(&mut app, "ls", now);
        assert!(screen_text(&app).contains("mia@pi:~$ ls\ngarden/  treehouse/  hello.txt"));
        assert!(screen_text(&app).contains("Quest done: Look around!"));
        assert!(app.pip().celebration(now).is_some());
        assert_eq!(app.current_quest().unwrap().id, "hello");
        command(&mut app, "cd garden", now);
        assert_eq!(app.cwd().to_string(), "~/garden");
        assert!(app.player().unwrap().has_finished_quest("garden"));
    }

    #[test]
    fn history_and_tab_completion() {
        let now = Instant::now();
        let mut app = signed_in("Mia");
        keys(&mut app, "cd tr", now);
        app.handle(Input::Tab, now);
        assert_eq!(app.editor().text(), "cd treehouse/");
        app.handle(Input::Enter, now);
        app.handle(Input::Up, now);
        assert_eq!(app.editor().text(), "cd treehouse/");
        app.handle(Input::Interrupt, now);
        assert_eq!(app.editor().text(), "");
        assert!(screen_text(&app).ends_with("cd treehouse/^C"));
    }

    #[test]
    fn typing_lessons_start_from_the_shell_and_return_to_it() {
        let now = Instant::now();
        let mut app = signed_in("Mia");
        command(&mut app, "type", now);
        assert!(matches!(app.screen(), Screen::Lessons { selected: 0, .. }));
        app.handle(Input::Enter, now);
        type_current_lesson(&mut app, now);
        let Screen::Results(results) = app.screen() else {
            panic!("no results")
        };
        assert!(results.unlocked_next);
        app.handle(Input::Back, now + SETTLE_TIME);
        app.handle(Input::Back, now + SETTLE_TIME);
        assert!(matches!(app.screen(), Screen::Shell));
        command(&mut app, "type 5", now);
        assert!(matches!(
            app.screen(),
            Screen::Lessons {
                selected: 4,
                locked_hint: true
            }
        ));
    }

    #[test]
    fn results_ignore_keys_for_a_moment_then_enter_goes_on() {
        let now = Instant::now();
        let mut app = signed_in("Mia");
        command(&mut app, "type 1", now);
        type_current_lesson(&mut app, now);
        app.handle(Input::Enter, now);
        assert!(matches!(app.screen(), Screen::Results(_)));
        app.handle(Input::Enter, now + SETTLE_TIME);
        let Screen::Typing(state) = app.screen() else {
            panic!("expected the next lesson")
        };
        assert_eq!(state.lesson, 1);
    }

    #[test]
    fn names_with_problems_stay_on_the_name_screen() {
        let now = Instant::now();
        let mut app = new_app();
        app.handle(Input::Enter, now);
        assert!(matches!(
            app.screen(),
            Screen::NewPlayer {
                problem: Some(NameProblem::Empty),
                ..
            }
        ));
        app.handle(Input::Char('7'), now);
        assert!(matches!(app.screen(), Screen::NewPlayer { name, .. } if name.is_empty()));
    }

    #[test]
    fn a_failed_save_is_reported_and_play_continues() {
        let mut app = app_with(Box::new(BrokenStore), Config::default());
        command(&mut app, "Mia", Instant::now());
        assert!(matches!(app.screen(), Screen::Shell));
        assert!(app.notice().unwrap().contains("could not be saved"));
    }

    #[test]
    fn power_off_needs_the_setting_and_a_yes() {
        let now = Instant::now();
        let mut app = signed_in("Mia");
        command(&mut app, "bye", now);
        assert!(matches!(app.screen(), Screen::Shell));
        let mut app = app_with(Box::new(MemoryStore::default()), Config { power_off: true });
        command(&mut app, "Mia", now);
        command(&mut app, "bye", now);
        assert!(matches!(
            app.screen(),
            Screen::ConfirmPowerOff { yes: false }
        ));
        assert_eq!(app.handle(Input::Enter, now), Control::Continue);
        command(&mut app, "bye", now);
        app.handle(Input::Right, now);
        assert_eq!(app.handle(Input::Enter, now), Control::PowerOff);
    }

    #[test]
    fn letter_rain_ends_and_records_the_best_score() {
        let start = Instant::now();
        let mut app = signed_in("Mia");
        command(&mut app, "rain", start);
        let mut now = start;
        for _ in 0..200 {
            now += Duration::from_millis(500);
            app.tick(now);
            if let Screen::Rain(state) = app.screen()
                && let Some(drop) = state.game.drops().first()
            {
                let letter = drop.letter;
                app.handle(Input::Char(letter), now);
            }
        }
        let Screen::RainOver {
            caught, new_best, ..
        } = app.screen()
        else {
            panic!("rain should be over")
        };
        assert!(*caught > 0 && *new_best);
        assert_eq!(app.player().unwrap().rain_best, *caught);
    }

    #[test]
    fn exit_and_ctrl_d_log_out() {
        let now = Instant::now();
        let mut app = signed_in("Mia");
        assert_eq!(command(&mut app, "exit", now), Control::Quit);
        let mut app = signed_in("Leo");
        keys(&mut app, "l", now);
        assert_eq!(app.handle(Input::Eof, now), Control::Continue);
        app.handle(Input::Backspace, now);
        assert_eq!(app.handle(Input::Eof, now), Control::Quit);
    }

    fn app_with_clock(clock: std::rc::Rc<std::cell::Cell<u64>>) -> App {
        let mut files = MemoryFiles::default();
        world::plant(&mut files).unwrap();
        let setup = Setup {
            store: Box::new(MemoryStore::default()),
            files: Box::new(files),
            roster: Roster::default(),
            config: Config::default(),
            host: "pi".into(),
            rng: StdRng::seed_from_u64(1),
            clock: Box::new(move || clock.get()),
        };
        App::new(setup, Instant::now())
    }

    #[test]
    fn feeding_pip_fills_the_tummy_and_pip_eats() {
        let now = Instant::now();
        let mut app = signed_in("Mia");
        command(&mut app, "feed fish", now);
        assert!(screen_text(&app).contains("Pip: Nom nom nom!"));
        assert_eq!(app.pet().unwrap().food, 100);
        assert_eq!(app.pip().acting(now).map(|(act, _)| act), Some(Act::Eat));
        command(&mut app, "feed cake", now);
        assert!(screen_text(&app).contains("too full"));
    }

    #[test]
    fn pip_gets_hungry_over_time_and_says_so() {
        let clock = std::rc::Rc::new(std::cell::Cell::new(1_000_000));
        let mut app = app_with_clock(clock.clone());
        let now = Instant::now();
        command(&mut app, "Mia", now);
        clock.set(1_000_000 + 10 * 60 * 60);
        command(&mut app, "echo hello", now);
        assert!(app.pet().unwrap().food < 30);
        assert!(app.pip().words().contains("feed fish"));
        command(&mut app, "pip", now);
        assert!(screen_text(&app).contains("Pip needs a little help."));
        assert!(screen_text(&app).contains("Tummy"));
    }

    #[test]
    fn hint_says_exactly_what_to_type() {
        let mut app = signed_in("Mia");
        command(&mut app, "hint", Instant::now());
        assert!(screen_text(&app).contains("Type: ls"));
    }

    #[test]
    fn finishing_a_chapter_starts_the_next_and_brings_its_props() {
        let now = Instant::now();
        let mut app = signed_in("Mia");
        for step in [
            "ls",
            "cat hello.txt",
            "cd garden",
            "cat flower.txt",
            "pwd",
            "cd pond",
            "cat frog.txt",
            "cd",
        ] {
            command(&mut app, step, now);
        }
        for step in [
            "cat treehouse/box/treasure.txt",
            "tree",
            "mkdir toys",
            "echo hi > note.txt",
            "type",
        ] {
            command(&mut app, step, now);
        }
        app.handle(Input::Back, now);
        assert!(screen_text(&app).contains("== Chapter 2: Pip's lost toys =="));
        assert_eq!(app.chapter().unwrap().number, 2);
        command(&mut app, "ls garden", now);
        assert!(screen_text(&app).contains("pond/  ball.txt  flower.txt"));
        command(&mut app, "quests", now);
        assert!(screen_text(&app).contains("[*] Chapter 1: Welcome home  12/12"));
        assert!(screen_text(&app).contains("[ ] Chapter 3: ???"));
    }

    #[test]
    fn the_whole_screen_is_redrawn_at_start_on_new_screens_and_on_clear() {
        let now = Instant::now();
        let mut app = new_app();
        assert!(app.take_repaint());
        assert!(!app.take_repaint());
        command(&mut app, "Mia", now);
        assert!(app.take_repaint());
        command(&mut app, "ls", now);
        assert!(!app.take_repaint());
        command(&mut app, "clear", now);
        assert!(app.take_repaint());
        app.handle(Input::ClearScreen, now);
        assert!(app.take_repaint());
        command(&mut app, "abc", now);
        assert!(app.take_repaint());
    }
}
