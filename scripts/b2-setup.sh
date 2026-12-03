#!/usr/bin/env bash
# Set up the family's Backblaze B2 bucket for the off-site backup so the server can add backups but never
# destroy them. Run on your own computer, not the server, with the family's Backblaze account (b2 command-line
# tool, version 4 or newer: 'brew install b2-tools' or 'pipx install b2').
#
#   scripts/b2-setup.sh new <bucket> [options]        a new bucket, its lifecycle rule and the server's key
#   scripts/b2-setup.sh existing <bucket> [options]   switch an existing backup bucket over (keeps every backup)
#
# Options:
#   --keep-hidden-days N   how long B2 keeps a file after it's deleted ("hidden"), so it can be got back (30)
#   --lock-days N          also Object Lock every new upload for N days in compliance mode: not even the account
#                          owner can delete it before then. Can't be undone; check a backup works afterwards.
#   --path P               the repository's folder in the bucket (new buckets only; nas)
#   --out DIR              where to write the key files (this folder)
#
# Asks for a Backblaze key that may create buckets and keys (the family's master application key, or
# B2_APPLICATION_KEY_ID and B2_APPLICATION_KEY set already). It writes two files, readable only by you, and
# never prints a key:
#   b2-<bucket>-server.env     the server's key (no deleteFiles), for ~/obento/.env on the server
#   b2-<bucket>-recovery.txt   a full key for that one bucket, for the family's password manager, never the server
# How it works and why: docs/RUNBOOK.md "Backups the server can't delete".
set -euo pipefail
source "$(dirname "$0")/lib.sh"

usage() { sed -n '2,/^set -euo/p' "$0" | sed '$d; s/^# \{0,1\}//'; exit "${1:-0}"; }

mode="${1:-}"; bucket="${2:-}"
[[ "$mode" == new || "$mode" == existing ]] && [[ -n "$bucket" ]] || usage 2
shift 2
keep_days=30 lock_days=0 repo_path=nas out_dir=.
while (( $# )); do
  case "$1" in
    --keep-hidden-days) keep_days="${2:-}"; shift 2 ;;
    --lock-days)        lock_days="${2:-}"; shift 2 ;;
    --path)             repo_path="${2:-}"; shift 2 ;;
    --out)              out_dir="${2:-}"; shift 2 ;;
    -h|--help)          usage ;;
    *)                  die "Unknown option $1 (see --help)." ;;
  esac
done
[[ "$bucket" =~ ^[a-zA-Z0-9-]{6,63}$ ]] || die "Bucket names are 6 to 63 letters, digits and dashes."
if ! [[ "$keep_days" =~ ^[0-9]+$ ]] || (( keep_days < 1 )); then die "--keep-hidden-days: a whole number of days, at least 1."; fi
[[ "$lock_days" =~ ^[0-9]+$ ]] || die "--lock-days: a whole number of days."
[[ "$repo_path" =~ ^[a-zA-Z0-9._/-]+$ ]] || die "--path: letters, digits, '.', '_', '-' and '/'."
[[ -d "$out_dir" ]] || die "No folder $out_dir."
command -v b2 >/dev/null || die "Install the b2 tool first: brew install b2-tools (or pipx install b2)."
command -v python3 >/dev/null || die "python3 is needed to read b2's answers."
b2 bucket --help >/dev/null 2>&1 || die "This b2 is too old: version 4 or newer has 'b2 bucket' and 'b2 key'."

server_file="$out_dir/b2-$bucket-server.env"
recovery_file="$out_dir/b2-$bucket-recovery.txt"
for f in "$server_file" "$recovery_file"; do
  [[ ! -e "$f" ]] || die "$f exists already; move it away first (it may hold a key nobody has saved yet)."
done

# The family's admin key, only in this process's environment.
if [[ -z "${B2_APPLICATION_KEY_ID:-}" || -z "${B2_APPLICATION_KEY:-}" ]]; then
  echo "A Backblaze key that may create buckets and keys (Backblaze → Application Keys → Master Application Key):"
  read -r  -p 'keyID: ' B2_APPLICATION_KEY_ID
  read -rs -p 'applicationKey: ' B2_APPLICATION_KEY; echo
fi
export B2_APPLICATION_KEY_ID B2_APPLICATION_KEY
# Don't leave the admin key in b2's local cache.
trap 'b2 account clear >/dev/null 2>&1 || true' EXIT

# json_get <python expression on d>: read a value from b2's JSON on stdin, without printing anything else.
json_get() { python3 -c 'import json,sys; d=json.load(sys.stdin); print('"$1"')'; }

# Deleted (hidden) files stay this many days, then B2 removes them. Restic's docs suggest "keep only the last
# version" (one day) to save space; here the days are the window to notice an attack and get the files back.
lifecycle="{\"daysFromHidingToDeleting\": $keep_days, \"daysFromUploadingToHiding\": null, \"fileNamePrefix\": \"\"}"

if [[ "$mode" == new ]]; then
  log "Creating private bucket $bucket (deleted files kept $keep_days days$( (( lock_days )) && echo ", uploads locked $lock_days days"))"
  if (( lock_days )); then
    b2 bucket create --file-lock-enabled --lifecycle-rule "$lifecycle" "$bucket" allPrivate >/dev/null
  else
    b2 bucket create --lifecycle-rule "$lifecycle" "$bucket" allPrivate >/dev/null
  fi
else
  info="$(b2 bucket get "$bucket")" || die "No bucket $bucket in this account."
  log "Bucket $bucket now: lifecycle rules $(json_get 'json.dumps(d.get("lifecycleRules", []))' <<<"$info"), Object Lock $(json_get 'd.get("fileLockConfiguration", {}).get("value", {}).get("isFileLockEnabled")' <<<"$info")"
  echo "This replaces the bucket's lifecycle rules with one: deleted (hidden) files are kept $keep_days days, then removed."
  echo "Backups restic still uses are never touched; files it deleted more than $keep_days days ago are removed for good."
  if (( lock_days )); then echo "It also turns on Object Lock for the bucket, which can't be turned off again."; fi
  read -r -p "Go ahead? [y/N] " ok
  [[ "$ok" == [yY]* ]] || die "Nothing changed."
  b2 bucket update --lifecycle-rule "$lifecycle" "$bucket" >/dev/null
  if (( lock_days )); then b2 bucket update --file-lock-enabled "$bucket" >/dev/null; fi
fi
if (( lock_days )); then
  b2 bucket update --default-retention-mode compliance --default-retention-period "$lock_days days" "$bucket" >/dev/null
  warn "Object Lock: every upload can't be deleted by anyone for $lock_days days. Not yet proven with restic on B2:"
  warn "run a backup and 'restic check' now. If uploads fail, 'b2 bucket update --default-retention-mode none $bucket'."
fi

# The server's key: list, read and write, never delete. Restic's S3 backend then only hides files (prune too),
# and the lifecycle rule above decides when hidden files really go.
server_key="$(b2 key create --bucket "$bucket" "obento-$bucket-server" listBuckets,listFiles,readFiles,writeFiles)"
# The family's key for this bucket: can also delete, to bring hidden files back or remove the bucket one day.
recovery_key="$(b2 key create --bucket "$bucket" "obento-$bucket-recovery" \
  listBuckets,readBuckets,writeBuckets,listFiles,readFiles,writeFiles,deleteFiles)"
endpoint="$(b2 account get | json_get 'd["s3endpoint"]')"

umask 077
{
  echo "# The off-site backup's key for the server (it can add backups, never delete them)."
  echo "# Replace the matching lines in ~/obento/.env on the server, then delete this file."
  if [[ "$mode" == new ]]; then echo "RESTIC_REPOSITORY=s3:$endpoint/$bucket/$repo_path"; fi
  echo "AWS_ACCESS_KEY_ID=${server_key%% *}"
  echo "AWS_SECRET_ACCESS_KEY=${server_key#* }"
} > "$server_file"
{
  echo "Backblaze B2 recovery key for bucket $bucket (it can delete; keep it in the family's password manager,"
  echo "never on the server). Used to bring back hidden files or to retire the bucket: docs/RUNBOOK.md."
  echo "S3 endpoint: $endpoint"
  echo "keyID: ${recovery_key%% *}"
  echo "applicationKey: ${recovery_key#* }"
} > "$recovery_file"
unset server_key recovery_key

log "Wrote $server_file and $recovery_file (only you can read them)."
cat <<EOF

Next:
  1. $recovery_file: save it in the family's password manager (the "Home server" collection), then delete it.
  2. $server_file: copy it to the server without showing it, for example
       scp $server_file <server>:b2.env
     then on the server put its lines into ~/obento/.env in place of the old ones ($( [[ "$mode" == new ]] && echo "RESTIC_REPOSITORY, " )AWS_ACCESS_KEY_ID,
     AWS_SECRET_ACCESS_KEY; nano ~/obento/.env), remove the copy (shred -u ~/b2.env) and run:
       cd ~/obento && sudo ./install.sh
EOF
if [[ "$mode" == new ]]; then
  echo "       sudo /opt/obento/scripts/backup.sh --init"
else
  echo "       sudo systemctl start --no-block obento-backup     # wait for the \"Backup OK\" alert"
  echo "     Then delete the server's old key in Backblaze (Application Keys): it could still delete backups."
fi
echo "  3. Delete $server_file here too, and write the new Key ID and Application key on the emergency sheet."
