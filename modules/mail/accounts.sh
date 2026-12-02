# shellcheck shell=bash
# The mail archive's account list (/etc/obento/mail-accounts, from ~/obento/mail-accounts): source after lib.sh.
# read_accounts fills these, one entry per mail account (see mail-accounts.example at the repo root):
#   ACCOUNT_PERSON ACCOUNT_FOLDER ACCOUNT_ADDRESS ACCOUNT_SERVER ACCOUNT_PASSWORD
# ACCOUNT_SERVER is empty for Gmail, else the IMAP server as host or host:port.
MAIL_ACCOUNTS="${MAIL_ACCOUNTS:-/etc/obento/mail-accounts}"
# The sync login's password (plain, root only); its hash is in Dovecot's masters file.
MAIL_SYNC_SECRET="${MAIL_SYNC_SECRET:-/etc/obento/mail-sync.secret}"
# Folders not copied from other IMAP servers (Gmail's All Mail already leaves them out).
SKIP_FOLDERS='(?i)(^|[./])(trash|bin|deleted|deleted items|deleted messages|junk|junk e-?mail|spam|bulk|bulk mail|drafts?)$'

read_accounts() {
  ACCOUNT_PERSON=() ACCOUNT_FOLDER=() ACCOUNT_ADDRESS=() ACCOUNT_SERVER=() ACCOUNT_PASSWORD=()
  [[ -f "$MAIL_ACCOUNTS" ]] || die "No $MAIL_ACCOUNTS: fill in ~/obento/mail-accounts, then 'obento update' (RUNBOOK \"Mail archive\")."
  local person folder address password server n=0 seen=" "
  while read -r person folder address password; do
    n=$((n + 1))
    [[ -z "$person" || "$person" == \#* ]] && continue
    server=""
    if [[ "$password" == imap=* ]]; then
      # Another IMAP server: its password is the rest of the line, kept as typed.
      read -r server password <<< "$password"
      server="${server#imap=}"
      [[ "$server" =~ ^[A-Za-z0-9.-]+(:[0-9]+)?$ ]] || die "mail-accounts line $n: '$server' isn't a server name (imap=host or imap=host:port)."
    else
      password="${password// /}"   # Gmail shows app passwords in groups of four
      [[ "$address" == ?*@?* ]] || die "mail-accounts line $n: '$address' isn't an email address."
    fi
    [[ "$person" =~ ^[a-z0-9]([a-z0-9-]*[a-z0-9])?$ ]] || die "mail-accounts line $n: person '$person' may only use a-z, 0-9 and -."
    [[ "$folder" =~ ^[A-Za-z0-9._-]+$ && "$folder" != INBOX ]] || die "mail-accounts line $n: folder '$folder' may only use letters, digits, . _ - (and not INBOX)."
    [[ -n "$address" ]] || die "mail-accounts line $n: no address."
    [[ -n "$password" ]] || die "mail-accounts line $n: no password for $address."
    [[ "$seen" != *" $person/$folder "* ]] || die "mail-accounts line $n: $person already has a folder $folder."
    seen+="$person/$folder "
    ACCOUNT_PERSON+=("$person") ACCOUNT_FOLDER+=("$folder") ACCOUNT_ADDRESS+=("$address")
    ACCOUNT_SERVER+=("$server") ACCOUNT_PASSWORD+=("$password")
  done < "$MAIL_ACCOUNTS"
  (( ${#ACCOUNT_PERSON[@]} )) || die "$MAIL_ACCOUNTS lists no accounts."
}

# account_source <index>: imapsync's options for where account <index> is copied from (fills SOURCE).
#   Gmail: only All Mail, into the account's folder (every label is a folder in Gmail's IMAP, so All Mail
#          holds each message once).
#   other: every folder except trash, junk and drafts, under the account's folder.
account_source() {
  local folder="${ACCOUNT_FOLDER[$1]}" server="${ACCOUNT_SERVER[$1]}" host port
  if [[ -z "$server" ]]; then
    SOURCE=(--host1 imap.gmail.com --port1 993 --ssl1
            --folder "[Gmail]/All Mail" --f1f2 "[Gmail]/All Mail=$folder")
    return
  fi
  host="${server%:*}" port=993
  [[ "$server" == *:* ]] && port="${server##*:}"
  SOURCE=(--host1 "$host" --port1 "$port")
  # 993 is IMAP over TLS; any other port must offer STARTTLS, so the password never travels in the clear.
  if [[ "$port" == 993 ]]; then SOURCE+=(--ssl1); else SOURCE+=(--tls1); fi
  SOURCE+=(--subfolder2 "$folder" --exclude "$SKIP_FOLDERS")
}

# The people in the list, once each.
account_people() { printf '%s\n' "${ACCOUNT_PERSON[@]}" | sort -u; }
