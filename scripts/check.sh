#!/usr/bin/env bash
# The server's health in one go: one line per check (ok, warn, FAIL or skip), and exit status 1 when any check
# fails. Read-only: it changes nothing and sends no alert unless you ask it to.
#   obento check                          # what your own user can see, no sudo
#   sudo obento check                     # every check: settings, drives, backup, network setup
#   sudo obento check --send-test-alert   # and send one test alert (it reaches everyone's phones)
#   sudo obento check --json              # the results as JSON, as the heartbeat sends them
# heartbeat.sh runs the same checks every 15 minutes (obento-heartbeat.timer); sourcing this file only defines them.
_check_dir="$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")"
source "$_check_dir/lib.sh"
source "$_check_dir/modules.sh"
set +e

COMPOSE_DIR="${COMPOSE_DIR:-/opt/obento/compose}"
declare -A CHECK_STATUS=() CHECK_DETAIL=()
CHECK_ORDER=()
CHECK_REPORT="" CHECK_SUMMARY="" FAILS=0 WARNS=0 PASSES=0 SKIPS=0 NEED_SUDO=0
SETTINGS="" SEND_TEST="" MODS="" LAN_SRC="" LAN_DEV="" BACKUP_LAST=""

# result <ok|warn|fail|skip> <check> <detail>
result() {
  local tag line
  case "$1" in
    ok)   tag="ok  "; PASSES=$((PASSES + 1)) ;;
    warn) tag="warn"; WARNS=$((WARNS + 1)) ;;
    fail) tag="FAIL"; FAILS=$((FAILS + 1)) ;;
    *)    tag="skip"; SKIPS=$((SKIPS + 1)) ;;
  esac
  # shellcheck disable=SC2034  # read by heartbeat.sh
  CHECK_STATUS[$2]="$1"
  # shellcheck disable=SC2034
  CHECK_DETAIL[$2]="$3"
  CHECK_ORDER+=("$2")
  line="$(printf '%s  %-16s %s' "$tag" "$2" "$3")"
  CHECK_REPORT+="$line"$'\n'
  [[ -n "${CHECK_QUIET:-}" ]] || printf '%s\n' "$line"
}

need_root() {
  [[ $EUID -eq 0 ]] && return 0
  result skip "$1" "needs sudo"
  NEED_SUDO=1
  return 1
}

need_settings() {
  [[ -n "$SETTINGS" ]] && return 0
  need_root "$1" || return 1
  result skip "$1" "no settings ($ENV_FILE)"
  return 1
}

# join_by <separator> <item...>
join_by() {
  local sep="$1" out="${2:-}" item
  shift; (( $# )) && shift
  for item in "$@"; do out+="$sep$item"; done
  printf '%s' "$out"
}

# The worse of two results.
worse() {
  local rank=(ok warn fail) a b i
  for i in 0 1 2; do [[ ${rank[i]} == "$1" ]] && a=$i; [[ ${rank[i]} == "$2" ]] && b=$i; done
  echo "${rank[$(( ${a:-0} > ${b:-0} ? ${a:-0} : ${b:-0} ))]}"
}

# ago <seconds>: "12 minutes", "5 hours", "3 days".
ago() {
  local s="$1"
  if (( s < 7200 )); then echo "$(( s / 60 )) minutes"
  elif (( s < 172800 )); then echo "$(( s / 3600 )) hours"
  else echo "$(( s / 86400 )) days"; fi
}

# The modules install.sh set up (modules.on), or those the settings name.
modules_list() {
  if [[ -f "$REPO_DIR/modules.on" ]]; then cat "$REPO_DIR/modules.on"
  elif [[ -n "$SETTINGS" ]]; then modules_on
  else echo core; fi
}
mod_on() { grep -qx "$1" <<<"$MODS"; }

check_apps() {
  if ! command -v docker >/dev/null; then result fail Apps "Docker isn't installed: sudo ./install.sh"; return; fi
  if ! docker info >/dev/null 2>&1; then
    need_root Apps || return
    result fail Apps "Docker isn't running: sudo systemctl status docker"; return
  fi
  [[ -f "$COMPOSE_DIR/files" ]] || { result fail Apps "not installed yet: sudo ./install.sh in ~/obento"; return; }
  local files=() f services svc state status bad=() starting=() n=0
  local -A st=()
  while read -r f; do files+=(-f "$f"); done < "$COMPOSE_DIR/files"
  while IFS=$'\t' read -r svc state status; do
    [[ -n "$svc" ]] && st[$svc]="$state"$'\t'"$status"
  done < <(docker ps -a --filter label=com.docker.compose.project=obento \
             --format '{{.Label "com.docker.compose.service"}}{{"\t"}}{{.State}}{{"\t"}}{{.Status}}' 2>/dev/null)
  # The apps that should run; without the settings (no sudo), the ones that exist.
  services="$(cd "$COMPOSE_DIR" && docker compose "${files[@]}" config --services 2>/dev/null)"
  [[ -n "$services" ]] || services="$(printf '%s\n' "${!st[@]}")"
  for svc in $services; do
    n=$((n + 1))
    state="${st[$svc]:-}"
    if [[ -z "$state" ]]; then bad+=("$svc not started")
    elif [[ "${state%%$'\t'*}" != running ]]; then bad+=("$svc ${state%%$'\t'*}")
    elif [[ "$state" == *"(unhealthy)"* ]]; then bad+=("$svc unhealthy")
    elif [[ "$state" == *"health: starting"* ]]; then starting+=("$svc")
    fi
  done
  if (( n == 0 )); then result fail Apps "none found: obento up"
  elif (( ${#bad[@]} )); then result fail Apps "$(join_by ', ' "${bad[@]}") (obento status, obento logs <app>)"
  elif (( ${#starting[@]} )); then result warn Apps "all $n running; still starting: ${starting[*]}"
  else result ok Apps "all $n running"; fi
}

# Every web address of the modules that are on (HOSTS, TCP_HOSTS) answers on its localhost port.
check_answers() {
  local m entry _key app port path _ep code bad=() n=0
  for m in $MODS; do
    [[ -f "$MODULES_DIR/$m/module.conf" ]] || continue
    for entry in $(module_conf "$m" HOSTS); do
      IFS=: read -r _key app port path <<<"$entry"
      n=$((n + 1))
      code="$(curl -s -o /dev/null -m 10 -w '%{http_code}' "http://127.0.0.1:$port${path:-}/" 2>/dev/null)"
      [[ "$code" =~ ^[234] ]] || bad+=("$app (port $port: ${code/#000/no answer})")
    done
    for entry in $(module_conf "$m" TCP_HOSTS); do
      IFS=: read -r _key app _ep port <<<"$entry"
      n=$((n + 1))
      timeout 5 bash -c "exec 3<>/dev/tcp/127.0.0.1/$port" 2>/dev/null || bad+=("$app (port $port: no answer)")
    done
  done
  if (( ${#bad[@]} )); then result fail "Apps answer" "$(join_by ', ' "${bad[@]}")"
  else result ok "Apps answer" "all $n on their local ports"; fi
}

check_dns() {
  command -v dig >/dev/null || { result skip "Home DNS" "dig isn't installed"; return; }
  if dig +time=3 +tries=1 @127.0.0.1 example.com >/dev/null 2>&1; then
    result ok "Home DNS" "AdGuard answers on port 53"
  else
    result fail "Home DNS" "AdGuard doesn't answer on port 53: devices that use the server for DNS can't open websites"
  fi
}

check_pool() {
  if ! command -v zpool >/dev/null; then result skip Pool "ZFS isn't installed"; return; fi
  local pools name health bad=() names=()
  pools="$(zpool list -H -o name,health 2>/dev/null)"
  if [[ -z "$pools" ]]; then
    result skip Pool "no pool yet (RUNBOOK step 5)"
    return
  fi
  while read -r name health; do
    names+=("$name")
    [[ "$health" == ONLINE ]] || bad+=("$name is $health")
  done <<<"$pools"
  if (( ${#bad[@]} )); then result fail Pool "${bad[*]}: zpool status -v, then RUNBOOK 'Replacing a drive'"
  else result ok Pool "${names[*]} ONLINE"; fi
  check_scrub "${names[@]}"
}

# The monthly scrub ran in the last 40 days (or the pool is younger) and found nothing.
check_scrub() {
  local p scan when days created errs worst=ok details=() now
  now="$(date +%s)"
  for p in "$@"; do
    scan="$(zpool status "$p" 2>/dev/null | sed -n 's/^ *scan: //p' | head -1)"
    errs="$(sed -nE 's/.* with ([0-9]+) errors.*/\1/p' <<<"$scan")"
    when=""
    [[ "$scan" == "scrub repaired"* ]] && when="$(date -d "${scan##* on }" +%s 2>/dev/null)"
    if [[ "$scan" == "scrub in progress"* ]]; then
      details+=("$p: scrub running now")
    elif [[ -n "$when" && "${errs:-0}" != 0 ]]; then
      worst=fail; details+=("$p: the last scrub found $errs errors (zpool status -v $p)")
    elif [[ -n "$when" ]]; then
      days=$(( (now - when) / 86400 ))
      (( days > 40 )) && worst="$(worse "$worst" warn)"
      details+=("$p: last scrub $days days ago")
    else
      created="$(zfs get -Hp -o value creation "$p" 2>/dev/null)"
      days=$(( (now - ${created:-0}) / 86400 ))
      if [[ -n "$created" ]] && (( days <= 40 )); then details+=("$p: no scrub yet (the pool is $days days old)")
      else worst="$(worse "$worst" warn)"; details+=("$p: no scrub on record (obento-scrub.timer)"); fi
    fi
  done
  result "$worst" Scrub "$(join_by '; ' "${details[@]}")"
}

# Each drive's own health verdict, and (hard drives) a passed self-test in the last 3 days: smartd runs a
# short one daily. Sleeping drives are left asleep.
check_drives() {
  need_root Drives || return
  command -v smartctl >/dev/null || { result skip Drives "smartmontools isn't installed"; return; }
  local d out name h last life poh hrs n=0 asleep=0 bad=() old=()
  for d in /dev/disk/by-id/ata-* /dev/disk/by-id/nvme-*; do
    [[ "$d" == *-part* || ! -e "$d" ]] && continue
    [[ "$d" == *nvme-eui* || "$d" == *nvme-nvme* ]] && continue
    name="$(basename "$d" | cut -c1-40)"
    out="$(smartctl -n standby -H -A -l selftest "$d" 2>/dev/null)"
    if grep -qi "standby mode" <<<"$out"; then asleep=$((asleep + 1)); continue; fi
    n=$((n + 1))
    # ATA and NVMe: "...self-assessment test result: PASSED"; SAS: "SMART Health Status: OK".
    h="$(sed -nE 's/.*(self-assessment test result|SMART Health Status): *([^ ]+).*/\2/p' <<<"$out" | head -1)"
    if [[ "$h" == FAILED* ]]; then bad+=("$name: health FAILED"); continue; fi
    [[ -n "$h" ]] || { old+=("$name: no health answer"); continue; }
    [[ "$d" == */nvme-* ]] && continue
    last="$(grep -m1 -E '^# *1 ' <<<"$out")"
    if [[ -z "$last" ]]; then old+=("$name: no self-test yet"); continue; fi
    if [[ "$last" == *failure* || "$last" == *Fatal* ]]; then bad+=("$name: last self-test failed"); continue; fi
    life="$(grep -oE '[0-9]+%[[:space:]]+[0-9]+' <<<"$last" | awk '{print $2}')"
    poh="$(awk '$1 == 9 {print $10}' <<<"$out")"; poh="${poh%%[!0-9]*}"
    [[ -n "$life" && -n "$poh" ]] || continue
    # The self-test log counts hours in 16 bits.
    hrs=$(( (poh % 65536 - life + 65536) % 65536 ))
    (( hrs > 72 )) && old+=("$name: last self-test $(( hrs / 24 )) days ago")
  done
  local note=""
  (( asleep )) && note=" ($asleep asleep, not woken)"
  if (( ${#bad[@]} )); then result fail Drives "$(join_by '; ' "${bad[@]}"): RUNBOOK 'Replacing a drive'"
  elif (( ${#old[@]} )); then result warn Drives "$(join_by '; ' "${old[@]}")$note"
  elif (( n == 0 )); then result skip Drives "no drives found$note"
  else result ok Drives "$n healthy, self-tests recent$note"; fi
}

check_disk() {
  local ssd worst=ok details=() name cap warn_pct="${POOL_WARN_PCT:-80}"
  [[ "$warn_pct" =~ ^[0-9]+$ ]] || warn_pct=80
  ssd="$(df -P / | awk 'NR == 2 {print $5 + 0}')"
  details+=("system disk ${ssd}%")
  (( ssd >= 95 )) && worst=fail
  (( ssd >= 85 )) && worst="$(worse "$worst" warn)"
  if command -v zpool >/dev/null; then
    while read -r name cap; do
      [[ -n "$name" ]] || continue
      cap="${cap%\%}"
      details+=("$name ${cap}%")
      (( cap >= 90 )) && worst=fail
      (( cap >= warn_pct )) && worst="$(worse "$worst" warn)"
    done < <(zpool list -H -o name,capacity 2>/dev/null)
  fi
  local msg
  msg="$(join_by ', ' "${details[@]}") full"
  [[ $worst == ok ]] || msg+=": time to free some space or add drives"
  result "$worst" "Disk space" "$msg"
}

# The last successful off-site backup: written by backup.sh, or (older backups) its "Backup OK" alert in the log.
check_backup() {
  BACKUP_LAST=""
  if [[ "$(systemctl is-enabled obento-backup.timer 2>/dev/null)" != enabled ]]; then
    result skip Backup "not set up (RUNBOOK step 9)"; return
  fi
  local running="" age max="${BACKUP_MAX_AGE_DAYS:-2}"
  [[ "$max" =~ ^[0-9]+$ ]] || max=2
  systemctl is-active -q obento-backup.service 2>/dev/null && running=1
  [[ -r "$OBENTO_STATE/last-backup" ]] && BACKUP_LAST="$(tr -dc 0-9 < "$OBENTO_STATE/last-backup")"
  if [[ -z "$BACKUP_LAST" && $EUID -eq 0 ]]; then
    BACKUP_LAST="$(journalctl -q --no-pager -t obento --since=-90d -g '\] Backup OK:' -o short-unix 2>/dev/null \
                   | tail -1 | cut -d. -f1)"
    [[ "$BACKUP_LAST" =~ ^[0-9]+$ ]] || BACKUP_LAST=""
  fi
  if [[ -z "$BACKUP_LAST" ]]; then
    need_root Backup || return
    if [[ -n "$running" ]]; then result warn Backup "the first backup is still running (journalctl -u obento-backup)"
    else result fail Backup "no successful backup yet: journalctl -u obento-backup"; fi
    return
  fi
  age=$(( $(date +%s) - BACKUP_LAST ))
  if (( age <= max * 86400 )); then result ok Backup "last good backup $(ago "$age") ago"
  elif [[ -n "$running" ]]; then result warn Backup "last good backup $(ago "$age") ago; one is running now"
  else result fail Backup "last good backup $(ago "$age") ago: journalctl -u obento-backup"; fi
}

# Settings still holding an example value from .env.example: those are public, so a password left at one
# protects nothing. Names only, never values.
check_settings() {
  need_settings Settings || return
  local key value left=()
  while IFS='=' read -r key value; do
    [[ "$value" =~ change-me|your-b2|your-bucket ]] && left+=("$key")
  done < <(grep -E '^[A-Z][A-Z0-9_]*=' "$ENV_FILE")
  if (( ${#left[@]} )); then
    result fail Settings "still the example value from .env.example: $(join_by ', ' "${left[@]}")"; return
  fi
  result ok Settings "no example values left from .env.example"
}

check_alerts() {
  need_settings Alerts || return
  if [[ -z "${NTFY_TOPIC:-}" || "$NTFY_TOPIC" == change-me* ]]; then
    result fail Alerts "NTFY_TOPIC isn't set: alerts go nowhere"; return
  fi
  local code
  code="$(curl -s -o /dev/null -m 10 -w '%{http_code}' "${NTFY_URL%/}/v1/health" 2>/dev/null)"
  if [[ "$code" != 2* ]]; then result warn Alerts "can't reach ${NTFY_URL} (HTTP $code)"; return; fi
  if [[ -n "$SEND_TEST" ]]; then
    notify default "Test alert" "obento check on $(hostname): alerts reach this device. Nothing to do."
    result ok Alerts "test alert sent: check that it arrived"; return
  fi
  result ok Alerts "ntfy is set up and reachable${NTFY_EMAIL:+, with email}"
}

check_heartbeat() {
  need_settings Heartbeat || return
  if [[ -z "${HEARTBEAT_URL:-}" ]]; then result skip Heartbeat "not set up (HEARTBEAT_URL)"; return; fi
  if ! systemctl is-active -q obento-heartbeat.timer 2>/dev/null; then
    result fail Heartbeat "obento-heartbeat.timer isn't running: sudo ./install.sh"; return
  fi
  local when code
  read -r when code 2>/dev/null < "$OBENTO_STATE/heartbeat"
  if [[ -z "${when:-}" ]]; then result ok Heartbeat "set up; the first ping goes out within 15 minutes"
  elif [[ "${code:-}" != 2* ]]; then result warn Heartbeat "the last ping didn't get through (HTTP ${code:-?}): check HEARTBEAT_URL"
  else result ok Heartbeat "last ping $(ago $(( $(date +%s) - when ))) ago"; fi
}

check_ups() {
  mod_on ups || return 0
  command -v upsc >/dev/null || { result fail UPS "NUT isn't installed: sudo ./install.sh"; return; }
  local name status charge
  name="$(upsc -l 2>/dev/null | head -1)"
  [[ -n "$name" ]] || { result fail UPS "no UPS set up in NUT"; return; }
  status="$(upsc "$name@localhost" ups.status 2>/dev/null)"
  [[ -n "$status" ]] || { result fail UPS "can't read the UPS: is its USB cable in? (sudo systemctl status nut-server)"; return; }
  charge="$(upsc "$name@localhost" battery.charge 2>/dev/null)"
  case " $status " in
    *" LB "*) result fail UPS "battery low (${charge:-?}%): the server shuts down soon" ;;
    *" OB "*) result warn UPS "on battery (${charge:-?}%)" ;;
    *" OL "*) result ok UPS "on mains power, battery ${charge:-?}%" ;;
    *)        result warn UPS "status $status" ;;
  esac
}

# The model server (MODEL_SERVER; RUNBOOK "Model server"): the models the home server uses answer there. A
# warning, not a failure: notes uses its own models meanwhile, and only photo reading (it waits) and pi (no
# model) go without.
check_model_server() {
  [[ -n "${MODEL_SERVER:-}" ]] || return 0
  local entry name url code bad=() n=0
  local wanted=()
  mod_on notes && wanted+=("photos and search|http://$MODEL_SERVER:11434/api/version" "speech|http://$MODEL_SERVER:11450/")
  [[ "${PI_URL:-}" == *"$MODEL_SERVER"* ]] && wanted+=("large model|${PI_URL%/v1}/health")
  for entry in "${wanted[@]}"; do
    name="${entry%%|*}"; url="${entry#*|}"; n=$((n + 1))
    code="$(curl -s -o /dev/null -m 5 -w '%{http_code}' "$url" 2>/dev/null)"
    [[ "$code" =~ ^[23] ]] || bad+=("$name (${code/#000/no answer})")
  done
  (( n )) || return 0
  if (( ${#bad[@]} )); then result warn "Model server" "$MODEL_SERVER: $(join_by ', ' "${bad[@]}"); notes uses its own models meanwhile"
  else result ok "Model server" "$MODEL_SERVER answers ($n)"; fi
}

# The model server's software (scripts/models-updates.sh there): it updates itself every night and says how that
# went on STATUS_PORT. A warning when the last update failed or is days old, or a new version waits to start;
# the versions here and there are shown, so the heartbeat tells the operator both.
check_model_updates() {
  [[ -n "${MODEL_SERVER:-}" ]] || return 0
  local json now at result message mode commit applied behind here detail
  if ! json="$(curl -sf -m 5 "http://$MODEL_SERVER:11400/status.json" 2>/dev/null)" \
    || ! jq -e '.v == 1' >/dev/null 2>&1 <<<"$json"; then
    result warn "Model updates" "$MODEL_SERVER doesn't say how its updates went: 'obento update && obento up' there"
    return
  fi
  now="$(date +%s)"
  IFS=$'\t' read -r mode commit applied behind at result message < <(jq -r '[.updates, .commit[0:7],
    (.applied.commit // "")[0:7], .behind, (.last_update.at // 0), (.last_update.result // ""),
    (.last_update.message // "")] | @tsv' <<<"$json")
  here="$(head -1 /opt/obento/commit 2>/dev/null)"
  detail="runs ${applied:-?}"
  [[ -n "$here" && "$here" != unknown ]] && { [[ "${here:0:7}" == "$applied" ]] && detail+=", as here" || detail+=", here ${here:0:7}"; }
  if [[ "$result" == failed ]]; then
    result warn "Model updates" "$MODEL_SERVER: last update failed $(ago $(( now - at ))) ago ($message); $detail"
  elif (( at == 0 )); then
    result warn "Model updates" "$MODEL_SERVER has never updated with obento; $detail"
  elif [[ "$mode" == auto ]] && (( now - at > 2 * 86400 )); then
    result warn "Model updates" "$MODEL_SERVER last updated $(ago $(( now - at ))) ago: its nightly update isn't running; $detail"
  elif [[ "$commit" != "$applied" ]]; then
    result warn "Model updates" "$MODEL_SERVER has a new version it hasn't started ('obento up' there); $detail"
  elif [[ "$mode" == manual ]] && (( behind > 0 )); then
    result warn "Model updates" "$MODEL_SERVER is $behind changes behind (its updates are manual); $detail"
  else
    result ok "Model updates" "$MODEL_SERVER: $mode, checked $(ago $(( now - at ))) ago; $detail"
  fi
}

# Server addresses: every IPv4 address of this machine (LAN and Tailscale), space-separated with spaces around.
my_addrs() { echo " $(ip -4 -o addr show 2>/dev/null | awk '{split($4, a, "/"); printf "%s ", a[1]}')"; }

check_names() {
  mod_on domain || return 0
  need_settings "Web addresses" || return
  local name _app _port _m fqdn ip mine bad=() elsewhere=() n=0
  mine="$(my_addrs)"
  while read -r name _app _port _m; do
    fqdn="$APPS_DOMAIN"; [[ "$name" == @ ]] || fqdn="$name.$APPS_DOMAIN"
    n=$((n + 1))
    ip="$(getent ahostsv4 "$fqdn" 2>/dev/null | awk 'NR == 1 {print $1}')"
    if [[ -z "$ip" ]]; then bad+=("$fqdn")
    elif [[ "$mine" != *" $ip "* ]]; then elsewhere+=("$fqdn ($ip)"); fi
  done < <(hosts_table | awk '!seen[$1]++')
  if (( ${#bad[@]} )); then result fail "Web addresses" "don't resolve: ${bad[*]} (deSEC records, RUNBOOK 'Your own web addresses')"
  elif (( ${#elsewhere[@]} )); then result warn "Web addresses" "point to another machine: ${elsewhere[*]}"
  else result ok "Web addresses" "all $n lead to this server"; fi
  check_cert
}

check_cert() {
  local rc end days
  curl -sS -o /dev/null -m 10 --resolve "$APPS_DOMAIN:443:127.0.0.1" "https://$APPS_DOMAIN/" 2>/dev/null
  rc=$?
  case "$rc" in
    0) ;;
    35|51|60) result fail Certificate "isn't valid for $APPS_DOMAIN: obento logs traefik | grep -i acme"; return ;;
    *) result fail Certificate "Traefik doesn't answer on port 443 (curl error $rc): obento logs traefik"; return ;;
  esac
  end="$(echo | timeout 10 openssl s_client -connect 127.0.0.1:443 -servername "$APPS_DOMAIN" 2>/dev/null \
         | openssl x509 -noout -enddate 2>/dev/null | cut -d= -f2)"
  end="$(date -d "$end" +%s 2>/dev/null)"
  if [[ -z "$end" ]]; then result ok Certificate "valid"; return; fi
  days=$(( (end - $(date +%s)) / 86400 ))
  if (( days < 14 )); then result warn Certificate "expires in $days days and should have renewed: obento logs traefik | grep -i acme"
  else result ok Certificate "valid for $days more days"; fi
}

# The server's home-network address: the one the router reserved (LAN_IP), which the home network's DNS and
# AdGuard's rewrites point at. If it moves, every device at home loses DNS.
check_lan() {
  local route
  route="$(ip -4 -o route get 1.1.1.1 2>/dev/null)"
  LAN_DEV="$(sed -nE 's/.* dev ([^ ]+).*/\1/p' <<<"$route")"
  LAN_SRC="$(sed -nE 's/.* src ([^ ]+).*/\1/p' <<<"$route")"
  if [[ -z "$LAN_SRC" ]]; then result fail "LAN address" "no network connection (no route out)"; return; fi
  if [[ -z "$SETTINGS" ]]; then result ok "LAN address" "$LAN_SRC on $LAN_DEV"
  elif [[ -z "${LAN_IP:-}" ]]; then result ok "LAN address" "$LAN_SRC on $LAN_DEV (set LAN_IP to check it stays)"
  elif [[ "$LAN_SRC" == "$LAN_IP" ]]; then result ok "LAN address" "$LAN_SRC on $LAN_DEV, as LAN_IP expects"
  else
    result fail "LAN address" "the server is at $LAN_SRC, not LAN_IP $LAN_IP: devices that use it for DNS can't open websites. Check the router's address reservation (RUNBOOK 'Ad blocking for the whole network')"
  fi
}

# AdGuard's DNS rewrites (optional) send the web addresses to this server's LAN address.
check_rewrite() {
  mod_on domain || return 0
  [[ -n "$LAN_SRC" ]] || return 0
  need_settings "AdGuard rewrite" || return
  command -v dig >/dev/null || { result skip "AdGuard rewrite" "dig isn't installed"; return; }
  local fqdn ip worst=ok details=() names=("$APPS_DOMAIN") sub msg
  sub="$(hosts_table | awk '$1 != "@" && !found++ {print $1}')"
  [[ -n "$sub" ]] && names+=("$sub.$APPS_DOMAIN")
  for fqdn in "${names[@]}"; do
    ip="$(dig +short +time=3 +tries=1 @127.0.0.1 "$fqdn" A 2>/dev/null | grep -E '^[0-9.]+$' | head -1)"
    if [[ -z "$ip" ]]; then continue
    elif [[ "$ip" =~ ^100\.(6[4-9]|[7-9][0-9]|1[01][0-9]|12[0-7])\. ]]; then details+=("$fqdn: no home rewrite (Tailscale address)")
    elif [[ "$ip" == "$LAN_SRC" ]]; then details+=("$fqdn -> $ip")
    else worst=fail; details+=("$fqdn -> $ip"); fi
  done
  if (( ${#details[@]} == 0 )); then result skip "AdGuard rewrite" "AdGuard didn't answer for $APPS_DOMAIN"; return; fi
  msg="$(join_by '; ' "${details[@]}")"
  [[ $worst == ok ]] || msg+=", but the server is at $LAN_SRC: fix Filters > DNS rewrites in AdGuard"
  result "$worst" "AdGuard rewrite" "$msg"
}

# networkd asks for an address with a DUID unless netplan says 'dhcp-identifier: mac', and some routers (Google
# and Nest Wifi) then don't apply the reservation they made for the server's MAC address.
check_dhcp_id() {
  [[ -n "$LAN_DEV" ]] || return 0
  need_root "DHCP client ID" || return
  command -v netplan >/dev/null || { result skip "DHCP client ID" "netplan isn't installed"; return; }
  local sec v="" id
  for sec in ethernets wifis; do
    v="$(netplan get "$sec.$LAN_DEV.dhcp4" 2>/dev/null | tr -d "\"'")"
    [[ -n "$v" && "$v" != null ]] && break
  done
  case "$v" in
    true|yes)
      id="$(netplan get "$sec.$LAN_DEV.dhcp-identifier" 2>/dev/null | tr -d "\"'")"
      if [[ "$id" == mac ]]; then result ok "DHCP client ID" "$LAN_DEV asks for its address by MAC"
      else result warn "DHCP client ID" "add 'dhcp-identifier: mac' under $LAN_DEV in /etc/netplan, or the router may not keep the server's reserved address (RUNBOOK step 1)"; fi ;;
    false|no) result ok "DHCP client ID" "$LAN_DEV has a fixed address" ;;
    *) result skip "DHCP client ID" "$LAN_DEV isn't set up by name in /etc/netplan" ;;
  esac
}

run_checks() {
  if [[ -r "$ENV_FILE" ]]; then load_env; SETTINGS=1; fi
  set +e
  MODS="$(modules_list)"
  check_apps
  check_answers
  check_model_server
  check_model_updates
  check_dns
  check_pool
  check_drives
  check_disk
  check_backup
  check_settings
  check_alerts
  check_heartbeat
  check_ups
  check_names
  check_lan
  check_rewrite
  check_dhcp_id
  CHECK_SUMMARY="$PASSES ok, $WARNS warnings, $FAILS failed, $SKIPS skipped"
}

# inventory_json: the hardware and system as the fleet record needs them (board, CPU, memory, drives with
# serials, UPS, OS, modules). No root needed. Hardware facts only, never what's stored on it.
inventory_json() {
  local dmi=/sys/class/dmi/id drives ups="null" name
  drives="$(lsblk -J -b -d -o MODEL,SERIAL,SIZE,TRAN,ROTA,TYPE 2>/dev/null \
    | jq -c '[.blockdevices[]? | select(.type == "disk" and (.tran // "") != "usb")
               | {model: ((.model // "") | gsub("\\s+$"; "")), serial: ((.serial // "") | gsub("\\s+$"; "")),
                  bytes: (.size | tonumber? // null), bus: .tran, rotational: .rota}]' 2>/dev/null)"
  if command -v upsc >/dev/null && name="$(upsc -l 2>/dev/null | head -1)" && [[ -n "$name" ]]; then
    ups="$(upsc "$name" 2>/dev/null | jq -R -s -c 'split("\n") | map(select(test(": ")) | capture("^(?<key>[^:]+): (?<value>.*)$"))
      | from_entries | {model: (.["device.model"] // .["ups.model"] // ""), serial: ((.["device.serial"] // "") | gsub("\\s+$"; "")),
                         battery_made: ((.["battery.mfr.date"] // "") | gsub("/"; "-"))}' 2>/dev/null || echo null)"
  fi
  jq -n -c --arg vendor "$(cat $dmi/board_vendor 2>/dev/null)" --arg board "$(cat $dmi/board_name 2>/dev/null)" \
    --arg bios "$(cat $dmi/bios_version 2>/dev/null)" \
    --arg cpu "$(sed -n 's/^model name[[:space:]]*: //p' /proc/cpuinfo 2>/dev/null | head -1)" \
    --arg mem "$(awk '/^MemTotal:/ {print $2 * 1024}' /proc/meminfo 2>/dev/null)" \
    --arg os "$(. /etc/os-release 2>/dev/null; echo "${PRETTY_NAME:-}")" --arg kernel "$(uname -r)" \
    --arg modules "$(paste -sd, "$REPO_DIR/modules.on" 2>/dev/null)" \
    --argjson drives "${drives:-[]}" --argjson ups "${ups:-null}" '{
      board: {vendor: $vendor, model: $board, bios: $bios}, cpu: $cpu,
      memory_bytes: (if $mem == "" then null else ($mem | tonumber) end),
      os: $os, kernel: $kernel, modules: ($modules | split(",") | map(select(. != ""))),
      drives: $drives, ups: $ups
    }'
}

# check_json: the results as one JSON object, for the heartbeat's check-in (and 'obento check --json'). Says how
# the server is, never what's on it: no file, account or person names.
check_json() {
  local name reboot=false uptime
  [[ -f /run/reboot-required ]] && reboot=true
  uptime="$(cut -d. -f1 /proc/uptime 2>/dev/null)"
  for name in "${CHECK_ORDER[@]}"; do
    jq -n --arg n "$name" --arg s "${CHECK_STATUS[$name]}" --arg d "${CHECK_DETAIL[$name]}" \
      '{name: $n, status: $s, detail: $d}'
  done | jq -s -c --arg host "$(hostname)" --arg commit "$(head -1 /opt/obento/commit 2>/dev/null || echo unknown)" \
    --argjson ok "$PASSES" --argjson warn "$WARNS" --argjson fail "$FAILS" --argjson skip "$SKIPS" \
    --arg backup "${BACKUP_LAST:-}" --argjson reboot "$reboot" --arg uptime "${uptime:-}" \
    --argjson inventory "$(inventory_json || echo null)" '{
      v: 1, host: $host, obento_commit: $commit,
      counts: {ok: $ok, warn: $warn, fail: $fail, skip: $skip},
      last_backup: (if $backup == "" then null else ($backup | tonumber) end),
      reboot_needed: $reboot,
      uptime_s: (if $uptime == "" then null else ($uptime | tonumber) end),
      inventory: $inventory,
      checks: .
    }'
}

usage() { sed -n '2,7p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; }

main() {
  local a json=""
  for a in "$@"; do
    case "$a" in
      --send-test-alert) SEND_TEST=1 ;;
      --json) json=1 ;;
      -h|--help) usage; exit 0 ;;
      *) echo "obento check: unknown option '$a'" >&2; usage >&2; exit 2 ;;
    esac
  done
  [[ -n "$json" ]] && CHECK_QUIET=1
  run_checks
  if [[ -n "$json" ]]; then check_json; (( FAILS == 0 )); return; fi
  echo
  echo "$CHECK_SUMMARY"
  (( NEED_SUDO )) && echo "Some checks need sudo: sudo obento check"
  [[ -n "$SEND_TEST" && -z "$SETTINGS" ]] && echo "No test alert sent: --send-test-alert needs sudo."
  (( FAILS == 0 ))
}

[[ "${BASH_SOURCE[0]}" != "$0" ]] || main "$@"
