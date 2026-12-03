#!/bin/sh
# Proton Mail Bridge in its container (module proton).
#   run    (the default) Bridge in the background, its IMAP passed on to port 143 for the mail archive's sync
#   login  Bridge's own command line, to sign in to Proton once ('sudo obento setup proton')
set -eu

# Bridge keeps its passwords in pass, locked with a key of its own, made once and kept in /root (the volume).
if ! gpg --batch --list-secret-keys proton-bridge >/dev/null 2>&1; then
  gpg --batch --passphrase '' --quick-gen-key proton-bridge default default never
  pass init proton-bridge >/dev/null
fi

case "${1:-run}" in
  login)
    exec bridge --cli
    ;;
  run)
    # Bridge answers IMAP on 127.0.0.1:1143 inside the container only; socat makes it reachable by app name.
    socat TCP-LISTEN:143,fork,reuseaddr TCP:127.0.0.1:1143 &
    exec bridge --noninteractive
    ;;
  *)
    exec "$@"
    ;;
esac
