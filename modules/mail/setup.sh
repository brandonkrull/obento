#!/usr/bin/env bash
# Sets up the mail archive from mail-accounts (RUNBOOK "Mail archive"):
#   the sync login's password  generated once, kept in /etc/obento/mail-sync.secret
#   each person's password     asked for once; they sign in to the archive with it
#   each email account's folder created in that person's archive
#   each address as a webmail identity, for people who already use the webmail
# Safe to re-run: it only adds what's missing.
#
# Usage: sudo obento setup mail                     (after 'obento up' with mail in MODULES)
#        sudo obento setup mail --password <person>  (choose a new password for someone)
#
# For Chat's mail ('sudo obento setup chat --mail <person>' runs these; RUNBOOK "Chat"):
#        setup.sh --search-token <person> [--read-only]
#                     makes the search and send logins if needed and a new token for <person> (replacing their
#                     old one), printed on its own on stdout; --read-only: Chat can search and read, not write
#        setup.sh --search-revoke <person>  removes <person>'s token
source "$(dirname "$0")/../../scripts/lib.sh"
source "$(dirname "$0")/../../scripts/modules.sh"
source "$(dirname "$0")/accounts.sh"
require_root
load_env

module_on mail || die "Add mail to MODULES in .env first, then 'obento update && obento up' (RUNBOOK)."
AUTH="$SSD_DATA/mail/auth"
SEARCH="$SSD_DATA/mail/search"
RESET="" TOKEN_FOR="" REVOKE="" READ_ONLY=""
case "${1:-}" in
  --password)      RESET="${2:?Usage: sudo obento setup mail --password <person>}" ;;
  --search-token)  TOKEN_FOR="${2:?Usage: setup.sh --search-token <person> [--read-only]}"
                   [[ "${3:-}" == --read-only ]] && READ_ONLY=1 ;;
  --search-revoke) REVOKE="${2:?Usage: setup.sh --search-revoke <person>}" ;;
esac
read_accounts
docker ps --format '{{.Names}}' | grep -qx dovecot || die "Dovecot isn't running: 'obento up' first."

# hash_line <name> <password>: a passwd-file line. The password goes through stdin, never the command line.
hash_line() {
  local hash
  hash="$(printf '%s' "$2" | openssl passwd -6 -stdin)"
  # shellcheck disable=SC2016  # $6$ is SHA-512 crypt's prefix, not a variable
  [[ "$hash" == '$6$'* ]] || die "openssl couldn't hash the password."
  printf '%s:{SHA512-CRYPT}%s\n' "$1" "$hash"
}

# set_hash <file> <name> <line>: replace or add one line, keeping the file's owner and mode.
set_hash() {
  local tmp
  tmp="$(mktemp)"
  grep -v "^$2:" "$1" > "$tmp" || true
  printf '%s\n' "$3" >> "$tmp"
  install -m 640 -o root -g 1000 "$tmp" "$1"
  rm -f "$tmp"
}

# Chat's mail: one token per person, kept only as a hash; whoever holds it reads that person's archive and,
# unless it's read-only, sends from their accounts.
if [[ -n "$TOKEN_FOR$REVOKE" ]]; then
  person="$TOKEN_FOR$REVOKE"
  install -d -m 750 -o root -g 10002 "$SEARCH"
  [[ -f "$SEARCH/tokens" ]] || install -m 640 -o root -g 10002 /dev/null "$SEARCH/tokens"
  tmp="$(mktemp)"
  grep -v "^$person " "$SEARCH/tokens" > "$tmp" || true
  if [[ -n "$REVOKE" ]]; then
    install -m 640 -o root -g 10002 "$tmp" "$SEARCH/tokens"
    rm -f "$tmp"
    log "Removed $person's mail search token: Chat can't read their mail any more."
    exit 0
  fi
  account_people | grep -qx "$person" || { rm -f "$tmp"; die "'$person' isn't a person in mail-accounts."; }
  grep -q "^$person:" "$AUTH/users" \
    || { rm -f "$tmp"; die "$person has no archive sign-in yet: run 'sudo obento setup mail' first."; }
  # The search login (person*search): read-only in dovecot.conf; a random password only mail-search knows.
  if [[ ! -s "$SEARCH/secret" ]] || ! grep -q '^search:' "$AUTH/masters"; then
    install -m 640 -o root -g 10002 /dev/null "$SEARCH/secret"
    openssl rand -base64 32 | tr -d '\n' > "$SEARCH/secret"
    set_hash "$AUTH/masters" search "$(hash_line search "$(cat "$SEARCH/secret")")"
  fi
  # The send login (person*send): signs in to mail-send, which lets it send only from the person's addresses.
  if [[ ! -s "$SEARCH/send-secret" ]] || ! grep -q '^send:' "$AUTH/masters-send"; then
    install -m 640 -o root -g 10002 /dev/null "$SEARCH/send-secret"
    openssl rand -base64 32 | tr -d '\n' > "$SEARCH/send-secret"
    set_hash "$AUTH/masters-send" send "$(hash_line send "$(cat "$SEARCH/send-secret")")"
  fi
  token="$(openssl rand -hex 32)"
  printf '%s %s%s\n' "$person" "$(printf '%s' "$token" | sha256sum | cut -d' ' -f1)" "${READ_ONLY:+ read}" >> "$tmp"
  install -m 640 -o root -g 10002 "$tmp" "$SEARCH/tokens"
  rm -f "$tmp"
  printf '%s\n' "$token"
  exit 0
fi

# The sync login (person*sync): a random password nobody needs to know.
if [[ ! -s "$MAIL_SYNC_SECRET" ]] || ! grep -q '^sync:' "$AUTH/masters"; then
  log "Creating the sync login"
  install -m 600 /dev/null "$MAIL_SYNC_SECRET"
  openssl rand -base64 32 | tr -d '\n' > "$MAIL_SYNC_SECRET"
  set_hash "$AUTH/masters" sync "$(hash_line sync "$(cat "$MAIL_SYNC_SECRET")")"
fi

# People: a password each, chosen here.
if [[ -n "$RESET" ]]; then
  account_people | grep -qx "$RESET" || die "'$RESET' isn't a person in mail-accounts."
  sed -i "/^$RESET:/d" "$AUTH/users"
fi
for person in $(account_people); do
  grep -q "^$person:" "$AUTH/users" && continue
  read -rsp "New password for $person's mail archive (they sign in as '$person'): " pw1 || true; echo
  read -rsp "Again: " pw2 || true; echo
  [[ -n "$pw1" && "$pw1" == "$pw2" ]] || die "The passwords were empty or didn't match; run this again."
  set_hash "$AUTH/users" "$person" "$(hash_line "$person" "$pw1")"
  unset pw1 pw2
  log "$person can now sign in (save the password in Vaultwarden)"
done

# Folders: one per email account. doveadm isn't limited by the archive's read-only rule.
for i in "${!ACCOUNT_PERSON[@]}"; do
  person="${ACCOUNT_PERSON[$i]}" folder="${ACCOUNT_FOLDER[$i]}"
  if ! docker exec dovecot doveadm mailbox list -u "$person" | grep -qx "$folder"; then
    docker exec dovecot doveadm mailbox create -u "$person" "$folder"
    log "Created folder $folder for $person (${ACCOUNT_ADDRESS[$i]})"
  fi
done

# Search: queue every account for Dovecot's indexer (in the background; it only does what's missing), so mail
# brought in by a Takeout import or a first sync, which arrives in batches too big to index on arrival, is found.
for i in "${!ACCOUNT_PERSON[@]}"; do
  docker exec dovecot doveadm index -q -u "${ACCOUNT_PERSON[$i]}" "${ACCOUNT_FOLDER[$i]}" "${ACCOUNT_FOLDER[$i]}/*" \
    >/dev/null 2>&1 || true
done

# Webmail identities: each address from mail-accounts for people who already use Roundcube (it makes them
# itself only at someone's first sign-in). Needs the webmail running with the address list (install.sh).
if docker ps --format '{{.Names}}' | grep -qx roundcube \
   && docker exec roundcube test -r /var/roundcube/obento/virtuser -a -f /var/roundcube/db/sqlite.db; then
  docker exec -i -u www-data roundcube php < "$(dirname "$0")/webmail-identities.php" | while read -r line; do log "$line"; done
fi

# 'obento mail add' carries on with the import and the first sync itself.
[[ -n "${MAIL_SETUP_QUIET:-}" ]] \
  || log "Done. Next: import each account's Takeout (mail-import.py), then the first sync (RUNBOOK \"Mail archive\")."
