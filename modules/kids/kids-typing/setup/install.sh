#!/usr/bin/env bash
# Sets up a Raspberry Pi so a child's account opens straight into kids-typing on the
# text console. Run as root on the Pi:  sudo ./install.sh [options] path/to/kids-typing
#
#   --user NAME     the child's account (default: kid); created without a password
#   --power-off     let the child type `bye` to turn the computer off
#   --no-autologin  don't log the child in automatically on the first console
#   --keep-boot-messages  leave the startup messages on the screen
#
# Safe to run again; it only changes what isn't set up yet.
set -euo pipefail

child="kid"
power_off=false
autologin=true
quiet_console=true
binary=""
shell_path="/usr/local/bin/kids-typing"

while [[ $# -gt 0 ]]; do
    case "$1" in
        --user) child="${2:?--user needs a name}"; shift 2 ;;
        --power-off) power_off=true; shift ;;
        --no-autologin) autologin=false; shift ;;
        --keep-boot-messages) quiet_console=false; shift ;;
        -h|--help) sed -n '2,9p' "$0"; exit 0 ;;
        -*) echo "Unknown option: $1" >&2; exit 2 ;;
        *) binary="$1"; shift ;;
    esac
done

if [[ $EUID -ne 0 ]]; then
    echo "Please run this with sudo." >&2
    exit 1
fi
if [[ -z "$binary" || ! -x "$binary" ]]; then
    echo "Give the path to the built kids-typing program, for example target/release/kids-typing." >&2
    exit 1
fi

echo "Installing $shell_path"
install -m 0755 "$binary" "$shell_path"

if ! grep -qxF "$shell_path" /etc/shells; then
    echo "Allowing kids-typing as a login shell"
    echo "$shell_path" >> /etc/shells
fi

if ! id "$child" >/dev/null 2>&1; then
    echo "Creating the account '$child' (no password, not an administrator)"
    adduser --disabled-password --gecos "" --shell "$shell_path" "$child"
else
    echo "Setting the shell for '$child'"
    chsh -s "$shell_path" "$child"
fi

if $autologin; then
    echo "Logging '$child' in automatically on the first console"
    dropin=/etc/systemd/system/getty@tty1.service.d
    mkdir -p "$dropin"
    cat > "$dropin/autologin.conf" <<EOF
[Service]
ExecStart=
ExecStart=-/sbin/agetty --autologin $child %I \$TERM
EOF
    systemctl daemon-reload
    # Boot to the text console instead of a desktop, if a desktop is installed.
    systemctl set-default multi-user.target >/dev/null
fi

home=$(getent passwd "$child" | cut -d: -f6)
if [[ -n "$home" && -d "$home" && ! -e "$home/.hushlogin" ]]; then
    echo "Hiding the login banner for '$child'"
    install -o "$child" -g "$(id -gn "$child")" -m 0644 /dev/null "$home/.hushlogin"
fi

if $quiet_console; then
    # Startup and kernel messages would otherwise show through Pip's shell.
    cmdline=/boot/firmware/cmdline.txt
    [[ -e $cmdline ]] || cmdline=/boot/cmdline.txt
    if [[ -e $cmdline ]]; then
        additions=""
        for option in quiet loglevel=3; do
            grep -qw -- "$option" "$cmdline" || additions+=" $option"
        done
        if [[ -n $additions ]]; then
            echo "Quieting startup messages in $cmdline (copy kept as $cmdline.before-kids-typing)"
            [[ -e $cmdline.before-kids-typing ]] || cp "$cmdline" "$cmdline.before-kids-typing"
            # cmdline.txt must stay a single line.
            sed -i "1 s/\$/$additions/" "$cmdline"
        fi
    fi
    echo "Keeping kernel messages off the screen"
    echo "kernel.printk = 3 4 1 3" > /etc/sysctl.d/20-kids-typing-quiet-console.conf
    sysctl -q -p /etc/sysctl.d/20-kids-typing-quiet-console.conf || true
fi

if $power_off; then
    echo "Letting '$child' type bye to turn the computer off"
    mkdir -p /etc/kids-typing
    if [[ -e /etc/kids-typing/config.toml ]] && ! grep -q '^power_off' /etc/kids-typing/config.toml; then
        echo "power_off = true" >> /etc/kids-typing/config.toml
    elif [[ ! -e /etc/kids-typing/config.toml ]]; then
        echo "power_off = true" > /etc/kids-typing/config.toml
    fi
fi

echo
echo "Done. Reboot to start typing: sudo reboot"
echo "Tip: for bigger letters, run 'sudo dpkg-reconfigure console-setup' and pick Terminus, 16x32."
