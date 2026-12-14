//! kids-typing: Pip's shell, a tiny shell and typing tutor meant to be a child's login
//! shell on a Raspberry Pi. It only runs its own built-in commands, never other programs.

mod app;
mod config;
mod domain;
mod editor;
mod paths;
mod pip;
mod shell;
mod store;
mod ui;

use std::fs;
use std::io::{self, IsTerminal};
use std::path::{Path, PathBuf};
use std::process::{Command, ExitCode};
use std::time::{Duration, Instant};

use rand::SeedableRng;
use rand::rngs::StdRng;
use ratatui::DefaultTerminal;
use ratatui::crossterm::event::{self, Event, KeyCode, KeyEvent, KeyEventKind, KeyModifiers};

use app::{App, Control, Input, Setup};
use shell::files::DiskFiles;
use store::{JsonFileStore, Loaded, MemoryStore, RosterStore};

const FRAME_TIME: Duration = Duration::from_millis(50);
const WORLD_MARKER: &str = "world-planted";

fn main() -> ExitCode {
    if let Some(code) = handle_arguments() {
        return code;
    }
    if !io::stdin().is_terminal() || !io::stdout().is_terminal() {
        eprintln!("kids-typing needs a keyboard and screen. It can't run commands or copy files.");
        return ExitCode::FAILURE;
    }
    let mut app = build_app();
    let mut terminal = ratatui::init();
    let outcome = run(&mut terminal, &mut app);
    ratatui::restore();
    match outcome {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            eprintln!("kids-typing stopped because of a screen error: {error}");
            ExitCode::FAILURE
        }
    }
}

/// A login shell may be started as `kids-typing -c "command"`; refuse rather than run anything.
fn handle_arguments() -> Option<ExitCode> {
    let arguments: Vec<String> = std::env::args().skip(1).collect();
    match arguments.as_slice() {
        [] => None,
        [flag] if flag == "--version" => {
            println!("kids-typing {}", env!("CARGO_PKG_VERSION"));
            Some(ExitCode::SUCCESS)
        }
        [flag] if flag == "--help" || flag == "-h" => {
            println!("kids-typing: Pip's shell, a tiny shell and typing tutor for kids.\n");
            println!("Run it with no arguments, or set it as a login shell.");
            let settings: Vec<String> = paths::config_files()
                .iter()
                .map(|path| path.display().to_string())
                .collect();
            println!("Settings: {}", settings.join(", "));
            let progress = paths::data_dir().map(|dir| dir.join(store::FILE_NAME));
            println!(
                "Progress: {}",
                progress.map_or("(not available)".into(), |path| path.display().to_string())
            );
            let files = files_root(false)
                .map_or("(not available)".into(), |path| path.display().to_string());
            println!("Files when run by hand: {files} (as a login shell: the home folder)");
            Some(ExitCode::SUCCESS)
        }
        _ => {
            eprintln!("kids-typing only runs its own shell. It does not run other commands.");
            Some(ExitCode::from(2))
        }
    }
}

/// Login shells are started with a name beginning with "-" (like "-kids-typing").
fn started_as_login_shell() -> bool {
    std::env::args_os()
        .next()
        .is_some_and(|name| name.to_string_lossy().starts_with('-'))
}

/// The child's real home when this is their login shell; otherwise a playground folder,
/// so trying it out never fills a grown-up's home with garden folders.
fn files_root(login_shell: bool) -> Option<PathBuf> {
    if login_shell {
        return std::env::var_os("HOME")
            .map(PathBuf::from)
            .filter(|home| home.is_absolute());
    }
    paths::data_dir().map(|dir| dir.join("playground"))
}

fn build_app() -> App {
    let loaded_config = config::load(&paths::config_files());
    let (store, loaded, store_notice) = open_store();
    let (files, files_notice) = open_files();
    let setup = Setup {
        store,
        files,
        roster: loaded.roster,
        config: loaded_config.config,
        host: host_name(),
        rng: StdRng::from_entropy(),
        clock: Box::new(unix_seconds),
    };
    let mut app = App::new(setup, Instant::now());
    let notices: Vec<String> = [
        loaded_config.notice,
        loaded.notice,
        store_notice,
        files_notice,
    ]
    .into_iter()
    .flatten()
    .collect();
    if !notices.is_empty() {
        app.set_notice(notices.join(" "));
    }
    app
}

/// Falls back to keeping progress in memory, with a notice, when the save file can't be used.
fn open_store() -> (Box<dyn RosterStore>, Loaded, Option<String>) {
    let Some(dir) = paths::data_dir() else {
        let notice = "Progress won't be saved because no home folder was found.".to_string();
        return (Box::new(MemoryStore::default()), empty(), Some(notice));
    };
    let mut store = JsonFileStore::in_dir(&dir);
    match store.load() {
        Ok(loaded) => (Box::new(store), loaded, None),
        Err(error) => {
            let notice = format!("Progress won't be saved this time ({error}).");
            (Box::new(MemoryStore::default()), empty(), Some(notice))
        }
    }
}

fn empty() -> Loaded {
    Loaded {
        roster: Default::default(),
        notice: None,
    }
}

/// The child's files, with the starter world planted the first time.
fn open_files() -> (Box<dyn shell::files::Files>, Option<String>) {
    let (Some(root), Some(data)) = (files_root(started_as_login_shell()), paths::data_dir()) else {
        let notice = "No home folder was found, so there are no files to explore.".to_string();
        return (
            Box::new(DiskFiles::new(
                PathBuf::from("/nonexistent"),
                PathBuf::from("/nonexistent"),
            )),
            Some(notice),
        );
    };
    let (files, notice) = prepare_world(&root, &data);
    (Box::new(files), notice)
}

/// Plants the starter world the first time, then leaves a marker in the data folder so a
/// child who later tidies away the garden doesn't find it growing back.
fn prepare_world(root: &Path, data: &Path) -> (DiskFiles, Option<String>) {
    let mut files = DiskFiles::new(root.to_path_buf(), data.join("trash"));
    let marker = data.join(WORLD_MARKER);
    if marker.exists() {
        return (files, None);
    }
    let planted = fs::create_dir_all(root)
        .map_err(in_folder(root))
        .and_then(|()| shell::world::plant(&mut files).map_err(|problem| format!("{problem:?}")))
        .and_then(|()| create_private_dir(data).map_err(in_folder(data)))
        .and_then(|()| fs::write(&marker, "").map_err(in_folder(&marker)));
    let notice = planted
        .err()
        .map(|reason| format!("The starter world couldn't be planted: {reason}"));
    (files, notice)
}

fn in_folder(path: &Path) -> impl Fn(io::Error) -> String + '_ {
    move |error| format!("{}: {error}", path.display())
}

#[cfg(unix)]
fn create_private_dir(dir: &Path) -> io::Result<()> {
    use std::os::unix::fs::DirBuilderExt;
    fs::DirBuilder::new()
        .recursive(true)
        .mode(0o700)
        .create(dir)
}

#[cfg(not(unix))]
fn create_private_dir(dir: &Path) -> io::Result<()> {
    fs::create_dir_all(dir)
}

fn unix_seconds() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |elapsed| elapsed.as_secs())
}

fn host_name() -> String {
    fs::read_to_string("/etc/hostname")
        .ok()
        .map(|name| name.trim().to_string())
        .filter(|name| !name.is_empty())
        .unwrap_or_else(|| "pi".to_string())
}

fn run(terminal: &mut DefaultTerminal, app: &mut App) -> io::Result<()> {
    loop {
        let now = Instant::now();
        if app.take_repaint() {
            terminal.clear()?;
        }
        terminal.draw(|frame| ui::draw(frame, app, now))?;
        if event::poll(FRAME_TIME)?
            && let Event::Key(key) = event::read()?
            && let Some(input) = to_input(key)
        {
            match app.handle(input, Instant::now()) {
                Control::Continue => {}
                Control::Quit => return Ok(()),
                Control::PowerOff => power_off(app),
            }
        }
        app.tick(Instant::now());
    }
}

fn power_off(app: &mut App) {
    match Command::new("systemctl").arg("poweroff").status() {
        Ok(status) if status.success() => app.power_off_started(),
        Ok(status) => app.power_off_failed(format!("systemctl poweroff exited with {status}")),
        Err(error) => app.power_off_failed(error.to_string()),
    }
}

/// Raw mode turns Ctrl+C and Ctrl+Z into ordinary keys, so no signal ever stops the shell.
fn to_input(key: KeyEvent) -> Option<Input> {
    if key.kind != KeyEventKind::Press {
        return None;
    }
    if key.modifiers.contains(KeyModifiers::CONTROL) {
        return match key.code {
            KeyCode::Char('c') => Some(Input::Interrupt),
            KeyCode::Char('l') => Some(Input::ClearScreen),
            KeyCode::Char('d') => Some(Input::Eof),
            _ => None,
        };
    }
    if key.modifiers.contains(KeyModifiers::ALT) {
        return None;
    }
    match key.code {
        KeyCode::Char(c) => Some(Input::Char(c)),
        KeyCode::Enter => Some(Input::Enter),
        KeyCode::Esc => Some(Input::Back),
        KeyCode::Up => Some(Input::Up),
        KeyCode::Down => Some(Input::Down),
        KeyCode::Left => Some(Input::Left),
        KeyCode::Right => Some(Input::Right),
        KeyCode::Backspace => Some(Input::Backspace),
        KeyCode::Tab => Some(Input::Tab),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use shell::files::Files;
    use shell::path::HomePath;

    #[test]
    fn a_brand_new_account_gets_its_world_and_a_private_data_folder() {
        let dir = tempfile::tempdir().unwrap();
        let home = dir.path().join("kid");
        fs::create_dir(&home).unwrap();
        let data = home.join(".local/share/kids-typing");
        let (files, notice) = prepare_world(&home, &data);
        assert_eq!(notice, None);
        assert!(
            files
                .kind(&HomePath::home().resolve("garden/pond").unwrap())
                .is_some()
        );
        assert!(data.join(WORLD_MARKER).exists());
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(
                fs::metadata(&data).unwrap().permissions().mode() & 0o777,
                0o700
            );
        }
    }

    #[test]
    fn the_world_is_planted_only_once() {
        let dir = tempfile::tempdir().unwrap();
        let home = dir.path().join("kid");
        let data = dir.path().join("data");
        prepare_world(&home, &data);
        fs::remove_dir_all(home.join("garden")).unwrap();
        let (files, notice) = prepare_world(&home, &data);
        assert_eq!(notice, None);
        assert!(
            files
                .kind(&HomePath::home().resolve("garden").unwrap())
                .is_none()
        );
    }
}
