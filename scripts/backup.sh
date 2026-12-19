#!/usr/bin/env bash
# Daily off-site backup to Backblaze B2 with restic (13:30, while nobody sleeps next to the drives).
#   sudo scripts/backup.sh --init     # first time: create the repo + enable the daily, monthly and quarterly timers
#   sudo scripts/backup.sh            # run a backup now
#   sudo scripts/backup.sh --verify   # deep check: read 5% of the repo's data back from B2
#
# What gets backed up: Immich originals + a fresh Postgres dump, Vaultwarden, OpenCloud, the mail archive, calendars, notes, chat, the
# settings (/etc/obento) and the repo clone. Thumbnails/transcodes and the mail search index are skipped (they're
# rebuilt).
set -euo pipefail
source "$(dirname "$(readlink -f "$0")")/lib.sh"
require_root
load_env
export RESTIC_REPOSITORY RESTIC_PASSWORD AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY
# systemd gives no $HOME, and without a local cache restic downloads its index from B2 on every run.
export RESTIC_CACHE_DIR="${RESTIC_CACHE_DIR:-/var/cache/restic}"

DUMP_DIR="${SSD_DATA}/immich/db-dumps"
if zfs list "$POOL_NAME/backups" >/dev/null 2>&1; then DUMP_DIR="/$POOL_NAME/backups/immich-db"; fi
install -d -m 700 "$DUMP_DIR"

trap 'notify urgent "Backup FAILED" "restic backup failed at line $LINENO — journalctl -u obento-backup"' ERR

case "${1:-}" in
  --init)
    restic snapshots >/dev/null 2>&1 || restic init
    systemctl enable --now obento-backup.timer obento-verify.timer obento-restore-test.timer
    log "Repository ready; daily backup, monthly read-back check and quarterly restore test enabled."
    warn "Store RESTIC_PASSWORD in Vaultwarden AND on paper. Without it the backup is unreadable."
    exit 0 ;;
  --verify)
    restic check --read-data-subset=5%
    notify low "Backup verify OK" "Read back 5% of B2 data successfully"
    exit 0 ;;
esac

log "Dumping Immich database"
docker exec immich_postgres pg_dumpall --clean --if-exists --username=postgres \
  | gzip > "$DUMP_DIR/immich-$(date +%F).sql.gz"
find "$DUMP_DIR" -name 'immich-*.sql.gz' -mtime +14 -delete

PATHS=("$IMMICH_UPLOAD_LOCATION/library" "$IMMICH_UPLOAD_LOCATION/upload" "$IMMICH_UPLOAD_LOCATION/profile"
       "$DUMP_DIR" /etc/obento /opt/obento)
# The clone too (install.sh and the docs), so a rebuild doesn't depend on GitHub (docs/HANDOVER.md).
REPO_PATH="$(cat /opt/obento/repo-path 2>/dev/null || true)"
for p in "$REPO_PATH" "$SSD_DATA/vaultwarden" "/$POOL_NAME/vaultwarden" "$SSD_DATA/opencloud/config" "${OPENCLOUD_DATA:-}" \
         "${MAIL_LOCATION:-}" "$SSD_DATA/mail/auth" "${KIDS_DATA:-$SSD_DATA/kids}" \
         "${CALENDAR_DATA:-$SSD_DATA/calendar}/collections"; do
  [[ -n "$p" && -d "$p" ]] && PATHS+=("$p")
done
# Notes (module notes): a consistent copy of nori's database, because the live file can be mid-write. Only the
# copies are backed up; two days of them stay on the server. A failed copy is reported but doesn't stop the rest.
# Voice notes' audio (recordings/) and attached files (attachments/) are backed up as they are: each file is
# written once and never changes.
if docker ps --format '{{.Names}}' | grep -qx nori; then
  NOTES_DIR="${NOTES_DATA:-$SSD_DATA/notes}"
  find "$NOTES_DIR/backups" -name 'nori-*.db' -mtime +1 -delete 2>/dev/null || true
  if docker exec nori nori backup "/data/backups/nori-$(date +%F-%H%M).db"; then
    PATHS+=("$NOTES_DIR/backups" "$NOTES_DIR/recordings" "$NOTES_DIR/attachments")
  else
    notify high "Notes not backed up" "nori couldn't make a copy of its database; the rest of the backup ran (obento logs nori)"
  fi
fi
# Chat (module chat): Open WebUI's folder (uploads, its search index) with a consistent copy of its database
# (chats and accounts) next to the live file, which can be mid-write. Two days of copies stay on the server.
if docker ps --format '{{.Names}}' | grep -qx open-webui; then
  CHAT_DIR="${CHAT_DATA:-$SSD_DATA/chat}"
  find "$CHAT_DIR/backups" -name 'webui-*.db' -mtime +1 -delete 2>/dev/null || true
  if docker exec open-webui python3 -c "import os, sqlite3, sys; os.makedirs('/app/backend/data/backups', exist_ok=True); sqlite3.connect('/app/backend/data/webui.db').backup(sqlite3.connect(sys.argv[1]))" \
       "/app/backend/data/backups/webui-$(date +%F-%H%M).db"; then
    PATHS+=("$CHAT_DIR")
  else
    notify high "Chat not backed up" "Open WebUI's database couldn't be copied; the rest of the backup ran (obento logs open-webui)"
  fi
fi
# Gametime (module kids): a dump of its database (every answer and session), because the live files can be
# mid-write, and its files (pack pictures and sounds, recordings). Two days of dumps stay on the server.
if docker ps --format '{{.Names}}' | grep -qx gametime-db; then
  GAMETIME_DIR="${GAMETIME_DATA:-$SSD_DATA/gametime}"
  find "$GAMETIME_DIR/backups" -name 'gametime-*.sql.gz' -mtime +1 -delete 2>/dev/null || true
  dump="$GAMETIME_DIR/backups/gametime-$(date +%F-%H%M).sql.gz"
  if docker exec gametime-db pg_dump -U gametime gametime | gzip > "$dump.part" && mv "$dump.part" "$dump"; then
    PATHS+=("$GAMETIME_DIR/backups" "$GAMETIME_DIR/storage")
  else
    rm -f "$dump.part"
    notify high "Gametime not backed up" "its database couldn't be copied; the rest of the backup ran (obento logs gametime-db)"
  fi
fi
EXISTING=(); for p in "${PATHS[@]}"; do [[ -e "$p" ]] && EXISTING+=("$p"); done

log "restic backup"
restic backup --one-file-system=false --exclude-caches --exclude fts-flatcurve --tag nightly "${EXISTING[@]}"
restic forget --tag nightly --keep-daily 14 --keep-weekly 8 --keep-monthly 24 --prune
# Light integrity check every day; deep read-back check monthly via --verify.
restic check

# When the last backup succeeded, for 'obento check' and the heartbeat's backup-age alert.
install -d -m 755 "$OBENTO_STATE"
date +%s > "$OBENTO_STATE/last-backup"

summary="$(restic snapshots --latest 1 --compact | tail -3 | head -1)"
notify low "Backup OK" "$summary"
