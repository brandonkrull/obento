#!/usr/bin/env bash
# Keeps each person's Google calendars and their copies at home in step, both ways (module calendar), with the
# Gmail accounts' app passwords from mail-accounts. Run by obento-calsync.timer every 5 minutes; by hand:
#   sudo /opt/obento/modules/calendar/calendar-sync.sh          # now
#   sudo /opt/obento/modules/calendar/calendar-sync.sh --list   # only show which calendars it would sync
#   sudo /opt/obento/modules/calendar/calendar-sync.sh --debug  # now, with the full error when one fails
# The work is calendar-sync.py's, in the calendar image. Alerts once a day while an account keeps failing, and
# says so when Google stops taking app passwords on its old calendar address (RUNBOOK "Calendars").
source "$(dirname "$(readlink -f "$0")")/../../scripts/lib.sh"
source "$(dirname "$(readlink -f "$0")")/../mail/accounts.sh"
require_root
load_env

MODE=""
case "${1:-}" in
  "") ;;
  --list|--debug) MODE="$1" ;;
  *) die "Usage: calendar-sync.sh [--list | --debug]" ;;
esac

# Turned off (the timer stays until removed by hand, modules/README.md), or Google left alone: do nothing.
grep -qx calendar /opt/obento/modules.on 2>/dev/null || exit 0
[[ "${CALENDAR_GOOGLE:-on}" != off ]] || exit 0
docker ps --format '{{.Names}}' | grep -qx radicale || die "The calendar server isn't running ('obento up')."
CALENDAR_DIR="${CALENDAR_DATA:-$SSD_DATA/calendar}"
[[ -s "$CALENDAR_DIR/sync/calsync-secret" ]] || die "No calendar sync login yet: run 'obento update'."
read_accounts

# The Gmail accounts and their passwords, for this run only, readable by Radicale's user (the sync runs as it).
secrets="$(mktemp -d)"
trap 'rm -rf "$secrets"' EXIT
n=0
: > "$secrets/accounts"
for i in "${!ACCOUNT_PERSON[@]}"; do
  [[ -z "${ACCOUNT_SERVER[$i]}" ]] || continue   # Gmail only: other servers' calendars aren't known here
  n=$((n + 1))
  printf '%s\t%s\t%s\n' "${ACCOUNT_PERSON[$i]}" "${ACCOUNT_FOLDER[$i]}" "${ACCOUNT_ADDRESS[$i]}" >> "$secrets/accounts"
  printf '%s' "${ACCOUNT_PASSWORD[$i]}" > "$secrets/pw-$n"
done
(( n )) || exit 0
cp "$CALENDAR_DIR/sync/calsync-secret" "$secrets/calsync"
chown -R 10005:10005 "$secrets"
chmod 700 "$secrets"; chmod 600 "$secrets"/*
install -d -m 700 -o 10005 -g 10005 "$CALENDAR_DIR/sync/state"

output="$(mktemp)"
status=0
# /tmp is written: SQLite puts vdirsyncer's memory of a big calendar there while saving it ("disk I/O error").
docker run --rm --network obento_default --user 10005:10005 --read-only --tmpfs /tmp --cap-drop ALL \
  --security-opt no-new-privileges -e CALENDAR_GOOGLE_SHARED="${CALENDAR_GOOGLE_SHARED:-}" \
  -v "$secrets:/run/sync:ro" -v "$CALENDAR_DIR/sync/state:/status" \
  -v "/opt/obento/modules/calendar/calendar-sync.py:/app/calendar-sync.py:ro" \
  obento-calendar:alpine3.22-2 python3 /app/calendar-sync.py ${MODE:+"$MODE"} > "$output" 2>&1 || status=$?
cat "$output"
if [[ "$MODE" == --list ]]; then rm -f "$output"; exit "$status"; fi

# Per account: a day without a good sync is worth one alert a day (one failed run, Google busy, isn't).
STATE="$CALENDAR_DIR/sync"
DAY=86400
now="$(date +%s)"
age() { [[ -f "$1" ]] && echo $(( now - $(stat -c %Y "$1") )) || echo 999999999; }
while read -r result account reason; do
  key="${account//\//-}"
  case "$result" in
    ok)
      touch "$STATE/$key.ok"
      rm -f "$STATE/$key.alerted" ;;
    fail)
      warn "$account: $reason"
      [[ -f "$STATE/$key.ok" ]] || touch "$STATE/$key.ok"   # counts from the first try
      if (( $(age "$STATE/$key.ok") > DAY && $(age "$STATE/$key.alerted") > DAY )); then
        notify high "Calendar not syncing" "$account's Google calendars haven't synced for over a day: $reason. Check: journalctl -u obento-calsync"
        touch "$STATE/$key.alerted"
      fi ;;
  esac
done < <(grep -E '^(ok|fail) ' "$output")
rm -f "$output"
exit "$status"
