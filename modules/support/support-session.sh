#!/usr/bin/env bash
# One support session, run as root by sudo from support-shell.sh, so sudo records all of it.
#   support-session.sh <client address> [shell arguments, such as -c '<command>']
# Notes the session in the history ('obento support log'), tells the family's phones when support starts working
# (at most once every 30 minutes, so a run of commands is one alert), then runs the session as the support account.
set -uo pipefail
source "$(dirname "$(readlink -f "$0")")/../../scripts/lib.sh"
load_env
set +e   # lib.sh turns on -e; the session's own exit status must not end this before it's logged

user="${SUDO_USER:-}"
from="${1:-}"; (( $# )) && shift
[[ -n "$user" && "$user" == "${OPERATOR_USER:-obento-support}" ]] || { echo "Only for the support account." >&2; exit 1; }
until="$(cat /etc/obento/support/until 2>/dev/null || true)"
if ! [[ "$until" =~ ^[0-9]+$ ]] || (( until <= $(date +%s) )); then
  echo "Support access is off. Ask the family to run: sudo obento support on" >&2
  exit 1
fi

kind="interactive session"; (( $# )) && kind="command"
logger -t obento-support "session start: $user from ${from:-unknown} ($kind)" || true
stamp=/run/obento-support-alerted
if [[ ! -f "$stamp" ]] || (( $(date +%s) - $(stat -c %Y "$stamp") > 1800 )); then
  touch "$stamp"
  # In the background, so a slow network doesn't hold up the session.
  ( notify default "Support is working on the server" \
      "The support account signed in from ${from:-an unknown address}. Everything it does is recorded: sudo obento support log" & )
fi

home="$(getent passwd "$user" | cut -d: -f6)"
cd "$home" 2>/dev/null || cd /
(( $# )) || set -- -l
start=$(date +%s)
runuser -u "$user" -- env -i HOME="$home" USER="$user" LOGNAME="$user" SHELL=/bin/bash TERM="${TERM:-dumb}" \
  LANG="${LANG:-C.UTF-8}" PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin /bin/bash "$@"
rc=$?
logger -t obento-support "session end: $user from ${from:-unknown} ($kind, $(( ($(date +%s) - start + 59) / 60 )) min, exit $rc)" || true
exit "$rc"
