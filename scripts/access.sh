#!/usr/bin/env bash
# Usage: obento access list|show|open|close ...   What was opened for a migration, and closing it again.
#
# A migration opens things that must not stay open: a Samba share, a firewall port, OpenCloud app tokens, an
# Immich API key, a read-only Google Drive connection, the Takeout zips. Each is recorded here when it's opened,
# with the command that closes it or the step to do by hand, so nothing is forgotten. One file per entry in
# /var/lib/obento/temporary-access, written by root only and readable by everyone (never record secrets).
set -euo pipefail

LEDGER="${OBENTO_ACCESS_DIR:-/var/lib/obento/temporary-access}"
SELF="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/$(basename "${BASH_SOURCE[0]}")"

usage() {
  cat <<'EOF'
Usage: obento access <command>

Keeps a list of what was opened temporarily for a migration (a shared folder, a firewall port, app tokens,
API keys, the Takeout zips) and closes each one at the end.

Commands:
  list [--all] [--stale DAYS] [--tsv]
                        what is still open (--all: closed ones too; --stale: only what was opened more than
                        DAYS days ago; --tsv: id, opened date, days open, status, description, tab-separated)
  show <id>             everything recorded about one entry
  open <id> <description> [--close <command>] [--manual <instruction>] [--since YYYY-MM-DD]
                        record something just opened: the command (run as root) that closes it, and/or the
                        step to do by hand. Recording the same id again changes nothing.
  open samba [--since YYYY-MM-DD]
                        record the Samba share and its firewall port 445 (closed by removing Samba and every
                        firewall rule for port 445)
  open opencloud-app-tokens
                        record OPENCLOUD_APP_TOKENS=true (closed by hand: set it back to false)
  close <id> [--yes]    show what closing does, ask, then do it (or show the step to do by hand)

Ids are lowercase letters, digits, '.', '_' and '-'. Never put a password or token in a description.
open and close run as root (sudo is used when needed).
EOF
}

die() { printf 'obento access: %s\n' "$*" >&2; exit 1; }

valid_id() { [[ "$1" =~ ^[a-z0-9][a-z0-9._-]{0,62}$ ]] || die "'$1' isn't a valid id (lowercase letters, digits, . _ -)"; }

# Writes need root; re-run with sudo unless the ledger is writable already (tests use a temporary one).
need_write() {
  if [[ -d "$LEDGER" && -w "$LEDGER" ]] || [[ ! -e "$LEDGER" && -w "$(dirname "$LEDGER")" ]]; then
    install -d -m 755 "$LEDGER"
    return
  fi
  [[ $EUID -ne 0 ]] || { install -d -m 755 "$LEDGER"; return; }
  exec sudo "$SELF" "$@"
}

# get <file> <key>: one value from an entry (key=value lines; values never hold newlines).
get() { sed -n "s/^$2=//p" "$1" | head -1; }

day() { date -d "@$1" +%F 2>/dev/null || date -r "$1" +%F; }

# Built-in close actions, stored as '@name' so the steps stay current with the repo.
describe_builtin() {
  case "$1" in
    @samba) echo "remove Samba (apt-get purge samba samba-common, then autoremove) and delete every firewall (ufw) rule for port 445, found by matching the rule, not by its number. The files in the shared folder stay." ;;
    *)      echo "unknown built-in action $1" ;;
  esac
}

# Firewall rules that open port 445 (or ufw's Samba profile), as 'ufw show added' prints them.
samba_rules() {
  ufw show added 2>/dev/null | grep -E '^ufw ' | grep -E '(^|[ ,:])445([ ,:/]|$)|(^| )Samba( |$)' || true
}

close_samba() {
  local rule words
  echo "Stopping and removing Samba"
  apt-get -o DPkg::Lock::Timeout=300 purge -y samba samba-common
  apt-get -o DPkg::Lock::Timeout=300 autoremove -y
  while IFS= read -r rule; do
    [[ -n "$rule" ]] || continue
    rule="${rule#ufw }"
    rule="${rule%% comment *}"
    read -ra words <<<"$rule"
    echo "Firewall: ufw delete ${words[*]}"
    ufw delete "${words[@]}"
  done < <(samba_rules)
  if [[ -n "$(samba_rules)" ]]; then
    echo "Some firewall rules for port 445 are still there; see 'sudo ufw status numbered'." >&2
    return 1
  fi
  echo "Samba removed and port 445 closed."
}

run_close() {
  case "$1" in
    @samba) close_samba ;;
    @*)     die "unknown built-in action $1" ;;
    *)      bash -c "$1" ;;
  esac
}

write_entry() { # id what close manual opened
  local tmp
  tmp="$(mktemp "$LEDGER/.new.XXXXXX")"
  {
    printf 'what=%s\n' "$2"
    printf 'opened=%s\n' "$5"
    printf 'opened_by=%s\n' "${SUDO_USER:-$(id -un)}"
    printf 'close=%s\n' "$3"
    printf 'manual=%s\n' "$4"
    printf 'closed=\n'
    printf 'closed_by=\n'
  } > "$tmp"
  chmod 644 "$tmp"
  mv "$tmp" "$LEDGER/$1"
}

cmd_open() {
  local id="${1:-}" what="" close="" manual="" since="" opened
  [[ -n "$id" ]] || die "use: obento access open <id> <description> [--close <command>] [--manual <instruction>]"
  shift
  valid_id "$id"
  case "$id" in
    samba)
      what="Samba file sharing on this server and firewall port 445 (used to download Takeout zips from a browser)"
      close="@samba" ;;
    opencloud-app-tokens)
      what="OpenCloud app tokens are on (OPENCLOUD_APP_TOKENS=true), so tools can sign in without the browser"
      manual="Set OPENCLOUD_APP_TOKENS=false in ~/obento/.env, then run: obento update && obento up opencloud" ;;
  esac
  if [[ $# -gt 0 && "$1" != --* ]]; then what="$1"; shift; fi
  while (( $# )); do
    case "$1" in
      --close)  close="${2:?--close needs a command}"; shift 2 ;;
      --manual) manual="${2:?--manual needs an instruction}"; shift 2 ;;
      --since)  since="${2:?--since needs a date}"; shift 2 ;;
      *)        die "unknown option '$1'" ;;
    esac
  done
  [[ -n "$what" ]] || die "say what was opened: obento access open $id \"<description>\" ..."
  [[ -n "$close$manual" ]] || die "give --close <command> or --manual <instruction>, so it can be closed later"
  [[ "$what$close$manual" != *$'\n'* ]] || die "descriptions and commands must be one line"
  if [[ -n "$since" ]]; then
    opened="$(date -d "$since" +%s 2>/dev/null || date -j -f %F "$since" +%s 2>/dev/null)" || die "--since: '$since' isn't a date (YYYY-MM-DD)"
  else
    opened="$(date +%s)"
  fi
  if [[ -f "$LEDGER/$id" && -z "$(get "$LEDGER/$id" closed)" ]]; then
    echo "Already recorded as open: $id (opened $(day "$(get "$LEDGER/$id" opened)"))."
    return
  fi
  write_entry "$id" "$what" "$close" "$manual" "$opened"
  echo "Recorded: $id. Close it when the migration is done: obento access close $id"
}

cmd_list() {
  local all=false stale="" tsv=false f id opened closed days status now
  while (( $# )); do
    case "$1" in
      --all)   all=true; shift ;;
      --stale) stale="${2:?--stale needs a number of days}"; shift 2
               [[ "$stale" =~ ^[0-9]+$ ]] || die "--stale needs a whole number of days" ;;
      --tsv)   tsv=true; shift ;;
      *)       die "unknown option '$1'" ;;
    esac
  done
  now="$(date +%s)"
  local rows=()
  if [[ -d "$LEDGER" ]]; then
    for f in "$LEDGER"/*; do
      [[ -f "$f" ]] || continue
      id="$(basename "$f")"
      opened="$(get "$f" opened)"; closed="$(get "$f" closed)"
      days=$(( (now - opened) / 86400 ))
      status=open; [[ -z "$closed" ]] || status="closed $(day "$closed")"
      [[ -z "$closed" || $all == true ]] || continue
      [[ -z "$stale" ]] || { [[ -z "$closed" ]] && (( days > stale )); } || continue
      rows+=("$id"$'\t'"$(day "$opened")"$'\t'"$days"$'\t'"$status"$'\t'"$(get "$f" what)")
    done
  fi
  if [[ $tsv == true ]]; then
    (( ${#rows[@]} == 0 )) || printf '%s\n' "${rows[@]}"
    return
  fi
  if (( ${#rows[@]} == 0 )); then
    if [[ -n "$stale" ]]; then echo "Nothing open for more than $stale days."; else echo "Nothing open."; fi
    return
  fi
  printf '%-24s %-10s %5s  %-17s %s\n' ID OPENED DAYS STATUS WHAT
  local r
  for r in "${rows[@]}"; do
    IFS=$'\t' read -r id opened days status what <<<"$r"
    printf '%-24s %-10s %5s  %-17s %s\n' "$id" "$opened" "$days" "$status" "$what"
  done
  [[ $all == true ]] || echo "Close one with: obento access close <id>"
}

show_entry() {
  local f="$LEDGER/$1" close manual closed
  close="$(get "$f" close)"; manual="$(get "$f" manual)"; closed="$(get "$f" closed)"
  echo "$1: $(get "$f" what)"
  echo "  opened $(day "$(get "$f" opened)") by $(get "$f" opened_by)"
  [[ -z "$closed" ]] || echo "  closed $(day "$closed") by $(get "$f" closed_by)"
  if [[ "$close" == @* ]]; then echo "  closing will: $(describe_builtin "$close")"
  elif [[ -n "$close" ]]; then echo "  closing runs (as root): $close"; fi
  [[ -z "$manual" ]] || echo "  by hand: $manual"
}

cmd_show() {
  local id="${1:-}"
  [[ -n "$id" ]] || die "use: obento access show <id>"
  valid_id "$id"
  [[ -f "$LEDGER/$id" ]] || die "nothing recorded as '$id' (obento access list --all)"
  show_entry "$id"
}

confirm() {
  local answer
  [[ $yes == true ]] && return 0
  read -rp "$1 [y/N] " answer || return 1
  [[ "$answer" =~ ^[Yy] ]]
}

cmd_close() {
  local id="" yes=false f close manual tmp
  while (( $# )); do
    case "$1" in
      --yes|-y) yes=true; shift ;;
      -*)       die "unknown option '$1'" ;;
      *)        id="$1"; shift ;;
    esac
  done
  [[ -n "$id" ]] || die "use: obento access close <id> (obento access list shows the ids)"
  valid_id "$id"
  f="$LEDGER/$id"
  [[ -f "$f" ]] || die "nothing recorded as '$id' (obento access list)"
  [[ -z "$(get "$f" closed)" ]] || { echo "$id was already closed on $(day "$(get "$f" closed)")."; return; }
  show_entry "$id"
  close="$(get "$f" close)"; manual="$(get "$f" manual)"
  if [[ -n "$close" ]]; then
    confirm "Close it now?" || { echo "Left open."; return 1; }
    run_close "$close" || { echo "Closing failed; it stays on the list. Fix what's above and run this again." >&2; return 1; }
  fi
  if [[ -n "$manual" ]]; then
    echo "Do this by hand: $manual"
    confirm "Done?" || { echo "Left open; run this again once it's done."; return 1; }
  fi
  tmp="$(mktemp "$LEDGER/.new.XXXXXX")"
  sed -e "s/^closed=.*/closed=$(date +%s)/" -e "s/^closed_by=.*/closed_by=${SUDO_USER:-$(id -un)}/" "$f" > "$tmp"
  chmod 644 "$tmp"
  mv "$tmp" "$f"
  echo "Closed: $id"
}

cmd="${1:-help}"
(( $# )) && shift
case "$cmd" in
  list)           cmd_list "$@" ;;
  show)           cmd_show "$@" ;;
  open)           need_write open "$@"; cmd_open "$@" ;;
  close)          need_write close "$@"; cmd_close "$@" ;;
  help|-h|--help) usage ;;
  *)              echo "obento access: unknown command '$cmd'" >&2; usage >&2; exit 2 ;;
esac
