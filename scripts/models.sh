#!/usr/bin/env bash
# Usage: obento <command> [app...] on a model server (OBENTO_ROLE=models in the clone's .env; RUNBOOK "Model
# server"): a machine with a GPU that runs models for the home server. obento runs here from the clone, as its
# owner, with Docker Compose: no install.sh, root, system services, alerts or addresses on this machine. It keeps
# itself up to date with a timer of the owner's and tells the home server how that went (models-updates.sh).
set -euo pipefail

REPO_DIR="$(cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/.." && pwd)"
ENV_FILE="$REPO_DIR/.env"
# shellcheck source=lib.sh
source "$REPO_DIR/scripts/lib.sh"
# shellcheck source=modules.sh
source "$REPO_DIR/scripts/modules.sh"
# shellcheck source=models-updates.sh
source "$REPO_DIR/scripts/models-updates.sh"
load_env
[[ "$(obento_role)" == models ]] || die "$ENV_FILE doesn't say OBENTO_ROLE=models."
modules_valid

usage() {
  cat <<'EOF'
Usage: obento <command> [app...]

This is a model server: it runs models on its GPU for the home server (the modules in MODULES: ollama, speech,
llm, voice). Apps are the names 'obento apps' lists; leave them out to act on all of them. It updates itself
every night (UPDATES=manual in .env turns that off) and tells the home server how that went.

Commands:
  up [app...]           start (or apply changes to) apps, building those built here; without apps, also
                        removes those of modules turned off
  down                  stop and remove all apps (models are kept)
  stop [app...]         stop apps without removing them
  restart [app...]      restart apps
  status                list apps and whether they're running
  check                 whether each app answers on its port, and how the last update went
  logs [-f] [app...]    show recent logs; -f keeps following
  update                get the latest setup (git pull here); then 'obento up'
  update --auto         both, as the nightly update does: 'obento up' only when something changed
  upgrade [app...]      download newer app versions (images), then restart what changed
  apps                  list app names
  modules               list the modules and which are on (MODULES in .env)
  setup <module>        download a module's models (ollama: OLLAMA_MODELS); safe to re-run
  help                  show this help

Runs docker compose as you from compose/ in this clone, with the settings in .env here.
EOF
}

compose() {
  local files=() f
  while read -r f; do files+=(-f "$f"); done < <(compose_files "$REPO_DIR/compose")
  [[ -n "$(modules_on)" ]] || die "No modules are on: set MODULES in $ENV_FILE (for example MODULES=ollama,speech,llm)."
  docker compose -p obento-models --project-directory "$REPO_DIR/compose" --env-file "$ENV_FILE" "${files[@]}" "$@"
}

list_modules() {
  local dir m on
  for dir in "$MODULES_DIR"/*/; do
    m="$(basename "$dir")"
    [[ "$(module_conf "$m" ROLE)" == models ]] || continue
    on="   "; module_on "$m" && on="on "
    printf '%s %-10s %s\n' "$on" "$m" "$(module_conf "$m" DESCRIPTION)"
  done
  echo "Change MODULES in $ENV_FILE, then 'obento up'."
}

# check: each module's CHECK ("<app>:<url>") answers, the status app too, and the last update went well.
check() {
  local m entry app url code bad=0
  check_updates || bad=1
  for m in $(modules_on); do
    for entry in $(module_conf "$m" CHECK); do
      app="${entry%%:*}"; url="${entry#*:}"
      code="$(curl -s -o /dev/null -m 10 -w '%{http_code}' "$url" 2>/dev/null)" || true
      if [[ "$code" =~ ^[23] ]]; then
        printf 'ok    %-8s %s\n' "$app" "$url"
      else
        printf 'FAIL  %-8s %s (%s)\n' "$app" "$url" "${code/#000/no answer}"
        bad=1
      fi
    done
  done
  url="http://127.0.0.1:${STATUS_PORT:-11400}/status.json"
  code="$(curl -s -o /dev/null -m 10 -w '%{http_code}' "$url" 2>/dev/null)" || true
  if [[ "$code" =~ ^[23] ]]; then printf 'ok    %-8s %s\n' status "$url"
  else printf 'warn  %-8s %s (%s): the home server can'"'"'t see how updates went\n' status "$url" "${code/#000/no answer}"; fi
  return "$bad"
}

cmd="${1:-help}"
(( $# )) && shift
case "$cmd" in
  up)               write_status
                    if (( $# )); then compose up -d --build "$@"
                    else compose up -d --build --remove-orphans; record_applied; ensure_timer; fi ;;
  down)             (( $# == 0 )) || die "'down' acts on all apps; use 'stop <app>' for one"
                    compose down ;;
  stop|restart)     compose "$cmd" "$@" ;;
  status|ps)        compose ps --all ;;
  check)            check ;;
  logs)             follow=(); [[ "${1:-}" == -f ]] && { follow=(--follow); shift; }
                    compose logs --tail 200 "${follow[@]}" "$@" ;;
  update)           update "$@" ;;
  upgrade)          compose pull --ignore-pull-failures "$@" && compose up -d "$@" ;;
  apps)             compose config --services ;;
  modules)          list_modules ;;
  setup)            m="${1:-}"
                    if [[ -z "$m" ]] || ! module_on "$m"; then die "Use 'obento setup <module>' with a module that's on: $(modules_on | tr '\n' ' ')"; fi
                    [[ -x "$MODULES_DIR/$m/setup.sh" ]] || die "Module $m has nothing to set up."
                    exec "$MODULES_DIR/$m/setup.sh" ;;
  help|-h|--help)   usage ;;
  *)                echo "obento: unknown command '$cmd' on a model server" >&2; usage >&2; exit 2 ;;
esac
