#!/usr/bin/env bash
# Usage: obento drive connect <person> | obento drive upload <folder> --user <name> [options]
#
# The Google Drive import (RUNBOOK step 8): connect someone's Drive read-only as an rclone remote, and upload a
# copied folder into their OpenCloud account. OpenCloud finishes each upload in the background, so the copy's own
# error count isn't trusted: 'rclone check' against OpenCloud decides whether everything arrived, and missing
# files are sent again. Runs as you (your rclone remotes), not root.
set -euo pipefail

SCRIPTS="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ACCESS="${OBENTO_ACCESS_CMD:-$SCRIPTS/access.sh}"
OVERRIDE="${OBENTO_COMPOSE_OVERRIDE:-/opt/obento/compose/docker-compose.override.yml}"

usage() {
  cat <<'EOF'
Usage: obento drive <command>

  connect <person> [--remote NAME]
                        connect <person>'s Google Drive, read-only, as the rclone remote gdrive-<person>
                        (uses GDRIVE_CLIENT_ID and GDRIVE_CLIENT_SECRET from ~/obento/.env when set,
                        otherwise asks for this household's own Google client; RUNBOOK step 8)
  upload <folder> --user <OpenCloud user> [options]
                        upload a folder into that person's OpenCloud, then check every file arrived
      --to FOLDER       folder in their OpenCloud (default "Google Drive")
      --url URL         OpenCloud's address (default: the one install.sh set up)
      --vendor NAME     how rclone talks to OpenCloud: infinitescale (default) or owncloud
      --transfers N     files sent at once (default 8)
      --rounds N        upload-and-check rounds before giving up (default 4)
      --settle SECONDS  wait before each check, while OpenCloud finishes processing (default 120)

'upload' needs OPENCLOUD_APP_TOKENS=true (RUNBOOK step 8) and asks for an app token, which isn't saved.
Run it in tmux: a large Drive takes hours.
EOF
}

die() { printf 'obento drive: %s\n' "$*" >&2; exit 1; }
say() { printf '%s %s\n' "$(date +%H:%M)" "$*"; }

# setting <NAME>: a value from ~/obento/.env, read without running the file (it's the user's own copy).
setting() {
  local file="${OBENTO_ENV:-}" v
  [[ -n "$file" ]] || file="$(cat /opt/obento/repo-path 2>/dev/null)/.env"
  [[ -r "$file" ]] || return 0
  v="$(sed -n "s/^$1=//p" "$file" | tail -1)"
  v="${v%\"}"; v="${v#\"}"; v="${v%\'}"; v="${v#\'}"
  printf '%s' "$v"
}

cmd_connect() {
  local person="${1:-}" remote="" id secret
  [[ -n "$person" && "$person" != -* ]] || die "use: obento drive connect <person>"
  shift
  [[ "$person" =~ ^[a-z0-9][a-z0-9_-]*$ ]] || die "'$person': use a short lowercase name, like alex"
  while (( $# )); do
    case "$1" in
      --remote) remote="${2:?}"; shift 2 ;;
      *)        die "unknown option '$1'" ;;
    esac
  done
  remote="${remote:-gdrive-$person}"
  command -v rclone >/dev/null || die "rclone isn't installed (sudo ./install.sh installs it)"
  if rclone listremotes | grep -qx "$remote:"; then
    if rclone lsd "$remote:" --max-depth 1 >/dev/null 2>&1; then
      echo "$remote is already connected. To sign in again: rclone config reconnect $remote:"
      return
    fi
    echo "$remote exists but can't read Drive (sign-in expired?); signing in again."
  else
    id="$(setting GDRIVE_CLIENT_ID)"; secret="$(setting GDRIVE_CLIENT_SECRET)"
    if [[ -n "$id" && -n "$secret" ]]; then
      echo "Using the Google client from GDRIVE_CLIENT_ID in .env."
    else
      echo "No GDRIVE_CLIENT_ID in ~/obento/.env: use this household's own Google client (RUNBOOK step 8, 1)."
      read -rp "Client ID: " id
      read -rsp "Client secret (not shown): " secret; echo
      [[ -n "$id" && -n "$secret" ]] || die "both are needed"
    fi
    # drive.readonly: sees everything, can change nothing.
    rclone config create "$remote" drive scope=drive.readonly client_id="$id" client_secret="$secret" \
      --non-interactive >/dev/null
  fi
  cat <<EOF

Now sign in to $person's Google account. rclone asks a few questions:
  - "Use web browser to automatically authenticate?": n
  - it prints a command, rclone authorize "drive" "...": run it on a computer with a browser and rclone
    (on a Mac: brew install rclone), sign in as $person, allow access ("Continue" if Google says it hasn't
    verified the app), and paste what it prints back here
  - "Configure this as a Shared Drive?": n

EOF
  rclone config reconnect "$remote:"
  rclone lsd "$remote:" --max-depth 1 >/dev/null || die "$remote still can't read Drive; run 'obento drive connect $person' again"
  "$ACCESS" open "$remote" "Read-only access to $person's Google Drive (rclone remote $remote of $(id -un))" \
    --close "sudo -u $(printf %q "$(id -un)") -H rclone config delete $(printf %q "$remote")" \
    --manual "In $person's Google account, myaccount.google.com > Security > Your connections to third-party apps: remove the app's access" \
    || echo "Couldn't record the connection with 'obento access'." >&2
  echo "Connected. How much is there: rclone size $remote:   Takeout exports: obento takeout pull $person"
}

cmd_upload() {
  local src="${1:-}" user="" to="Google Drive" url="" vendor=infinitescale transfers=8 rounds=4 settle=120
  [[ -n "$src" && "$src" != -* ]] || die "use: obento drive upload <folder> --user <OpenCloud user>"
  shift
  while (( $# )); do
    case "$1" in
      --user)      user="${2:?}"; shift 2 ;;
      --to)        to="${2:?}"; shift 2 ;;
      --url)       url="${2:?}"; shift 2 ;;
      --vendor)    vendor="${2:?}"; shift 2 ;;
      --transfers) transfers="${2:?}"; shift 2 ;;
      --rounds)    rounds="${2:?}"; shift 2 ;;
      --settle)    settle="${2:?}"; shift 2 ;;
      *)           die "unknown option '$1'" ;;
    esac
  done
  [[ -d "$src" ]] || die "no folder $src"
  [[ -n "$user" ]] || die "say whose OpenCloud: --user <OpenCloud user name>"
  [[ "$vendor" =~ ^(infinitescale|owncloud)$ ]] || die "--vendor is infinitescale or owncloud"
  [[ "$transfers$rounds$settle" =~ ^[0-9]+$ ]] || die "--transfers, --rounds and --settle take numbers"
  command -v rclone >/dev/null || die "rclone isn't installed (sudo ./install.sh installs it)"
  if [[ -z "$url" ]]; then
    [[ -r "$OVERRIDE" ]] || die "OpenCloud's address isn't set up yet; give it with --url"
    url="$(sed -n 's/^ *OC_URL: *//p' "$OVERRIDE" | head -1)"
    [[ -n "$url" ]] || die "OpenCloud isn't on (module opencloud); give its address with --url"
    grep -q PROXY_ENABLE_APP_AUTH "$OVERRIDE" \
      || die "app tokens are off: set OPENCLOUD_APP_TOKENS=true in ~/obento/.env, then 'obento update && obento up opencloud'"
  fi
  "$ACCESS" open opencloud-app-tokens || echo "Couldn't record the app tokens with 'obento access'." >&2

  local pass="${RCLONE_CONFIG_OCUPLOAD_PASS:-}" token
  if [[ -z "$pass" ]]; then
    echo "Create an app token for $user (valid 3 days), and paste it here:"
    echo "  sudo docker exec opencloud opencloud auth-app create --user-name=$user --expiration=72h"
    read -rsp "Token (not shown): " token; echo
    [[ -n "$token" ]] || die "no token"
    pass="$(printf %s "$token" | rclone obscure -)"
    unset token
  fi
  # A remote that exists only in this process's environment: nothing is written to rclone's config.
  export RCLONE_CONFIG_OCUPLOAD_TYPE=webdav RCLONE_CONFIG_OCUPLOAD_VENDOR="$vendor" \
    RCLONE_CONFIG_OCUPLOAD_URL="${url%/}/remote.php/webdav" RCLONE_CONFIG_OCUPLOAD_USER="$user" \
    RCLONE_CONFIG_OCUPLOAD_PASS="$pass"
  rclone lsd ocupload: >/dev/null || die "OpenCloud refused the sign-in for $user (wrong user, or the token expired)"

  local log="$HOME/opencloud-upload-$user.log" report="$HOME/opencloud-upload-$user.check" round=1 left progress=()
  [[ -t 1 ]] && progress=(--progress) || progress=(--stats 5m --stats-one-line --stats-log-level NOTICE)
  say "Uploading $src to $user's OpenCloud, folder \"$to\" (log: $log)"
  while :; do
    # Copies only what isn't there yet (same size and date), so each round sends what's still missing.
    rclone copy "$src" "ocupload:$to" --transfers "$transfers" --checkers 16 --order-by size,mixed,50 \
      --retries 3 --low-level-retries 20 --log-file "$log" --log-level INFO "${progress[@]}" \
      || say "rclone reported errors in round $round; OpenCloud is often still processing those files. Checking."
    say "Waiting $settle s for OpenCloud to finish processing, then checking every file"
    sleep "$settle"
    # The real test: every file there, same size and checksum (SHA-1 where OpenCloud has it).
    if rclone check "$src" "ocupload:$to" --one-way --combined "$report" 2> "$report.log"; then
      cat "$report.log" >> "$log"
      say "All $(grep -c '^=' "$report") files are in OpenCloud and match. Check passed."
      ! grep -q 'hashes could not be checked' "$report.log" \
        || echo "OpenCloud gave no checksums for some files, so those were compared by size only."
      echo "Open \"$to\" in OpenCloud on the web and spot-check a few files."
      return
    fi
    cat "$report.log" >> "$log"
    left="$(grep -vc '^=' "$report" || true)"
    (( round < rounds )) || break
    say "$left file(s) missing or different after round $round; sending them again"
    # A file that arrived but differs has the same size and date, so 'copy' would skip it: send it by checksum.
    if grep -q '^\*' "$report"; then
      sed -n 's/^\* //p' "$report" > "$report.differ"
      rclone copy "$src" "ocupload:$to" --checksum --files-from-raw "$report.differ" --transfers "$transfers" \
        --retries 3 --low-level-retries 20 --log-file "$log" --log-level INFO || true
    fi
    round=$(( round + 1 ))
  done
  echo "After $rounds rounds, $left file(s) are still missing or different in OpenCloud ('+' missing, '*' different):" >&2
  grep -v '^=' "$report" | head -20 >&2
  echo "Full list: $report   rclone's log: $log   Run the same command again to carry on." >&2
  exit 1
}

cmd="${1:-help}"
(( $# )) && shift
case "$cmd" in
  connect)        cmd_connect "$@" ;;
  upload)         cmd_upload "$@" ;;
  help|-h|--help) usage ;;
  *)              echo "obento drive: unknown command '$cmd'" >&2; usage >&2; exit 2 ;;
esac
