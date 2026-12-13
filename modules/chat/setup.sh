#!/usr/bin/env bash
# Connects Chat to notes (RUNBOOK "Chat"): makes nori's access token for Open WebUI ("chat") and shows what to
# paste into Open WebUI once, so chat can search, read and write notes, linking the notes it mentions. Every
# change chat makes is logged in notes as token:chat and can be undone there.
#
# Usage: sudo obento setup chat               (after 'obento up' with chat and notes in MODULES)
#        sudo obento setup chat --new-token   (replace the token, e.g. if it was lost; paste the new one)
source "$(dirname "$0")/../../scripts/lib.sh"
source "$(dirname "$0")/../../scripts/modules.sh"
require_root
load_env

module_on chat || die "Add chat to MODULES in .env first, then 'obento update && obento up' (RUNBOOK \"Chat\")."
module_on notes || die "Chat links to notes, so the notes module needs to be on too (RUNBOOK \"Notes\")."
for app in nori open-webui; do
  docker ps --format '{{.Names}}' | grep -qx "$app" || die "$app isn't running: 'obento up' first."
done

if docker exec nori nori token list | awk '{print $1}' | grep -qx chat; then
  [[ "${1:-}" == --new-token ]] || {
    log "Chat already has a token for notes. It can't be shown again; 'sudo obento setup chat --new-token' replaces it."
    exit 0
  }
  docker exec nori nori token revoke chat
fi
token="$(docker exec nori nori token create chat 2>/dev/null)"
[[ -n "$token" ]] || die "nori didn't make a token (docker exec nori nori token list)."

cat <<EOT

Chat's token for notes is made. Once, in Chat (https://$(host_name chat).$APPS_DOMAIN, signed in as the admin):

  1. Admin Panel → Settings → External Tools → + (add a connection)
       Type            MCP (Streamable HTTP)
       URL             http://nori:7171/api/mcp
       Authentication  Bearer
       Key             $token
     Save; the connection's check should say it's connected.
  2. Workspace → Models → the model to use with notes (or Admin Panel → Settings → Models) → Tools: tick nori;
     Advanced Params → Function Calling: Native. Save.

Then ask, for example, "what did I write about the dentist?" or "add this to today's page". Chat's changes show in
notes as token:chat and can be undone there. The token is shown only now; it isn't stored anywhere else.
EOT
