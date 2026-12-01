# shellcheck shell=bash
# The mail archive's account list (/etc/obento/mail-accounts, from ~/obento/mail-accounts): source after lib.sh.
# read_accounts fills these, one entry per Gmail account (see mail-accounts.example at the repo root):
#   ACCOUNT_PERSON ACCOUNT_FOLDER ACCOUNT_ADDRESS ACCOUNT_PASSWORD
MAIL_ACCOUNTS="${MAIL_ACCOUNTS:-/etc/obento/mail-accounts}"
# The sync login's password (plain, root only); its hash is in Dovecot's masters file.
MAIL_SYNC_SECRET="${MAIL_SYNC_SECRET:-/etc/obento/mail-sync.secret}"

read_accounts() {
  ACCOUNT_PERSON=() ACCOUNT_FOLDER=() ACCOUNT_ADDRESS=() ACCOUNT_PASSWORD=()
  [[ -f "$MAIL_ACCOUNTS" ]] || die "No $MAIL_ACCOUNTS: fill in ~/obento/mail-accounts, then 'obento update' (RUNBOOK \"Mail archive\")."
  local person folder address password n=0 seen=" "
  while read -r person folder address password; do
    n=$((n + 1))
    [[ -z "$person" || "$person" == \#* ]] && continue
    password="${password// /}"
    [[ "$person" =~ ^[a-z0-9]([a-z0-9-]*[a-z0-9])?$ ]] || die "mail-accounts line $n: person '$person' may only use a-z, 0-9 and -."
    [[ "$folder" =~ ^[A-Za-z0-9._-]+$ && "$folder" != INBOX ]] || die "mail-accounts line $n: folder '$folder' may only use letters, digits, . _ - (and not INBOX)."
    [[ "$address" == ?*@?* ]] || die "mail-accounts line $n: '$address' isn't an email address."
    [[ -n "$password" ]] || die "mail-accounts line $n: no app password for $address."
    [[ "$seen" != *" $person/$folder "* ]] || die "mail-accounts line $n: $person already has a folder $folder."
    seen+="$person/$folder "
    ACCOUNT_PERSON+=("$person") ACCOUNT_FOLDER+=("$folder") ACCOUNT_ADDRESS+=("$address") ACCOUNT_PASSWORD+=("$password")
  done < "$MAIL_ACCOUNTS"
  (( ${#ACCOUNT_PERSON[@]} )) || die "$MAIL_ACCOUNTS lists no accounts."
}

# The people in the list, once each.
account_people() { printf '%s\n' "${ACCOUNT_PERSON[@]}" | sort -u; }
