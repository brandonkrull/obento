# shellcheck shell=bash
# Tailscale Funnel for the share page, sourced by this module's install.sh and off.sh.
# Funnel can only use ports 443, 8443 and 10000 of the server's ts.net name. 443 and 8443 are taken (Traefik
# answers 443 on the tailnet address with the domain module; tailscale serve uses 443 and 8443 without it), so the
# share page is https://<server>.<tailnet>.ts.net:10000.
SHARE_LOCAL=http://127.0.0.1:3013
SHARE_FUNNEL_PORT=10000

# share_funnel_on: publish the share page, and only it, on the internet.
share_funnel_on() {
  timeout 60 tailscale funnel --bg --yes --https="$SHARE_FUNNEL_PORT" "$SHARE_LOCAL" >/dev/null
}

# share_funnel_is_ours: Funnel (or serve) on port 10000 points at the share page.
share_funnel_is_ours() {
  tailscale serve status --json 2>/dev/null | jq -e --arg p "$SHARE_LOCAL" --arg port ":$SHARE_FUNNEL_PORT" \
    '[(.Web // {}) | to_entries[] | select(.key | endswith($port)) | .value.Handlers[]?.Proxy] | index($p) != null' \
    >/dev/null 2>&1
}

# share_funnel_off: take the share page off the internet, if it's there (anything else on port 10000 is left alone).
share_funnel_off() {
  command -v tailscale >/dev/null || return 0
  share_funnel_is_ours || return 0
  log "Share links: taking the public page off the internet (Tailscale Funnel on port $SHARE_FUNNEL_PORT)"
  timeout 60 tailscale funnel --https="$SHARE_FUNNEL_PORT" off >/dev/null \
    || warn "Couldn't turn off Tailscale Funnel on port $SHARE_FUNNEL_PORT: run 'sudo tailscale funnel --https=$SHARE_FUNNEL_PORT off'."
}
