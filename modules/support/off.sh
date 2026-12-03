# shellcheck shell=bash
# Module support is off: run by install.sh. If it was ever on here, lock the support account and stop the timer.
# The account and its recorded sessions are kept (remove them by hand: userdel, /var/log/obento-support).
# On a server that never had the module, this changes nothing.
if [[ -d /etc/obento/support ]]; then
  "$MODULE_DIR/support.sh" disable || warn "Couldn't lock the support account; check 'sudo obento support status'."
  systemctl disable --now obento-support-expire.timer 2>/dev/null || true
fi
