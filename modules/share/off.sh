# shellcheck shell=bash
# Module share is off: run by install.sh. Takes the share page off the internet if it was published (only a
# Funnel on port 10000 that points at the share page; anything else is left alone). 'obento up' then removes
# the app. On a server that never had the module, this only reads Tailscale's settings.
# shellcheck source=modules/share/funnel.sh
source "$REPO_DIR/modules/share/funnel.sh"
share_funnel_off
rm -f /opt/obento/generated/share.env
