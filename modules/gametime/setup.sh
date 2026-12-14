#!/usr/bin/env bash
# Finishes the gametime module once it runs (RUNBOOK "Gametime"):
#   the parent login   asked for when none is set yet; it opens the children's screens and the dashboard
#   the lessons        the database's tables, every pack in the clone's packs/ and the children (pnpm bootstrap)
# Safe to re-run: the login is kept, and packs already imported are skipped.
#
# Usage: sudo obento setup gametime              (after 'obento up' with gametime in MODULES)
#        sudo obento setup gametime --password   (choose a new parent login)
source "$(dirname "$0")/../../scripts/lib.sh"
source "$(dirname "$0")/../../scripts/modules.sh"
require_root
load_env

module_on gametime || die "Add gametime to MODULES in .env first, then 'obento update && obento up' (RUNBOOK \"Gametime\")."
docker ps --format '{{.Names}}' | grep -qx gametime || die "gametime isn't running: 'obento up' first (it builds from GAMETIME_SOURCE)."
APP_ENV="${GAMETIME_DATA:-$SSD_DATA/gametime}/secrets/app.env"
[[ -s "$APP_ENV" ]] || die "$APP_ENV is missing: 'obento update' makes it."

# The login is asked for on the terminal (never on the command line or in the logs), hashed inside the app's
# own container with its bcrypt, and kept in app.env with the hash in single quotes, so compose takes its $s
# literally.
if [[ "${1:-}" == --password ]] || ! grep -q '^PARENT_PASSWORD_HASH=' "$APP_ENV"; then
  read -rp "Parent username for Gametime [parent]: " user || true
  user="${user:-parent}"
  [[ "$user" =~ ^[A-Za-z0-9._-]+$ ]] || die "Use letters, numbers, '.', '_' or '-' in the username."
  read -rsp "Parent password (at least 10 characters): " pw1 || true; echo
  read -rsp "Again: " pw2 || true; echo
  [[ "$pw1" == "$pw2" ]] || die "The passwords don't match; nothing changed."
  (( ${#pw1} >= 10 )) || die "That's shorter than 10 characters; nothing changed."
  hash="$(printf '%s' "$pw1" | docker exec -i gametime node -e \
    'let s = ""; process.stdin.on("data", (d) => (s += d)).on("end", () => console.log(require("bcryptjs").hashSync(s, 10)))')"
  [[ "$hash" == \$2* ]] || die "Couldn't make the password's hash; nothing changed."
  { grep -v -e '^PARENT_USERNAME=' -e '^PARENT_PASSWORD_HASH=' "$APP_ENV"
    printf "PARENT_USERNAME='%s'\nPARENT_PASSWORD_HASH='%s'\n" "$user" "$hash"
  } > "$APP_ENV.new"
  chmod 600 "$APP_ENV.new" && mv "$APP_ENV.new" "$APP_ENV"
  # A new login takes a new container (its settings are read when it's created).
  "$(dirname "$0")/../../scripts/obento" up gametime
  for _ in $(seq 30); do curl -s -o /dev/null -m 2 http://127.0.0.1:3017/gametime/api/health && break; sleep 2; done
fi

log "Loading the lessons (database tables, the packs in GAMETIME_SOURCE/packs, the children)"
docker exec gametime pnpm bootstrap
log "Gametime is at https://$(host_name kids).$APPS_DOMAIN/gametime/ (and on the kids' page)"
