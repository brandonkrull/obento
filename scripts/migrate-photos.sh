#!/usr/bin/env bash
# obento migrate photos: move one person's photos into their own Immich account, resumably. 'obento migrate photos
# --help' explains it; RUNBOOK step 7 is the procedure around it.
#
# Steps, each skipped next time once it has finished (--again repeats them):
#   download  (iCloud only) icloudpd downloads the originals, Shared Library too, into /tank/import/icloud-<person>
#   main      immich-go uploads the Takeout (or the folder), tried again until nothing new arrives
#   clips     files with no extension (Takeout's Live Photo clips) are staged as <name>.MOV and uploaded
# and two that run every time because they only look:
#   link      links clips Immich didn't link itself to their stills (same name, within 3 seconds)
#   verify    verify-takeout.py counts the source independently and lists what Immich doesn't have
#
# What it keeps, root-only, in /var/lib/obento/migrate/<person>: the person's Immich API key (until --finish),
# the iCloud session (until --finish; never the Apple password), progress, and the logs with the key removed.
set -euo pipefail
SCRIPTS="$(dirname "$(readlink -f "$0")")"
source "$SCRIPTS/lib.sh"

STATE_ROOT="${OBENTO_MIGRATE_DIR:-/var/lib/obento/migrate}"
IMPORT_ROOT="${OBENTO_IMPORT_DIR:-/tank/import}"
ICLOUDPD_IMAGE="${ICLOUDPD_IMAGE:-icloudpd/icloudpd:1.35.0}"
RETRY_WAIT="${MIGRATE_RETRY_WAIT:-60}"
MIN_IMMICH_GO=0.29.0   # reads the API key from IMMICH_GO_UPLOAD_API_KEY and masks it in its own log

usage() {
  cat <<'EOF'
Usage: obento migrate photos --person NAME --from takeout|icloud|folder [options] [-- immich-go flags]
       obento migrate photos --person NAME --status|--finish

Moves one person's photos into their own Immich account. Run it again with the same --person to carry on
where it stopped: finished steps are skipped and Immich never stores a photo twice.

  --person NAME      who the photos belong to (lowercase letters, digits, - and _), e.g. ana
  --from takeout     a Google Takeout: the folder with its .zip files (read in place) or the extracted folder
  --from icloud      download the originals from iCloud first (the person signs in, with you beside them)
  --from folder      any folder of photos and videos
  --source PATH      the Takeout or folder; for icloud where to download (default /tank/import/icloud-NAME)
  --key-file FILE    the person's Immich API key, from a file; otherwise you're asked once (input hidden).
                     Make it in Immich signed in as the person: Account Settings > API Keys > New API Key
  --steps LIST       only these steps: download,main,clips,link,verify (default: all that apply)
  --again            repeat steps that finished before
  --retries N        upload attempts per step (default 3); stops early once an attempt uploads nothing new
  --server URL       Immich address (default IMMICH_URL from /etc/obento/.env, else http://localhost:2283)
  --staging DIR      where Live Photo clips are staged (default: next to the source, staging-NAME)
  --immich-go PATH   the immich-go program (default: found on PATH, /usr/local/bin, ~/bin)
  --include-partner  (takeout) also import what the person's Google partner shared with them; off by default,
                     because the partner imports those photos into their own account
  --apple-id ID      (icloud) the person's Apple Account email; never the password
  --library L        (icloud) personal, shared or all (default all). A Shared Library is imported once, for
                     one person; the other parent sees it through Immich partner sharing
  --with-edited      (icloud) also download edited versions; they arrive as duplicates to review in Immich
  --adp              (icloud) the account has Advanced Data Protection on
  --status           show what's done for this person
  --finish           delete the stored API key, the iCloud session and the staged clip copies (keeps the
                     Takeout, downloads and logs)

Anything after -- goes to immich-go's main upload, e.g. -- --manage-heic-jpeg=StackCoverJPG
EOF
}

PERSON="" FROM="" SOURCE="" KEY_FILE="" STEPS="" AGAIN=0 RETRIES=3 SERVER="" STAGING="" IG=""
INCLUDE_PARTNER=0 APPLE_ID="" LIBRARY="" WITH_EDITED=0 ADP=0 ACTION=run EXTRA=()
while (( $# )); do
  case "$1" in
    --person)          PERSON="${2:?}"; shift ;;
    --from)            FROM="${2:?}"; shift ;;
    --source)          SOURCE="${2:?}"; shift ;;
    --key-file)        KEY_FILE="${2:?}"; shift ;;
    --steps)           STEPS="${2:?}"; shift ;;
    --again)           AGAIN=1 ;;
    --retries)         RETRIES="${2:?}"; shift ;;
    --server)          SERVER="${2:?}"; shift ;;
    --staging)         STAGING="${2:?}"; shift ;;
    --immich-go)       IG="${2:?}"; shift ;;
    --include-partner) INCLUDE_PARTNER=1 ;;
    --apple-id)        APPLE_ID="${2:?}"; shift ;;
    --library)         LIBRARY="${2:?}"; shift ;;
    --with-edited)     WITH_EDITED=1 ;;
    --adp)             ADP=1 ;;
    --status)          ACTION=status ;;
    --finish)          ACTION=finish ;;
    -h|--help)         usage; exit 0 ;;
    --)                shift; EXTRA=("$@"); break ;;
    *)                 usage >&2; die "unknown option '$1'" ;;
  esac
  shift
done

[[ "$PERSON" =~ ^[a-z0-9][a-z0-9_-]*$ ]] || { usage >&2; die "--person NAME is needed (lowercase letters, digits, - and _)"; }
[[ "$RETRIES" =~ ^[1-9][0-9]*$ ]] || die "--retries needs a number"
# The state holds an API key and an iCloud session: root-only. A test or a non-root run points elsewhere.
[[ -n "${OBENTO_MIGRATE_DIR:-}" ]] || require_root
umask 077
DIR="$STATE_ROOT/$PERSON"
STATE="$DIR/state"
KEY_STORE="$DIR/immich-api-key"
SESSION="$DIR/icloud-session"
install -d -m 700 "$STATE_ROOT" "$DIR" "$DIR/logs"
touch "$STATE"

# The progress file: key=value lines, never sourced (so a path can't run as code).
state_get() { sed -n "s/^$1=//p" "$STATE" | tail -n 1; }
state_set() {
  local tmp="$STATE.tmp"
  { grep -v "^$1=" "$STATE" || true; printf '%s=%s\n' "$1" "$2"; } > "$tmp"
  mv "$tmp" "$STATE"
}
now() { date '+%Y-%m-%d %H:%M'; }

if command -v flock >/dev/null; then
  exec 9>"$DIR/lock"
  flock -n 9 || die "a migration for $PERSON is already running"
fi

# ---------------------------------------------------------------------------------------------- obento access
# What this keeps open (the API key, the iCloud session, the staged copies) goes on the 'obento access' list,
# with how to close it, so it's never forgotten. Ids: immich-key-<person>, icloud-session-<person>,
# staging-<person>. The list is readable by everyone: descriptions name paths, never secrets.
ACCESS="$SCRIPTS/access.sh"
ID_KEY="immich-key-$PERSON" ID_SESSION="icloud-session-$PERSON" ID_STAGING="staging-$PERSON"

# access_open <id> <description> <access.sh open options...>: once; a re-run finds it recorded and says nothing.
access_open() {
  [[ -x "$ACCESS" ]] || { warn "obento access isn't installed: $1 isn't on its list"; return 0; }
  local out
  out="$("$ACCESS" open "$@" 2>&1)" || { warn "couldn't record $1 with obento access: $out"; return 0; }
  [[ "$out" != Recorded* ]] || log "$out"
}
access_is_open() {
  [[ -x "$ACCESS" ]] && "$ACCESS" list --tsv 2>/dev/null | cut -f1 | grep -qx "$1"
}
# access_close <id> [--yes]: close it through obento access (which runs the recorded command).
access_close() {
  access_is_open "$1" || return 0
  "$ACCESS" close "$@"
}

# ---------------------------------------------------------------------------------------------- status, finish
if [[ $ACTION == status ]]; then
  echo "Migration for $PERSON ($DIR):"
  if [[ -s "$STATE" ]]; then sed 's/^/  /' "$STATE"; else echo "  nothing yet"; fi
  [[ -f "$KEY_STORE" ]] && echo "  Immich API key: stored (deleted by --finish)"
  [[ -d "$SESSION" ]] && echo "  iCloud session: stored (deleted by --finish)"
  for id in "$ID_KEY" "$ID_SESSION" "$ID_STAGING"; do
    access_is_open "$id" && echo "  open on the 'obento access' list: $id"
  done
  exit 0
fi

if [[ $ACTION == finish ]]; then
  # The session and the staged copies close by themselves; the key also needs a step in Immich.
  access_close "$ID_SESSION" --yes || true
  access_close "$ID_STAGING" --yes || true
  rm -rf "$SESSION"
  staging="$(state_get STAGING)"
  if [[ -n "$staging" && -f "$staging/.obento-staging" ]]; then
    rm -rf "$staging"
    log "Removed the staged clip copies in $staging (the originals are untouched)"
  fi
  rm -f "$KEY_STORE"
  log "Removed $PERSON's stored Immich API key and iCloud session from this server."
  state_set FINISHED "$(now)"
  if access_is_open "$ID_KEY"; then
    if [[ -t 0 ]]; then
      echo "The key itself is still valid in Immich until it's deleted there:"
      access_close "$ID_KEY" || true
    fi
    access_is_open "$ID_KEY" && echo "Once the key is deleted in Immich: obento access close $ID_KEY"
  elif [[ ! -x "$ACCESS" ]]; then
    echo "In Immich, signed in as $PERSON: Account Settings > API Keys, delete the key made for the migration."
  fi
  cat <<EOF
Also by hand:
  - iCloud (if used): Apple's own list of signed-in sessions is under Settings > [name] > Sign-In & Security
    on the iPhone; nothing of Apple's is left on this server.
  - Once the family has signed off the import: delete the Takeout or download folder
    ($(state_get SOURCE); 'obento access list' shows whether it's recorded) and $DIR/logs.
EOF
  exit 0
fi

# ---------------------------------------------------------------------------------------------- settings
# Remember the source between runs, so 'obento migrate photos --person ana' carries on with it.
saved_from="$(state_get FROM)" saved_source="$(state_get SOURCE)"
FROM="${FROM:-$saved_from}"
[[ "$FROM" =~ ^(takeout|icloud|folder)$ ]] || { usage >&2; die "--from takeout, icloud or folder is needed"; }
if [[ -z "$SOURCE" ]]; then
  SOURCE="$saved_source"
  [[ -n "$SOURCE" || $FROM != icloud ]] || SOURCE="$IMPORT_ROOT/icloud-$PERSON"
fi
[[ -n "$SOURCE" ]] || die "--source PATH is needed (the Takeout zips or folder)"
SOURCE="${SOURCE%/}"
[[ $FROM == icloud || -e "$SOURCE" ]] || die "$SOURCE doesn't exist"
if [[ -n "$saved_source" && ( "$saved_source" != "$SOURCE" || "$saved_from" != "$FROM" ) ]]; then
  warn "New source for $PERSON (was $saved_from $saved_source): starting its steps afresh"
  for s in download main clips; do state_set "DONE_$s" ""; done
fi
state_set FROM "$FROM"
state_set SOURCE "$SOURCE"

STAGING="${STAGING:-$(state_get STAGING)}"
STAGING="${STAGING:-$(dirname "$SOURCE")/staging-$PERSON}"
STAGING="${STAGING%/}"
case "$STAGING/" in "$SOURCE"/*) die "the staging folder can't be inside the source ($STAGING)" ;; esac
state_set STAGING "$STAGING"

APPLE_ID="${APPLE_ID:-$(state_get APPLE_ID)}"
LIBRARY="${LIBRARY:-$(state_get LIBRARY)}"
LIBRARY="${LIBRARY:-all}"
[[ "$LIBRARY" =~ ^(personal|shared|all)$ ]] || die "--library is personal, shared or all"
[[ $FROM != icloud ]] || { state_set APPLE_ID "$APPLE_ID"; state_set LIBRARY "$LIBRARY"; }

if [[ -z "$SERVER" && -r "$ENV_FILE" ]]; then
  SERVER="$(sed -n 's/^IMMICH_URL=//p' "$ENV_FILE" | tail -n 1 | tr -d "\"'")"
fi
SERVER="${SERVER:-http://localhost:2283}"

if [[ -z "$STEPS" ]]; then
  case "$FROM" in
    icloud) STEPS=download,main,verify ;;   # icloudpd names Live Photo clips properly
    *)      STEPS=main,clips,link,verify ;;
  esac
fi
want() { [[ ",$STEPS," == *",$1,"* ]]; }
done_before() { [[ $AGAIN == 0 && -n "$(state_get "DONE_$1")" ]]; }

# ---------------------------------------------------------------------------------------------- the API key
# Kept in a root-only file and handed to tools by file or environment, never on a command line (ps shows those).
if [[ -n "$KEY_FILE" ]]; then
  [[ -r "$KEY_FILE" ]] || die "can't read $KEY_FILE"
  install -m 600 "$KEY_FILE" "$KEY_STORE"
elif [[ ! -s "$KEY_STORE" ]]; then
  [[ -t 0 ]] || die "no API key stored for $PERSON: give --key-file FILE, or run this in a terminal to type it"
  read -rsp "Immich API key for $PERSON (typing is hidden): " key_input; echo
  [[ -n "$key_input" ]] || die "no key given"
  printf '%s\n' "$key_input" > "$KEY_STORE"
  unset key_input
fi
chmod 600 "$KEY_STORE"
KEY="$(tr -d '[:space:]' < "$KEY_STORE")"
[[ -n "$KEY" ]] || die "the API key in $KEY_STORE is empty"

# Check the key and whose account it opens: uploads land in that account, so it must be the right person.
header="$DIR/.header"
printf 'x-api-key: %s\n' "$KEY" > "$header"
trap 'rm -f "$header"' EXIT
me="$(curl -fsS -m 30 -H @"$header" "$SERVER/api/users/me" 2>&1)" \
  || die "Immich at $SERVER didn't accept the key: ${me//"$KEY"/[redacted]}"
# The key's name (not secret), so the step that deletes it in Immich can name it. Newer Immich only.
key_name="$(curl -fsS -m 30 -H @"$header" "$SERVER/api/api-keys/me" 2>/dev/null \
  | python3 -I -c 'import json,sys; print(json.load(sys.stdin).get("name","")[:60].replace("\n"," "))' 2>/dev/null || true)"
rm -f "$header"
account="$(printf '%s' "$me" | python3 -I -c 'import json,sys; u=json.load(sys.stdin); print(u.get("id",""), u.get("name",""), "<"+u.get("email","")+">")')"
account_id="${account%% *}"
if [[ "$(state_get ACCOUNT)" != "$account_id" ]]; then
  echo "This key uploads into the Immich account: ${account#* }"
  if [[ -t 0 ]]; then
    read -rp "Is that $PERSON's account? [y/N] " ok
    [[ "$ok" =~ ^[yY] ]] || die "stopped; make the key while signed in to Immich as $PERSON"
  fi
  state_set ACCOUNT "$account_id"
fi
named=""
[[ -z "$key_name" ]] || named=" '$key_name'"
access_open "$ID_KEY" "Immich API key$named for $PERSON's photo import, kept on this server in $KEY_STORE" \
  --close "rm -f -- $(printf '%q' "$KEY_STORE")" \
  --manual "In Immich, signed in as $PERSON: Account Settings > API Keys, delete the key$named (it still works until then)"

# ---------------------------------------------------------------------------------------------- helpers
# Remove the key from anything immich-go prints or logs (an older immich-go logged it in full).
redact() {
  REDACT_KEY="$KEY" python3 -I -u -c '
import os, sys
k = os.environ["REDACT_KEY"]
for line in iter(sys.stdin.readline, ""):
    sys.stdout.write(line.replace(k, "[redacted]")); sys.stdout.flush()'
}
redact_file() {
  [[ -f "$1" ]] || return 0
  REDACT_KEY="$KEY" python3 -I -c '
import os, sys
k, p = os.environ["REDACT_KEY"], sys.argv[1]
with open(p, errors="replace") as f: s = f.read()
if k in s:
    with open(p, "w") as f: f.write(s.replace(k, "[redacted]"))' "$1"
  chmod 600 "$1"
}

version_ge() {   # version_ge 0.31.0 0.29.0
  local IFS=. i a b
  read -ra a <<< "$1"; read -ra b <<< "$2"
  for i in 0 1 2; do
    (( 10#${a[i]:-0} > 10#${b[i]:-0} )) && return 0
    (( 10#${a[i]:-0} < 10#${b[i]:-0} )) && return 1
  done
  return 0
}

find_immich_go() {
  local c home=""
  if [[ -n "${SUDO_USER:-}" ]] && command -v getent >/dev/null; then home="$(getent passwd "$SUDO_USER" | cut -d: -f6)"; fi
  for c in "$IG" "$(command -v immich-go || true)" /usr/local/bin/immich-go \
           ${home:+"$home/bin/immich-go" "$home/.local/bin/immich-go" "$home/go/bin/immich-go"}; do
    [[ -n "$c" && -x "$c" ]] && { IG="$c"; break; }
  done
  [[ -n "$IG" && -x "$IG" ]] || die "immich-go not found: install it (RUNBOOK step 7) or give --immich-go PATH"
  local v
  v="$("$IG" version 2>&1 | grep -oE '[0-9]+\.[0-9]+\.[0-9]+' | head -n 1 || true)"
  if [[ -z "$v" ]]; then
    warn "couldn't tell immich-go's version; it needs $MIN_IMMICH_GO or newer"
  elif ! version_ge "$v" "$MIN_IMMICH_GO"; then
    die "immich-go $v is too old: $MIN_IMMICH_GO or newer reads the key without showing it (RUNBOOK step 7)"
  fi
}

declare -A RESULT
FAILED=0

# run_upload <step> <immich-go upload arguments...>: tries until an attempt has no errors, or uploads nothing new.
run_upload() {
  local step="$1"; shift
  local attempt logf rc uploaded errors total=0 gentle=()
  for (( attempt = 1; attempt <= RETRIES; attempt++ )); do
    logf="$DIR/logs/$step-$(date +%Y%m%d-%H%M%S)-$attempt.log"
    # Server errors came from load on the pilot: go easier on the server after the first attempt.
    (( attempt == 1 )) || gentle=(--concurrent-tasks=2)
    log "$step: immich-go, attempt $attempt of $RETRIES (log: $logf)"
    set +e
    IMMICH_GO_UPLOAD_API_KEY="$KEY" "$IG" upload "$@" --server="$SERVER" --no-ui --on-errors=continue \
      --log-file="$logf" "${gentle[@]}" 2>&1 | redact
    rc="${PIPESTATUS[0]}"
    set -e
    redact_file "$logf"
    uploaded="$(grep -cE 'msg="?(uploaded successfully|server asset upgraded)' "$logf" 2>/dev/null || true)"
    errors="$(grep -c 'level=ERROR' "$logf" 2>/dev/null || true)"
    uploaded="${uploaded:-0}" errors="${errors:-0}"
    total=$(( total + uploaded ))
    log "$step: attempt $attempt uploaded $uploaded new, $errors errors (immich-go exit $rc)"
    if (( rc == 0 && errors == 0 )); then
      state_set "DONE_$step" "$(now)"
      RESULT[$step]="done: $total uploaded this run, no errors"
      return 0
    fi
    if (( attempt > 1 && uploaded == 0 )); then
      warn "$step: nothing new on this attempt; trying again won't help"
      break
    fi
    (( attempt == RETRIES )) || { log "waiting ${RETRY_WAIT}s before trying again"; sleep "$RETRY_WAIT"; }
  done
  RESULT[$step]="NOT finished: $total uploaded this run, $errors errors left (see $logf: grep level=ERROR)"
  state_set "ERRORS_$step" "$errors"
  FAILED=1
  return 1
}

# ---------------------------------------------------------------------------------------------- iCloud
icloudpd() {
  local tty=(-i) adp=()
  [[ -t 0 && -t 1 ]] && tty=(-it)
  (( ADP )) && adp=(--adp-web-access)
  # Global options, then the account. console is the only password source: the person types it, it's
  # never stored. The session (cookies) lands in $SESSION, root-only, and --finish deletes it.
  docker run --rm "${tty[@]}" -v "$SESSION:/config" -v "$SOURCE:/data" -e TZ="${TZ:-UTC}" "$ICLOUDPD_IMAGE" \
    icloudpd --password-provider console --mfa-provider console --no-progress-bar --log-level info \
    --username "$APPLE_ID" --cookie-directory /config "${adp[@]}" "$@"
}

icloud_download() {
  [[ -n "$APPLE_ID" ]] || die "--apple-id is needed for iCloud (the person's Apple Account email)"
  command -v docker >/dev/null || die "docker is needed for icloudpd"
  install -d -m 700 "$SESSION" "$SOURCE"
  access_open "$ID_SESSION" "$PERSON's iCloud sign-in session (cookies, not the password), kept in $SESSION" \
    --close "rm -rf -- $(printf '%q' "$SESSION")"
  log "iCloud: $PERSON signs in ($APPLE_ID). They type their password and the code from their iPhone;"
  log "        neither is stored. Needs 'Access iCloud Data on the Web' on (iPhone: Settings > [name] > iCloud)."
  [[ -t 0 ]] || die "signing in to iCloud needs a terminal: run this in an interactive ssh session"
  icloudpd --auth-only || die "iCloud sign-in didn't work (see above)"
  local libs lib sub owner rc=1 attempt sizes=(--size original)
  (( WITH_EDITED )) && sizes+=(--size adjusted)
  libs="$(icloudpd --list-libraries 2>&1 | grep -oE '\b(PrimarySync|SharedSync-[A-Za-z0-9-]+)\b' | sort -u || true)"
  [[ -n "$libs" ]] || die "icloudpd listed no photo libraries for $APPLE_ID"
  for lib in $libs; do
    case "$lib" in PrimarySync) sub=personal ;; *) sub=shared ;; esac
    [[ $LIBRARY == all || $LIBRARY == "$sub" ]] || continue
    if [[ $sub == shared ]]; then
      # One owner per photo: the Shared Library goes into one person's account; the other parent sees it
      # through Immich partner sharing instead of a second copy.
      install -d -m 700 "$STATE_ROOT/shared-libraries"
      owner="$(cat "$STATE_ROOT/shared-libraries/$lib" 2>/dev/null || true)"
      if [[ -n "$owner" && "$owner" != "$PERSON" ]]; then
        warn "iCloud Shared Library $lib was already imported for $owner: skipped (share it with Immich partner sharing)"
        continue
      fi
      echo "$PERSON" > "$STATE_ROOT/shared-libraries/$lib"
    fi
    for (( attempt = 1; attempt <= RETRIES; attempt++ )); do
      log "iCloud: downloading the $sub library into $SOURCE/$sub (attempt $attempt of $RETRIES)"
      set +e
      icloudpd --directory "/data/$sub" --library "$lib" "${sizes[@]}" --live-photo-size original 2>&1 \
        | tee -a "$DIR/logs/icloud-$(date +%Y%m%d).log"
      rc="${PIPESTATUS[0]}"
      set -e
      (( rc == 0 )) && break
      (( attempt == RETRIES )) || sleep "$RETRY_WAIT"
    done
    if (( rc != 0 )); then
      RESULT[download]="NOT finished: the $sub library stopped with errors (icloudpd exit $rc); run again to resume"
      FAILED=1
      return 1
    fi
  done
  state_set DONE_download "$(now)"
  RESULT[download]="done: originals in $SOURCE"
}

# ---------------------------------------------------------------------------------------------- the steps
log "Photos for $PERSON from $FROM: $SOURCE -> $SERVER (steps: $STEPS)"

if want download; then
  if [[ $FROM != icloud ]]; then RESULT[download]="not needed for $FROM"
  elif done_before download; then RESULT[download]="done before ($(state_get DONE_download))"
  else icloud_download || true
  fi
fi

if want main; then
  if done_before main; then
    RESULT[main]="done before ($(state_get DONE_main))"
  elif [[ -n "${RESULT[download]:-}" && "${RESULT[download]}" == NOT* ]]; then
    RESULT[main]="skipped: the download isn't finished"
  else
    find_immich_go
    if [[ $FROM == takeout ]]; then
      shopt -s nullglob
      inputs=("$SOURCE"/*.zip)
      shopt -u nullglob
      [[ -d "$SOURCE" && ${#inputs[@]} -gt 0 ]] || inputs=("$SOURCE")
      partner=(--include-partner=false)
      (( INCLUDE_PARTNER )) && partner=(--include-partner=true)
      # --include-unmatched: photos whose Takeout .json went missing are uploaded too, not silently skipped.
      run_upload main from-google-photos --include-unmatched "${partner[@]}" "${EXTRA[@]}" "${inputs[@]}" || true
    else
      run_upload main from-folder --folder-as-album=NONE "${EXTRA[@]}" "$SOURCE" || true
    fi
  fi
fi

if want clips; then
  if done_before clips; then
    RESULT[clips]="done before ($(state_get DONE_clips))"
  else
    log "clips: looking for photos and videos without a file extension in $SOURCE"
    # Removed only if it's ours (the marker live-clips.py writes): hard links and copies, the originals stay.
    access_open "$ID_STAGING" "Copies of $PERSON's Live Photo clips staged for upload in $STAGING" \
      --close "[ ! -f $(printf '%q' "$STAGING/.obento-staging") ] || rm -rf -- $(printf '%q' "$STAGING")"
    python3 -I "$SCRIPTS/live-clips.py" stage "$SOURCE" "$STAGING"
    staged=$(( $(wc -l < "$STAGING/manifest.tsv") - 1 ))
    if (( staged == 0 )); then
      state_set DONE_clips "$(now)"
      RESULT[clips]="none found"
    else
      find_immich_go
      run_upload clips from-folder --folder-as-album=NONE "$STAGING/files" || true
    fi
  fi
fi

if want link && [[ -f "$STAGING/manifest.tsv" ]]; then
  log "link: Live Photo clips to their stills"
  if python3 -I "$SCRIPTS/live-clips.py" link "$STAGING" --key-file "$KEY_STORE" --url "$SERVER" --apply; then
    RESULT[link]="checked (run again later if some were waiting for Immich)"
  else
    RESULT[link]="FAILED (see above)"; FAILED=1
  fi
fi

if want verify; then
  log "verify: counting $SOURCE independently and comparing with Immich"
  set +e
  python3 -I "$SCRIPTS/verify-takeout.py" "$SOURCE" --env "$ENV_FILE" --key-file "$KEY_STORE" --url "$SERVER" \
    --out "$DIR/missing.txt"
  rc=$?
  set -e
  case $rc in
    0) RESULT[verify]="everything accounted for" ;;
    2) RESULT[verify]="$(grep -c . "$DIR/missing.txt") files not in Immich: $DIR/missing.txt"; FAILED=1 ;;
    *) RESULT[verify]="FAILED (see above)"; FAILED=1 ;;
  esac
  state_set LAST_VERIFY "$(now): ${RESULT[verify]}"
fi

# ---------------------------------------------------------------------------------------------- summary
echo
log "Summary for $PERSON"
for s in download main clips link verify; do
  [[ -n "${RESULT[$s]:-}" ]] && printf '  %-9s %s\n' "$s" "${RESULT[$s]}"
done
cat <<EOF

Next:
  - Duplicates (edited and original copies, "(1)" files): Immich > Utilities > Review duplicates, once its
    Duplicate Detection job has run. Nothing is deleted automatically; RUNBOOK step 7 says how to choose.
  - Run the same command again to carry on after errors; 'obento migrate photos --person $PERSON --status'.
  - When the family has signed off: 'obento migrate photos --person $PERSON --finish'.
EOF
exit "$FAILED"
