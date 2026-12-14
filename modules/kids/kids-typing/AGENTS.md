# kids-typing (Pip's shell)

Purpose: A tiny shell and typing tutor for children, used as their login shell on a Raspberry Pi text console.
Owner: The repository owner; part of obento as the `kids` module (`modules/kids`), which runs it in the browser. Not part of Harness.
Authority: `src/shell` holds the shell's commands, paths, quests and starter world; `src/domain` the typing lessons, scoring and progress; `src/ui` only draws; `setup/` configures a Pi.
Retention: Children's files and progress live outside the repository (see README); never delete, overwrite or rewrite them.

- Only built-in commands exist. Never start another program or a real shell; arguments other than `--help`/`--version` are refused on purpose.
- Every file operation goes through `shell::files::Files` and stays inside the home folder: no paths above `~`, no hidden files, no symbolic links, no overwriting on move, removals go to the trash.
- Draw only with the 16 basic colors (8 for backgrounds) and characters in Linux console fonts.
- Lesson and quest `id`s are stored in saved progress: add new ones, never rename existing ones.
- Quests live in `src/shell/adventures.rs`. Every quest's `answer` must work when typed; a test plays them all in order.
- Pip the pet is gentle by design: needs fade slowly, never to zero, and Pip never dies or gets sick.
- Check changes with `cargo fmt`, `cargo clippy --all-targets` and `cargo test`.
