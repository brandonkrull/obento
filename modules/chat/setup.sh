#!/usr/bin/env bash
# Connects Chat to notes (RUNBOOK "Chat"): makes nori's access token for Open WebUI ("chat") and shows what to
# paste into Open WebUI once, so chat can search, read and write notes, linking the notes it mentions. Every
# change chat makes is logged in notes as token:chat and can be undone there.
#
# With --mail, connects Chat to one person's mail instead (module mail): a token that searches and reads only
# that person's archive, never changes it, and writes mail from their own accounts after they say yes
# (--read-only: no writing). It's meant for a model only that person can see.
#
# Usage: sudo obento setup chat               (after 'obento up' with chat and notes in MODULES)
#        sudo obento setup chat --new-token   (replace the token, e.g. if it was lost; paste the new one)
#        sudo obento setup chat --mail <person> [--read-only]  (Chat reads and writes <person>'s mail;
#                                                               again for a new token)
#        sudo obento setup chat --mail-revoke <person>  (Chat stops reading <person>'s mail)
#        sudo obento setup chat --models [model]  (a small model for chat titles, tags, search queries,
#                                                   autocomplete and image prompts: picked from the model
#                                                   server's, or the one named)
source "$(dirname "$0")/../../scripts/lib.sh"
source "$(dirname "$0")/../../scripts/modules.sh"
require_root
load_env

module_on chat || die "Add chat to MODULES in .env first, then 'obento update && obento up' (RUNBOOK \"Chat\")."

case "${1:-}" in
  --mail-revoke)
    person="${2:?Usage: sudo obento setup chat --mail-revoke <person>}"
    exec bash "$(dirname "$0")/../mail/setup.sh" --search-revoke "$person" ;;
  --models)
    # Open WebUI otherwise asks the model being chatted with, usually the large one, for every title and query.
    [[ -n "${MODEL_SERVER:-}" ]] || die "Chat's models are on the model server: set MODEL_SERVER in .env (RUNBOOK \"Model server\")."
    docker ps --format '{{.Names}}' | grep -qx open-webui || die "open-webui isn't running: 'obento up' first."
    picker="$(dirname "$0")/system-model.py"
    model="$(python3 "$picker" pick "http://$MODEL_SERVER:11434" "${2:-}" "${NOTES_TAG_MODEL:-gemma4:e4b}" \
      "${NOTES_OCR_MODEL:-llamaindex/ocria-1}")" || exit 1
    was="$(docker exec -i open-webui python3 - set "$model" < "$picker")" || exit 1
    log "Chat now uses $model for titles, tags, follow-up questions, search queries, autocomplete and image prompts ($was)."
    log "Change it any time in Chat's Admin Panel (Settings, System Model), or run this again with a model's name."
    exit 0 ;;
  --mail)
    person="${2:?Usage: sudo obento setup chat --mail <person> [--read-only]}"
    read_only="${3:-}"
    [[ -z "$read_only" || "$read_only" == --read-only ]] || die "Usage: sudo obento setup chat --mail <person> [--read-only]"
    module_on mail || die "Chat reads the mail archive, so the mail module needs to be on (RUNBOOK \"Mail archive\")."
    apps=(open-webui mail-search)
    [[ -n "$read_only" ]] || apps+=(mail-send)
    for app in "${apps[@]}"; do
      docker ps --format '{{.Names}}' | grep -qx "$app" || die "$app isn't running: 'obento up' first."
    done
    token="$(bash "$(dirname "$0")/../mail/setup.sh" --search-token "$person" ${read_only:+"$read_only"})" || exit 1
    [[ "$token" =~ ^[0-9a-f]{64}$ ]] || die "The mail archive didn't make a token."
    name="${person^}"
    cat <<EOT

$name's mail token for Chat is made (any token $person had before stops working). Once, in Chat
(https://$(host_name chat).$APPS_DOMAIN), signed in as the admin:

  1. Admin Panel → Settings → External Tools → + (add a connection)
       Type            MCP (Streamable HTTP)
       URL             http://mail-search:8080/mcp
       Authentication  Bearer
       Key             $token
       Name            $name's mail
     If the connection has a Visibility or access setting, set it so only $person can use it. Save; the
     connection's check should say it's connected.
  2. Workspace → Models → + (a new model): name it "$name's mail", pick the base model, Tools: tick "$name's
     mail"; Advanced Params → Function Calling: Native; Visibility: Private, shared with $person only. Save.
  3. Signed in as someone else, check that "$name's mail" isn't offered anywhere: anyone who can use the
     tool can read $person's mail.

Then $person picks "$name's mail" and asks, for example, "when did the plumber last email me?" Answers link to
the message in the webmail (mail.$APPS_DOMAIN). Nothing in the archive can be changed from Chat.
EOT
    if [[ -z "$read_only" ]]; then
      cat <<EOT
Chat can also write: "reply to the plumber that Tuesday works". It shows the whole email first and sends it
only when $person says yes, from $person's own accounts (those that can send: RUNBOOK "Writing mail").
A model that misunderstands could still send, so read before saying yes; '--read-only' makes a token that
can't write.
EOT
    fi
    cat <<EOT
'sudo obento setup chat --mail-revoke $person' cuts it off. The token is shown only now.
EOT
    exit 0 ;;
esac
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
