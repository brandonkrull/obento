# Household tools

Tools for the people who install and look after obento for a family. They turn what we learn on the discovery
call into the box's settings, print the household record, make a device setup page for each person, and move
passwords into Bitwarden without leaving plain-text files behind. They live in [`household/`](../household/)
and run on the operator's computer (or, for passwords, the family's Mac), never as part of the server's
`obento` command.

| Tool | What it makes | Where it runs |
|---|---|---|
| `household/household init` | An intake file started from a server's existing `.env` | Operator's computer |
| `household/household env` | The box's `.env`: settings from the intake, secrets generated or from our vault | Operator's computer |
| `household/household check` | What differs between a box's `.env` and its intake (setting names only) | Operator's computer |
| `household/household record` | The printed household record: emergency sheet, sealed backup key, promises, how to reach us | Operator's computer, printed at install |
| `household/household devices` | A setup page per person: each app's App Store link and server address as QR codes | Operator's computer, printed or opened on a laptop |
| `household/password-import.sh` | Passwords imported into a person's vault, export files destroyed | The family's Mac |

## What you need

- **Python 3.11 or newer** for `household/household` (it reads the intake as TOML). Ubuntu 24.04 has it; on a
  Mac, `brew install python`. The wrapper finds it and runs the script isolated (`python3 -I`).
- **qrencode** for the QR codes: `brew install qrencode` or `sudo apt install qrencode`. The codes are made on
  your computer: an online QR service would see every household's addresses. Without it, pass `--no-qr`.
- **The Bitwarden CLI** (`brew install bitwarden-cli`) for `env` with our vault, and for the password import.
- `password-import.sh` also needs `python3` (any version; it comes with the Command Line Tools that Homebrew
  installs) to read the export's header and count its rows.

## The intake

[`household/intake.example.toml`](../household/intake.example.toml) is the form, filled in with a made-up
family. Copy it **outside this repository** (for example `~/obento-households/<household>/intake.toml`) and
fill it in during the discovery call: the household, who to call, the network and domain, the Backblaze bucket,
the modules, and one `[[people]]` table per person (role, sign-in names, devices, photo library size). The
tools refuse to write anything household-specific into a git work tree, and warn if the intake sits in one.

No passwords go in the intake. `[secrets]` says only where each secret comes from:

| Source | Meaning |
|---|---|
| `"generate"` | Made up on the spot and stored in our vault as `<vault_prefix> <SETTING>`; reused from there on later runs |
| `"vault:<item name>"` | The password of that item in our vault |
| `{ vault = "<item name>", field = "username" }` | Another field of the item: `username`, `password`, `notes` or a custom field's name |
| `"empty"` | Left blank, to fill in later (for example `IMMICH_API_KEY`) |

`NTFY_TOPIC`, `IMMICH_DB_PASSWORD`, `OPENCLOUD_ADMIN_PASSWORD` and `RESTIC_PASSWORD` are generated unless the
intake says otherwise. Generated values leave out look-alike characters (0 and O, 1, l and I), because the
backup password may one day be typed from paper. The Backblaze key and the deSEC token come from accounts the
family creates, so they're saved in our vault first and named in the intake.

## Writing the box's settings

Unlock our vault, then write the `.env` for the box:

```bash
export BW_SESSION="$(bw unlock --raw)"
household/household env --intake ~/obento-households/rivera/intake.toml --out ~/obento-households/rivera/.env
```

It starts from `.env.example`, so every setting is there with its comment; fills in what the intake decides
(`MODULES`, `APPS_DOMAIN`, `TZ`, `NTFY_URL`, `RESTIC_REPOSITORY` and anything under `[env]`); and adds the
secrets. The file gets mode 600, an existing file is only replaced with `--force`, and no value is ever shown:
the summary names the settings it generated or took from the vault. It stops, without writing, when:

- a setting in the intake isn't in `.env.example` (apart from `HOST_<NAME>`), or a secret is under `[env]`
- a module is unknown or lacks one it needs (`mail` and `downloads` need `domain`)
- a setting a module needs would be empty (the backup keys, `APPS_DOMAIN` and `DESEC_TOKEN` for `domain`, ...)
- an example value from `.env.example` (`change-me...`, `your-b2-...`) would reach the box

`--no-vault` works without Bitwarden: generated secrets then exist only in that file, so save them in the vault
before the file leaves your computer. Copy the file to the box as `~/obento/.env`
(`scp .env <server>:obento/.env`, then `chmod 600` there) before `sudo ./install.sh`
([RUNBOOK step 2](RUNBOOK.md#2-bootstrap)).

### Checking a box against its intake

```bash
ssh <server> cat obento/.env | household/household check --intake intake.toml --env -
```

The `.env` travels over SSH into memory and is never saved on your computer. `check` lists settings missing
from the `.env` (new ones in `.env.example` included), unknown settings, a different set of modules, intake
settings whose value differs, settings the modules need that are empty, and example values still in place.
It shows setting names and module names only, never values, and exits 1 when anything differs.

### A server set up before these tools

Start its intake from its own `.env`, then fill in the people, the household and who to call:

```bash
ssh <server> cat obento/.env | household/household init --env - --out ~/obento-households/<server>/intake.toml
```

`init` copies the domain, time zone, ntfy server, backup bucket, modules, storage paths and address names. It
copies no secrets and no email address; everything else is the example family's, to replace. Its `[secrets]`
is empty: the server's secrets stay where they are, and `check`, `record` and `devices` read them from the
`.env` when needed.

## The household record

The record is left at install and kept like a passport: the emergency sheet
([HANDOVER part 5](HANDOVER.md#5-the-emergency-sheet)) filled in, the sealed backup key, the Obento Promises
card, and how to reach us. Its values belong on paper only.

```bash
ssh <server> cat obento/.env | household/household record --intake intake.toml --env -
```

It writes the page to a private temporary folder, opens it in the browser, and waits. Print it (two copies:
one at home, one somewhere else), close the tab, and press Return: the file is overwritten and deleted.
`--out -` writes it to stdout instead, and `--out <file>` saves it, but never inside a git work tree.

**The sealed backup key.** By default the key ID, application key and backup password are blank on that page,
to be written in by hand from Bitwarden. With `--with-backup-key` they're printed from the `.env`. Either way,
fold that page, seal it in an envelope and sign across the seal: with those values anyone can read the whole
backup. Print it on a printer you trust (a home or office printer on USB or the local network, not a shop or
a cloud print service), and don't save the page as a PDF.

## Device setup pages

```bash
household/household devices --intake intake.toml                                # everyone
ssh <server> cat obento/.env | household/household devices --intake intake.toml --env - --person alex
```

One page per person, in the order of [IOS-SETUP](IOS-SETUP.md) and [MAC-SETUP](MAC-SETUP.md): Tailscale first,
then photos, files, passwords, films and TV, the mail archive and, for adults, alerts. For an iPhone or iPad,
each app has two QR codes: the App Store page and the server address. A Mac gets the install command and the
address. Each app says what to sign in as (the person's email for Immich and Bitwarden, their username for
OpenCloud, Jellyfin and the mail archive). Pages carry no passwords; the ntfy topic is one, so the page points
to Bitwarden for it.

Addresses come from the `.env` when you pass it (so `HOST_<NAME>` renames apply), otherwise from the intake.
Without a domain they're the `<server>.<tailnet>.ts.net` addresses. Apps of modules that are off are left out;
children get Tailscale, photos and films unless their `apps` say otherwise. The page is handled like the
record (temporary file, deleted after printing), because it holds the household's addresses; it holds no
secrets, so the family may keep the printout.

## Passwords

At install, on the family's Mac, with the person whose passwords they are. Copy
[`household/password-import.sh`](../household/password-import.sh) onto the Mac (it needs nothing else from
this repository), install the Bitwarden CLI, and sign in as that person:

```bash
brew install bitwarden-cli
bw config server https://passwords.<domain>      # or https://<server>.<tailnet>.ts.net:8443
bw login
```

1. **Make a disk in memory for the exports:** `./password-import.sh ramdisk`. It appears as
   `/Volumes/PasswordExport`. What's saved there never reaches the Mac's SSD, and ejecting it destroys it.
2. **Export the passwords onto it.** In each place, choose `/Volumes/PasswordExport` in the Save dialog:
   - Google Password Manager: passwords.google.com → Settings → Export passwords
   - Apple Passwords (Mac): File → Export All Passwords (or Safari → File → Export → Passwords)
   - Chrome or Edge: Settings → Passwords → Export; Firefox: Passwords → ⋯ → Export passwords
3. **Import:** `./password-import.sh import /Volumes/PasswordExport/*.csv`. It recognises each file's format
   (`chromecsv`, `safaricsv` or `firefoxcsv` for `bw import`), unlocks the vault if needed (the master password
   isn't shown), imports, and compares the number of new vault items with the rows in the file. Only when they
   match is the file overwritten and deleted; otherwise it's kept and the script says so. Then it looks for
   other exports in Downloads, Desktop, Documents and the Trash and offers to destroy them, and says how to turn
   off saving in the old places so there is one vault, not two. Passkeys can't be moved yet: they stay where they
   are.
4. **Eject the disk:** `./password-import.sh eject`.

**What "destroyed" means.** On a Mac's SSD, overwriting a file doesn't guarantee its old contents are gone: APFS
writes changes to new blocks and the drive moves data around on its own. That's why the exports go on the
memory disk, which is never written to the SSD; overwriting is the fallback for copies that ended up elsewhere.
If an export was saved to Downloads, delete it there and empty the Trash (the `leftovers` command finds them).
FileVault, which encrypts the whole disk, is what keeps any remains unreadable, so check it's on (System Settings
→ Privacy & Security → FileVault).

## Privacy rules for these tools

- Household files (intake, `.env`, record) live outside every repository; the tools refuse otherwise.
- No secret or `.env` value is printed to the terminal. Secrets reach the vault through a pipe, not the
  command line, so they don't show in the process list.
- The record and device pages are made offline and deleted after printing.
