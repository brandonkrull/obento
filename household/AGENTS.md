# household/

Purpose: Tools for installing obento for a family: the intake form, the box's `.env` generated from it, the
printed household record, per-person device setup pages, and the password import on the family's Mac. How to
use them: [docs/HOUSEHOLD-TOOLS.md](../docs/HOUSEHOLD-TOOLS.md).

Owner: The obento repository; these run on the operator's computer or the family's Mac, never from
`install.sh` or the server's `obento` command.

Authority: Code and the made-up example only. A real household's intake, `.env`, record or device pages never
go in this repository, private or not: write these tools as if it were published. Household files live in the
operator's records, outside any git work tree, and the tools refuse to write them inside one.

Retention: Safe to change like any other code. Keep `intake.example.toml` fake (example.com, 555 numbers).

| File | What it is |
|---|---|
| `household` | Wrapper: finds Python 3.11+ and runs `household.py` with `-I` |
| `household.py` | `init`, `env`, `check`, `record`, `devices` |
| `record.py` | The household record: its values and their rules, the page fingerprints, printing from memory |
| `templates/record/` | `record.html` (one `$name` per value, no logic), `record.css`, the fonts and their licences |
| `tests/` | `python3 -I -m unittest discover -s household/tests`; `golden/` holds each record page as rendered |
| `intake.example.toml` | The intake form, filled in for a made-up family |
| `password-import.sh` | Standalone; copied onto the family's Mac for the password import |

Rules when changing them (on top of the repo's AGENTS.md):

- Never print a secret or a `.env` value; report setting names only. Pass secrets to `bw` on stdin, never argv.
- Files with household values: mode 600, never silently replaced, never inside a git work tree.
- QR codes are made locally (`qrencode`); never call a web service with a household's addresses.
- `PROMISES` in `household.py` is the brand brief's text verbatim; change both together.
- App Store links are checked against `https://itunes.apple.com/lookup?id=<id>` when changed.
- The record: values reach the page only through `record.cell()` (escaped) or a fragment built in
  `record.py`; templates use `$name` with `substitute()`, never `safe_substitute()`. Only page 5 may show a
  secret, and fingerprints never include one. Its design reference is the canvas "Obento household record";
  a template change that matters on paper bumps `TEMPLATE_VERSION`.
- Pages are handed to the browser from memory (`record.serve`); never write a household's page to a temp file.
- Test with fake data in a scratch folder and a stub `bw` on `PATH`; `shellcheck` the shell scripts.
