# shellcheck shell=bash
# Module proton: run by install.sh (helpers from install.sh and scripts/lib.sh; MODULE_DIR is this folder).
log "Proton Mail Bridge: after 'obento up', 'sudo obento setup proton' signs in to Proton (RUNBOOK \"Proton Mail\")"
# Bridge's sign-in, keys and its copy of the mailbox: root only (it runs as root in its container).
install -d -m 700 "$SSD_DATA/proton-bridge"
