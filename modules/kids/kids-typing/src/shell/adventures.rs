//! The chapters and quests. Each `answer` is exactly what to type (steps joined by " then "),
//! and a test plays every answer through the real shell to prove it works.

use super::quests::{Chapter, Prop, Quest, about_folder, reads, used_a_path};

pub const CHAPTERS: &[Chapter] = &[
    Chapter {
        title: "Welcome home",
        intro: "Let's explore your new home!",
        props: &[],
    },
    Chapter {
        title: "Pip's lost toys",
        intro: "Oh no, I lost my toys! Can you help me find them?",
        props: &[
            Prop {
                path: "garden/ball.txt",
                text: Some("A bouncy red ball. Boing! Boing!\n"),
                until: "toys-ball",
            },
            Prop {
                path: "treehouse/yarn.txt",
                text: Some("A fluffy ball of yarn. Pip loves it!\n"),
                until: "toys-yarn",
            },
            Prop {
                path: "garden/pond/bell.txt",
                text: Some("A tiny golden bell. Jingle jingle!\n"),
                until: "toys-bell",
            },
        ],
    },
    Chapter {
        title: "Take care of Pip",
        intro: "I'm your pet too! Will you look after me?",
        props: &[],
    },
    Chapter {
        title: "Letters from Fred",
        intro: "Ribbit? Fred the frog sent you a letter!",
        props: &[Prop {
            path: "garden/pond/letter.txt",
            text: Some(
                "Dear friend,\n\nIt is quiet in my pond.\nWill you write me a letter?\n\
                 Put it in the pond and call it reply.txt.\n\nLove, Fred\n",
            ),
            until: "fred-letter",
        }],
    },
    Chapter {
        title: "Tidy up",
        intro: "Something smells funny... and a puppy moved in!",
        props: &[
            Prop {
                path: "garden/rotten-apple.txt",
                text: Some("Yuck! A rotten apple. It smells really bad!\n"),
                until: "tidy-apple",
            },
            Prop {
                path: "puppy",
                text: None,
                until: "tidy-name",
            },
            Prop {
                path: "puppy/rex.txt",
                text: Some(
                    "Woof! My name is Max.\nBut my name tag says rex. Can you fix it?\nmv can rename things!\n",
                ),
                until: "tidy-name",
            },
        ],
    },
    Chapter {
        title: "Shortcuts",
        intro: "Explorers know secret shortcuts. Let me show you!",
        props: &[],
    },
    Chapter {
        title: "Build a castle",
        intro: "Let's build a castle, with a tower and a dragon!",
        props: &[],
    },
    Chapter {
        title: "Typing champion",
        intro: "Time to become a typing champion!",
        props: &[],
    },
];

pub const QUESTS: &[Quest] = &[
    // Welcome home
    Quest {
        id: "look",
        chapter: 0,
        title: "Look around",
        hint: "Type ls and press Enter.",
        answer: "ls",
        done_when: |c| c.ran(|r| r.command == "ls"),
    },
    Quest {
        id: "hello",
        chapter: 0,
        title: "Read a note",
        hint: "cat shows what a file says.",
        answer: "cat hello.txt",
        done_when: |c| c.ran(|r| reads(r, "hello.txt")),
    },
    Quest {
        id: "garden",
        chapter: 0,
        title: "Visit the garden",
        hint: "cd goes into a folder.",
        answer: "cd garden",
        done_when: |c| c.ran(|r| r.command == "cd" && r.cwd.name() == Some("garden")),
    },
    Quest {
        id: "flower",
        chapter: 0,
        title: "Smell the flower",
        hint: "Look around the garden, then read about the flower.",
        answer: "cat flower.txt",
        done_when: |c| c.ran(|r| reads(r, "flower.txt")),
    },
    Quest {
        id: "where",
        chapter: 0,
        title: "Where am I?",
        hint: "pwd tells you where you are.",
        answer: "pwd",
        done_when: |c| c.ran(|r| r.command == "pwd"),
    },
    Quest {
        id: "frog",
        chapter: 0,
        title: "Find the frog",
        hint: "The frog lives in the pond. Use cd and ls!",
        answer: "cd pond then cat frog.txt",
        done_when: |c| c.ran(|r| reads(r, "frog.txt")),
    },
    Quest {
        id: "home",
        chapter: 0,
        title: "Go back home",
        hint: "cd .. goes up one folder. cd on its own goes all the way home.",
        answer: "cd",
        done_when: |c| c.ran(|r| r.command == "cd" && r.cwd.is_home()),
    },
    Quest {
        id: "treasure",
        chapter: 0,
        title: "Find the treasure",
        hint: "Something is hidden in the treehouse...",
        answer: "cat treehouse/box/treasure.txt",
        done_when: |c| c.ran(|r| reads(r, "treasure.txt")),
    },
    Quest {
        id: "tree",
        chapter: 0,
        title: "See everything",
        hint: "tree draws all your folders at once.",
        answer: "tree",
        done_when: |c| c.ran(|r| r.command == "tree"),
    },
    Quest {
        id: "folder",
        chapter: 0,
        title: "Make a folder",
        hint: "mkdir makes a new folder. Give it any name!",
        answer: "mkdir toys",
        done_when: |c| c.ran(|r| r.command == "mkdir"),
    },
    Quest {
        id: "note",
        chapter: 0,
        title: "Write a note",
        hint: "echo says words. Add > and a file name to save them.",
        answer: "echo I am cool > note.txt",
        done_when: |c| c.ran(|r| r.command == "echo" && r.saved_to_file),
    },
    Quest {
        id: "typing",
        chapter: 0,
        title: "Typing practice",
        hint: "Type type to start a typing lesson.",
        answer: "type",
        done_when: |c| c.ran(|r| r.command == "type"),
    },
    // Pip's lost toys
    Quest {
        id: "toys-box",
        chapter: 1,
        title: "Make a toy box",
        hint: "Make a folder called toybox in your home.",
        answer: "cd ~ then mkdir toybox",
        done_when: |c| c.is_folder("toybox"),
    },
    Quest {
        id: "toys-ball",
        chapter: 1,
        title: "Find the ball",
        hint: "The ball rolled into the garden. Move it into the toy box with mv!",
        answer: "mv garden/ball.txt toybox",
        done_when: |c| c.is_file("toybox/ball.txt"),
    },
    Quest {
        id: "toys-yarn",
        chapter: 1,
        title: "Find the yarn",
        hint: "The yarn is up in the treehouse. Bring it to the toy box!",
        answer: "mv treehouse/yarn.txt toybox",
        done_when: |c| c.is_file("toybox/yarn.txt"),
    },
    Quest {
        id: "toys-bell",
        chapter: 1,
        title: "Find the bell",
        hint: "Jingle jingle... it's coming from the pond!",
        answer: "mv garden/pond/bell.txt toybox",
        done_when: |c| c.is_file("toybox/bell.txt"),
    },
    Quest {
        id: "toys-count",
        chapter: 1,
        title: "Count the toys",
        hint: "Look inside the toy box. Are they all there?",
        answer: "ls toybox",
        done_when: |c| c.ran(|r| r.command == "ls" && about_folder(r, "toybox")),
    },
    // Take care of Pip
    Quest {
        id: "care-check",
        chapter: 2,
        title: "How is Pip?",
        hint: "Type pip to see how I'm feeling.",
        answer: "pip",
        done_when: |c| c.ran(|r| r.command == "pip"),
    },
    Quest {
        id: "care-feed",
        chapter: 2,
        title: "Feed Pip",
        hint: "feed and a food: fish, milk, cake or carrot.",
        answer: "feed fish",
        done_when: |c| c.ran(|r| r.command == "feed"),
    },
    Quest {
        id: "care-pet",
        chapter: 2,
        title: "Pet Pip",
        hint: "Give me a cuddle. Purrr...",
        answer: "pet",
        done_when: |c| c.ran(|r| r.command == "pet" || r.command == "pat" || r.command == "cuddle"),
    },
    Quest {
        id: "care-play",
        chapter: 2,
        title: "Play with a toy",
        hint: "play and the name of a toy from the toy box.",
        answer: "play ball",
        done_when: |c| c.ran(|r| r.command == "play" && !r.args.is_empty()),
    },
    Quest {
        id: "care-bath",
        chapter: 2,
        title: "Bath time",
        hint: "Playing makes me messy. Give me a bath!",
        answer: "bath",
        done_when: |c| c.ran(|r| r.command == "bath" || r.command == "wash"),
    },
    Quest {
        id: "care-nap",
        chapter: 2,
        title: "Nap time",
        hint: "All that play made me sleepy...",
        answer: "nap",
        done_when: |c| c.ran(|r| r.command == "nap" || r.command == "sleep"),
    },
    // Letters from Fred
    Quest {
        id: "fred-letter",
        chapter: 3,
        title: "Fred's letter",
        hint: "Fred left a letter in the pond. Read it!",
        answer: "cat garden/pond/letter.txt",
        done_when: |c| c.ran(|r| reads(r, "letter.txt")),
    },
    Quest {
        id: "fred-reply",
        chapter: 3,
        title: "Write back",
        hint: "Use echo and > to save a letter called reply.txt in the pond.",
        answer: "echo Hi Fred > garden/pond/reply.txt",
        done_when: |c| c.lines_in("garden/pond/reply.txt") >= 1,
    },
    Quest {
        id: "fred-more",
        chapter: 3,
        title: "Write some more",
        hint: "> starts a file fresh, but >> adds a new line to the end.",
        answer: "echo You are my friend >> garden/pond/reply.txt",
        done_when: |c| c.lines_in("garden/pond/reply.txt") >= 2,
    },
    Quest {
        id: "fred-read",
        chapter: 3,
        title: "Read your letter",
        hint: "Check your letter before Fred reads it!",
        answer: "cat garden/pond/reply.txt",
        done_when: |c| c.ran(|r| reads(r, "reply.txt")),
    },
    // Tidy up
    Quest {
        id: "tidy-apple",
        chapter: 4,
        title: "Throw out the apple",
        hint: "Something smells bad in the garden. rm puts it in the trash.",
        answer: "rm garden/rotten-apple.txt",
        done_when: |c| c.ran(|r| r.command == "rm") && c.is_missing("garden/rotten-apple.txt"),
    },
    Quest {
        id: "tidy-puppy",
        chapter: 4,
        title: "Meet the puppy",
        hint: "A puppy moved into your home. Say hello!",
        answer: "cat puppy/rex.txt",
        done_when: |c| c.ran(|r| reads(r, "rex.txt") || reads(r, "max.txt")),
    },
    Quest {
        id: "tidy-name",
        chapter: 4,
        title: "Fix the name tag",
        hint: "mv can rename things: mv old-name new-name.",
        answer: "mv puppy/rex.txt puppy/max.txt",
        done_when: |c| c.is_file("puppy/max.txt") && c.is_missing("puppy/rex.txt"),
    },
    Quest {
        id: "tidy-clear",
        chapter: 4,
        title: "Clean the screen",
        hint: "A tidy home needs a tidy screen too.",
        answer: "clear",
        done_when: |c| c.ran(|r| r.command == "clear"),
    },
    // Shortcuts
    Quest {
        id: "short-deep",
        chapter: 5,
        title: "Jump in deep",
        hint: "Go into the box in the treehouse in one step, with a /.",
        answer: "cd treehouse/box",
        done_when: |c| c.ran(|r| r.command == "cd" && used_a_path(r) && r.cwd.parts().len() >= 2),
    },
    Quest {
        id: "short-up2",
        chapter: 5,
        title: "Two steps up",
        hint: ".. is the folder above. ../.. is two folders up!",
        answer: "cd ../..",
        done_when: |c| {
            c.ran(|r| {
                r.command == "cd"
                    && r.args
                        .first()
                        .is_some_and(|arg| arg.matches("..").count() >= 2)
            })
        },
    },
    Quest {
        id: "short-peek",
        chapter: 5,
        title: "Peek from far away",
        hint: "ls can look inside a folder without going in.",
        answer: "ls garden/pond",
        done_when: |c| c.ran(|r| r.command == "ls" && used_a_path(r)),
    },
    Quest {
        id: "short-far",
        chapter: 5,
        title: "Read from far away",
        hint: "cat can read a file in another folder, too.",
        answer: "cat garden/pond/frog.txt",
        done_when: |c| c.ran(|r| r.command == "cat" && used_a_path(r)),
    },
    Quest {
        id: "short-home",
        chapter: 5,
        title: "Fly home",
        hint: "~ means your home. Go somewhere, then use cd ~ to fly back!",
        answer: "cd garden/pond then cd ~",
        done_when: |c| {
            c.ran(|r| {
                r.command == "cd"
                    && r.cwd.is_home()
                    && r.args.first().is_some_and(|arg| arg.starts_with('~'))
            })
        },
    },
    Quest {
        id: "short-history",
        chapter: 5,
        title: "Remember everything",
        hint: "history shows what you typed. Press Up to type it again!",
        answer: "history",
        done_when: |c| c.ran(|r| r.command == "history"),
    },
    Quest {
        id: "short-who",
        chapter: 5,
        title: "Who am I?",
        hint: "Ask the computer who you are.",
        answer: "whoami",
        done_when: |c| c.ran(|r| r.command == "whoami"),
    },
    // Build a castle
    Quest {
        id: "castle",
        chapter: 6,
        title: "Build a castle",
        hint: "Make a folder called castle in your home.",
        answer: "mkdir castle",
        done_when: |c| c.is_folder("castle"),
    },
    Quest {
        id: "castle-tower",
        chapter: 6,
        title: "Add a tower",
        hint: "Make a folder called tower inside the castle.",
        answer: "mkdir castle/tower",
        done_when: |c| c.is_folder("castle/tower"),
    },
    Quest {
        id: "castle-dragon",
        chapter: 6,
        title: "A dragon moves in",
        hint: "touch makes an empty file. Make dragon.txt in the tower.",
        answer: "touch castle/tower/dragon.txt",
        done_when: |c| c.is_file("castle/tower/dragon.txt"),
    },
    Quest {
        id: "castle-story",
        chapter: 6,
        title: "The dragon's story",
        hint: "Write three lines about the dragon with echo and >>.",
        answer: "echo The dragon is green >> castle/tower/dragon.txt then \
                 echo It loves cake >> castle/tower/dragon.txt then \
                 echo It is my friend >> castle/tower/dragon.txt",
        done_when: |c| c.lines_in("castle/tower/dragon.txt") >= 3,
    },
    Quest {
        id: "castle-tree",
        chapter: 6,
        title: "Admire your castle",
        hint: "tree can draw just one folder too.",
        answer: "tree castle",
        done_when: |c| c.ran(|r| r.command == "tree" && about_folder(r, "castle")),
    },
    // Typing champion
    Quest {
        id: "champ-abc",
        chapter: 7,
        title: "Letter explorer",
        hint: "abc shows every key big. Try a few!",
        answer: "abc",
        done_when: |c| c.ran(|r| r.command == "abc"),
    },
    Quest {
        id: "champ-rain",
        chapter: 7,
        title: "Catch 10 raindrops",
        hint: "Play letter rain and catch 10 letters.",
        answer: "rain",
        done_when: |c| c.rain_best() >= 10,
    },
    Quest {
        id: "champ-home",
        chapter: 7,
        title: "Home row hero",
        hint: "Get two stars on the Home row words lesson.",
        answer: "type 6",
        done_when: |c| c.stars("home-words") >= 2,
    },
    Quest {
        id: "champ-top",
        chapter: 7,
        title: "Top row star",
        hint: "Get two stars on the Top row words lesson.",
        answer: "type 12",
        done_when: |c| c.stars("top-words") >= 2,
    },
    Quest {
        id: "champ-storm",
        chapter: 7,
        title: "Catch 25 raindrops",
        hint: "A real letter storm! Catch 25 in one game.",
        answer: "rain",
        done_when: |c| c.rain_best() >= 25,
    },
    Quest {
        id: "champ-all",
        chapter: 7,
        title: "Every letter",
        hint: "Get two stars on the All the letters lesson.",
        answer: "type 17",
        done_when: |c| c.stars("all-words") >= 2,
    },
];
