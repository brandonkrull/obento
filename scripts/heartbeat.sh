#!/usr/bin/env bash
# Every 15 minutes (obento-heartbeat.timer): run the checks of 'obento check', then
#  - alert once when the off-site backup is out of date (again only after a newer backup has succeeded), and
#  - with HEARTBEAT_URL set (a Healthchecks.io-style ping URL: healthchecks.io, or the obento fleet receiver),
#    ping it when no check failed, or HEARTBEAT_URL/fail when one did, with every check's result as JSON
#    (check_json in check.sh). The ping service alerts the operator when the pings stop, so a server that is
#    off or offline is noticed too, and shows every server's last ping on one status page.
# Without HEARTBEAT_URL nothing leaves the server except that backup alert.
source "$(dirname "$(readlink -f "$0")")/check.sh"
require_root

# A wired link systemd-networkd has given up on ("failed") no longer renews its address or notices the cable,
# so the server drops off the network when its lease runs out, and the house's DNS with it. That happened on
# 2026-12-18: a route change timed out while the server was out of memory, and the lease ran out 15 hours
# later. Start such a link again before it gets that far.
repair_network() {
  command -v networkctl >/dev/null || return 0
  local link type setup
  while read -r _ link type _ setup _; do
    [[ "$type" == ether && "$setup" == failed ]] || continue
    logger -t obento "network: systemd-networkd gave up on $link; configuring it again"
    networkctl reconfigure "$link" || true
    notify high "Network connection restarted" \
      "The server's wired connection ($link) had stopped being looked after and was started again. If the house's internet was down, it should be back; if it isn't, restart the server."
  done < <(networkctl list --no-legend 2>/dev/null)
}
repair_network

CHECK_QUIET=1 run_checks
echo "$CHECK_SUMMARY"
grep -E '^(FAIL|warn)' <<<"$CHECK_REPORT"

install -d -m 755 "$OBENTO_STATE"

# The backup alert, once per stale backup: the mark holds the time of the last good backup it was about.
mark="$OBENTO_STATE/backup-age-alerted"
case "${CHECK_STATUS[Backup]:-skip}" in
  ok) rm -f "$mark" ;;
  fail)
    if [[ "$(cat "$mark" 2>/dev/null)" != "${BACKUP_LAST:-none}" ]]; then
      notify high "Backup is out of date" \
        "${CHECK_DETAIL[Backup]^}. Photos and files on the server are fine, but the copy away from home is falling behind. This alert isn't repeated until a backup succeeds."
      printf '%s\n' "${BACKUP_LAST:-none}" > "$mark"
    fi ;;
esac

[[ -n "${HEARTBEAT_URL:-}" ]] || exit 0
url="${HEARTBEAT_URL%/}"
(( FAILS )) && url+=/fail
# The check results as JSON (check_json: how the server is, never what's on it). Healthchecks.io keeps it as
# the ping's body; the obento fleet receiver stores it per check.
body="$(check_json)"
code="$(curl -sS -m 20 --retry 3 -o /dev/null -w '%{http_code}' -H 'Content-Type: application/json' \
  --data-binary "$body" "$url" 2>/dev/null)" || true
printf '%s %s\n' "$(date +%s)" "${code:-000}" > "$OBENTO_STATE/heartbeat"
# Never log the URL itself: anyone who has it can ping it.
[[ "$code" == 2* ]] || logger -t obento "heartbeat ping failed (HTTP ${code:-000})"
exit 0
