#!/usr/bin/env bash
# Support access: the operator account that can sign in only while the family has turned it on.
#   sudo obento support on [hours]   let the support account sign in for a few hours (SUPPORT_HOURS, 4)
#   sudo obento support off          lock it again now and end its sessions
#   sudo obento support status       on or off, until when, sessions running and recorded
#   sudo obento support log [id]     what happened: the on/off and session history, then the recorded sessions;
#                                    with an id from that list, replay that session
# Run by install.sh ('install') and every minute by obento-support-expire.timer ('expire').
#
# Off means: no sudo rule, the login shell is nologin and the account has expired, so neither SSH with a key
# nor Tailscale SSH can start a session. On means: the login shell is support-shell.sh, which runs every session
# through sudo, and sudo records its input and output in /var/log/obento-support (root only).
# OBENTO_TEST_ROOT puts every file under a test folder and skips the root check (for trying it out).
set -euo pipefail
HERE="$(cd "$(dirname "$(readlink -f "$0")")" && pwd)"
source "$HERE/../../scripts/lib.sh"

ROOT="${OBENTO_TEST_ROOT:-}"
[[ -n "$ROOT" ]] || require_root
load_env

USER_NAME="${OPERATOR_USER:-obento-support}"
# Written into the account's description; obento only ever changes an account that carries it.
MARK="obento support account"
STATE_DIR="$ROOT/etc/obento/support"
UNTIL_FILE="$STATE_DIR/until"
SUDOERS="$ROOT/etc/sudoers.d/obento-support"
LOG_DIR="$ROOT/var/log/obento-support"
MODULES_ON="$ROOT/opt/obento/modules.on"
SHELL_ON=/opt/obento/modules/support/support-shell.sh
SHELL_OFF=/usr/sbin/nologin
SESSION=/opt/obento/modules/support/support-session.sh

[[ "$USER_NAME" =~ ^[a-z_][a-z0-9_-]{0,30}$ ]] || die "OPERATOR_USER='$USER_NAME' isn't a valid account name."

now() { date +%s; }
# when <epoch>: a time people can read (GNU date on the server, BSD date when trying it out on a Mac).
when() { date -d "@$1" '+%a %b %-d, %H:%M' 2>/dev/null || date -r "$1" '+%a %b %-d, %H:%M'; }
record() { logger -t obento-support "$*" || true; }

passwd_field() { getent passwd "$USER_NAME" | cut -d: -f"$1"; }
user_exists() { getent passwd "$USER_NAME" >/dev/null; }
# Never touch an account obento didn't create (say OPERATOR_USER named the owner's own account by mistake).
require_ours() {
  user_exists || die "The support account '$USER_NAME' doesn't exist yet: run 'obento update' (module support)."
  [[ "$(passwd_field 5)" == *"$MARK"* ]] \
    || die "'$USER_NAME' is an account obento didn't create; set OPERATOR_USER to another name in .env."
}
module_is_on() { grep -qx support "$MODULES_ON" 2>/dev/null; }

until_time() {
  local t
  t="$(cat "$UNTIL_FILE" 2>/dev/null || true)"
  [[ "$t" =~ ^[0-9]+$ ]] && printf '%s' "$t"
}
is_on() { local t; t="$(until_time)" && (( t > $(now) )); }

write_sudoers() {
  local tmp
  tmp="$(mktemp)"
  cat > "$tmp" <<EOF
# Written by 'obento support on' (modules/support/support.sh) and removed by 'obento support off'; don't edit.
# sudo records the input and output of everything the support account runs through it, including its whole
# session (its login shell is support-shell.sh). Play it back with 'sudo obento support log'.
Defaults:$USER_NAME log_input, log_output, iolog_dir=/var/log/obento-support, !lecture
$USER_NAME ALL=(ALL:ALL) NOPASSWD: ALL
EOF
  # A broken file in sudoers.d breaks sudo for everyone, the owner too: check it before it goes in.
  if ! visudo -cqf "$tmp" >/dev/null; then
    rm -f "$tmp"
    die "The sudo rule for $USER_NAME didn't pass visudo's check; support access stays off."
  fi
  chmod 440 "$tmp"
  chown root:root "$tmp"
  mv -f "$tmp" "$SUDOERS"
}

support_off() {  # support_off <reason> [quiet]
  local was_on=""
  [[ -f "$UNTIL_FILE" ]] && was_on=1
  # The sudo rule first: without it no new session can start, even before the account is locked.
  rm -f "$SUDOERS" "$UNTIL_FILE"
  if user_exists && [[ "$(passwd_field 5)" == *"$MARK"* ]]; then
    usermod --shell "$SHELL_OFF" --expiredate 1970-01-02 "$USER_NAME"
    # End whatever is still running: its sign-in sessions (with anything they started through sudo), the
    # recorded session wrappers, and its own processes.
    loginctl terminate-user "$USER_NAME" 2>/dev/null || true
    pkill -KILL -f "$SESSION" 2>/dev/null || true
    pkill -KILL -u "$USER_NAME" 2>/dev/null || true
  fi
  [[ -n "$was_on" ]] || return 0
  record "support access off ($1)"
  [[ "${2:-}" == quiet ]] || notify default "Support access off" "$1. The support account can't sign in. What it did: sudo obento support log"
}

cmd_on() {
  module_is_on || die "Support access isn't set up: add support to MODULES in .env, then 'obento update'."
  require_ours
  local hours="${1:-${SUPPORT_HOURS:-4}}" until by=""
  if ! [[ "$hours" =~ ^[0-9]+$ ]] || (( hours < 1 || hours > 168 )); then die "Hours: a whole number from 1 to 168."; fi
  until=$(( $(now) + hours * 3600 ))
  write_sudoers
  install -d -m 700 "$STATE_DIR" "$LOG_DIR"
  printf '%s\n' "$until" > "$UNTIL_FILE"
  # An empty expiry date removes it.
  usermod --shell "$SHELL_ON" --expiredate '' "$USER_NAME"
  # The support account itself can extend its time (it has root); the alert says so.
  [[ "${SUDO_USER:-}" == "$USER_NAME" ]] && by=" (extended by the support account itself)"
  record "support access on until $(when "$until")$by, by ${SUDO_USER:-root}"
  notify default "Support access on" "The support account can sign in until $(when "$until")$by. Every session is recorded: sudo obento support log. To end it sooner: sudo obento support off"
  echo "Support access is on until $(when "$until"). End it sooner with: sudo obento support off"
}

cmd_off() {
  support_off "Turned off by ${SUDO_USER:-root}"
  echo "Support access is off."
}

cmd_status() {
  local t sessions=0 recorded=0
  if is_on; then
    t="$(until_time)"
    echo "Support access is ON until $(when "$t") (account $USER_NAME)."
  else
    echo "Support access is off (account $USER_NAME can't sign in)."
  fi
  user_exists && sessions="$(pgrep -c -u "$USER_NAME" 2>/dev/null || true)"
  echo "Processes running as $USER_NAME: ${sessions:-0}"
  [[ -d "$LOG_DIR" ]] && recorded="$(find "$LOG_DIR" -name log -type f 2>/dev/null | wc -l | tr -d ' ')"
  echo "Recorded sessions and commands: $recorded ('sudo obento support log' lists them)"
}

cmd_log() {
  if (( $# )); then
    exec sudoreplay -d "$LOG_DIR" "$1"
  fi
  echo "== When support access was on and off, and each session (newest last)"
  journalctl -t obento-support --no-pager -o short-iso -n 200 2>/dev/null || echo "(no history yet)"
  echo
  echo "== Recorded sessions and commands. Replay one: sudo obento support log <TSID>"
  if [[ -d "$LOG_DIR" ]]; then sudoreplay -d "$LOG_DIR" -l 2>/dev/null || echo "(none yet)"; else echo "(none yet)"; fi
}

# expire: run every minute by obento-support-expire.timer.
cmd_expire() {
  local t
  t="$(until_time)" || return 0
  (( t <= $(now) )) || return 0
  support_off "The time the family set ran out"
}

# install: run by install.sh while module support is on. Creates the account (locked), its SSH keys, the log
# folder, and makes sure the state on disk matches: off unless turned on and not yet expired.
cmd_install() {
  local home
  if ! user_exists; then
    log "Creating the support account $USER_NAME (it can't sign in until 'sudo obento support on')"
    useradd --system --create-home --home-dir "/var/lib/$USER_NAME" --shell "$SHELL_OFF" \
      --comment "$MARK (off unless the family turns it on)" --expiredate 1970-01-02 "$USER_NAME"
    # No password at all ('*', not locked '!'): it signs in with a key or Tailscale SSH, and only while on.
    usermod -p '*' "$USER_NAME"
  fi
  require_ours
  home="$ROOT$(passwd_field 6)"
  install -d -m 700 "$STATE_DIR" "$LOG_DIR"
  # Keys for plain SSH (home network): root-owned, so the account can't add its own.
  install -d -m 755 "$home/.ssh"
  chown root:root "$home/.ssh"
  if [[ -n "${OPERATOR_SSH_KEYS:-}" ]]; then
    printf '%s\n' "${OPERATOR_SSH_KEYS//|/$'\n'}" > "$home/.ssh/authorized_keys"
    chmod 644 "$home/.ssh/authorized_keys"
    chown root:root "$home/.ssh/authorized_keys"
  else
    rm -f "$home/.ssh/authorized_keys"
  fi
  if is_on; then
    write_sudoers   # picks up a changed rule
    usermod --shell "$SHELL_ON" --expiredate '' "$USER_NAME"
  elif [[ -f "$UNTIL_FILE" ]]; then
    support_off "The time the family set ran out"
  else
    support_off "Off" quiet
  fi
}

cmd="${1:-status}"
(( $# )) && shift
case "$cmd" in
  on)      cmd_on "$@" ;;
  off)     cmd_off ;;
  status)  cmd_status ;;
  log)     cmd_log "$@" ;;
  expire)  cmd_expire ;;
  install) cmd_install ;;
  # Module support turned off: lock the account, quietly unless it was on.
  disable) support_off "Support access was removed from this server (module support off)" ;;
  *)       echo "Usage: sudo obento support on [hours] | off | status | log [id]" >&2; exit 2 ;;
esac
