# shellcheck shell=bash
# Module share: run by install.sh (helpers from install.sh and scripts/lib.sh; MODULE_DIR is this folder).
# Puts the share page (Immich Public Proxy on 127.0.0.1:3013, compose.yml) on the internet with Tailscale Funnel,
# or leaves that to your own tunnel with SHARE_TUNNEL=none. RUNBOOK "Share links for people without Tailscale".
# shellcheck source=modules/share/funnel.sh
source "$REPO_DIR/modules/share/funnel.sh"

share_ts="$(tailscale status --json 2>/dev/null | jq -r '.CertDomains[0] // empty' || true)"
share_url="${SHARE_PUBLIC_URL:-}"
share_url="${share_url%/}"
case "${SHARE_TUNNEL:-funnel}" in
  funnel)
    [[ -n "$share_url" || -z "$share_ts" ]] || share_url="https://$share_ts:$SHARE_FUNNEL_PORT" ;;
  none)
    share_funnel_off
    [[ -n "$share_url" ]] || warn "SHARE_TUNNEL=none: set SHARE_PUBLIC_URL in .env to your tunnel's address." ;;
  *) die "SHARE_TUNNEL='${SHARE_TUNNEL}' in .env: use funnel (the default) or none." ;;
esac

# The page's own address, for link previews in messaging apps; 'obento up' recreates it when this changes.
install -d -m 755 /opt/obento/generated
share_env="$(mktemp)"
[[ -z "$share_url" ]] || printf 'PUBLIC_BASE_URL=%s\n' "$share_url" > "$share_env"
install_conf 644 root "$share_env" /opt/obento/generated/share.env
rm -f "$share_env"

if [[ "${SHARE_TUNNEL:-funnel}" == funnel ]]; then
  if [[ -z "$share_ts" ]]; then
    warn "Share links: Tailscale isn't up or HTTPS Certificates are off, so the public page isn't published yet; re-run install.sh after fixing that."
  elif share_funnel_on; then
    log "Share links: $share_url is on the internet (only shared albums and photos). Set it as Immich's External Domain."
  else
    warn "Share links: Tailscale Funnel refused. Allow it for this server in the tailnet policy (nodeAttrs \"funnel\"; RUNBOOK \"Share links for people without Tailscale\"), then re-run install.sh."
  fi
fi
