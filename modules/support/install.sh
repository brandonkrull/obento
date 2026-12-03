# shellcheck shell=bash
# Module support: run by install.sh (helpers from install.sh and scripts/lib.sh; MODULE_DIR is this folder).
# The support account (OPERATOR_USER) stays locked until the family runs 'sudo obento support on'.
log "Support access: account ${OPERATOR_USER:-obento-support}, off until 'sudo obento support on' (RUNBOOK \"Support access\")"
for u in obento-support-expire.service obento-support-expire.timer; do
  install_conf 644 root "$MODULE_DIR/$u" "/etc/systemd/system/$u"
done
systemctl daemon-reload
# Locks the account again when the time the family set runs out (checks every minute).
systemctl enable --now obento-support-expire.timer
"$MODULE_DIR/support.sh" install || warn "Support access isn't set up (see the message above); it stays off."
