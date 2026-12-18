#!/usr/bin/env bash
# Copies new mail into the mail archive (module mail), one account at a time (Gmail, or any IMAP server). Run by
# obento-mailsync.timer every 5 minutes; by hand:
#   sudo /opt/obento/modules/mail/mail-sync.sh           # now (messages dated in the last 14 days)
#   sudo /opt/obento/modules/mail/mail-sync.sh --full    # compare every message (also weekly by itself, daytime)
#   sudo /opt/obento/modules/mail/mail-sync.sh --account alex/Gmail [--full]   # only that account
# and by obento-mailsync-now.path with --signalled: only the accounts mail-live just heard new mail for (it
# leaves a file per account, <person>-<folder>, in $SSD_DATA/mail/live-signal), so it's in the archive within a
# minute instead of five.
#
# From Gmail only "All Mail" is copied: in IMAP every Gmail label is a folder, so it holds each message once
# (without Spam and Trash); from other servers every folder but trash, junk and drafts (accounts.sh,
# account_source). Nothing is ever deleted from the archive. Messages are matched by Message-ID, so ones the Takeout
# import already brought in are skipped. Alerts when an account hasn't synced for a day.
source "$(dirname "$(readlink -f "$0")")/../../scripts/lib.sh"
source "$(dirname "$(readlink -f "$0")")/accounts.sh"
require_root
load_env

FULL="" ONLY="" SIGNALLED=""
while (( $# )); do
  case "$1" in
    --full)    FULL=1 ;;
    --signalled) SIGNALLED=1 ;;
    --account) ONLY="${2:?--account <person>/<folder>}"; shift ;;
    *)         die "Usage: mail-sync.sh [--full] [--account <person>/<folder>] [--signalled]" ;;
  esac
  shift
done

# Turned off: the timer stays until removed by hand (modules/README.md), so do nothing.
grep -qx mail /opt/obento/modules.on 2>/dev/null || exit 0
docker ps --format '{{.Names}}' | grep -qx dovecot || die "Dovecot isn't running ('obento up')."
[[ -s "$MAIL_SYNC_SECRET" ]] || die "No sync login yet: run 'sudo obento setup mail'."
read_accounts
if [[ -n "$ONLY" ]]; then
  found=""
  for i in "${!ACCOUNT_PERSON[@]}"; do
    if [[ "${ACCOUNT_PERSON[$i]}/${ACCOUNT_FOLDER[$i]}" == "$ONLY" ]]; then found=1; fi
  done
  [[ -n "$found" ]] || die "No account $ONLY in $MAIL_ACCOUNTS ('obento mail list' shows them)."
fi

# The accounts asked for, taken out of the folder first: news arriving during this run asks again.
declare -A ASKED=()
if [[ -n "$SIGNALLED" ]]; then
  for f in "$SSD_DATA/mail/live-signal"/*; do
    [[ -f "$f" ]] || continue
    ASKED["$(basename "$f")"]=1
    rm -f "$f"
  done
  (( ${#ASKED[@]} )) || exit 0
fi

STATE="$MAIL_SYNC_STATE"
install -d -m 700 "$STATE"
DAY=86400
now="$(date +%s)"
age() { [[ -f "$1" ]] && echo $(( now - $(stat -c %Y "$1") )) || echo 999999999; }

failed=0
for i in "${!ACCOUNT_PERSON[@]}"; do
  person="${ACCOUNT_PERSON[$i]}" folder="${ACCOUNT_FOLDER[$i]}" address="${ACCOUNT_ADDRESS[$i]}"
  key="$person-$folder"
  [[ -z "$ONLY" || "$ONLY" == "$person/$folder" ]] || continue
  [[ -z "$SIGNALLED" || -n "${ASKED[$key]:-}" ]] || continue
  [[ -f "$STATE/$key.since" ]] || touch "$STATE/$key.since"

  # One sync per account at a time: skip it while another run (or 'obento mail add', still importing its
  # Takeout) has it. MAIL_SYNC_LOCKED names the account a caller already holds the lock for.
  exec {lock}>"$STATE/$key.lock"
  if [[ "${MAIL_SYNC_LOCKED:-}" != "$key" ]] && ! flock -n "$lock"; then
    log "$address -> $person/$folder: busy (another sync or an import), skipped"
    exec {lock}>&-
    continue
  fi

  # Recent messages every time (a cheap search); everything weekly, to catch what came in during an outage.
  # The weekly one starts only between 09:00 and 21:59: it keeps the hard drives busy for a while.
  range=(--maxage 14)
  hour=$((10#$(date +%H)))
  if [[ -n "$SIGNALLED" ]]; then range=(--maxage 2)   # just arrived: the newest is enough
  elif [[ -n "$FULL" ]] || (( $(age "$STATE/$key.full") > 7 * DAY && hour >= 9 && hour < 22 )); then range=(); fi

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
  exec {lock}>&-
  # Search finds new mail as Dovecot indexes it on arrival, but it skips batches over 999 messages (a first
  # sync, a busy day); queue the account for its indexer, which only does what's missing, in the background.
  docker exec dovecot doveadm index -q -u "$person" "$folder" "$folder/*" >/dev/null 2>&1 || true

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

# Mail written in the webmail or Chat that the provider hasn't taken for 30 minutes (a cancelled app password,
# the provider down): mail-send keeps trying for two days, then drops it, so say so once a day while it waits.
if [[ -z "$ONLY" && -z "$SIGNALLED" ]] && docker ps --format '{{.Names}}' | grep -qx mail-send; then
  waiting="$(docker exec mail-send postqueue -j 2>/dev/null | python3 -c '
import json, sys, time
for line in sys.stdin:
    m = json.loads(line)
    if time.time() - m["arrival_time"] > 1800:
        why = next((r.get("delay_reason", "") for r in m.get("recipients", [])), "")
        print(m["sender"] + ": " + why[:160])
' || true)"
  if [[ -n "$waiting" ]]; then
    warn "Mail waiting to go out: $waiting"
    if (( $(age "$STATE/send.alerted") > DAY )); then
      notify high "Mail not going out" "Mail written in the archive has waited over 30 minutes: $(head -1 <<< "$waiting"). Check: sudo docker logs mail-send"
      touch "$STATE/send.alerted"
    fi
  else
    rm -f "$STATE/send.alerted"
  fi
fi
exit "$failed"
