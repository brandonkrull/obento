# shellcheck shell=bash
# Module kids: run by install.sh (helpers from install.sh and scripts/lib.sh; MODULE_DIR is this folder).
# Players' progress and files, owned by the app's user (pip, 10001) and private to it.
install -d -m 700 -o 10001 -g 10001 "${KIDS_DATA:-$SSD_DATA/kids}"
