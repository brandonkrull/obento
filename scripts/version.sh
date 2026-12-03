#!/usr/bin/env bash
# Usage: obento version [--freeze]
#   What this server runs: the obento commit install.sh last installed, and each running app's exact image.
#   --freeze prints those images as a compose/versions.env, to pin every server to them (RUNBOOK "Updating
#   several servers"). Runs as root (Docker); 'obento version' adds sudo.
set -euo pipefail

OBENTO_DIR="${OBENTO_DIR:-/opt/obento}"
COMPOSE_DIR="$OBENTO_DIR/compose"
freeze=false
case "${1:-}" in
  "") ;;
  --freeze) freeze=true ;;
  *) echo "Usage: obento version [--freeze]" >&2; exit 2 ;;
esac

# repo_of <image ref>: the repository without tag or digest, Docker Hub's prefixes dropped (for comparing).
repo_of() {
  local r="${1%%@*}"
  [[ "${r##*/}" == *:* ]] && r="${r%:*}"
  r="${r#docker.io/}"; r="${r#library/}"
  printf '%s\n' "$r"
}

# The app containers: service, configured image, image ID.
mapfile -t rows < <(docker ps --filter label=com.docker.compose.project=obento \
  --format '{{.Label "com.docker.compose.service"}}' | sort -u | while read -r svc; do
    id="$(docker ps -q --filter label=com.docker.compose.project=obento \
      --filter "label=com.docker.compose.service=$svc" | head -1)"
    docker inspect -f "$svc {{.Config.Image}} {{.Image}}" "$id"
  done)

commit="$(head -1 "$OBENTO_DIR/commit" 2>/dev/null || echo unknown)"
dirty="$(sed -n 2p "$OBENTO_DIR/commit" 2>/dev/null || true)"
pinned="no (the tags in the compose files)"
[[ -f "$COMPOSE_DIR/versions.env" ]] && pinned="yes ($COMPOSE_DIR/versions.env)"

if ! (( ${#rows[@]} )); then
  $freeze || printf 'obento commit: %s%s\n' "$commit" "${dirty:+ ($dirty)}"
  echo "obento: no apps running; 'obento up' first" >&2
  exit 1
fi

if $freeze; then
  cat <<EOF
# Exact app versions for every obento server: 'obento version --freeze' on $(hostname), $(date +%F),
# obento ${commit}${dirty:+ ($dirty)}. Servers use these unless OBENTO_PINS=off in their .env.
# Immich's server and machine-learning images must come from the same release; never move a pin backwards
# (apps upgrade their databases and can't go back). RUNBOOK "Updating several servers".
EOF
fi
$freeze || printf 'obento commit: %s%s\nPinned versions: %s\n\n%-24s %-12s %s\n' \
  "$commit" "${dirty:+ ($dirty)}" "$pinned" APP VERSION IMAGE

for row in "${rows[@]}"; do
  read -r svc ref id <<<"$row"
  repo="$(repo_of "$ref")"
  digest="" version=""
  # The registry digest for this repository (an image can carry several names).
  while read -r d; do
    [[ -n "$d" ]] || continue
    [[ "$(repo_of "$d")" == "$repo" ]] && { digest="${d#*@}"; break; }
    [[ -n "$digest" ]] || digest="${d#*@}"
  done < <(docker image inspect -f '{{range .RepoDigests}}{{println .}}{{end}}' "$id")
  version="$(docker image inspect -f '{{index .Config.Labels "org.opencontainers.image.version"}}' "$id" 2>/dev/null || true)"
  [[ "$version" == "<no value>" ]] && version=""
  if $freeze; then
    [[ -n "$digest" ]] || { echo "obento: $svc runs a local image without a registry digest; left out" >&2; continue; }
    var="OBENTO_IMAGE_$(tr 'a-z-' 'A-Z_' <<<"$svc")"
    [[ -n "$version" ]] && echo "# $svc $version"
    echo "$var=${ref%%@*}@$digest"
  else
    printf '%-24s %-12s %s\n' "$svc" "${version:--}" "${ref%%@*}${digest:+@$digest}"
  fi
done

if $freeze; then
  # Apps that aren't running aren't pinned; say which, so a freeze isn't mistaken for complete.
  files=()
  if [[ -f "$COMPOSE_DIR/files" ]]; then
    while read -r f; do files+=(-f "$f"); done < "$COMPOSE_DIR/files"
  fi
  missing="$(cd "$COMPOSE_DIR" && docker compose "${files[@]}" config --services 2>/dev/null | while read -r s; do
    printf '%s\n' "${rows[@]}" | grep -q "^$s " || printf '%s ' "$s"; done || true)"
  [[ -z "$missing" ]] || echo "obento: not running, so not pinned (they keep their compose tags): $missing" >&2
fi
