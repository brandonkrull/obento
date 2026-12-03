#!/usr/bin/env bash
# Writes the files for an unattended Ubuntu Server 24.04 install of an obento server (RUNBOOK "Unattended
# install"): user-data, meta-data and obento.bundle (this repo), to copy onto a second USB stick named CIDATA
# next to the stock Ubuntu installer stick. Run it on your own computer (macOS or Linux), not on the server.
#
# The install ERASES the disk given with --disk, and only that one: it's matched by serial number, and the
# installer stops if that disk isn't there, isn't a whole NVMe SSD, or holds part of a ZFS pool.
set -euo pipefail
shopt -u patsub_replacement 2>/dev/null || true   # bash 5.2: '&' in ${x//a/b} stays a plain '&'

REPO_DIR="$(cd "$(dirname "$0")/.." && pwd)"
TEMPLATE="$REPO_DIR/config/autoinstall-user-data.yaml"

usage() {
  cat <<'EOF'
Usage: scripts/make-autoinstall.sh --disk /dev/disk/by-id/nvme-<model>_<serial> --hostname <name>
         --user <name> --ssh-key <file.pub> [--password-hash <hash>] [--timezone <zone>] [--nic <name>]
         [--repo-url <url>] [--no-bundle] [--out <dir>]

  --disk           the system SSD, exactly as /dev/disk/by-id/ names it (nvme-<model>_<serial>). It is erased.
                   Read it off the server, never guess: boot the installer stick, press Ctrl-Alt-F2 for a
                   shell, run 'ls -l /dev/disk/by-id/ | grep nvme', and take the name without -part or _1.
  --hostname       the server's name (e.g. tamago)
  --user           the admin account; it signs in over SSH with the key below only
  --ssh-key        your public key file (e.g. ~/.ssh/id_ed25519.pub)
  --password-hash  the admin's password hash for sudo (openssl passwd -6); asked for when left out
  --timezone       default America/Los_Angeles
  --nic            Ethernet port name or pattern; default en* (every wired port, e.g. eno1)
  --repo-url       where 'obento update' pulls from; default this repo's origin
  --no-bundle      don't put this repo on the stick: the server clones --repo-url on its first boot
  --out            the folder to write; default ./autoinstall-<hostname>
EOF
}

die() { printf 'make-autoinstall: %s\n' "$*" >&2; exit 1; }
warn() { printf 'make-autoinstall: %s\n' "$*" >&2; }

disk="" host="" user="" keyfile="" hash="" tz="America/Los_Angeles" nic="en*" repo_url="" bundle=true out=""
while (( $# )); do
  case "$1" in
    --disk) disk="${2:-}"; shift 2 ;;
    --hostname) host="${2:-}"; shift 2 ;;
    --user) user="${2:-}"; shift 2 ;;
    --ssh-key) keyfile="${2:-}"; shift 2 ;;
    --password-hash) hash="${2:-}"; shift 2 ;;
    --timezone) tz="${2:-}"; shift 2 ;;
    --nic) nic="${2:-}"; shift 2 ;;
    --repo-url) repo_url="${2:-}"; shift 2 ;;
    --no-bundle) bundle=false; shift ;;
    --out) out="${2:-}"; shift 2 ;;
    -h|--help) usage; exit 0 ;;
    *) usage >&2; die "unknown option '$1'" ;;
  esac
done
[[ -n "$disk" && -n "$host" && -n "$user" && -n "$keyfile" ]] || { usage >&2; die "--disk, --hostname, --user and --ssh-key are required"; }

# The disk: only the exact by-id name of a whole NVMe disk (the hard drives are SATA: ata-..., wwn-...).
by_id=/dev/disk/by-id/
[[ "$disk" == "$by_id"* ]] || die "--disk must be the full /dev/disk/by-id/nvme-... path, not '$disk' (names like /dev/nvme0n1 can change between boots)"
name="${disk#"$by_id"}"
[[ "$name" =~ ^nvme-[A-Za-z0-9][A-Za-z0-9._-]*$ ]] || die "--disk must be an NVMe SSD's by-id name (nvme-<model>_<serial>, letters, digits, . _ -), not '$name'"
[[ "$name" =~ -part[0-9]+$ ]] && die "--disk names a partition ($name); give the whole disk, without -part..."
[[ "$name" =~ ^nvme-(eui|nvme)\. ]] && die "--disk: use the nvme-<model>_<serial> name, not $name"
serial="${name#nvme-}"
[[ "$serial" =~ _[0-9]+$ ]] && warn "--disk ends in ${serial##*_}: if that's the namespace (nvme-..._1), use the name without it, or the installer finds no disk and stops"

# The rest: plain values only, since they go into YAML and shell commands as they are.
[[ "$host" =~ ^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$ ]] || die "--hostname: lowercase letters, digits and -, like tamago"
[[ "$user" =~ ^[a-z_][a-z0-9_-]{0,31}$ ]] || die "--user: lowercase letters, digits, _ and -"
[[ "$tz" =~ ^[A-Za-z0-9_+/-]+$ ]] || die "--timezone: a zone like America/Los_Angeles"
[[ "$nic" =~ ^[A-Za-z0-9*._-]+$ ]] || die "--nic: a port name like eno1, or a pattern like en*"

[[ -f "$keyfile" ]] || die "--ssh-key: no file $keyfile"
grep -q 'PRIVATE KEY' "$keyfile" && die "--ssh-key: $keyfile is a private key; give the .pub file"
key="$(head -1 "$keyfile" | tr -d '\r')"
key_re='^(ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp(256|384|521)|sk-ssh-ed25519@openssh\.com|sk-ecdsa-sha2-nistp256@openssh\.com) [A-Za-z0-9+/=]+( [^&'"'"'\\]*)?$'
[[ "$key" =~ $key_re ]] || die "--ssh-key: $keyfile doesn't hold an SSH public key on its first line"

if [[ -z "$repo_url" ]]; then
  repo_url="$(git -C "$REPO_DIR" remote get-url origin 2>/dev/null)" || die "no origin in this repo; give --repo-url"
fi
[[ "$repo_url" =~ ^[A-Za-z0-9@:/._~+-]+$ ]] || die "--repo-url: '$repo_url' has characters it can't take"
case "$repo_url" in
  https://*) ;;
  *) warn "the server pulls from $repo_url, which needs a deploy key on the server first (RUNBOOK step 2)" ;;
esac

if [[ -z "$hash" ]]; then
  ossl=""
  for o in openssl /opt/homebrew/opt/openssl@3/bin/openssl /usr/local/opt/openssl@3/bin/openssl; do
    if command -v "$o" >/dev/null && echo x | "$o" passwd -6 -stdin >/dev/null 2>&1; then ossl="$o"; break; fi
  done
  [[ -n "$ossl" ]] || die "no openssl that makes SHA-512 hashes (macOS's can't): 'brew install openssl@3', or give --password-hash from 'openssl passwd -6' on Linux"
  read -rsp "Password for $user (sudo at the server; not for SSH): " pw1; echo >&2
  read -rsp "Again: " pw2; echo >&2
  [[ "$pw1" == "$pw2" ]] || die "the passwords don't match"
  (( ${#pw1} >= 12 )) || die "use at least 12 characters"
  hash="$(printf '%s\n' "$pw1" | "$ossl" passwd -6 -stdin)"
  unset pw1 pw2
fi
[[ "$hash" =~ ^\$6\$(rounds=[0-9]+\$)?[./A-Za-z0-9]{1,16}\$[./A-Za-z0-9]{86}$ ]] || die "--password-hash: not a SHA-512 crypt hash (\$6\$...; make one with 'openssl passwd -6')"

[[ -f "$TEMPLATE" ]] || die "missing $TEMPLATE"
out="${out:-autoinstall-$host}"
[[ -e "$out/user-data" ]] && die "$out/user-data already exists; remove it or pick another --out"
mkdir -p "$out"
chmod 700 "$out"

data="$(cat "$TEMPLATE")"
data="${data//@DISK_ID@/$disk}"
data="${data//@SERIAL@/$serial}"
data="${data//@HOSTNAME@/$host}"
data="${data//@USERNAME@/$user}"
data="${data//@PASSWORD_HASH@/$hash}"
data="${data//@SSH_KEY@/$key}"
data="${data//@TIMEZONE@/$tz}"
data="${data//@NIC@/$nic}"
data="${data//@REPO_URL@/$repo_url}"
! grep -qE '@(DISK_ID|SERIAL|HOSTNAME|USERNAME|PASSWORD_HASH|SSH_KEY|TIMEZONE|NIC|REPO_URL)@' <<<"$data" \
  || die "a placeholder in $TEMPLATE wasn't filled in"
(umask 077; printf '%s\n' "$data" > "$out/user-data")
printf 'instance-id: obento-%s\nlocal-hostname: %s\n' "$host" "$host" > "$out/meta-data"

if $bundle; then
  branch="$(git -C "$REPO_DIR" symbolic-ref --short -q HEAD || true)"
  [[ -n "$branch" ]] || die "this repo isn't on a branch; check out main, or use --no-bundle"
  [[ "$branch" == main ]] || warn "bundling branch '$branch'; the server's 'obento update' pulls that branch from $repo_url"
  [[ -z "$(git -C "$REPO_DIR" status --porcelain --untracked-files=no)" ]] \
    || warn "this repo has uncommitted changes; the bundle has only what's committed"
  git -C "$REPO_DIR" bundle create "$out/obento.bundle" HEAD "$branch" 2>/dev/null
fi

cat <<EOF
Wrote $out/: user-data, meta-data$($bundle && echo ", obento.bundle").
It installs onto $disk (serial $serial) and nothing else.

Next (RUNBOOK "Unattended install"):
  1. A second USB stick, erased and named CIDATA (macOS: diskutil list external physical, then
     diskutil eraseDisk FAT32 CIDATA MBRFormat /dev/diskN; N = that stick, everything on it is erased).
  2. cp $out/* /Volumes/CIDATA/ && diskutil eject /Volumes/CIDATA
  3. Both sticks in the server, boot the Ubuntu stick (F8, the UEFI entry), answer "yes" when it asks to
     continue with autoinstall. It powers off when done: take both sticks out, power on.
  4. Wipe the CIDATA stick afterwards: user-data holds the password hash.
EOF
