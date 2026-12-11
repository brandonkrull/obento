#!/usr/bin/env bash
# Finishes the notes module once its apps run (RUNBOOK "Notes"):
#   the search model     nomic-embed-text, downloaded into notes-ollama when it's missing
#   nori's password      asked for when none is set yet; everyone signs in to notes with it
# Safe to re-run: it only does what's missing.
#
# Usage: sudo obento setup notes               (after 'obento up' with notes in MODULES)
#        sudo obento setup notes --password    (choose a new password; signs out every device)
source "$(dirname "$0")/../../scripts/lib.sh"
source "$(dirname "$0")/../../scripts/modules.sh"
require_root
load_env

module_on notes || die "Add notes to MODULES in .env first, then 'obento update && obento up' (RUNBOOK \"Notes\")."
docker image inspect obento-notes:local >/dev/null 2>&1 || die "nori isn't built yet: 'obento up' first (it builds from NOTES_SOURCE)."
docker ps --format '{{.Names}}' | grep -qx notes-ollama || die "notes-ollama isn't running: 'obento up' first."

if docker exec notes-ollama ollama list | awk 'NR > 1 { print $1 }' | grep -q '^nomic-embed-text'; then
  log "The search model is already downloaded"
else
  log "Downloading the search model (nomic-embed-text, about 300 MB)"
  docker exec notes-ollama ollama pull nomic-embed-text
fi

# nori won't start without a password, so it's set with a one-off container on the same data folder, and
# nori restarted to pick it up. (Asked for on the terminal; never on the command line or in a file.)
if [[ "${1:-}" == --password ]] || ! curl -sf -m 5 http://127.0.0.1:7171/api/session | grep -q '"required":true'; then
  log "Choose the password for notes (at least 10 characters). Setting it signs out every device."
  docker run --rm -it -v "${NOTES_DATA:-$SSD_DATA/notes}:/data" obento-notes:local password set
  docker restart nori >/dev/null
fi
log "Notes are at https://$(host_name notes).$APPS_DOMAIN"
