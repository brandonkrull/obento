# shellcheck shell=bash
# Module gametime: run by install.sh (helpers from install.sh and scripts/lib.sh; MODULE_DIR is this folder).
if [[ -z "${GAMETIME_SOURCE:-}" || ! -f "$GAMETIME_SOURCE/Dockerfile" ]]; then
  warn "Gametime: GAMETIME_SOURCE in .env must point at a clone of gametime (RUNBOOK \"Gametime\"); 'obento up' can't build it until then."
fi
log "Gametime: after 'obento up', 'sudo obento setup gametime' sets the parent login and loads the lessons"

GAMETIME_DIR="${GAMETIME_DATA:-$SSD_DATA/gametime}"
install -d -m 755 "$GAMETIME_DIR"
install -d -m 700 "$GAMETIME_DIR/secrets" "$GAMETIME_DIR/backups"
# Files the app writes (pack pictures and sounds, recordings) belong to its user, node (1000).
install -d -m 750 -o 1000 -g 1000 "$GAMETIME_DIR/storage"
# The database's password and the key that signs sign-ins, made once and kept (the database keeps the password
# it started with, so it's never replaced here).
if [[ ! -s "$GAMETIME_DIR/secrets/db.env" ]]; then
  ( umask 077
    db_password="$(openssl rand -hex 24)"
    printf 'POSTGRES_PASSWORD=%s\n' "$db_password" > "$GAMETIME_DIR/secrets/db.env"
    printf 'DATABASE_URL=postgres://gametime:%s@gametime-db:5432/gametime\nSESSION_SECRET=%s\n' \
      "$db_password" "$(openssl rand -hex 32)" > "$GAMETIME_DIR/secrets/app.env" )
  log "Made Gametime's database password and sign-in key ($GAMETIME_DIR/secrets)"
fi
