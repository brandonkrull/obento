#!/usr/bin/env bash
# Move a person's saved passwords from Google Password Manager, Apple Passwords or a browser into their
# Bitwarden vault on the home server, then destroy the plain-text export files. Runs on the family's Mac
# (docs/HOUSEHOLD-TOOLS.md "Passwords"). Needs the Bitwarden CLI (brew install bitwarden-cli) and python3.
#
#   password-import.sh ramdisk          a disk in memory to save the exports on; nothing reaches the SSD
#   password-import.sh import FILE...   import each export, check the count, then destroy the file
#   password-import.sh remove FILE...   overwrite and delete export files (for ones the import kept)
#   password-import.sh leftovers        look for password exports in Downloads, Desktop, Documents and the Trash
#   password-import.sh eject            eject the memory disk; what was on it is gone
#
# import options: --format chromecsv|safaricsv|firefoxcsv|edgecsv (normally recognised from the file),
# --keep (import and check, but don't delete the file). It never prints a password.
set -euo pipefail

RAMDISK_NAME="PasswordExport"
RAMDISK="/Volumes/$RAMDISK_NAME"

die() { echo "password-import: $*" >&2; exit 1; }
say() { printf '%s\n' "$*"; }

usage() { sed -n '2,15p' "$0" | sed 's/^# \{0,1\}//'; }

# ---------- removing files ----------

# wipe <file>: overwrite the file's contents with random data, flush, then delete it. On an SSD with APFS this
# isn't a guarantee (the drive and the file system may keep the old blocks), which is why the exports should
# be saved on the memory disk in the first place.
wipe() {
  local f="$1" size
  [[ -f "$f" ]] || { say "  (already gone: $f)"; return 0; }
  size="$(stat -f %z "$f" 2>/dev/null || stat -c %s "$f")"
  if (( size > 0 )); then
    dd if=/dev/urandom of="$f" bs=1024 count=$(( (size + 1023) / 1024 )) conv=notrunc 2>/dev/null
  fi
  sync
  rm -f "$f"
  say "  Destroyed $f"
}

# ---------- reading an export (headers and row counts only, never values) ----------

# describe <file>: prints "<bw format> <rows>" for a recognised export, or fails.
describe() {
  python3 -I - "$1" <<'PY'
import csv, sys
with open(sys.argv[1], newline="", encoding="utf-8-sig") as f:
    reader = csv.reader(f)
    header = {h.strip().lower() for h in next(reader, [])}
    rows = sum(1 for r in reader if any(cell.strip() for cell in r))
if {"url", "username", "password", "httprealm"} <= header:
    fmt = "firefoxcsv"
elif {"title", "url", "username", "password"} <= header:
    fmt = "safaricsv"
elif {"name", "url", "username", "password"} <= header:
    fmt = "chromecsv"
else:
    sys.exit(3)
print(fmt, rows)
PY
}

# looks_like_export <file>: true if the first line is a known password-export header.
looks_like_export() {
  local first
  first="$(head -n 1 "$1" 2>/dev/null | tr '[:upper:]' '[:lower:]' | tr -d '"\r' | sed 's/^\xef\xbb\xbf//')"
  [[ "$first" == name,url,username,password* || "$first" == title,url,username,password* \
     || "$first" == url,username,password,httprealm* ]]
}

# ---------- the vault ----------

unlocked_here=0
open_vault() {
  command -v bw >/dev/null || die "The Bitwarden CLI isn't installed: brew install bitwarden-cli"
  command -v python3 >/dev/null || die "python3 is missing: xcode-select --install"
  local status
  status="$(bw status | python3 -I -c 'import json,sys; print(json.load(sys.stdin).get("status", ""))')"
  case "$status" in
    unlocked) ;;
    locked)
      say "Unlock the vault of the person whose passwords these are (their master password; it isn't shown)."
      BW_SESSION="$(bw unlock --raw)" || die "The vault didn't unlock."
      export BW_SESSION
      unlocked_here=1
      trap 'bw lock >/dev/null 2>&1 || true' EXIT
      ;;
    *)
      die "Sign in first, as the person whose passwords these are:
  bw config server https://passwords.<your domain>   (or https://<server>.<tailnet>.ts.net:8443)
  bw login"
      ;;
  esac
  bw sync >/dev/null
}

count_items() {
  bw list items | python3 -I -c 'import json,sys; print(len(json.load(sys.stdin)))'
}

# ---------- after the import ----------

remind() {
  say ""
  say "Now turn off saving in the old place, so there is one vault, not two:"
  case "$1" in
    chromecsv|edgecsv)
      say "  - Google Password Manager: passwords.google.com → Settings → turn off \"Offer to save passwords\"."
      say "  - Chrome (and Edge) on every computer: Settings → Autofill and passwords → turn off offering to save."
      say "  - iPhone and iPad: Settings → General → AutoFill & Passwords → turn off Chrome, turn on Bitwarden." ;;
    safaricsv)
      say "  - iPhone and iPad: Settings → General → AutoFill & Passwords → turn on Bitwarden, turn off Passwords."
      say "  - Mac: System Settings → General → AutoFill & Passwords → the same; Safari → Settings → AutoFill →"
      say "    turn off \"User names and passwords\"." ;;
    firefoxcsv)
      say "  - Firefox: Settings → Privacy & Security → Passwords → turn off \"Ask to save passwords\"." ;;
  esac
  say "  - Passkeys can't be moved yet: leave them where they are."
  say "  - Delete the passwords in the old place only once the person has used Bitwarden for a while."
}

# ---------- commands ----------

cmd_ramdisk() {
  [[ "$(uname)" == Darwin ]] || die "The memory disk is for macOS. On Linux, save the exports in /dev/shm."
  if [[ -d "$RAMDISK" ]]; then
    say "The memory disk is already there: $RAMDISK"
    return 0
  fi
  local mb="${1:-64}" dev
  # diskutil image is the newer way (macOS 26); older macOS has only hdiutil.
  dev="$(diskutil image attach --noMount "ram://$(( mb * 2048 ))" 2>/dev/null \
         || hdiutil attach -nomount "ram://$(( mb * 2048 ))")"
  dev="$(awk '/^\/dev\/disk/ {print $1; exit}' <<<"$dev")"
  [[ "$dev" == /dev/disk* ]] || die "Couldn't make a memory disk."
  diskutil erasevolume HFS+ "$RAMDISK_NAME" "$dev" >/dev/null
  say "Made a ${mb} MB disk in memory: $RAMDISK"
  say "Save every password export there (choose it in the Save dialog, not Downloads), then run:"
  say "  $0 import $RAMDISK/<file>.csv"
  say "When you're done: $0 eject"
}

cmd_eject() {
  [[ -d "$RAMDISK" ]] || { say "No memory disk to eject."; return 0; }
  diskutil eject "$RAMDISK" >/dev/null
  say "Ejected $RAMDISK; what was on it is gone."
}

cmd_remove() {
  (( $# )) || die "Which files? $0 remove FILE..."
  local f
  for f in "$@"; do wipe "$f"; done
}

cmd_leftovers() {
  local dir f found=() blocked=()
  for dir in "$HOME/Downloads" "$HOME/Desktop" "$HOME/Documents" "$HOME/.Trash"; do
    [[ -d "$dir" ]] || continue
    if ! ls "$dir" >/dev/null 2>&1; then
      blocked+=("$dir")
      continue
    fi
    while IFS= read -r -d '' f; do
      looks_like_export "$f" && found+=("$f")
    done < <(find "$dir" -maxdepth 2 -type f -iname '*.csv' -size -50M -print0 2>/dev/null)
  done
  for dir in "${blocked[@]+"${blocked[@]}"}"; do
    say "Couldn't look in $dir (macOS asks for permission): check it yourself."
  done
  if (( ${#found[@]} == 0 )); then
    say "No password exports found in Downloads, Desktop, Documents or the Trash."
    return 0
  fi
  say "These look like password exports:"
  printf '  %s\n' "${found[@]}"
  local answer=""
  if { exec 3</dev/tty; } 2>/dev/null; then
    read -r -u 3 -p "Destroy them? [y/N] " answer || true
    exec 3<&-
  fi
  if [[ "$answer" == [yY]* ]]; then
    for f in "${found[@]}"; do wipe "$f"; done
  else
    say "Left them. Remove them with: $0 remove <file>"
  fi
}

cmd_import() {
  local format="" keep=0 files=()
  while (( $# )); do
    case "$1" in
      --format) format="${2:-}"; shift 2 ;;
      --keep) keep=1; shift ;;
      -h|--help) usage; return 0 ;;
      -*) die "Unknown option $1" ;;
      *) files+=("$1"); shift ;;
    esac
  done
  (( ${#files[@]} )) || die "Which export file? $0 import FILE..."
  local f
  for f in "${files[@]}"; do
    [[ -f "$f" ]] || die "No such file: $f"
    [[ "$f" == "$RAMDISK"/* ]] || say "Note: $f isn't on the memory disk; it will be overwritten and deleted, but on an SSD that's not a guarantee."
  done

  open_vault
  local fmt rows info before after reminders=() problems=0
  for f in "${files[@]}"; do
    if ! info="$(describe "$f")"; then
      say "Skipped $f: not a Google, Chrome, Apple or Firefox password export (or not readable)."
      problems=1
      continue
    fi
    fmt="${format:-${info% *}}"
    rows="${info#* }"
    say "Importing $f ($rows entries, $fmt)."
    before="$(count_items)"
    if ! bw import "$fmt" "$f" >/dev/null; then
      say "  The import failed; the file is kept. Check the format (bw import --formats)."
      problems=1
      continue
    fi
    bw sync >/dev/null
    after="$(count_items)"
    if (( after - before != rows )); then
      say "  The vault gained $(( after - before )) items, but the file has $rows. The file is kept: compare in"
      say "  Bitwarden, then remove it with: $0 remove \"$f\""
      problems=1
      continue
    fi
    say "  All $rows are in the vault."
    if (( keep )); then
      say "  Kept the file (--keep). Remove it with: $0 remove \"$f\""
    else
      wipe "$f"
    fi
    reminders+=("$fmt")
  done

  say ""
  cmd_leftovers
  local seen=" " r
  for r in "${reminders[@]+"${reminders[@]}"}"; do
    [[ "$seen" == *" $r "* ]] && continue
    seen+="$r "
    remind "$r"
  done
  if [[ -d "$RAMDISK" ]]; then
    say ""
    say "When every export is done: $0 eject"
  fi
  (( unlocked_here )) && say "Locking the vault again."
  return "$problems"
}

main() {
  local cmd="${1:-}"
  (( $# )) && shift
  case "$cmd" in
    ramdisk) cmd_ramdisk "$@" ;;
    import) cmd_import "$@" ;;
    remove) cmd_remove "$@" ;;
    leftovers) cmd_leftovers ;;
    eject) cmd_eject ;;
    -h|--help|help|"") usage ;;
    *) die "Unknown command '$cmd' (see $0 --help)" ;;
  esac
}

main "$@"
