#!/usr/bin/env bash
# Keeping a model server up to date, and saying so (RUNBOOK "Model server"). Sourced by models.sh; don't run it.
#
# - Every night a timer of the owner's (systemd --user, no root: obento-update.timer) runs 'obento update
#   --auto': it pulls this clone and, when something changed, runs 'obento up'. UPDATES=manual in .env turns
#   the timer off; 'obento up' puts it in place or takes it away.
# - Each update and each 'obento up' writes status.json: the version running, the last update and how it went,
#   the modules on and off. The status app serves it on STATUS_PORT (11400) to the home server, whose
#   'obento check' (and so its heartbeat) reports it. It says how the software is, never what the models did.

STATE_DIR="$HOME/.local/state/obento"
[[ "${XDG_STATE_HOME:-}" == /* ]] && STATE_DIR="$XDG_STATE_HOME/obento"
STATUS_DIR="$STATE_DIR/status"
UNIT_DIR="$HOME/.config/systemd/user"
[[ "${XDG_CONFIG_HOME:-}" == /* ]] && UNIT_DIR="$XDG_CONFIG_HOME/systemd/user"
export OBENTO_STATUS_DIR="$STATUS_DIR"

updates_mode() {
  case "${UPDATES:-auto}" in
    auto|manual) printf '%s' "${UPDATES:-auto}" ;;
    *) die "UPDATES='$UPDATES' in $ENV_FILE: use auto or manual." ;;
  esac
}

head_commit() { git -C "$REPO_DIR" rev-parse HEAD; }

# behind: how many commits the clone is behind GitHub, as of the last fetch.
behind() { git -C "$REPO_DIR" rev-list --count 'HEAD..@{upstream}' 2>/dev/null || echo 0; }

# record_update <ok|failed> <message>: the last update and how it went.
record_update() {
  install -d -m 755 "$STATE_DIR"
  printf '%s\n%s\n%s\n' "$(date +%s)" "$1" "$2" > "$STATE_DIR/last-update"
  write_status
}

# record_applied: the version 'obento up' started, after a full 'obento up'.
record_applied() {
  install -d -m 755 "$STATE_DIR"
  printf '%s\n%s\n' "$(head_commit)" "$(date +%s)" > "$STATE_DIR/applied"
  write_status
}

write_status() {
  local m on=() off=() at="" result="" message="" applied="" applied_at=""
  for m in $(modules_on); do on+=("$m"); done
  for m in "$MODULES_DIR"/*/; do
    m="$(basename "$m")"
    [[ "$(module_conf "$m" ROLE)" == models ]] || continue
    module_on "$m" || off+=("$m")
  done
  [[ -f "$STATE_DIR/last-update" ]] && { read -r at; read -r result; read -r message; } < "$STATE_DIR/last-update"
  [[ -f "$STATE_DIR/applied" ]] && { read -r applied; read -r applied_at; } < "$STATE_DIR/applied"
  install -d -m 755 "$STATUS_DIR"
  jq -n --arg host "$(hostname)" --arg commit "$(head_commit)" --arg updates "$(updates_mode)" \
    --arg applied "$applied" --arg applied_at "$applied_at" \
    --arg at "$at" --arg result "$result" --arg message "$message" --argjson behind "$(behind)" \
    --args '{
      v: 1, host: $host, role: "models", updates: $updates,
      commit: $commit,
      applied: (if $applied == "" then null else {commit: $applied, at: ($applied_at | tonumber)} end),
      last_update: (if $at == "" then null else {at: ($at | tonumber), result: $result, message: $message} end),
      behind: $behind,
      modules_on: ($ARGS.positional | map(select(startswith("on:")) | ltrimstr("on:"))),
      modules_off: ($ARGS.positional | map(select(startswith("off:")) | ltrimstr("off:")))
    }' "${on[@]/#/on:}" "${off[@]/#/off:}" > "$STATUS_DIR/status.json.new"
  chmod 644 "$STATUS_DIR/status.json.new"
  mv "$STATUS_DIR/status.json.new" "$STATUS_DIR/status.json"
}

# update [--auto]: pull this clone. With --auto (the timer), also 'obento up' when something changed or the
# last pulled version was never started, and only one runs at a time.
update() {
  local before
  if [[ "${1:-}" == --auto ]]; then
    install -d -m 755 "$STATE_DIR"
    exec 9>"$STATE_DIR/update.lock"
    flock -n 9 || { echo "An update is already running."; return 0; }
  fi
  before="$(head_commit)"
  if ! git -C "$REPO_DIR" fetch -q; then
    record_update failed "couldn't reach GitHub"
    die "Couldn't reach GitHub; nothing changed."
  fi
  if ! git -C "$REPO_DIR" merge -q --ff-only '@{upstream}'; then
    record_update failed "couldn't take the new version: the clone has changes of its own"
    die "Couldn't take the new version: this clone has changes of its own ('git status' in $REPO_DIR)."
  fi
  if [[ "${1:-}" != --auto ]]; then
    record_update ok "$( [[ "$before" == "$(head_commit)" ]] && echo "up to date" || echo "pulled ${before:0:7}..$(git -C "$REPO_DIR" rev-parse --short HEAD)")"
    echo "Now 'obento up' applies it."
    return 0
  fi
  local applied=""
  [[ -f "$STATE_DIR/applied" ]] && read -r applied < "$STATE_DIR/applied"
  if [[ "$applied" == "$(head_commit)" ]]; then
    record_update ok "up to date"
    return 0
  fi
  if ! compose up -d --build --remove-orphans; then
    record_update failed "the apps didn't start on the new version ('obento logs' there)"
    die "The apps didn't start on the new version."
  fi
  record_applied
  record_update ok "updated ${before:0:7}..$(git -C "$REPO_DIR" rev-parse --short HEAD)"
}

# ensure_timer: the nightly update timer, in place with UPDATES=auto and gone with UPDATES=manual. Changes
# nothing when it's already as it should be.
ensure_timer() {
  if ! systemctl --user show-environment >/dev/null 2>&1; then
    warn "No systemd for your user here, so updates are manual ('obento update && obento up')."
    return 0
  fi
  local service="$UNIT_DIR/obento-update.service" timer="$UNIT_DIR/obento-update.timer"
  if [[ "$(updates_mode)" == manual ]]; then
    [[ -f "$timer" ]] || return 0
    systemctl --user disable --now obento-update.timer >/dev/null 2>&1 || true
    rm -f "$service" "$timer"
    systemctl --user daemon-reload
    log "UPDATES=manual: this model server no longer updates itself."
    return 0
  fi
  local want_service want_timer changed=""
  want_service="[Unit]
Description=obento: update this model server (git pull, then obento up)
Wants=network-online.target
After=network-online.target

[Service]
Type=oneshot
ExecStart=$REPO_DIR/scripts/obento update --auto"
  want_timer="[Unit]
Description=obento: update this model server every night

[Timer]
OnCalendar=*-*-* 04:00
RandomizedDelaySec=1h
Persistent=true

[Install]
WantedBy=timers.target"
  install -d -m 755 "$UNIT_DIR"
  [[ "$(cat "$service" 2>/dev/null)" == "$want_service" ]] || { printf '%s\n' "$want_service" > "$service"; changed=1; }
  [[ "$(cat "$timer" 2>/dev/null)" == "$want_timer" ]] || { printf '%s\n' "$want_timer" > "$timer"; changed=1; }
  [[ -n "$changed" ]] && systemctl --user daemon-reload
  if ! systemctl --user is-enabled -q obento-update.timer 2>/dev/null || ! systemctl --user is-active -q obento-update.timer; then
    systemctl --user enable --now -q obento-update.timer
    log "This model server now updates itself every night (UPDATES=manual turns that off)."
  fi
  [[ "$(loginctl show-user "$USER" -p Linger --value 2>/dev/null)" == yes ]] \
    || warn "Updates run only while you're logged in here; 'loginctl enable-linger' lets them run at night too."
}

# check_updates: the line 'obento check' prints about updates; 1 when the last one failed.
check_updates() {
  local at="" result="" message="" mode
  mode="$(updates_mode)"
  [[ -f "$STATE_DIR/last-update" ]] && { read -r at; read -r result; read -r message; } < "$STATE_DIR/last-update"
  if [[ -z "$at" ]]; then
    printf 'warn  %-8s %s\n' updates "never updated with obento update ($mode)"
  elif [[ "$result" == failed ]]; then
    printf 'FAIL  %-8s %s\n' updates "last update failed $(( ($(date +%s) - at) / 3600 )) hours ago: $message"
    return 1
  else
    printf 'ok    %-8s %s\n' updates "$mode, last $(( ($(date +%s) - at) / 3600 )) hours ago: $message ($(git -C "$REPO_DIR" rev-parse --short HEAD))"
  fi
  return 0
}
