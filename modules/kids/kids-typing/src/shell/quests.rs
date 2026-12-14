//! Quests: little missions, grouped into story chapters, that teach finding your way around.
//! A quest can look at the command that just ran, at the files, and at typing progress.
//! Quests only count once their chapter has started, so the story unfolds in order.

use std::collections::BTreeSet;

use super::commands::Ran;
use super::files::{Files, Kind};
use super::path::HomePath;
use crate::domain::progress::Player;

pub use super::adventures::{CHAPTERS, QUESTS};

pub struct Chapter {
    /// Stored nowhere, but shown to children; quests refer to chapters by position.
    pub title: &'static str,
    /// What Pip says when the chapter starts.
    pub intro: &'static str,
    /// Things this chapter puts into the world while they're still needed.
    pub props: &'static [Prop],
}

/// A file or folder a chapter needs. It's planted only in a free spot, and only until
/// the quest named in `until` is done, so it never replaces anything or comes back later.
pub struct Prop {
    pub path: &'static str,
    /// The file's words, or `None` for a folder.
    pub text: Option<&'static str>,
    pub until: &'static str,
}

pub struct Quest {
    /// Stored in saved progress; never rename an existing one.
    pub id: &'static str,
    pub chapter: usize,
    pub title: &'static str,
    /// A gentle nudge, shown all the time.
    pub hint: &'static str,
    /// Exactly what to type, shown when the child asks for a `hint`.
    pub answer: &'static str,
    pub done_when: fn(&Clues) -> bool,
}

/// Everything a quest may look at to decide whether it's done.
pub struct Clues<'a> {
    pub ran: Option<&'a Ran>,
    pub files: &'a dyn Files,
    pub player: &'a Player,
}

impl Clues<'_> {
    /// The command that just ran worked and passes `test`.
    pub fn ran(&self, test: fn(&Ran) -> bool) -> bool {
        self.ran.is_some_and(|ran| ran.ok && test(ran))
    }

    pub fn is_folder(&self, path: &str) -> bool {
        self.kind(path) == Some(Kind::Folder)
    }

    pub fn is_file(&self, path: &str) -> bool {
        self.kind(path) == Some(Kind::File)
    }

    pub fn is_missing(&self, path: &str) -> bool {
        self.kind(path).is_none()
    }

    /// How many lines with words in them a file has.
    pub fn lines_in(&self, path: &str) -> usize {
        let Ok(path) = HomePath::home().resolve(path) else {
            return 0;
        };
        self.files.read(&path).map_or(0, |text| {
            text.lines().filter(|line| !line.trim().is_empty()).count()
        })
    }

    pub fn stars(&self, lesson_id: &str) -> u8 {
        self.player
            .lessons
            .get(lesson_id)
            .map_or(0, |record| record.best_stars)
    }

    pub fn rain_best(&self) -> u32 {
        self.player.rain_best
    }

    fn kind(&self, path: &str) -> Option<Kind> {
        self.files.kind(&HomePath::home().resolve(path).ok()?)
    }
}

/// The command read a file with this name, wherever it is.
pub fn reads(ran: &Ran, file: &str) -> bool {
    ran.command == "cat"
        && ran
            .args
            .iter()
            .any(|arg| arg.rsplit('/').next() == Some(file))
}

/// The command was given a path that goes through a folder, like `garden/pond`.
pub fn used_a_path(ran: &Ran) -> bool {
    ran.args
        .iter()
        .any(|arg| arg.trim_end_matches('/').contains('/'))
}

/// The command was about this folder: run inside it, or given it by name.
pub fn about_folder(ran: &Ran, folder: &str) -> bool {
    ran.cwd.name() == Some(folder)
        || ran
            .args
            .iter()
            .any(|arg| arg.trim_end_matches('/').rsplit('/').next() == Some(folder))
}

pub fn current(finished: &BTreeSet<String>) -> Option<&'static Quest> {
    QUESTS.iter().find(|quest| !finished.contains(quest.id))
}

/// The chapter the child is in; everyone who has finished it all stays in the last one.
pub fn current_chapter(finished: &BTreeSet<String>) -> usize {
    current(finished).map_or(CHAPTERS.len() - 1, |quest| quest.chapter)
}

/// Quests that the latest happenings just finished.
pub fn newly_done(clues: &Clues) -> Vec<&'static Quest> {
    let reached = current_chapter(&clues.player.quests);
    QUESTS
        .iter()
        .filter(|quest| quest.chapter <= reached && !clues.player.has_finished_quest(quest.id))
        .filter(|quest| (quest.done_when)(clues))
        .collect()
}

/// (finished, total) quests in a chapter.
pub fn chapter_progress(chapter: usize, finished: &BTreeSet<String>) -> (usize, usize) {
    let quests = QUESTS.iter().filter(|quest| quest.chapter == chapter);
    let total = quests.clone().count();
    (
        quests.filter(|quest| finished.contains(quest.id)).count(),
        total,
    )
}

/// Puts the current chapter's props into the world where there's room.
pub fn plant_props(files: &mut dyn Files, finished: &BTreeSet<String>) {
    let Some(chapter) = CHAPTERS.get(current_chapter(finished)) else {
        return;
    };
    for prop in chapter.props {
        if finished.contains(prop.until) {
            continue;
        }
        let Ok(path) = HomePath::home().resolve(prop.path) else {
            continue;
        };
        let parent = path.parent().unwrap_or_default();
        if files.kind(&path).is_some() || files.kind(&parent) != Some(Kind::Folder) {
            continue;
        }
        // Planting is a kindness, not a promise: if it can't be done, the hint still helps.
        let _ = match prop.text {
            Some(text) => files.write(&path, text, false),
            None => files.make_folder(&path),
        };
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::shell::files::MemoryFiles;
    use crate::shell::world;
    use std::collections::HashSet;

    fn ran(command: &str, args: &[&str], cwd: &str) -> Ran {
        Ran {
            command: command.into(),
            args: args.iter().map(|arg| arg.to_string()).collect(),
            saved_to_file: false,
            ok: true,
            cwd: HomePath::home().resolve(cwd).unwrap(),
        }
    }

    fn quest(id: &str) -> &'static Quest {
        QUESTS.iter().find(|quest| quest.id == id).unwrap()
    }

    fn player_through(chapter: usize) -> Player {
        let mut player = Player::new("Mia");
        for quest in QUESTS.iter().filter(|quest| quest.chapter < chapter) {
            player.finish_quest(quest.id);
        }
        player
    }

    #[test]
    fn ids_are_unique_and_every_quest_has_a_real_chapter_in_order() {
        let ids: HashSet<_> = QUESTS.iter().map(|quest| quest.id).collect();
        assert_eq!(ids.len(), QUESTS.len());
        assert!(QUESTS.iter().all(|quest| quest.chapter < CHAPTERS.len()));
        assert!(
            QUESTS
                .windows(2)
                .all(|pair| pair[0].chapter <= pair[1].chapter)
        );
        assert!(
            QUESTS
                .iter()
                .all(|quest| !quest.hint.is_empty() && !quest.answer.is_empty())
        );
    }

    #[test]
    fn props_only_wait_for_quests_in_their_own_chapter() {
        for (index, chapter) in CHAPTERS.iter().enumerate() {
            for prop in chapter.props {
                assert_eq!(
                    quest(prop.until).chapter,
                    index,
                    "{} waits for {}",
                    prop.path,
                    prop.until
                );
            }
        }
    }

    #[test]
    fn quests_from_later_chapters_wait_their_turn() {
        let files = MemoryFiles::default();
        let player = Player::new("Mia");
        let clues = Clues {
            ran: Some(&ran("mkdir", &["castle"], "~")),
            files: &files,
            player: &player,
        };
        let done: Vec<_> = newly_done(&clues)
            .into_iter()
            .map(|quest| quest.id)
            .collect();
        assert_eq!(done, ["folder"]);
    }

    #[test]
    fn a_failed_command_finishes_nothing() {
        let files = MemoryFiles::default();
        let player = Player::new("Mia");
        let mut failed = ran("ls", &[], "~");
        failed.ok = false;
        assert!(
            newly_done(&Clues {
                ran: Some(&failed),
                files: &files,
                player: &player
            })
            .is_empty()
        );
    }

    /// Plays every quest's `answer`, in order, through the real shell, to prove each one can be finished.
    #[test]
    fn every_answer_finishes_its_quest() {
        use crate::shell::commands::{Context, run};
        let mut files = MemoryFiles::default();
        world::plant(&mut files).unwrap();
        let mut player = Player::new("Mia");
        let mut cwd = HomePath::home();
        for quest in QUESTS {
            plant_props(&mut files, &player.quests);
            if quest.chapter == CHAPTERS.len() - 1 {
                break;
            }
            for step in quest.answer.split(" then ") {
                let context = Context {
                    player: "Mia",
                    power_off: false,
                    history: &[],
                };
                let (reply, ran) = run(step, &mut cwd, &mut files, &context);
                assert!(
                    reply.ok,
                    "{}: `{step}` failed: {:?}",
                    quest.id, reply.output
                );
                let clues = Clues {
                    ran: ran.as_ref(),
                    files: &files,
                    player: &player,
                };
                let done: Vec<&str> = newly_done(&clues)
                    .into_iter()
                    .map(|quest| quest.id)
                    .collect();
                for id in done {
                    player.finish_quest(id);
                }
            }
            assert!(
                player.has_finished_quest(quest.id),
                "`{}` didn't finish {}",
                quest.answer,
                quest.id
            );
        }
    }

    #[test]
    fn props_are_planted_once_and_never_replace_anything() {
        let mut files = MemoryFiles::default();
        world::plant(&mut files).unwrap();
        let mut player = player_through(1);
        let ball = HomePath::home().resolve("garden/ball.txt").unwrap();
        files.write(&ball, "my own ball", false).unwrap();
        plant_props(&mut files, &player.quests);
        assert_eq!(files.read(&ball).unwrap(), "my own ball");
        let yarn = HomePath::home().resolve("treehouse/yarn.txt").unwrap();
        assert!(files.kind(&yarn).is_some());
        files.trash(&yarn).unwrap();
        player.finish_quest("toys-yarn");
        plant_props(&mut files, &player.quests);
        assert!(files.kind(&yarn).is_none());
    }

    #[test]
    fn typing_quests_look_at_stars_and_scores() {
        let files = MemoryFiles::default();
        let mut player = player_through(CHAPTERS.len() - 1);
        player.rain_best = 12;
        let done: Vec<_> = newly_done(&Clues {
            ran: None,
            files: &files,
            player: &player,
        })
        .into_iter()
        .map(|quest| quest.id)
        .collect();
        assert_eq!(done, ["champ-rain"]);
    }

    #[test]
    fn helpers_understand_paths_and_folders() {
        assert!(reads(
            &ran("cat", &["garden/pond/frog.txt"], "~"),
            "frog.txt"
        ));
        assert!(used_a_path(&ran("ls", &["garden/pond/"], "~")));
        assert!(!used_a_path(&ran("ls", &["garden/"], "~")));
        assert!(about_folder(&ran("ls", &[], "toybox"), "toybox"));
        assert!(about_folder(&ran("ls", &["~/toybox/"], "~"), "toybox"));
    }
}
