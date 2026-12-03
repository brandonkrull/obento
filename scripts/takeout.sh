#!/usr/bin/env bash
# Usage: obento takeout pull <person> [options] | obento takeout test <zip or folder>...
#
# Gets a Google Takeout export from the cloud drive Takeout delivered it to (Google Drive, Dropbox, OneDrive or
# Box, through an rclone remote), instead of downloading it in a browser. Takeout adds the parts over hours, so
# this waits for them, copies each one as it appears, checks it against the drive's checksum, and tests every
# zip (each file's CRC) before calling it done. Run it again after an interruption: what's done is skipped.
# Runs as you (your rclone remotes), not root.
set -euo pipefail

SCRIPTS="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ACCESS="${OBENTO_ACCESS_CMD:-$SCRIPTS/access.sh}"
IMPORT_DIR="${OBENTO_IMPORT_DIR:-/tank/import}"

usage() {
  cat <<'EOF'
Usage: obento takeout <command>

  pull <person> [options]   wait for a Takeout export on a cloud drive, copy it to the server, check it
      --from REMOTE:FOLDER  where Takeout put it (default gdrive-<person>:Takeout, the remote that
                            'obento drive connect <person>' makes; Dropbox, OneDrive and Box work too)
      --to FOLDER           where the zips go (default /tank/import/takeout-<person>)
      --parts N             how many files the export has (Takeout's email lists them); recommended
      --match PATTERN       which files belong to this export (default takeout-*.zip; e.g.
                            'takeout-20261202T*.zip' when the folder holds several exports)
      --wait HOURS          give up after this long (default 72)
      --settle HOURS        without --parts: done once nothing new has appeared for this long (default 4)
      --poll MINUTES        first wait between looks; doubles up to an hour while nothing changes (default 5)
  test <zip or folder>...   test zips: open each and check every file's CRC (exit 1 if any is damaged)

Run 'pull' in tmux: an export of hundreds of GB takes hours to arrive and to copy. The zips are recorded with
'obento access' as temporary, to delete once the family has signed off the import.
EOF
}

die() { printf 'obento takeout: %s\n' "$*" >&2; exit 1; }
say() { printf '%s %s\n' "$(date +%H:%M)" "$*"; }

# Checks every member's CRC; prints "OK <files>" or "BAD <reason>". Python, because the server has no unzip.
zip_test() {
  python3 -I - "$1" <<'EOF'
import sys, zipfile
try:
    with zipfile.ZipFile(sys.argv[1]) as z:
        bad = z.testzip()
        count = len(z.infolist())
except Exception as e:  # truncated or not a zip at all
    print(f"BAD {type(e).__name__}: {e}")
    sys.exit(1)
if bad:
    print(f"BAD damaged file inside: {bad}")
    sys.exit(1)
print(f"OK {count} files")
EOF
}

cmd_test() {
  local p z out failed=0 zips=()
  (( $# )) || die "use: obento takeout test <zip or folder>..."
  for p in "$@"; do
    if [[ -d "$p" ]]; then
      while IFS= read -r -d '' z; do zips+=("$z"); done < <(find "$p" -maxdepth 1 -name '*.zip' -print0 | sort -z)
    else
      zips+=("$p")
    fi
  done
  (( ${#zips[@]} > 0 )) || die "no zips found"
  for z in "${zips[@]}"; do
    if out="$(zip_test "$z")"; then echo "ok   $z (${out#OK })"; else echo "BAD  $z (${out#BAD })"; failed=$((failed + 1)); fi
  done
  echo "${#zips[@]} zips tested, $failed damaged."
  (( failed == 0 ))
}

secs() { awk -v x="$1" 'BEGIN { s = x * '"$2"'; if (s < 1) s = 1; printf "%d", s }'; }

# State file: one line per part, "<name>\t<size>\t<status>\t<detail>"; status ok, bad (damaged at the source),
# or tries:<n> (copied but differed from the drive n times).
state_get() { awk -F'\t' -v n="$1" '$1 == n { s = $3 } END { print s }' "$STATE"; }
state_set() {
  local tmp
  tmp="$(mktemp "$DEST/.state.XXXXXX")"
  awk -F'\t' -v n="$1" '$1 != n' "$STATE" > "$tmp"
  printf '%s\t%s\t%s\t%s\n' "$1" "$2" "$3" "${4:-}" >> "$tmp"
  mv "$tmp" "$STATE"
}

# The export's parts on the drive now: "<name>\t<size>" per line.
remote_parts() {
  rclone lsf "$FROM" --files-only --max-depth 1 --format ps --separator $'\t' --include "$MATCH" | sort
}

# Copies the parts not yet verified, then checks each copy against the drive and tests it.
copy_and_verify() {
  local list="$DEST/.todo" report="$DEST/.check" name size st mark tries out
  : > "$list"
  while IFS=$'\t' read -r name size; do
    st="$(state_get "$name")"
    [[ $st == ok || $st == bad ]] || printf '%s\n' "$name" >> "$list"
  done <<<"$PARTS"
  [[ -s "$list" ]] || return 0
  say "Copying $(wc -l < "$list" | tr -d ' ') part(s) from $FROM"
  # Size and date decide what's already copied, so a re-run skips finished parts without reading them.
  rclone copy "$FROM" "$DEST" --files-from-raw "$list" --transfers 4 --multi-thread-streams 4 \
    --retries 5 --low-level-retries 20 --log-file "$DEST/.copy.log" --log-level INFO \
    --stats 1m --stats-one-line --stats-log-level NOTICE || say "Some copies failed; checking what arrived."
  # The real test: the drive's checksum against the copy's (one line per file: '=' same, '*' differs, ...).
  rclone check "$FROM" "$DEST" --one-way --files-from-raw "$list" --combined "$report" \
    --log-file "$DEST/.copy.log" --log-level INFO 2>/dev/null || true
  while read -r mark name; do
    size="$(awk -F'\t' -v n="$name" '$1 == n { print $2 }' <<<"$PARTS")"
    case "$mark" in
      =)
        if out="$(zip_test "$DEST/$name")"; then
          state_set "$name" "$size" ok "${out#OK }"; say "ok   $name (${out#OK })"
        else
          state_set "$name" "$size" bad "${out#BAD }"
          say "BAD  $name: the drive's copy itself is damaged (${out#BAD })"
        fi ;;
      '*')
        tries="$(state_get "$name")"; tries=$(( ${tries#tries:} + 1 ))
        rm -f -- "${DEST:?}/$name"
        if (( tries >= 3 )); then
          state_set "$name" "$size" bad "differed from the drive 3 times"; say "BAD  $name: differed from the drive 3 times"
        else
          state_set "$name" "$size" "tries:$tries"; say "again $name: differed from the drive, copying it again"
        fi ;;
      *) : ;;  # missing or unreadable: tried again next round
    esac
  done < "$report"
}

report() {
  local ok bad
  ok="$(awk -F'\t' '$3 == "ok"' "$STATE" | wc -l | tr -d ' ')"
  bad="$(awk -F'\t' '$3 == "bad"' "$STATE" | wc -l | tr -d ' ')"
  echo
  echo "Takeout for $PERSON in $DEST:"
  awk -F'\t' '{ printf "  %-4s %-48s %8.1f GB  %s\n", ($3 == "ok" ? "ok" : ($3 == "bad" ? "BAD" : "--")), $1, $2 / 1e9, $4 }' <(sort "$STATE")
  echo "$ok part(s) copied and tested, $bad damaged${PARTS_WANTED:+, $PARTS_WANTED expected}."
  if (( bad > 0 )); then
    echo "A damaged part is damaged on the drive too: ask Takeout for that export again (the same selection)."
  fi
}

cmd_pull() {
  PERSON="${1:-}"
  [[ -n "$PERSON" && "$PERSON" != -* ]] || die "use: obento takeout pull <person> [options] (obento takeout help)"
  shift
  [[ "$PERSON" =~ ^[a-z0-9][a-z0-9_-]*$ ]] || die "'$PERSON': use a short lowercase name, like alex"
  FROM="" DEST="" PARTS_WANTED="" MATCH="takeout-*.zip"
  local wait_h=72 settle_h=4 poll_m=5
  while (( $# )); do
    case "$1" in
      --from)   FROM="${2:?}"; shift 2 ;;
      --to)     DEST="${2:?}"; shift 2 ;;
      --parts)  PARTS_WANTED="${2:?}"; shift 2; [[ "$PARTS_WANTED" =~ ^[1-9][0-9]*$ ]] || die "--parts needs a number" ;;
      --match)  MATCH="${2:?}"; shift 2 ;;
      --wait)   wait_h="${2:?}"; shift 2 ;;
      --settle) settle_h="${2:?}"; shift 2 ;;
      --poll)   poll_m="${2:?}"; shift 2 ;;
      *)        die "unknown option '$1' (obento takeout help)" ;;
    esac
  done
  command -v rclone >/dev/null || die "rclone isn't installed (sudo ./install.sh installs it)"
  if [[ -z "$FROM" ]]; then
    rclone listremotes | grep -qx "gdrive-$PERSON:" \
      || die "no rclone remote gdrive-$PERSON: connect it with 'obento drive connect $PERSON', or name the folder with --from REMOTE:FOLDER ($(rclone listremotes | tr '\n' ' '))"
    FROM="gdrive-$PERSON:Takeout"
  fi
  DEST="${DEST:-$IMPORT_DIR/takeout-$PERSON}"
  mkdir -p "$DEST" || die "can't create $DEST (is $IMPORT_DIR there and yours? RUNBOOK step 7)"
  STATE="$DEST/.obento-takeout"
  touch "$STATE"
  if command -v flock >/dev/null; then
    exec 9> "$DEST/.lock"
    flock -n 9 || die "another 'obento takeout pull' is already working on $DEST"
  fi
  rclone lsf "$FROM" --max-depth 1 >/dev/null || die "can't read $FROM (signed in? 'rclone lsd ${FROM%%:*}:' to check)"

  # The zips hold a copy of everything; record them now so deleting them is on the list for the end.
  local id
  id="$(basename "$DEST" | tr '[:upper:]' '[:lower:]' | tr -c 'a-z0-9._\n-' '-')"
  [[ $id == takeout* ]] || id="takeout-$id"
  "$ACCESS" open "$id" "Google Takeout zips for $PERSON in $DEST: delete once the family has signed off the import" \
    --close "rm -rf -- $(printf %q "$DEST")" \
    || echo "Couldn't record the zips with 'obento access'; record them later: obento access open $id ..." >&2

  local deadline quiet_until poll max_poll=3600 known=0 count
  deadline=$(( $(date +%s) + $(secs "$wait_h" 3600) ))
  quiet_until=$(( $(date +%s) + $(secs "$settle_h" 3600) ))
  poll="$(secs "$poll_m" 60)"
  say "Looking for $MATCH in $FROM${PARTS_WANTED:+ ($PARTS_WANTED parts expected)}; copies go to $DEST"
  while :; do
    PARTS="$(remote_parts)" || { say "Couldn't list $FROM; trying again"; PARTS=""; }
    count=0; [[ -z "$PARTS" ]] || count="$(wc -l <<<"$PARTS" | tr -d ' ')"
    if (( count > known )); then
      say "$count part(s) on the drive"
      known=$count poll="$(secs "$poll_m" 60)"
      quiet_until=$(( $(date +%s) + $(secs "$settle_h" 3600) ))
    fi
    [[ -z "$PARTS" ]] || copy_and_verify
    local done_n
    done_n="$(awk -F'\t' '$3 == "ok" || $3 == "bad"' "$STATE" | wc -l | tr -d ' ')"
    if [[ -n "$PARTS_WANTED" ]]; then
      (( done_n < PARTS_WANTED )) || break
    elif (( count > 0 && done_n >= count )) && (( $(date +%s) >= quiet_until )); then
      say "Nothing new for $settle_h hours; taking the $count part(s) as the whole export (use --parts to be sure)."
      break
    fi
    if (( $(date +%s) >= deadline )); then
      report
      die "gave up after $wait_h hours with $done_n of ${PARTS_WANTED:-$count} part(s); run it again to carry on"
    fi
    say "Waiting $(( (poll + 59) / 60 )) min for more parts ($done_n of ${PARTS_WANTED:-?} done)"
    sleep "$poll"
    poll=$(( poll * 2 )); (( poll <= max_poll )) || poll=$max_poll
  done
  report
  ! awk -F'\t' '$3 == "bad"' "$STATE" | grep -q .
}

cmd="${1:-help}"
(( $# )) && shift
case "$cmd" in
  pull)           cmd_pull "$@" ;;
  test)           cmd_test "$@" ;;
  help|-h|--help) usage ;;
  *)              echo "obento takeout: unknown command '$cmd'" >&2; usage >&2; exit 2 ;;
esac
