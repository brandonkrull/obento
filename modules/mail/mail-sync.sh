#!/usr/bin/env bash
# Copies new mail into the mail archive (module mail), one account at a time (Gmail, or any IMAP server). Run by
# obento-mailsync.timer every 30 minutes; by hand:
#   sudo /opt/obento/modules/mail/mail-sync.sh           # now (messages dated in the last 14 days)
#   sudo /opt/obento/modules/mail/mail-sync.sh --full    # compare every message (also weekly by itself, daytime)
#
# From Gmail only "All Mail" is copied: in IMAP every Gmail label is a folder, so it holds each message once
# (without Spam and Trash); from other servers every folder but trash, junk and drafts (accounts.sh,
# account_source). Nothing is ever deleted from the archive. Messages are matched by Message-ID, so ones the Takeout
# import already brought in are skipped. Alerts when an account hasn't synced for a day.
source "$(dirname "$(readlink -f "$0")")/../../scripts/lib.sh"
source "$(dirname "$(readlink -f "$0")")/accounts.sh"
require_root
load_env

# Turned off: the timer stays until removed by hand (modules/README.md), so do nothing.
grep -qx mail /opt/obento/modules.on 2>/dev/null || exit 0
docker ps --format '{{.Names}}' | grep -qx dovecot || die "Dovecot isn't running ('obento up')."
[[ -s "$MAIL_SYNC_SECRET" ]] || die "No sync login yet: run 'sudo obento setup mail'."
read_accounts

IMAPSYNC_IMAGE=gilleslamiral/imapsync:2.326
STATE=/var/lib/obento/mail-sync
install -d -m 700 "$STATE"
DAY=86400
now="$(date +%s)"
age() { [[ -f "$1" ]] && echo $(( now - $(stat -c %Y "$1") )) || echo 999999999; }

failed=0
for i in "${!ACCOUNT_PERSON[@]}"; do
  person="${ACCOUNT_PERSON[$i]}" folder="${ACCOUNT_FOLDER[$i]}" address="${ACCOUNT_ADDRESS[$i]}"
  key="$person-$folder"
  [[ -f "$STATE/$key.since" ]] || touch "$STATE/$key.since"

  # Recent messages every time (a cheap search); everything weekly, to catch what came in during an outage.
  # The weekly one starts only between 09:00 and 21:59: it keeps the hard drives busy for a while.
  range=(--maxage 14)
  hour=$((10#$(date +%H)))
  if [[ "${1:-}" == --full ]] || (( $(age "$STATE/$key.full") > 7 * DAY && hour >= 9 && hour < 22 )); then range=(); fi

  # The passwords reach imapsync as files (not on its command line), readable only by its user (nobody).
  secrets="$(mktemp -d)"
  printf '%s' "${ACCOUNT_PASSWORD[$i]}" > "$secrets/source"
  cat "$MAIL_SYNC_SECRET" > "$secrets/archive"
  chown 65534:65534 "$secrets"/*
  chmod 400 "$secrets"/*
  chmod 711 "$secrets"

  account_source "$i"
  log "$address -> $person/$folder (${range[*]:-full})"
  output="$(mktemp)"
  status=0
  docker run --rm --network obento_default -v "$secrets:/secrets:ro" "$IMAPSYNC_IMAGE" imapsync \
    "${SOURCE[@]}" --user1 "$address" --passfile1 /secrets/source \
    --host2 dovecot --port2 31143 --nossl2 --notls2 --user2 "$person*sync" --passfile2 /secrets/archive \
    --useheader Message-Id --addheader --noresyncflags \
    --nofoldersizes --nofoldersizesatend --nolog --noreleasecheck "${range[@]}" > "$output" 2>&1 || status=$?
  rm -rf "$secrets"
  # The journal gets the totals, and imapsync's own explanation when it fails.
  grep -E '^(Messages transferred|Messages skipped|Detected [0-9]+ errors)' "$output" || true
  (( status == 0 )) || grep -E '^(Err [0-9]|Failure|Exiting)' "$output" | head -20 || true
  rm -f "$output"

  if (( status == 0 )); then
    touch "$STATE/$key.ok"
    (( ${#range[@]} )) || touch "$STATE/$key.full"
    rm -f "$STATE/$key.alerted"
    continue
  fi
  failed=1
  warn "$address: imapsync failed (exit $status)"
  # One alert a day while it keeps failing; a single failed run (Gmail busy, network) isn't worth one.
  last_ok="$STATE/$key.ok"; [[ -f "$last_ok" ]] || last_ok="$STATE/$key.since"
  if (( $(age "$last_ok") > DAY && $(age "$STATE/$key.alerted") > DAY )); then
    notify high "Mail archive not syncing" "$address hasn't been copied into $person/$folder for over a day (imapsync exit $status). Check: journalctl -u obento-mailsync"
    touch "$STATE/$key.alerted"
  fi
done
exit "$failed"
