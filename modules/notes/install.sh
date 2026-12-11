# shellcheck shell=bash
# Module notes: run by install.sh (helpers from install.sh and scripts/lib.sh; MODULE_DIR is this folder).
# Prepares nori's data folder (owned by the container's user, 10001) and its public address. RUNBOOK "Notes".

notes_src="${NOTES_SOURCE:-}"
if [[ -z "$notes_src" || ! -f "$notes_src/Dockerfile" ]]; then
  warn "Notes: NOTES_SOURCE in .env must point at a clone of nori (RUNBOOK \"Notes\"); 'obento up' can't build it until then."
fi

# The database and its nightly copies: their own pool dataset when on the pool (snapshots, backup).
notes_dir="${NOTES_DATA:-$SSD_DATA/notes}"
if [[ "$notes_dir" == "/$POOL_NAME/notes" ]] && zpool list "$POOL_NAME" >/dev/null 2>&1 \
   && ! zfs list "$POOL_NAME/notes" >/dev/null 2>&1; then
  log "Creating dataset $POOL_NAME/notes"
  zfs create "$POOL_NAME/notes"
fi
install -d -m 700 -o 10001 -g 10001 "$notes_dir" "$notes_dir/backups"
install -d -m 755 "$SSD_DATA/notes-ollama"

# The address people open; nori only answers requests for it (and refuses to start without it).
install -d -m 755 /opt/obento/generated
notes_env="$(mktemp)"
printf 'NORI_PUBLIC_URL=https://%s.%s\n' "$(host_name notes)" "$APPS_DOMAIN" > "$notes_env"
install_conf 644 root "$notes_env" /opt/obento/generated/notes.env
rm -f "$notes_env"

log "Notes: after 'obento up', 'sudo obento setup notes' downloads the search model and sets the password"
