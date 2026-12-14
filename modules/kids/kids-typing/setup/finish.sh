#!/usr/bin/env bash
# One-time helper for a Pi that was started with `systemd.unit=graphical.target` added to
# cmdline.txt so a grown-up could reach the desktop without the `pi` password.
# Run it from a desktop terminal:  sudo bash /boot/kids-typing/finish.sh
# It installs Pip's shell, lets you choose a new `pi` password, removes the one-time
# desktop option again and restarts.
set -euo pipefail

if [[ $EUID -ne 0 ]]; then
    echo "Please run: sudo bash $0" >&2
    exit 1
fi

here=$(cd "$(dirname "$0")" && pwd)
cmdline=/boot/firmware/cmdline.txt
[[ -e $cmdline ]] || cmdline=/boot/cmdline.txt

bash "$here/install.sh" --power-off "$here/kids-typing"

echo
echo "Now choose a new password for the 'pi' account."
echo "You'll need it to look after the Pi later, so write it down somewhere safe."
if ! passwd pi; then
    echo "The password wasn't changed. You can do it later with: sudo passwd pi"
fi

echo
echo "Switching back to starting straight into Pip's shell"
sed -i 's/ systemd\.unit=graphical\.target//' "$cmdline"

echo
echo "All done! Restarting in 5 seconds..."
sleep 5
reboot
