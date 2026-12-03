#!/usr/bin/env bash
# The mail archive's accounts, one command each (module mail; RUNBOOK "Mail archive"):
#   sudo obento mail add <person> <address> [options]   add an email account and bring in its mail
#   sudo obento mail list                                the accounts, with their message counts and last sync
#
# 'add' does what used to be seven steps: it signs in to the account to check the password before writing
# anything, adds its line to ~/obento/mail-accounts (and the live copy), creates the person's archive login if
# they're new and the account's folder, imports the account's Takeout, runs the first sync for that account
# only, and says what to enter on the person's phone. Safe to re-run: an account already in the list isn't added
# again, an import or first sync that finished isn't repeated, and an interrupted one picks up where it stopped.
source "$(dirname "$0")/../../scripts/lib.sh"
source "$(dirname "$0")/../../scripts/modules.sh"
source "$(dirname "$0")/accounts.sh"
MODULE_DIR="$(cd "$(dirname "$0")" && pwd)"

usage() {
  cat <<'EOF'
Usage: sudo obento mail add <person> <address> [options]
       sudo obento mail list

add: puts an email account into <person>'s mail archive (they sign in to the archive as <person>).
  Gmail and Google Workspace (the default): asks for an app password (myaccount.google.com/apppasswords) and
  imports the account's Takeout from /<pool>/import/takeout-mail/<person>-<folder>/ (an .mbox, or the
  Takeout .zip that holds it) before the first sync.
  Any other provider: --imap <server>, with the account's password (or app-specific password).
  Proton Mail: --imap proton-bridge, with the password Proton Mail Bridge shows ('sudo obento setup proton').

  --folder <name>    the folder in the archive (default: Gmail, Proton, or the address's domain, e.g. Icloud)
  --imap <server>    not Gmail: the IMAP server, as host or host:port (993 unless given)
  --login <name>     not Gmail: the sign-in name, when it isn't the address
  --mbox <file>      the Takeout .mbox to import, when it's somewhere else
  --no-takeout       Gmail without a Takeout: the first sync downloads everything (Gmail allows ~2.5 GB a day)
  --no-sync          stop after the import; the 30-minute sync takes it from there

The password is asked for without showing it, or read from the first line of input when piped.
EOF
}

# The folder's name from the address: example.com -> Example.
default_folder() {
  local domain="${1##*@}" label
  [[ "$1" == *@* ]] || { printf 'Mail'; return; }
  label="${domain%%.*}"
  case "${domain,,}" in gmail.com|googlemail.com) label=Gmail ;; esac
  printf '%s' "${label^}"
}

# find_takeout <dir>: the Takeout .mbox in <dir> (fills MBOX); takes it out of a Takeout .zip there if needed.
find_takeout() {
  local dir="$1" found=() all=() f
  MBOX=""
  [[ -d "$dir" ]] || return 0
  mapfile -t found < <(find "$dir" -type f -name '*.mbox' | sort)
  if (( ${#found[@]} == 0 )) && compgen -G "$dir/*.zip" >/dev/null; then
    log "Looking for the mail in the Takeout zips in $dir"
    python3 -I - "$dir" "$dir"/*.zip <<'PY'
import sys, zipfile
target = sys.argv[1]
for path in sys.argv[2:]:
    with zipfile.ZipFile(path) as z:
        for name in z.namelist():
            if name.startswith("Takeout/") and name.endswith(".mbox"):
                print(f"  {name} from {path}")
                z.extract(name, target)
PY
    mapfile -t found < <(find "$dir" -type f -name '*.mbox' | sort)
  fi
  (( ${#found[@]} )) || return 0
  if (( ${#found[@]} > 1 )); then
    for f in "${found[@]}"; do
      if [[ "$(basename "$f")" == "All mail Including Spam and Trash.mbox" ]]; then all+=("$f"); fi
    done
    (( ${#all[@]} == 1 )) || die "Several .mbox files in $dir; choose one with --mbox:$(printf '\n  %s' "${found[@]}")"
    found=("${all[@]}")
  fi
  MBOX="${found[0]}"
}

# The password: asked for without echo, or the first line of piped input.
read_password() {
  if [[ -t 0 ]]; then
    read -rsp "$1" PASSWORD; echo
  else
    IFS= read -r PASSWORD || true
  fi
  [[ -n "$PASSWORD" ]] || die "No password given."
}

# append_account <line>: add a line to ~/obento/mail-accounts as it is (owner and mode kept, 600 when new),
# then copy it to the live list, the way 'obento update' does.
append_account() {
  local repo file owner
  repo="$(cat /opt/obento/repo-path 2>/dev/null)" || true
  [[ -d "$repo" ]] || die "Can't find your obento folder (/opt/obento/repo-path); run 'sudo ./install.sh' there once."
  file="$repo/mail-accounts"
  if [[ ! -f "$file" ]]; then
    owner="$(stat -c %U:%G "$repo")"
    install -m 600 -o "${owner%:*}" -g "${owner#*:}" /dev/null "$file"
    printf '# Email accounts for the mail archive: see mail-accounts.example. Not in git.\n' > "$file"
  fi
  # A last line without its newline would run into the new one.
  [[ -z "$(tail -c 1 "$file")" ]] || printf '\n' >> "$file"
  printf '%s\n' "$1" >> "$file"
  install -m 600 "$file" /etc/obento/mail-accounts
  log "Added to $file"
}

# message_count <person> <folder>: messages in the folder and its subfolders.
message_count() {
  local status
  status="$(docker exec dovecot doveadm -f tab mailbox status -u "$1" messages "$2" "$2/*" 2>/dev/null)" \
    || { printf -- '-'; return 0; }
  awk 'NR > 1 { n += $NF } END { print n + 0 }' <<< "$status"
}

when() { [[ -f "$1" ]] && date -d "@$(stat -c %Y "$1")" '+%Y-%m-%d %H:%M' || printf 'never'; }

list_accounts() {
  local i person folder from count=- running=""
  read_accounts
  docker ps --format '{{.Names}}' | grep -qx dovecot && running=1
  printf '%-10s %-12s %-32s %-22s %9s  %-16s %s\n' PERSON FOLDER ADDRESS FROM MESSAGES "LAST SYNC" "LAST FULL CHECK"
  for i in "${!ACCOUNT_PERSON[@]}"; do
    person="${ACCOUNT_PERSON[$i]}" folder="${ACCOUNT_FOLDER[$i]}"
    from="${ACCOUNT_SERVER[$i]:-Gmail}"
    [[ "${from%:*}" == "$PROTON_BRIDGE" ]] && from="Proton (Bridge)"
    [[ -n "$running" ]] && count="$(message_count "$person" "$folder")"
    printf '%-10s %-12s %-32s %-22s %9s  %-16s %s%s\n' "$person" "$folder" "${ACCOUNT_ADDRESS[$i]}" "$from" "$count" \
      "$(when "$MAIL_SYNC_STATE/$person-$folder.ok")" "$(when "$MAIL_SYNC_STATE/$person-$folder.full")" \
      "$([[ -f "$MAIL_SYNC_STATE/$person-$folder.alerted" ]] && printf '  (not syncing: alert sent)')"
  done
  [[ -n "$running" ]] || warn "Dovecot isn't running, so no message counts ('obento up')."
}

add_account() {
  local person="${1:-}" address="${2:-}" folder="" server="" login="" mbox="" mbox_given="" no_takeout="" no_sync=""
  (( $# >= 2 )) || { usage >&2; exit 2; }
  shift 2
  while (( $# )); do
    case "$1" in
      --folder)     folder="${2:?--folder <name>}"; shift ;;
      --imap)       server="${2:?--imap <server>}"; server="${server#imap=}"; shift ;;
      --login)      login="${2:?--login <name>}"; shift ;;
      --mbox)       mbox="${2:?--mbox <file>}"; mbox_given=1; shift ;;
      --no-takeout) no_takeout=1 ;;
      --no-sync)    no_sync=1 ;;
      *)            usage >&2; exit 2 ;;
    esac
    shift
  done
  valid_person "$person" || die "Person '$person' may only use a-z, 0-9 and - (it's what they sign in as)."
  [[ -n "$server" ]] || { [[ "$address" == ?*@?* ]] || die "'$address' isn't an email address."; }
  [[ -z "$server" ]] || valid_server "$server" || die "'$server' isn't a server name (host or host:port)."
  [[ -z "$login" || -n "$server" ]] || die "--login is for --imap accounts; Gmail signs in with the address."
  login="${login:-$address}"
  if [[ -z "$folder" ]]; then
    folder="$(default_folder "$address")"
    [[ "${server%:*}" == "$PROTON_BRIDGE" ]] && folder=Proton
  fi
  valid_folder "$folder" || die "Folder '$folder' may only use letters, digits, . _ - (and not INBOX): choose one with --folder."
  [[ -z "$mbox" || -f "$mbox" ]] || die "No file $mbox"

  module_on mail || die "Add mail to MODULES in .env first, then 'obento update && obento up' (RUNBOOK \"Mail archive\")."
  docker ps --format '{{.Names}}' | grep -qx dovecot || die "Dovecot isn't running: 'obento up' first."
  if [[ "${server%:*}" == "$PROTON_BRIDGE" ]]; then
    docker ps --format '{{.Names}}' | grep -qx "$PROTON_BRIDGE" \
      || die "Proton Mail Bridge isn't running: add proton to MODULES, 'obento update && obento up', then 'sudo obento setup proton'."
  fi

  # Already in the list? Then this run only finishes what an earlier one didn't.
  local repo existing="" i
  repo="$(cat /opt/obento/repo-path 2>/dev/null)" || true
  if [[ -f "$repo/mail-accounts" ]] && grep -qvE '^[[:space:]]*(#|$)' "$repo/mail-accounts"; then
    MAIL_ACCOUNTS="$repo/mail-accounts" read_accounts
    for i in "${!ACCOUNT_PERSON[@]}"; do
      if [[ "${ACCOUNT_ADDRESS[$i],,}" == "${login,,}" && "${ACCOUNT_SERVER[$i]}" == "$server" ]]; then
        [[ "${ACCOUNT_PERSON[$i]}" == "$person" ]] \
          || die "$login is already in ${ACCOUNT_PERSON[$i]}'s archive (folder ${ACCOUNT_FOLDER[$i]})."
        [[ "${ACCOUNT_FOLDER[$i]}" == "$folder" ]] || log "$login is already in the list as $person/${ACCOUNT_FOLDER[$i]}"
        folder="${ACCOUNT_FOLDER[$i]}" existing=1
      elif [[ "${ACCOUNT_PERSON[$i]}/${ACCOUNT_FOLDER[$i]}" == "$person/$folder" ]]; then
        die "$person already has a folder $folder (for ${ACCOUNT_ADDRESS[$i]}): choose another with --folder."
      fi
    done
  fi
  local key="$person-$folder"
  install -d -m 700 "$MAIL_SYNC_STATE"
  local synced=""
  [[ -f "$MAIL_SYNC_STATE/$key.ok" || -f "$MAIL_SYNC_STATE/$key.imported" ]] && synced=1

  # The Takeout: before anything is written, so a missing one stops here with nothing changed.
  if [[ -z "$server" && -z "$mbox" && -z "$synced" ]]; then
    local dir
    dir="/${POOL_NAME:-tank}/import/takeout-mail/$person-${folder,,}"
    find_takeout "$dir"
    mbox="$MBOX"
    if [[ -z "$mbox" && -z "$no_takeout" && -z "$existing" ]]; then
      die "No Takeout for $address in $dir. Put the account's mail-only Takeout there (the .zip or its .mbox; RUNBOOK \"Mail archive\"), or run this again with --no-takeout to download everything over IMAP instead (slow: Gmail allows about 2.5 GB a day)."
    fi
  fi

  if [[ -z "$existing" ]]; then
    local line
    if [[ -z "$server" ]]; then
      read_password "App password for $address (16 letters, from myaccount.google.com/apppasswords): "
      PASSWORD="${PASSWORD// /}"
      [[ "$PASSWORD" =~ ^[A-Za-z]{16}$ ]] \
        || die "That isn't an app password (16 letters). Create one at myaccount.google.com/apppasswords; the Google password itself doesn't work."
      line="$person $folder $address $PASSWORD"
    else
      read_password "Password for $login at ${server%:*}: "
      [[ "$PASSWORD" == "${PASSWORD#[[:space:]]}" && "$PASSWORD" == "${PASSWORD%[[:space:]]}" ]] \
        || die "The password starts or ends with a space, which mail-accounts can't keep."
      line="$person $folder $login imap=$server $PASSWORD"
    fi
    log "Signing in to $login to check the password"
    if ! imap_login_test "$server" "$login" "$PASSWORD"; then
      if [[ -z "$server" ]]; then
        die "Gmail refused the sign-in. Check the app password, that IMAP is on for the account (Google Workspace: the admin allows it), and see RUNBOOK \"Mail archive\". Nothing was changed."
      fi
      die "$server refused the sign-in (or couldn't be reached). Check the server name and password. Nothing was changed."
    fi
    unset PASSWORD
  fi

  # Hold the account's sync lock from here: the 30-minute sync leaves the account alone until the import and
  # the first sync below are done, instead of downloading what the Takeout is about to bring in.
  local lock
  exec {lock}>"$MAIL_SYNC_STATE/$key.lock"
  flock -n "$lock" || die "The mail sync is working on $person/$folder right now; try again when it's done (journalctl -u obento-mailsync)."

  if [[ -z "$existing" ]]; then
    append_account "$line"
    unset line
  else
    log "$login is already in mail-accounts ($person/$folder)"
    # Edited by hand since the last 'obento update'? Then the live copy catches up, as the update would do.
    cmp -s "$repo/mail-accounts" /etc/obento/mail-accounts || install -m 600 "$repo/mail-accounts" /etc/obento/mail-accounts
  fi

  # The sync login, the person's archive password if they're new (asked for here), and the folder.
  MAIL_SETUP_QUIET=1 "$MODULE_DIR/setup.sh"

  if [[ -n "$mbox" && ( -z "$synced" || -n "$mbox_given" ) ]]; then
    log "Importing $mbox into $person/$folder (a large mailbox takes an hour or more; run this again if it stops)"
    python3 -I "$MODULE_DIR/mail-import.py" "$person" "$folder" "$mbox"
    touch "$MAIL_SYNC_STATE/$key.imported"
  fi

  if [[ -n "$no_sync" ]]; then
    log "Skipping the first sync (--no-sync): the 30-minute sync does it (in the daytime)."
  elif [[ -f "$MAIL_SYNC_STATE/$key.full" ]]; then
    log "$person/$folder has had its first full sync; the 30-minute sync keeps it current."
  else
    log "First sync of $login (compares every message; without a Takeout this downloads everything and takes a while)"
    MAIL_SYNC_LOCKED="$key" "$MODULE_DIR/mail-sync.sh" --account "$person/$folder" --full
  fi
  exec {lock}>&-

  local server_name
  server_name="$(host_name mail).$APPS_DOMAIN"
  cat <<EOF

Done: $login is in $person's mail archive, as the folder $folder.
On $person's phone or Mac, add the archive once (docs/IOS-SETUP.md or docs/MAC-SETUP.md, "Mail archive"):
  Account type     IMAP ("Other" mail account)
  Server           $server_name (incoming and outgoing)
  User name        $person
  Password         $person's mail archive password (in Vaultwarden)
Already set up? The new folder appears there by itself. 'sudo obento mail list' shows every account.
EOF
}

require_root
load_env
case "${1:-}" in
  add)            shift; add_account "$@" ;;
  list)           list_accounts ;;
  -h|--help|help) usage ;;
  *)              usage >&2; exit 2 ;;
esac
