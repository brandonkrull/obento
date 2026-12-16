# shellcheck shell=bash
# Module domain: run by install.sh (helpers from install.sh and scripts/lib.sh; MODULE_DIR is this folder).
[[ -n "${DESEC_TOKEN:-}" ]] || warn "DESEC_TOKEN isn't set: Traefik can't get its certificate."
install -d -m 700 "$SSD_DATA/traefik"

# Which address goes to which app, from every module's HOSTS. Traefik watches this folder.
install -d -m 755 /opt/obento/generated/routes
routes_tmp="$(mktemp)"
write_routes "$routes_tmp"
install_conf 644 root "$routes_tmp" /opt/obento/generated/routes/obento.yml
rm -f "$routes_tmp"

# The home screen's tiles, from each module's portal.yaml; the portal app (portal/) reads them and notices when
# they change. PORTAL_TITLE reaches it as a setting (compose.yml). Edits belong in the repo; this copy is
# overwritten. Homepage's old copies in $SSD_DATA/portal aren't used any more and can be removed by hand.
install -d -m 755 /opt/obento/generated/portal
tiles_tmp="$(mktemp)"
write_portal_services "$tiles_tmp"
install_conf 644 root "$tiles_tmp" /opt/obento/generated/portal/tiles.yaml
rm -f "$tiles_tmp"
