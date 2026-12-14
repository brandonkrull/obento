# kids-typing: Pip's shell

A tiny shell for kids, with Pip the cat as a guide. Set it as a child's login shell
on a Raspberry Pi and the computer starts straight into it: a real prompt where they
learn to find their way around with `ls`, `cd` and `cat`, plus typing lessons and games.

```
┌ ~/garden ─────────────────────────┐┌ Pip ──────────────────┐
│mia@pi:~$ ls                       ││        /\_/\          │
│garden/  treehouse/  hello.txt     ││       ( ^.^ ) <3      │
│  * Quest done: Look around! *     ││        > ^ < ~        │
│mia@pi:~$ cd garden                ││ .--------------------.│
│mia@pi:~/garden$ _                 ││ | You're in garden   |│
└───────────────────────────────────┘└───────────────────────┘
```

In obento, the `kids` module runs it in a browser instead (`kids.<APPS_DOMAIN>/pip/`, RUNBOOK "Kids' page"); the Pi
setup below still works on its own.

## What's inside

- **A real little shell**: `ls`, `cd`, `pwd`, `cat`, `tree`, `echo` (with `>` and `>>` to save),
  `mkdir`, `touch`, `mv`, `rm`, `clear`, `history`, `whoami`, `help`, with Tab completion,
  Up/Down history and Ctrl+C to drop a line. Typos get a guess ("Did you mean ls?").
- **A starter world**: a new home gets a garden with a pond and a frog, and a treehouse
  with a box of treasure, each with little notes to `cat`.
- **Quests**: 48 small missions in 8 story chapters: *Welcome home*, *Pip's lost toys*
  (find toys and `mv` them into a toy box), *Take care of Pip*, *Letters from Fred*
  (write back with `echo >` and `>>`), *Tidy up* (`rm` and renaming with `mv`), *Shortcuts*
  (`cd ../..`, `cd ~`, paths), *Build a castle* and *Typing champion*. Chapters bring their
  own surprises into the world when they start. `quest` shows the current one, `quests`
  the adventure map, and `hint` says exactly what to type. Pip celebrates each one with sparkles.
- **Pip is a pet, too**: Pip's tummy, fun, energy and cleanliness slowly go down over real
  time. `feed fish` (or milk, cake, carrot), `pet`, `play` (or `play ball` with a toy from
  the toy box), `nap` and `bath` look after Pip, and `pip` shows how Pip is doing.
  Pip says when something's needed and refuses sensibly ("I'm too full!"), but never gets
  sick and never goes away; time away counts for at most half a day.
- **Pip**: blinks, wags, talks letter by letter, cheers, gets puzzled by mistakes, eats
  ("nom"), purrs with floating hearts, splashes in bubbles, naps with floating z's, looks a
  little sad when something's needed, and dozes off when nobody types. On narrow screens Pip talks from the bottom line instead.
- **Typing games** as commands: `type` (20 lessons from F and J up to sentences and numbers,
  with a big next letter, a colored keyboard and stars), `rain` (catch falling letters) and
  `abc` (press a key to see it big: "K is for kite").
- **Players**: each child picks their name; quests, stars and best scores are saved for each.

### What stays safe

- Only Pip's own commands exist. It never starts other programs, and refuses to run
  commands given to it (`ssh kid@pi ls`, scp).
- Files can only be read and changed inside the child's home: `cd /` and `..` above home
  are refused kindly, hidden files (like settings and saved progress) can't be reached,
  and symbolic links lead nowhere.
- `mv` never replaces an existing file, and `rm` moves things to a trash folder a grown-up
  can restore from (`~/.local/share/kids-typing/trash`).
- Everything is done with the keyboard; the mouse isn't used at all. Ctrl+Z does nothing. `exit` or Ctrl+D logs out; with automatic login Pip comes right back.

## Build

You need Rust (`curl https://sh.rustup.rs -sSf | sh`).

```sh
cargo build --release          # program is target/release/kids-typing
cargo test                     # checks lessons, scoring, saving and screens
```

For a Raspberry Pi, build here and copy the result over. For a 32-bit Raspberry Pi OS
(any Pi, including older Raspbian), this makes one self-contained program with no extra tools:

```sh
rustup target add arm-unknown-linux-musleabihf
cargo build --release --target arm-unknown-linux-musleabihf
# program: target/arm-unknown-linux-musleabihf/release/kids-typing
```

For 64-bit Raspberry Pi OS, use `aarch64-unknown-linux-musl` the same way (add a
`linker = "rust-lld"` entry for it in `.cargo/config.toml`).

To put it on a Pi's SD card from a Mac or PC: copy the program and `setup/install.sh`
into a new folder on the card's `boot` partition (the only part other computers can
write to), then on the Pi run the installer from `/boot/<folder>/` as shown below.

## Set up the Raspberry Pi

On Raspberry Pi OS (Lite is fine), copy the program and the `setup` folder over, then:

```sh
sudo ./setup/install.sh --power-off target/release/kids-typing
sudo reboot
```

This installs the program to `/usr/local/bin/kids-typing`, creates an account called
`kid` (choose another with `--user NAME`) with no password and no admin rights, makes
kids-typing its shell, and logs it in automatically on the first screen.
`--power-off` lets kids type `bye` to turn the computer off so the Pi shuts down safely
instead of having its power pulled. Leave out automatic login with `--no-autologin`.

The installer also keeps the screen clean for Pip's shell: it adds `quiet loglevel=3` to
the boot options (the original is kept as `cmdline.txt.before-kids-typing`), keeps kernel
messages off the console, and hides the login banner for the child. Use
`--keep-boot-messages` to skip this. Running the installer again is safe; it only adds
what's missing, so it's also the way to update to a new build.

**Bigger letters:** run `sudo dpkg-reconfigure console-setup`, choose *Terminus* and
*16x32*. On a 1080p screen that gives 120x33 characters, which Pip's shell fills nicely.
It works from 40x14 up; 72 columns or more shows Pip's corner, and 80x24 shows the keyboard picture in lessons.

### What a child can and can't do

- They only ever see Pip's shell. If it closes (`exit`), automatic login starts it again.
- Alt+F2 to Alt+F6 show login prompts for other accounts; without a password there's nothing to do there.
- The `kid` account has no password, so it can't be used over SSH, and
  `kids-typing` refuses to run commands or copy files even if it could be.
- Ctrl+Alt+Del restarts the Pi (systemd's default). To turn that off: `sudo systemctl mask ctrl-alt-del.target`.

Grown-ups manage the Pi from their own account, over SSH or on another console.

## Settings and saved progress

Settings are read from the first of these files that exists:

1. `~/.config/kids-typing/config.toml` (respects `XDG_CONFIG_HOME`)
2. `/etc/kids-typing/config.toml`

```toml
power_off = true   # `bye` turns the computer off (runs `systemctl poweroff`)
```

When kids-typing is the login shell, its files are the child's real home folder. When you
run it by hand (to try it), it uses a separate playground folder instead, so your own home
is never filled with gardens: `~/.local/share/kids-typing/playground`. The starter world is
planted once and never replaces anything that's already there.

Progress is saved in `~/.local/share/kids-typing/players.json` (respects `XDG_DATA_HOME`)
in a private folder. To rename or remove a player, edit that file while the game isn't running.
If the file is ever damaged, the game keeps it as `players.json.unreadable-<time>`
instead of overwriting it, and shows a note at the bottom of the screen.
`kids-typing --help` prints both locations.
