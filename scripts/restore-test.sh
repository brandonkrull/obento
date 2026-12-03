#!/usr/bin/env bash
# Quarterly restore test (obento-restore-test.timer, turned on by 'backup.sh --init'): bring a random sample of
# files back from the newest off-site backup (photos, the photo database, and some passwords, files and mail when
# they're backed up), compare each with the copy on the server, and send everyone a short report: low priority when
# it passes, high when it doesn't, by email too when NTFY_EMAIL is set.
#   sudo /opt/obento/scripts/restore-test.sh
# Read-only for the backup and the server's files; restored copies go to a private folder under /var/tmp and are
# deleted afterwards. Does nothing when the off-site backup isn't set up.
set -euo pipefail
source "$(dirname "$(readlink -f "$0")")/lib.sh"
require_root
load_env

if ! command -v restic >/dev/null || [[ -z "${RESTIC_REPOSITORY:-}" || "$RESTIC_REPOSITORY" == *your-bucket-name* \
      || -z "${RESTIC_PASSWORD:-}" || "$RESTIC_PASSWORD" == change-me* ]]; then
  log "The off-site backup isn't set up (RUNBOOK step 9); nothing to test."
  exit 0
fi
export RESTIC_REPOSITORY RESTIC_PASSWORD AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY
export RESTIC_CACHE_DIR="${RESTIC_CACHE_DIR:-/var/cache/restic}"

PHOTOS="${RESTORE_TEST_FILES:-20}"
[[ "$PHOTOS" =~ ^[0-9]+$ ]] || PHOTOS=20
MAX_SIZE=$(( 500 * 1024 * 1024 ))   # skip big videos: the test is about the backup, not the download speed
# Where backup.sh keeps the database dumps.
DUMP_DIR="${SSD_DATA}/immich/db-dumps"
if zfs list "$POOL_NAME/backups" >/dev/null 2>&1; then DUMP_DIR="/$POOL_NAME/backups/immich-db"; fi

work="$(mktemp -d /var/tmp/obento-restore-test.XXXXXX)"
trap 'rm -rf "$work"' EXIT

failed() {
  NOTIFY_EMAIL=always notify high "Restore test FAILED" "$1 Nothing was changed on the server, but the backup needs looking at soon. Details: journalctl -u obento-restore-test"
  exit 1
}
trap 'failed "The restore test stopped with an error (line $LINENO), so the off-site backup couldn'"'"'t be checked."' ERR

log "Finding the newest backup"
snaps="$(restic snapshots --tag nightly --json)"
snap="$(jq -r 'max_by(.time) | .id // empty' <<<"$snaps")"
[[ -n "$snap" ]] || failed "There's no backup to test yet."
snap_time="$(jq -r 'max_by(.time) | .time' <<<"$snaps")"
snap_day="$(date -d "$snap_time" '+%B %-d')"
log "Testing snapshot ${snap:0:8} from $snap_day"

# sample <what, plural> <how many> <folder...>: random files from the backup under those folders, as
# "<what>\t<path>\t<size>\t<mtime>" lines. Empty folders, and folders the backup doesn't hold, give nothing.
sample() {
  local what="$1" count="$2"; shift 2
  (( count > 0 )) || return 0
  restic ls --json --recursive "$snap" "$@" 2>/dev/null \
    | jq -r --argjson max "$MAX_SIZE" --arg what "$what" \
        'select(.type == "file" and .size > 0 and .size <= $max) | [$what, .path, .size, .mtime] | @tsv' \
    | shuf -n "$count" || true
}

{
  sample photos "$PHOTOS" "$IMMICH_UPLOAD_LOCATION/library" "$IMMICH_UPLOAD_LOCATION/upload"
  # The newest database dump in the backup: without it, the photos come back without albums, people or faces.
  restic ls --json --recursive "$snap" "$DUMP_DIR" 2>/dev/null \
    | jq -r 'select(.type == "file" and (.name | test("^immich-.*\\.sql\\.gz$"))) | ["the photo database", .path, .size, .mtime] | @tsv' \
    | sort -t$'\t' -k2 | tail -1 || true
  sample passwords 2 "${VAULTWARDEN_DATA:-$SSD_DATA/vaultwarden}"
  if [[ -n "${OPENCLOUD_DATA:-}" ]]; then sample files 5 "$OPENCLOUD_DATA"; fi
  if [[ -n "${MAIL_LOCATION:-}" ]]; then sample emails 5 "$MAIL_LOCATION"; fi
} > "$work/sample"

matched=0 changed=0 bad=() kinds=()
while IFS=$'\t' read -r what path size mtime; do
  [[ -n "$path" ]] || continue
  [[ " ${kinds[*]} " == *" $what "* ]] || kinds+=("$what")
  # Changed or deleted since the backup: nothing to compare against.
  if [[ ! -f "$path" || "$(stat -c %s "$path")" != "$size" \
        || "$(stat -c %Y "$path")" != "$(date -d "$mtime" +%s)" ]]; then
    changed=$((changed + 1)); log "changed since the backup: $path"; continue
  fi
  if ! restic dump "$snap" "$path" > "$work/restored" 2>"$work/err"; then
    bad+=("$(basename "$path") (couldn't be restored)"); log "NOT restored: $path: $(tail -1 "$work/err")"; continue
  fi
  if [[ "$(sha256sum < "$work/restored")" != "$(sha256sum < "$path")" ]]; then
    bad+=("$(basename "$path") (different from the server's copy)"); log "DIFFERENT: $path"; continue
  fi
  if [[ "$path" == *.gz ]] && ! gzip -t < "$work/restored" 2>/dev/null; then
    bad+=("$(basename "$path") (damaged)"); log "DAMAGED: $path"; continue
  fi
  matched=$((matched + 1)); log "matches: $path"
done < "$work/sample"
rm -f "$work/restored"

total=$(( matched + ${#bad[@]} ))
kinds_text="${kinds[0]:-}"
for k in "${kinds[@]:1}"; do kinds_text+=", $k"; done
note=""
(( changed )) && note=" ($changed more had changed on the server since, so they weren't compared.)"
if (( ${#bad[@]} )); then
  failed "${#bad[@]} of $total files from the off-site backup of $snap_day didn't come back right: ${bad[*]:0:5}."
fi
(( matched )) || failed "No file from the off-site backup of $snap_day could be compared: all $changed had changed on the server since."
# The timer runs on fixed days (the 20th of January, April, July and October), so say which, not "in three months".
next_run="$(systemctl show -P NextElapseUSecRealtime obento-restore-test.timer 2>/dev/null)"
next_run="$(date -d "$next_run" '+%B %-d' 2>/dev/null || true)"
next_text="Next test on ${next_run:-the 20th of January, April, July or October}."
NOTIFY_EMAIL=always notify low "Restore test passed" \
  "Brought back $matched files ($kinds_text) from the off-site backup of $snap_day, and each one matched the copy on the server.$note $next_text"
