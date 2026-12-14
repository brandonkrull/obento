//! What each command does. Only these built-in commands exist; nothing else is ever run.

use super::files::{Entry, FileProblem, Files, Kind};
use super::parse::{ParseProblem, parse};
use super::path::{HomePath, NameProblem, PathProblem, check_new_name};
use crate::domain::pet::{Care, Food};

const MAX_OUTPUT_LINES: usize = 200;
const TREE_DEPTH: usize = 5;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Tone {
    Plain,
    Folder,
    File,
    Oops,
    Cute,
    Dim,
    Strong,
    Warn,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Piece {
    pub text: String,
    pub tone: Tone,
}

pub type OutputLine = Vec<Piece>;

pub fn piece(text: impl Into<String>, tone: Tone) -> Piece {
    Piece {
        text: text.into(),
        tone,
    }
}

pub fn line(text: impl Into<String>, tone: Tone) -> OutputLine {
    vec![piece(text, tone)]
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Activity {
    Lessons,
    Lesson(usize),
    Rain,
    Explorer,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Effect {
    Clear,
    Launch(Activity),
    ShowQuest,
    ListQuests,
    ShowHint,
    ShowPet,
    Care(Care),
    SwitchPlayer,
    PowerOff,
    Exit,
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Reply {
    pub output: Vec<OutputLine>,
    pub ok: bool,
    /// What Pip says about it, if anything.
    pub say: Option<String>,
    pub effect: Option<Effect>,
}

impl Reply {
    fn done(output: Vec<OutputLine>) -> Self {
        Self {
            output,
            ok: true,
            say: None,
            effect: None,
        }
    }

    fn oops(message: impl Into<String>) -> Self {
        Self {
            output: vec![line(message, Tone::Oops)],
            ok: false,
            say: None,
            effect: None,
        }
    }

    fn effect(effect: Effect) -> Self {
        Self {
            effect: Some(effect),
            ..Self::done(Vec::new())
        }
    }

    fn saying(mut self, words: impl Into<String>) -> Self {
        self.say = Some(words.into());
        self
    }
}

/// A command that ran, so quests can notice it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Ran {
    pub command: String,
    pub args: Vec<String>,
    pub saved_to_file: bool,
    pub ok: bool,
    pub cwd: HomePath,
}

pub struct Context<'a> {
    pub player: &'a str,
    pub power_off: bool,
    pub history: &'a [String],
}

pub const COMMANDS: &[&str] = &[
    "help", "ls", "cd", "pwd", "cat", "echo", "mkdir", "touch", "mv", "rm", "tree", "clear",
    "history", "whoami", "say", "quest", "quests", "hint", "pip", "feed", "pet", "play", "nap",
    "bath", "type", "rain", "abc", "switch", "exit", "bye",
];

pub fn run(
    text: &str,
    cwd: &mut HomePath,
    files: &mut dyn Files,
    context: &Context,
) -> (Reply, Option<Ran>) {
    let command = match parse(text) {
        Ok(command) => command,
        Err(ParseProblem::UnclosedQuote(quote)) => {
            return (
                Reply::oops(format!("You opened a {quote} but didn't close it.")),
                None,
            );
        }
        Err(ParseProblem::MissingTarget) => {
            return (
                Reply::oops("Put a file name after >, like: echo hi > note.txt"),
                None,
            );
        }
    };
    let Some((name, args)) = command.words.split_first() else {
        return (Reply::default(), None);
    };
    let args: Vec<&str> = args.iter().map(String::as_str).collect();
    let reply = match (name.as_str(), &command.redirect) {
        ("echo", Some(redirect)) => {
            save_words(cwd, files, &args, &redirect.target, redirect.append)
        }
        (_, Some(_)) => Reply::oops("Only echo can save into a file, like: echo hi > note.txt"),
        (name, None) => dispatch(name, &args, cwd, files, context),
    };
    let ran = Ran {
        command: name.clone(),
        args: args.iter().map(|arg| arg.to_string()).collect(),
        saved_to_file: command.redirect.is_some(),
        ok: reply.ok,
        cwd: cwd.clone(),
    };
    (reply, Some(ran))
}

fn dispatch(
    name: &str,
    args: &[&str],
    cwd: &mut HomePath,
    files: &mut dyn Files,
    context: &Context,
) -> Reply {
    match name {
        "help" => help(),
        "ls" => list(cwd, files, args),
        "cd" => change_folder(cwd, files, args.first().copied()),
        "pwd" => where_am_i(cwd),
        "cat" => read(cwd, files, args),
        "echo" => Reply::done(vec![line(args.join(" "), Tone::Plain)]),
        "mkdir" => each_new(cwd, files, args, "mkdir toys", |files, path| {
            files.make_folder(path)
        })
        .saying("A brand new folder!"),
        "touch" => touch(cwd, files, args),
        "mv" => move_thing(cwd, files, args),
        "rm" => remove(cwd, files, args),
        "tree" => tree(cwd, files, args.first().copied()),
        "clear" => Reply::effect(Effect::Clear),
        "history" => history(context.history),
        "whoami" => Reply::done(vec![line(context.player, Tone::Strong)])
            .saying(format!("You're {}! And I'm Pip.", context.player)),
        "say" if args.is_empty() => Reply::oops("Tell me what to say, like: say hello"),
        "say" => Reply::done(Vec::new()).saying(args.join(" ")),
        "quest" => Reply::effect(Effect::ShowQuest),
        "quests" => Reply::effect(Effect::ListQuests),
        "hint" => Reply::effect(Effect::ShowHint),
        "pip" => Reply::effect(Effect::ShowPet),
        "feed" => feed(args.first().copied()),
        "pet" | "pat" | "cuddle" => Reply::effect(Effect::Care(Care::Pet)),
        "play" => play(files, args.first().copied()),
        "nap" | "sleep" => Reply::effect(Effect::Care(Care::Nap)),
        "bath" | "wash" => Reply::effect(Effect::Care(Care::Bath)),
        "type" => typing(args.first().copied()),
        "rain" => Reply::effect(Effect::Launch(Activity::Rain)),
        "abc" => Reply::effect(Effect::Launch(Activity::Explorer)),
        "switch" => Reply::effect(Effect::SwitchPlayer),
        "exit" | "logout" => Reply::effect(Effect::Exit),
        "bye" | "shutdown" | "poweroff" if context.power_off => Reply::effect(Effect::PowerOff),
        "bye" | "shutdown" | "poweroff" => Reply::oops("Ask a grown-up to turn off the computer."),
        "sudo" | "su" => {
            Reply::oops("Nice try! Only grown-ups can do that.").saying("Hee hee. Sneaky!")
        }
        unknown => not_found(unknown),
    }
}

fn help() -> Reply {
    let entries: [(&str, &str); 23] = [
        ("ls", "look around"),
        ("cd NAME", "go into a folder (cd .. goes back)"),
        ("pwd", "where am I?"),
        ("cat NAME", "read a file"),
        ("tree", "see all your folders"),
        ("echo WORDS", "say words (add > note.txt to save)"),
        ("mkdir NAME", "make a folder"),
        ("touch NAME", "make an empty file"),
        ("mv OLD NEW", "move or rename"),
        ("rm NAME", "put something in the trash"),
        ("clear", "clean the screen"),
        ("say WORDS", "make me talk"),
        ("quest", "what should I try next?"),
        ("hint", "tell me exactly what to type"),
        ("quests", "see all your adventures"),
        ("pip", "how am I doing?"),
        ("feed FOOD", "feed me fish, milk, cake or carrot"),
        ("pet  play  nap", "cuddle, play or rest"),
        ("bath", "get me clean"),
        ("type", "typing lessons"),
        ("rain", "letter rain game"),
        ("abc", "letter explorer"),
        ("exit", "log out"),
    ];
    let mut output = vec![line("Things you can type:", Tone::Cute)];
    output.extend(entries.iter().map(|(command, about)| {
        vec![
            piece(format!("  {command:<12}"), Tone::Strong),
            piece(*about, Tone::Plain),
        ]
    }));
    Reply::done(output)
}

fn list(cwd: &HomePath, files: &dyn Files, args: &[&str]) -> Reply {
    let targets: Vec<&str> = args
        .iter()
        .copied()
        .filter(|arg| !arg.starts_with('-'))
        .collect();
    if targets.is_empty() {
        return list_one(cwd, files, cwd, None);
    }
    let mut output = Vec::new();
    for target in &targets {
        let path = match cwd.resolve(target) {
            Ok(path) => path,
            Err(problem) => return Reply::oops(path_problem(problem)),
        };
        let label = (targets.len() > 1).then_some(*target);
        let reply = list_one(cwd, files, &path, label);
        if !reply.ok {
            return reply;
        }
        output.extend(reply.output);
    }
    Reply::done(output)
}

fn list_one(cwd: &HomePath, files: &dyn Files, path: &HomePath, label: Option<&str>) -> Reply {
    let entries = match files.list(path) {
        Ok(entries) => entries,
        Err(FileProblem::NotAFolder) => {
            return Reply::done(vec![line(path.name().unwrap_or_default(), Tone::File)]);
        }
        Err(problem) => return Reply::oops(file_problem(problem, &relative_name(cwd, path))),
    };
    let mut output = Vec::new();
    if let Some(label) = label {
        output.push(line(format!("{label}:"), Tone::Strong));
    }
    if entries.is_empty() {
        output.push(line("(nothing here yet)", Tone::Dim));
        return Reply::done(output);
    }
    let mut row = Vec::new();
    for Entry { name, kind } in entries {
        let shown = if kind == Kind::Folder {
            format!("{name}/")
        } else {
            name
        };
        row.push(piece(
            shown,
            if kind == Kind::Folder {
                Tone::Folder
            } else {
                Tone::File
            },
        ));
        row.push(piece("  ", Tone::Plain));
    }
    row.pop();
    output.push(row);
    Reply::done(output)
}

fn change_folder(cwd: &mut HomePath, files: &dyn Files, target: Option<&str>) -> Reply {
    let Some(target) = target else {
        *cwd = HomePath::home();
        return Reply::done(Vec::new()).saying("Home sweet home!");
    };
    let path = match cwd.resolve(target) {
        Ok(path) => path,
        Err(problem) => return Reply::oops(path_problem(problem)),
    };
    match files.kind(&path) {
        Some(Kind::Folder) => {}
        Some(Kind::File) => {
            return Reply::oops(format!(
                "{target} is a file, not a folder. Try: cat {target}"
            ));
        }
        None => return Reply::oops(file_problem(FileProblem::Missing, target)),
    }
    *cwd = path;
    let say = match cwd.name() {
        None => "Home sweet home!".to_string(),
        Some(name) => format!("You're in {name} now!"),
    };
    Reply::done(Vec::new()).saying(say)
}

fn where_am_i(cwd: &HomePath) -> Reply {
    let mut output = vec![line(cwd.to_string(), Tone::Folder)];
    let mut steps: Vec<String> = cwd
        .parts()
        .iter()
        .rev()
        .map(|part| format!("in {part}"))
        .collect();
    steps.push("in your home".to_string());
    output.push(line(format!("You are {}.", steps.join(", ")), Tone::Dim));
    Reply::done(output)
}

fn read(cwd: &HomePath, files: &dyn Files, args: &[&str]) -> Reply {
    if args.is_empty() {
        return Reply::oops("Which file? Try: cat hello.txt");
    }
    let mut output = Vec::new();
    for target in args {
        let text =
            cwd.resolve(target)
                .map_err(path_problem)
                .and_then(|path| match files.read(&path) {
                    Err(FileProblem::NotAFile) => {
                        Err(format!("{target} is a folder. Try: ls {target}"))
                    }
                    other => other.map_err(|problem| file_problem(problem, target)),
                });
        match text {
            Ok(text) => output.extend(text.lines().map(|text| line(text, Tone::Plain))),
            Err(message) => return Reply::oops(message),
        }
    }
    if output.len() > MAX_OUTPUT_LINES {
        output.truncate(MAX_OUTPUT_LINES);
        output.push(line("(that's a long one, so I stopped here)", Tone::Dim));
    }
    Reply::done(output)
}

fn save_words(
    cwd: &HomePath,
    files: &mut dyn Files,
    words: &[&str],
    target: &str,
    append: bool,
) -> Reply {
    let path = match new_or_existing(cwd, files, target) {
        Ok(path) => path,
        Err(message) => return Reply::oops(message),
    };
    match files.write(&path, &format!("{}\n", words.join(" ")), append) {
        Ok(()) => Reply::done(Vec::new()).saying(format!("I saved that in {target}!")),
        Err(problem) => Reply::oops(file_problem(problem, target)),
    }
}

fn touch(cwd: &HomePath, files: &mut dyn Files, args: &[&str]) -> Reply {
    each_new_or_existing(
        cwd,
        files,
        args,
        "touch story.txt",
        |files, path| match files.kind(path) {
            Some(_) => Ok(()),
            None => files.write(path, "", true),
        },
    )
    .saying("A new empty file, ready for words!")
}

fn each_new(
    cwd: &HomePath,
    files: &mut dyn Files,
    args: &[&str],
    example: &str,
    action: impl Fn(&mut dyn Files, &HomePath) -> Result<(), FileProblem>,
) -> Reply {
    if args.is_empty() {
        return Reply::oops(format!("Give it a name, like: {example}"));
    }
    for target in args {
        let path = match cwd.resolve(target).map_err(path_problem) {
            Ok(path) => path,
            Err(message) => return Reply::oops(message),
        };
        if let Err(problem) = check_new_name(path.name().unwrap_or_default()) {
            return Reply::oops(name_problem(problem));
        }
        if let Err(problem) = action(files, &path) {
            return Reply::oops(file_problem(problem, target));
        }
    }
    Reply::done(Vec::new())
}

fn each_new_or_existing(
    cwd: &HomePath,
    files: &mut dyn Files,
    args: &[&str],
    example: &str,
    action: impl Fn(&mut dyn Files, &HomePath) -> Result<(), FileProblem>,
) -> Reply {
    if args.is_empty() {
        return Reply::oops(format!("Give it a name, like: {example}"));
    }
    for target in args {
        let path = match new_or_existing(cwd, files, target) {
            Ok(path) => path,
            Err(message) => return Reply::oops(message),
        };
        if let Err(problem) = action(files, &path) {
            return Reply::oops(file_problem(problem, target));
        }
    }
    Reply::done(Vec::new())
}

/// A path that already exists, or one with a good name for something new.
fn new_or_existing(cwd: &HomePath, files: &dyn Files, target: &str) -> Result<HomePath, String> {
    let path = cwd.resolve(target).map_err(path_problem)?;
    if files.kind(&path).is_none() {
        check_new_name(path.name().unwrap_or_default()).map_err(name_problem)?;
    }
    Ok(path)
}

fn move_thing(cwd: &HomePath, files: &mut dyn Files, args: &[&str]) -> Reply {
    let [from, to] = args else {
        return Reply::oops("mv needs two names, like: mv old.txt new.txt");
    };
    let paths = cwd
        .resolve(from)
        .and_then(|from| cwd.resolve(to).map(|to| (from, to)));
    let (from_path, mut to_path) = match paths {
        Ok(paths) => paths,
        Err(problem) => return Reply::oops(path_problem(problem)),
    };
    if files.kind(&to_path) == Some(Kind::Folder) {
        to_path = to_path.child(from_path.name().unwrap_or_default());
    }
    if let Err(problem) = check_new_name(to_path.name().unwrap_or_default()) {
        return Reply::oops(name_problem(problem));
    }
    match files.rename(&from_path, &to_path) {
        Ok(()) => Reply::done(Vec::new()).saying("Whoosh! Moved."),
        Err(FileProblem::AlreadyThere) => Reply::oops(format!(
            "There's already a {} there, so I didn't touch it.",
            to_path.name().unwrap_or_default()
        )),
        Err(FileProblem::Missing) if files.kind(&from_path).is_some() => {
            Reply::oops(file_problem(FileProblem::Missing, to))
        }
        Err(problem) => Reply::oops(file_problem(problem, from)),
    }
}

fn remove(cwd: &HomePath, files: &mut dyn Files, args: &[&str]) -> Reply {
    let targets: Vec<&str> = args
        .iter()
        .copied()
        .filter(|arg| !arg.starts_with('-'))
        .collect();
    if targets.is_empty() {
        return Reply::oops("What should go in the trash? Like: rm old.txt");
    }
    for target in targets {
        let path = match cwd.resolve(target) {
            Ok(path) => path,
            Err(problem) => return Reply::oops(path_problem(problem)),
        };
        if path.is_home() || cwd.starts_with(&path) {
            return Reply::oops("You can't throw away a folder you're standing in!");
        }
        if let Err(problem) = files.trash(&path) {
            return Reply::oops(file_problem(problem, target));
        }
    }
    Reply::done(Vec::new()).saying("In the trash it goes! A grown-up can bring it back.")
}

fn tree(cwd: &HomePath, files: &dyn Files, target: Option<&str>) -> Reply {
    let path = match target.map_or(Ok(cwd.clone()), |target| cwd.resolve(target)) {
        Ok(path) => path,
        Err(problem) => return Reply::oops(path_problem(problem)),
    };
    if files.kind(&path) != Some(Kind::Folder) {
        return Reply::oops(file_problem(FileProblem::NotAFolder, target.unwrap_or(".")));
    }
    let mut output = vec![line(
        target.map_or_else(|| ".".to_string(), str::to_string),
        Tone::Folder,
    )];
    branch(files, &path, "", 1, &mut output);
    if output.len() > MAX_OUTPUT_LINES {
        output.truncate(MAX_OUTPUT_LINES);
        output.push(line("(and more...)", Tone::Dim));
    }
    Reply::done(output)
}

fn branch(
    files: &dyn Files,
    path: &HomePath,
    indent: &str,
    depth: usize,
    output: &mut Vec<OutputLine>,
) {
    let Ok(entries) = files.list(path) else {
        return;
    };
    let count = entries.len();
    for (index, entry) in entries.into_iter().enumerate() {
        if output.len() > MAX_OUTPUT_LINES {
            return;
        }
        let last = index + 1 == count;
        let (shown, tone) = match entry.kind {
            Kind::Folder => (format!("{}/", entry.name), Tone::Folder),
            Kind::File => (entry.name.clone(), Tone::File),
        };
        output.push(vec![
            piece(
                format!("{indent}{}", if last { "`-- " } else { "|-- " }),
                Tone::Dim,
            ),
            piece(shown, tone),
        ]);
        if entry.kind == Kind::Folder && depth < TREE_DEPTH {
            let deeper = format!("{indent}{}", if last { "    " } else { "|   " });
            branch(files, &path.child(&entry.name), &deeper, depth + 1, output);
        }
    }
}

fn history(history: &[String]) -> Reply {
    Reply::done(
        history
            .iter()
            .enumerate()
            .map(|(index, command)| {
                vec![
                    piece(format!("{:>4}  ", index + 1), Tone::Dim),
                    piece(command, Tone::Plain),
                ]
            })
            .collect(),
    )
}

fn typing(lesson: Option<&str>) -> Reply {
    let Some(lesson) = lesson else {
        return Reply::effect(Effect::Launch(Activity::Lessons));
    };
    match lesson.parse::<usize>() {
        Ok(number) if number >= 1 => Reply::effect(Effect::Launch(Activity::Lesson(number - 1))),
        _ => Reply::oops("Lessons have numbers, like: type 2"),
    }
}

fn feed(food: Option<&str>) -> Reply {
    let menu = Food::ALL.map(Food::name).join(", ");
    let Some(name) = food else {
        return Reply::oops(format!("What should I eat? I like {menu}. Try: feed fish"));
    };
    match Food::from_name(name) {
        Some(food) => Reply::effect(Effect::Care(Care::Feed(food))),
        None => Reply::oops(format!("I don't eat {name}! I like {menu}."))
            .saying(format!("{name}? Yuck! Fish, please!")),
    }
}

/// Playing with a toy only works when that toy is in the toy box.
fn play(files: &dyn Files, toy: Option<&str>) -> Reply {
    let Some(toy) = toy else {
        return Reply::effect(Effect::Care(Care::Play { with_toy: false }));
    };
    let in_box = HomePath::home()
        .resolve(&format!("toybox/{}.txt", toy.trim_end_matches(".txt")))
        .is_ok_and(|path| files.kind(&path) == Some(Kind::File));
    if !in_box {
        return Reply::oops(format!("I can't find {toy} in the toybox."))
            .saying(format!("Where is my {toy}? Is it in the toybox?"));
    }
    Reply::effect(Effect::Care(Care::Play { with_toy: true }))
}

fn not_found(unknown: &str) -> Reply {
    let mut reply = Reply::oops(format!("Hmm, I don't know \"{unknown}\"."));
    if let Some(guess) = closest_command(unknown) {
        reply.output.push(vec![
            piece("Did you mean ", Tone::Plain),
            piece(guess, Tone::Strong),
            piece("?", Tone::Plain),
        ]);
        reply.say = Some(format!("Hmm... did you mean {guess}?"));
    } else {
        reply.output.push(vec![
            piece("Type ", Tone::Plain),
            piece("help", Tone::Strong),
            piece(" to see what I know.", Tone::Plain),
        ]);
    }
    reply
}

fn closest_command(typed: &str) -> Option<&'static str> {
    let typed = typed.to_lowercase();
    COMMANDS
        .iter()
        .map(|command| (distance(&typed, command), *command))
        .filter(|(distance, command)| *distance <= 2 && *distance < command.len())
        .min_by_key(|(distance, _)| *distance)
        .map(|(_, command)| command)
}

/// Edits needed to turn `a` into `b`, where swapping two neighbours counts as one (sl -> ls).
fn distance(a: &str, b: &str) -> usize {
    let a: Vec<char> = a.chars().collect();
    let b: Vec<char> = b.chars().collect();
    let mut table = vec![vec![0; b.len() + 1]; a.len() + 1];
    for (i, row) in table.iter_mut().enumerate() {
        row[0] = i;
    }
    for (j, cell) in table[0].iter_mut().enumerate() {
        *cell = j;
    }
    for i in 1..=a.len() {
        for j in 1..=b.len() {
            let change = usize::from(a[i - 1] != b[j - 1]);
            let mut best = (table[i - 1][j] + 1)
                .min(table[i][j - 1] + 1)
                .min(table[i - 1][j - 1] + change);
            if i > 1 && j > 1 && a[i - 1] == b[j - 2] && a[i - 2] == b[j - 1] {
                best = best.min(table[i - 2][j - 2] + 1);
            }
            table[i][j] = best;
        }
    }
    table[a.len()][b.len()]
}

fn relative_name(cwd: &HomePath, path: &HomePath) -> String {
    if path == cwd {
        return ".".to_string();
    }
    path.name().unwrap_or("~").to_string()
}

fn path_problem(problem: PathProblem) -> String {
    match problem {
        PathProblem::AboveHome => {
            "That's outside your home. Your home (~) is the very top!".to_string()
        }
        PathProblem::Hidden => "Names starting with a dot are secret grown-up files.".to_string(),
    }
}

fn file_problem(problem: FileProblem, name: &str) -> String {
    match problem {
        FileProblem::Missing => format!("I can't find {name}. Type ls to see what's here."),
        FileProblem::NotAFolder => format!("{name} is a file, not a folder."),
        FileProblem::NotAFile => format!("{name} is a folder, not a file."),
        FileProblem::AlreadyThere => format!("There's already something called {name}."),
        FileProblem::TooBig => "That's too big for me!".to_string(),
        FileProblem::IntoItself => {
            "A folder can't go inside itself. That would be a puzzle!".to_string()
        }
        FileProblem::Protected => format!("{name} is protected. Ask a grown-up."),
        FileProblem::Failed(reason) => format!("Something went wrong: {reason}"),
    }
}

fn name_problem(problem: NameProblem) -> String {
    match problem {
        NameProblem::Empty => "It needs a name.".to_string(),
        NameProblem::TooLong => "That name is too long. Try a shorter one.".to_string(),
        NameProblem::HasSpace => "Names can't have spaces. Try a dash, like my-toys.".to_string(),
        NameProblem::Hidden => "Names can't start with a dot.".to_string(),
        NameProblem::OddCharacter(c) => {
            format!("Names can't have {c} in them. Use letters, numbers, - and _.")
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::shell::files::MemoryFiles;

    struct Fixture {
        cwd: HomePath,
        files: MemoryFiles,
    }

    impl Fixture {
        fn new() -> Self {
            let mut files = MemoryFiles::default();
            let at = |path: &str| HomePath::home().resolve(path).unwrap();
            files.make_folder(&at("garden")).unwrap();
            files
                .write(&at("garden/flower.txt"), "A red flower.\n", false)
                .unwrap();
            files.write(&at("hello.txt"), "Hi!\n", false).unwrap();
            Self {
                cwd: HomePath::home(),
                files,
            }
        }

        fn run(&mut self, text: &str) -> Reply {
            let context = Context {
                player: "Mia",
                power_off: false,
                history: &[],
            };
            run(text, &mut self.cwd, &mut self.files, &context).0
        }
    }

    fn text(reply: &Reply) -> String {
        reply
            .output
            .iter()
            .map(|line| {
                line.iter()
                    .map(|piece| piece.text.as_str())
                    .collect::<String>()
            })
            .collect::<Vec<_>>()
            .join("\n")
    }

    #[test]
    fn ls_shows_folders_first_with_a_slash() {
        let mut shell = Fixture::new();
        assert_eq!(text(&shell.run("ls")), "garden/  hello.txt");
        assert_eq!(text(&shell.run("ls -la garden")), "flower.txt");
    }

    #[test]
    fn cd_moves_around_and_pip_comments() {
        let mut shell = Fixture::new();
        let reply = shell.run("cd garden");
        assert!(reply.ok);
        assert_eq!(reply.say.as_deref(), Some("You're in garden now!"));
        assert_eq!(shell.cwd.to_string(), "~/garden");
        assert_eq!(
            text(&shell.run("pwd")),
            "~/garden\nYou are in garden, in your home."
        );
        shell.run("cd ..");
        assert!(shell.cwd.is_home());
        assert!(!shell.run("cd ..").ok);
        assert!(text(&shell.run("cd hello.txt")).contains("Try: cat hello.txt"));
        shell.run("cd garden");
        shell.run("cd");
        assert!(shell.cwd.is_home());
    }

    #[test]
    fn cat_reads_files_and_explains_folders() {
        let mut shell = Fixture::new();
        assert_eq!(text(&shell.run("cat garden/flower.txt")), "A red flower.");
        assert!(text(&shell.run("cat garden")).contains("is a folder"));
        assert!(text(&shell.run("cat nope.txt")).contains("can't find nope.txt"));
    }

    #[test]
    fn echo_saves_and_appends_into_files() {
        let mut shell = Fixture::new();
        assert!(shell.run("echo I like cats > note.txt").ok);
        shell.run("echo and dogs >> note.txt");
        assert_eq!(text(&shell.run("cat note.txt")), "I like cats\nand dogs");
        assert!(text(&shell.run("echo hi > 'my note.txt'")).contains("spaces"));
        assert!(!shell.run("ls > list.txt").ok);
    }

    #[test]
    fn making_moving_and_removing() {
        let mut shell = Fixture::new();
        assert!(shell.run("mkdir toys").ok);
        assert!(text(&shell.run("mkdir toys")).contains("already"));
        assert!(text(&shell.run("mkdir my toys")).contains("already"));
        assert!(text(&shell.run("mkdir 'my toys'")).contains("spaces"));
        assert!(shell.run("touch toys/car.txt").ok);
        assert!(shell.run("mv hello.txt toys").ok);
        assert_eq!(text(&shell.run("ls toys")), "car.txt  hello.txt");
        assert!(text(&shell.run("mv toys/car.txt toys/hello.txt")).contains("didn't touch"));
        assert!(shell.run("rm toys my").ok);
        assert_eq!(text(&shell.run("ls")), "garden/");
        shell.run("cd garden");
        assert!(!shell.run("rm ../garden").ok);
    }

    #[test]
    fn tree_draws_every_folder() {
        let mut shell = Fixture::new();
        assert_eq!(
            text(&shell.run("tree")),
            ".\n|-- garden/\n|   `-- flower.txt\n`-- hello.txt"
        );
    }

    #[test]
    fn typos_get_a_friendly_guess_and_grown_up_commands_are_refused() {
        let mut shell = Fixture::new();
        assert!(text(&shell.run("sl")).contains("Did you mean ls?"));
        assert!(text(&shell.run("dance")).contains("help"));
        assert!(!shell.run("sudo rm -rf /").ok);
        assert!(text(&shell.run("bye")).contains("grown-up"));
    }

    #[test]
    fn caring_for_pip_checks_food_and_toys() {
        let mut shell = Fixture::new();
        assert_eq!(
            shell.run("feed fish").effect,
            Some(Effect::Care(Care::Feed(Food::Fish)))
        );
        assert!(text(&shell.run("feed pizza")).contains("don't eat pizza"));
        assert!(!shell.run("feed").ok);
        assert!(text(&shell.run("play ball")).contains("can't find ball"));
        shell.run("mkdir toybox");
        shell.run("echo boing > toybox/ball.txt");
        assert_eq!(
            shell.run("play ball").effect,
            Some(Effect::Care(Care::Play { with_toy: true }))
        );
        assert_eq!(
            shell.run("play").effect,
            Some(Effect::Care(Care::Play { with_toy: false }))
        );
        assert_eq!(shell.run("nap").effect, Some(Effect::Care(Care::Nap)));
    }

    #[test]
    fn games_and_screens_are_effects() {
        let mut shell = Fixture::new();
        assert_eq!(
            shell.run("type").effect,
            Some(Effect::Launch(Activity::Lessons))
        );
        assert_eq!(
            shell.run("type 3").effect,
            Some(Effect::Launch(Activity::Lesson(2)))
        );
        assert_eq!(
            shell.run("rain").effect,
            Some(Effect::Launch(Activity::Rain))
        );
        assert_eq!(shell.run("clear").effect, Some(Effect::Clear));
        assert_eq!(shell.run("exit").effect, Some(Effect::Exit));
    }

    #[test]
    fn nothing_outside_home_can_be_touched() {
        let mut shell = Fixture::new();
        assert!(text(&shell.run("ls /")).contains("outside your home"));
        assert!(text(&shell.run("cat ../../etc/passwd")).contains("outside your home"));
        assert!(text(&shell.run("cat .profile")).contains("secret"));
    }

    #[test]
    fn what_ran_is_reported_for_quests() {
        let mut shell = Fixture::new();
        let context = Context {
            player: "Mia",
            power_off: false,
            history: &[],
        };
        let (_, ran) = run(
            "echo hi > a.txt",
            &mut shell.cwd,
            &mut shell.files,
            &context,
        );
        let ran = ran.unwrap();
        assert_eq!(
            (ran.command.as_str(), ran.saved_to_file, ran.ok),
            ("echo", true, true)
        );
        let (_, nothing) = run("   ", &mut shell.cwd, &mut shell.files, &context);
        assert!(nothing.is_none());
    }
}
