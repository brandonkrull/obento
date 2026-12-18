# shellcheck shell=bash
# The mail archive's account list (/etc/obento/mail-accounts, from ~/obento/mail-accounts): source after lib.sh.
# read_accounts fills these, one entry per mail account (see mail-accounts.example at the repo root):
#   ACCOUNT_PERSON ACCOUNT_FOLDER ACCOUNT_ADDRESS ACCOUNT_SERVER ACCOUNT_SMTP ACCOUNT_PASSWORD
# ACCOUNT_SERVER is empty for Gmail, else the IMAP server as host or host:port.
MAIL_ACCOUNTS="${MAIL_ACCOUNTS:-/etc/obento/mail-accounts}"
# The sync login's password (plain, root only); its hash is in Dovecot's masters file.
MAIL_SYNC_SECRET="${MAIL_SYNC_SECRET:-/etc/obento/mail-sync.secret}"
# What the sync knows about each account (<person>-<folder>.ok, .full, .imported; .lock while it syncs).
MAIL_SYNC_STATE="${MAIL_SYNC_STATE:-/var/lib/obento/mail-sync}"
IMAPSYNC_IMAGE=gilleslamiral/imapsync:2.326
# Folders not copied from other IMAP servers (Gmail's All Mail already leaves them out).
SKIP_FOLDERS='(?i)(^|[./])(trash|bin|deleted|deleted items|deleted messages|junk|junk e-?mail|spam|bulk|bulk mail|drafts?)$'
# Proton Mail Bridge (module proton): its app name inside Docker's network, where it answers IMAP on 143.
PROTON_BRIDGE=proton-bridge
# Bridge's folders that only repeat messages kept in a real folder: labels, Starred and All Mail.
PROTON_SKIP_FOLDERS='^(All Mail|Starred|Labels)($|/)'

valid_person() { [[ "$1" =~ ^[a-z0-9]([a-z0-9-]*[a-z0-9])?$ ]]; }
# INBOX and Drafts are the archive's own folders (Drafts holds what people write in the webmail).
valid_folder() { [[ "$1" =~ ^[A-Za-z0-9._-]+$ && "${1,,}" != inbox && "${1,,}" != drafts ]]; }
valid_server() { [[ "$1" =~ ^[A-Za-z0-9.-]+(:[0-9]+)?$ ]]; }

read_accounts() {
  ACCOUNT_PERSON=() ACCOUNT_FOLDER=() ACCOUNT_ADDRESS=() ACCOUNT_SERVER=() ACCOUNT_SMTP=() ACCOUNT_PASSWORD=()
  [[ -f "$MAIL_ACCOUNTS" ]] || die "No $MAIL_ACCOUNTS: fill in ~/obento/mail-accounts, then 'obento update' (RUNBOOK \"Mail archive\")."
  local person folder address password server smtp n=0 seen=" "
  while read -r person folder address password; do
    n=$((n + 1))
    [[ -z "$person" || "$person" == \#* ]] && continue
    server="" smtp=""
    if [[ "$password" == imap=* ]]; then
      # Another IMAP server: its password is the rest of the line, kept as typed. smtp= (optional, before the
      # password) is where mail written in the archive goes out; without it the account can't send from here.
      read -r server password <<< "$password"
      server="${server#imap=}"
      valid_server "$server" || die "mail-accounts line $n: '$server' isn't a server name (imap=host or imap=host:port)."
      if [[ "$password" == smtp=* ]]; then
        read -r smtp password <<< "$password"
        smtp="${smtp#smtp=}"
        valid_server "$smtp" || die "mail-accounts line $n: '$smtp' isn't a server name (smtp=host or smtp=host:port)."
      fi
    else
      password="${password// /}"   # Gmail shows app passwords in groups of four
      [[ "$address" == ?*@?* ]] || die "mail-accounts line $n: '$address' isn't an email address."
    fi
    valid_person "$person" || die "mail-accounts line $n: person '$person' may only use a-z, 0-9 and -."
    valid_folder "$folder" || die "mail-accounts line $n: folder '$folder' may only use letters, digits, . _ - (and not INBOX)."
    [[ -n "$address" ]] || die "mail-accounts line $n: no address."
    [[ -n "$password" ]] || die "mail-accounts line $n: no password for $address."
    [[ "$seen" != *" $person/$folder "* ]] || die "mail-accounts line $n: $person already has a folder $folder."
    seen+="$person/$folder "
    ACCOUNT_PERSON+=("$person") ACCOUNT_FOLDER+=("$folder") ACCOUNT_ADDRESS+=("$address")
    ACCOUNT_SERVER+=("$server") ACCOUNT_SMTP+=("$smtp") ACCOUNT_PASSWORD+=("$password")
  done < "$MAIL_ACCOUNTS"
  (( ${#ACCOUNT_PERSON[@]} )) || die "$MAIL_ACCOUNTS lists no accounts."
}

# imap_server <server> <1|2>: imapsync's options to reach a server as its host1 or host2 (fills CONNECT).
#   Empty server: Gmail. Otherwise host or host:port, 993 unless given: 993 is IMAP over TLS; any other port
#   must offer STARTTLS, so the password never travels in the clear. Proton Mail Bridge answers on 143 with
#   STARTTLS and a certificate of its own (imapsync doesn't check certificates unless told to).
imap_server() {
  local server="$1" n="$2" host port=993
  if [[ -z "$server" ]]; then
    CONNECT=("--host$n" imap.gmail.com "--port$n" 993 "--ssl$n")
    return
  fi
  host="${server%:*}"
  [[ "$host" == "$PROTON_BRIDGE" ]] && port=143
  [[ "$server" == *:* ]] && port="${server##*:}"
  CONNECT=("--host$n" "$host" "--port$n" "$port")
  if [[ "$port" == 993 ]]; then CONNECT+=("--ssl$n"); else CONNECT+=("--tls$n"); fi
}

# account_source <index>: imapsync's options for where account <index> is copied from (fills SOURCE).
#   Gmail: only All Mail, into the account's folder (every label is a folder in Gmail's IMAP, so All Mail
#          holds each message once).
#   other: every folder except trash, junk and drafts, under the account's folder (from Proton Mail Bridge
#          also not its labels, Starred and All Mail, which repeat messages kept in a real folder).
account_source() {
  local folder="${ACCOUNT_FOLDER[$1]}" server="${ACCOUNT_SERVER[$1]}"
  imap_server "$server" 1
  SOURCE=("${CONNECT[@]}")
  if [[ -z "$server" ]]; then
    SOURCE+=(--folder "[Gmail]/All Mail" --f1f2 "[Gmail]/All Mail=$folder")
    return
  fi
  SOURCE+=(--subfolder2 "$folder" --exclude "$SKIP_FOLDERS")
  if [[ "${server%:*}" == "$PROTON_BRIDGE" ]]; then SOURCE+=(--exclude "$PROTON_SKIP_FOLDERS"); fi
}

# imap_login_test <server> <login> <password>: signs in to an email account and out again, the way the sync
# does (same imapsync, same network), without copying anything. Prints the server's answer when it fails.
imap_login_test() {
  local secrets status=0 output one
  imap_server "$1" 1
  one=("${CONNECT[@]}")
  imap_server "$1" 2
  secrets="$(mktemp -d)"
  printf '%s' "$3" > "$secrets/password"
  chown 65534:65534 "$secrets/password"
  chmod 400 "$secrets/password"
  chmod 711 "$secrets"
  output="$(docker run --rm --network obento_default -v "$secrets:/secrets:ro" "$IMAPSYNC_IMAGE" imapsync \
    "${one[@]}" --user1 "$2" --passfile1 /secrets/password \
    "${CONNECT[@]}" --user2 "$2" --passfile2 /secrets/password \
    --justlogin --nolog --noreleasecheck 2>&1)" || status=$?
  rm -rf "$secrets"
  (( status == 0 )) && return 0
  grep -E '^(Err 1/|Failure)' <<< "$output" | head -3 >&2 || true
  return 1
}

# smtp_route <index>: where account <index>'s mail goes out, as a Postfix next hop (smtp:[host]:587, or
# smtps:[host]:465 for implicit TLS); empty when it can't send from here: Proton Mail (not yet) or another
# provider without smtp=, or a sign-in name that isn't an address.
smtp_route() {
  local server="${ACCOUNT_SERVER[$1]}" smtp="${ACCOUNT_SMTP[$1]}" host port=587
  if [[ -z "$server" ]]; then printf 'smtp:[smtp.gmail.com]:587'; return; fi
  [[ -n "$smtp" && "${ACCOUNT_ADDRESS[$1]}" == ?*@?* ]] || return 0
  host="${smtp%:*}"
  [[ "$smtp" == *:* ]] && port="${smtp##*:}"
  if [[ "$port" == 465 ]]; then printf 'smtps:[%s]:465' "$host"; else printf 'smtp:[%s]:%s' "$host" "$port"; fi
}

# write_send_maps <dir>: what sending from the archive needs, from the account list (read_accounts first):
#   transport     address -> next hop       (Postfix; root only)
#   sasl_passwd   address -> login:password (Postfix; root only)
#   sender_login  address -> person         (Postfix: who may send as which address)
#   accounts      person folder address yes|no  (Chat: which folder is which address, and whether it can send)
write_send_maps() {
  local dir="$1" i route
  : > "$dir/transport"; : > "$dir/sasl_passwd"; : > "$dir/sender_login"; : > "$dir/accounts"
  for i in "${!ACCOUNT_PERSON[@]}"; do
    route="$(smtp_route "$i")"
    printf '%s %s %s %s\n' "${ACCOUNT_PERSON[$i]}" "${ACCOUNT_FOLDER[$i]}" "${ACCOUNT_ADDRESS[$i]}" \
      "$([[ -n "$route" ]] && echo yes || echo no)" >> "$dir/accounts"
    [[ -n "$route" ]] || continue
    printf '%s %s\n' "${ACCOUNT_ADDRESS[$i]}" "$route" >> "$dir/transport"
    printf '%s %s:%s\n' "${ACCOUNT_ADDRESS[$i]}" "${ACCOUNT_ADDRESS[$i]}" "${ACCOUNT_PASSWORD[$i]}" >> "$dir/sasl_passwd"
    printf '%s %s\n' "${ACCOUNT_ADDRESS[$i]}" "${ACCOUNT_PERSON[$i]}" >> "$dir/sender_login"
  done
}

# write_live_accounts <file>: each account for mail-live (the mail app's live inboxes), one tab-separated line
#   person folder address server password   (server: "gmail", or the IMAP server as host or host:port)
# It holds the passwords: install.sh keeps it readable by root and mail-live only.
write_live_accounts() {
  local i
  : > "$1"
  for i in "${!ACCOUNT_PERSON[@]}"; do
    printf '%s\t%s\t%s\t%s\t%s\n' "${ACCOUNT_PERSON[$i]}" "${ACCOUNT_FOLDER[$i]}" "${ACCOUNT_ADDRESS[$i]}" \
      "${ACCOUNT_SERVER[$i]:-gmail}" "${ACCOUNT_PASSWORD[$i]}" >> "$1"
  done
}

# The people in the list, once each.
account_people() { printf '%s\n' "${ACCOUNT_PERSON[@]}" | sort -u; }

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
