# shellcheck shell=bash
# Module kids: run by install.sh (helpers from install.sh and scripts/lib.sh; MODULE_DIR is this folder).
# Players' progress and files, owned by the app's user (pip, 10001) and private to it.
install -d -m 700 -o 10001 -g 10001 "${KIDS_DATA:-$SSD_DATA/kids}"

# Gametime's source: the main branch of the owner's private repository, fetched with a read-only deploy key made
# here (like nori's for notes), into a copy only this script changes. Without it the other apps run and Gametime
# waits.
GAMETIME_REPO=git@github.com:brandonkrull/gametime.git
GAMETIME_SRC=/var/lib/obento/gametime   # gametime.yml builds from here
GAMETIME_KEY=/etc/obento/gametime-deploy-key
install -d -m 755 /var/lib/obento
[[ -f "$GAMETIME_KEY" ]] || ssh-keygen -q -t ed25519 -N '' -C "obento gametime $(hostname)" -f "$GAMETIME_KEY"
# Its public half where the owner can read it without sudo, to add on GitHub.
install -m 644 "$GAMETIME_KEY.pub" /var/lib/obento/gametime-deploy-key.pub
gametime_fetch() {
  local git=(git -c core.sshCommand="ssh -i $GAMETIME_KEY -o IdentitiesOnly=yes -o UserKnownHostsFile=$MODULE_DIR/known_hosts -o StrictHostKeyChecking=yes")
  if [[ -d "$GAMETIME_SRC/.git" ]]; then
    "${git[@]}" -C "$GAMETIME_SRC" remote set-url origin "$GAMETIME_REPO" &&
      "${git[@]}" -C "$GAMETIME_SRC" fetch -q --depth 1 origin main &&
      "${git[@]}" -C "$GAMETIME_SRC" reset -q --hard FETCH_HEAD && "${git[@]}" -C "$GAMETIME_SRC" clean -qfdx
  else
    rm -rf "$GAMETIME_SRC.new" && "${git[@]}" clone -q --depth 1 --branch main "$GAMETIME_REPO" "$GAMETIME_SRC.new" &&
      mv "$GAMETIME_SRC.new" "$GAMETIME_SRC"
  fi
}
if gametime_fetch; then
  log "Gametime: $(git -C "$GAMETIME_SRC" log -1 --format='%h %s')"
else
  warn "Gametime: couldn't fetch $GAMETIME_REPO. Add this server's key to it as a read-only deploy key (RUNBOOK \"Kids' page\"), then 'obento update':"
  warn "  $(cat "$GAMETIME_KEY.pub")"
  [[ -d "$GAMETIME_SRC/.git" ]] && warn "Gametime: building the copy fetched before."
fi
if [[ -f "$GAMETIME_SRC/Dockerfile" ]]; then
  MODULE_COMPOSE_FILES+=("$MODULE_DIR/gametime.yml")
  log "Kids: after 'obento up', 'sudo obento setup kids' sets Gametime's parent login and loads its lessons"
fi

# Gametime's database, files, nightly dumps and secrets.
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
