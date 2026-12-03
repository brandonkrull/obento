#!/usr/bin/env bash
# Signs Proton Mail Bridge in to a Proton account (module proton; RUNBOOK "Proton Mail"). Done once per Proton
# account, with the account's owner at the keyboard: Proton asks for their password and two-factor code.
#
# Usage: sudo obento setup proton            (after 'obento up' with proton in MODULES)
source "$(dirname "$0")/../../scripts/lib.sh"
source "$(dirname "$0")/../../scripts/modules.sh"
require_root
load_env

module_on proton || die "Add proton to MODULES in .env first (with mail), then 'obento update && obento up' (RUNBOOK)."
image="$(sed -nE 's/^ *image: *(obento-proton-bridge:[^ ]+).*$/\1/p' "$(dirname "$0")/compose.yml")"
docker image inspect "$image" >/dev/null 2>&1 || die "Bridge isn't built yet: 'obento up' first (it takes a few minutes the first time)."
[[ -t 0 ]] || die "Run this in a terminal: Proton asks for a password and a code."

cat <<'EOF'

Proton Mail Bridge's own command line opens next. With the Proton account's owner at the keyboard:
  1. login     then the Proton email address, password, the two-factor code if asked (and the mailbox
               password, for accounts that have a second one). The first sync of the mailbox takes a while.
  2. info      shows the IMAP "Username" and "Password" for the mail archive: note the password (it is
               Bridge's own, not the Proton password).
  3. exit
Then add the account to the archive:
  sudo obento mail add <person> <Proton address> --imap proton-bridge      (it asks for Bridge's password)

EOF
read -rp "Press Enter to start (Ctrl-C to cancel) "

# Only one Bridge may use its settings at a time: pause the running one, and start it again afterwards
# whatever happens.
running=""
if docker ps --format '{{.Names}}' | grep -qx proton-bridge; then
  running=1
  docker stop proton-bridge >/dev/null
fi
restart() { [[ -z "$running" ]] || docker start proton-bridge >/dev/null; }
trap restart EXIT
docker run --rm -it -v "$SSD_DATA/proton-bridge:/root" -e TZ="${TZ:-}" "$image" login
if [[ -z "$running" ]]; then
  log "Done. Start Bridge with 'obento up proton-bridge'."
else
  log "Done. Bridge is running again."
fi
