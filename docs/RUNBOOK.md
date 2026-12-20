# Runbook

Commands assume you're in the repo (`~/obento`) unless they say `/opt/obento`.

## 0. Hardware and BIOS (once)

- Power the drive backplane from **Molex only** (Ultrastar PWDIS — see DRIVE-PLAN.md).
- Rear fans: fan switch SATA plug → power supply SATA power; fans' 2-pin plug → the switch harness.
- BIOS (ASUS, F7 for Advanced Mode):
  - **Ai Tweaker → power limits: PL1 = PL2 = 65 W** (required with a low-profile cooler; quieter and plenty for a NAS either way).
  - Advanced → Onboard Devices: leave the iGPU **enabled** (Quick Sync for Immich/Jellyfin).
  - Boot → **Restore AC Power Loss: Power On** (comes back after an outage).
  - Q-Fan: CPU fan "Standard"; chassis headers unused (fans run off the case switch).
- Plan on Ethernet: it's more reliable for a NAS, and the server becomes the home network's DNS (step 3), so
  every device at home depends on its connection. The onboard 2.5 GbE port only works after the newer kernel
  in step 1, so the first boot uses Wi-Fi and step 1 then switches to Ethernet.

## 1. Install Ubuntu Server 24.04 LTS

- Use the latest 24.04 point release (24.04.5 or newer).
- Installing several servers? [Unattended install](#unattended-install) below does this step without the
  keyboard: the Ubuntu stick plus a second stick that answers the installer.
- Make the USB stick from a Mac (≥ 4 GB; **everything on it is erased**):

  ```bash
  cd ~/Downloads
  curl -fLO https://releases.ubuntu.com/24.04/ubuntu-24.04.5-live-server-amd64.iso
  curl -fsSL https://releases.ubuntu.com/24.04/SHA256SUMS | grep live-server | shasum -a 256 -c --ignore-missing
  diskutil list external physical              # find the stick by size/name, e.g. /dev/disk5
  diskutil unmountDisk /dev/diskN               # N = the stick; double-check it's not another drive
  sudo dd if=ubuntu-24.04.5-live-server-amd64.iso of=/dev/rdiskN bs=4m status=progress
  diskutil eject /dev/diskN
  ```

  macOS may say the disk is unreadable afterwards; click **Ignore** (that's expected).
- Boot the server from the stick (F8 on ASUS for the boot menu, pick the **UEFI** USB entry); install to the
  **NVMe**, default layout, enable OpenSSH.
- **Skip the network** in the installer ("Continue without network"). Its installed kernel (6.8) can't see this
  board's Ethernet (RTL8125 rev 0c), and Wi-Fi tends to fail during the installer's update downloads.
  After the first boot, `systemd-networkd-wait-online` waits ~2 minutes; that's expected.
- Don't install anything onto the hard drives.

### After the first boot: network, kernel, SSH

On the server's own keyboard. Wi-Fi first, just long enough to install the kernel that adds the Ethernet port:

```bash
ip -br link                                   # Wi-Fi is wl… (e.g. wlp131s0); Ethernet appears as eno1 after the kernel step
sudo tee /etc/netplan/02-wifi.yaml >/dev/null <<'EOF'
network:
  version: 2
  wifis:
    wlp131s0:
      dhcp4: true
      dhcp-identifier: mac
      access-points:
        "YOUR_NETWORK_NAME":
          password: "YOUR_WIFI_PASSWORD"
EOF
sudo chmod 600 /etc/netplan/02-wifi.yaml      # it holds the Wi-Fi password
sudo netplan apply
ping -c 3 ubuntu.com
```

Turn off Wi-Fi power saving (it matters only while the server uses Wi-Fi). With it on (the MT7922 default), the server can reach the network but other
devices can't reach it. It's re-applied every time the Wi-Fi connects, because the driver turns it back on:

```bash
sudo apt update && sudo apt install -y iw
sudo tee /etc/networkd-dispatcher/routable.d/50-wifi-powersave-off >/dev/null <<'EOF'
#!/bin/sh
# Wi-Fi power saving makes the server unreachable from other devices on the network
case "$IFACE" in wl*) /usr/sbin/iw dev "$IFACE" set power_save off ;; esac
EOF
sudo chmod 755 /etc/networkd-dispatcher/routable.d/50-wifi-powersave-off
sudo systemctl enable --now networkd-dispatcher
```

Install the newer (HWE) kernel: it adds the Ethernet port and better Arrow Lake graphics support for Quick Sync.
The 6.8 kernel stays in the boot menu as a fallback. This is a deliberate manual kernel upgrade (see "Kernel updates").

```bash
sudo apt install -y linux-generic-hwe-24.04 && sudo reboot
uname -r                                      # after the reboot: 7.x
iw dev wlp131s0 get power_save                # "off"
```

Switch to Ethernet now that the kernel sees the port (`ip -br link` lists `eno1`). Plug the cable in, then:

```bash
sudo tee /etc/netplan/01-ethernet.yaml >/dev/null <<'EOF'
network:
  version: 2
  ethernets:
    eno1:
      dhcp4: true
      dhcp-identifier: mac    # ask by MAC, so the router's address reservation matches (lesson)
EOF
sudo chmod 600 /etc/netplan/01-ethernet.yaml
sudo mv /etc/netplan/02-wifi.yaml /root/      # Wi-Fi off; the file stays in /root in case you need it back
sudo netplan apply
ip -br addr                                   # eno1 has an address; if wl… still has one too, sudo reboot
ping -c 3 ubuntu.com
```

Without a cable run, skip this and stay on Wi-Fi; everything else works the same. To switch an existing
server later, follow "Moving the server from Wi-Fi to Ethernet" near the end: its address and the home
network's DNS need moving too. To bring Wi-Fi back: `sudo mv /root/02-wifi.yaml /etc/netplan/ && sudo netplan apply`.

`dhcp-identifier: mac` makes the server ask for its address by its network port's MAC address, which is how the
router's address reservation (below) recognises it. Without it, Ubuntu identifies itself differently, and Google
and Nest Wifi can hand out another address despite the reservation. `sudo obento check` warns when it's missing.

SSH from your Mac, then reserve the server's address in your router (Google Home app) so it doesn't change.
Reservations follow the network port, so make it after the switch to Ethernet:

```bash
ip -br addr                                   # on the server: note the address
ssh-copy-id -i ~/.ssh/id_ed25519.pub <you>@<server-ip>   # on the Mac; asks for the server password once
ssh <you>@<server-ip>                         # should log in without the password
```

Without `dhcp-identifier: mac`, networkd identifies itself to the router with a generated ID instead of the
port's MAC, so a reservation made by MAC doesn't apply and the server can come back on a different address.

### Unattended install

For the bench: one stock Ubuntu stick (made as above) plus a second stick named `CIDATA` with the answers.
The installer finds the second stick by its name. It does step 1 and the kernel part of the next section:
LVM on the NVMe SSD with the root volume using all of it, your hostname, an admin account that signs in over
SSH with your key only (its password is for `sudo`), Ethernet with `dhcp-identifier: mac`, the HWE kernel with
the kernel packages held, and your fork cloned to `~/obento` on the first boot. It never touches the hard
drives: they can stay connected, but unplugging them is still the safest.

1. **Find the SSD's exact name**, on the server. Boot the Ubuntu stick, and at the first installer screen press
   **Ctrl-Alt-F2** for a shell:

   ```bash
   ls -l /dev/disk/by-id/ | grep nvme           # nvme-<model>_<serial> -> ../../nvme0n1
   ```

   Take the `nvme-<model>_<serial>` name that points at the whole disk (not `-part1`, not the one ending in
   `_1`, not `nvme-eui.`), and check the serial against the SSD's label. Power off.
2. **Write the answers**, on your Mac, from your fork (it puts the fork on the stick too):

   ```bash
   brew install openssl@3        # once: macOS's openssl can't make the password hash
   scripts/make-autoinstall.sh --disk /dev/disk/by-id/nvme-<model>_<serial> --hostname <name> \
     --user <you> --ssh-key ~/.ssh/id_ed25519.pub
   ```

   It asks for the admin password and writes `autoinstall-<name>/`. It refuses anything that isn't a
   `/dev/disk/by-id/nvme-...` name. `--help` lists the rest (`--timezone`, `--nic`, `--repo-url`,
   `--no-bundle`).
3. **Make the second stick** (any size; everything on it is erased):

   ```bash
   diskutil list external physical              # find the stick, e.g. /dev/disk6; not the Ubuntu one
   diskutil eraseDisk FAT32 CIDATA MBRFormat /dev/diskN
   cp autoinstall-<name>/* /Volumes/CIDATA/ && diskutil eject /Volumes/CIDATA
   ```

4. **Install.** Both sticks in, boot the Ubuntu stick (F8, the **UEFI** entry). The installer asks
   "Continue with autoinstall?": that's the last check before it erases the SSD; type `yes`. First it checks
   the disk is there, is a whole NVMe SSD and holds no ZFS pool, and stops otherwise. When it's done it powers
   off. Take both sticks out, plug in Ethernet, power on.
5. **Check**, from your Mac: `ssh <you>@<server-ip>` (find the address in the router), then `uname -r` (the
   newer kernel), `apt-mark showhold` (the kernel packages) and `ls ~/obento`. If `~/obento` is missing,
   `journalctl -t obento` says why; clone it by hand (step 2). Continue with step 2 from "Then, either way".
6. **Erase the CIDATA stick** afterwards (`diskutil eraseDisk FAT32 BLANK MBRFormat /dev/diskN`): it holds the
   admin password's hash.

The installer's own kernel may not see this board's Ethernet port. The install is meant to work without a
network (everything it needs is on the Ubuntu stick); if the newer kernel isn't installed (`uname -r` says
6.8 and there's no `eno1`), install it from Wi-Fi as in "After the first boot". **This hasn't been tried on
real hardware or a VM yet**: the files are checked against the installer's schema only. Watch the first one.

## 2. Bootstrap

Get your fork onto the server (below, `<your-github>/obento` is your fork). If it's public, clone it:
`git clone https://github.com/<your-github>/obento.git ~/obento`. If it's private, give the server a read-only
**deploy key** (it can pull updates itself, but can't push or see your other repos), or copy it from your Mac
with `rsync -a ~/path/to/obento/ <server>:obento/`.

Deploy key (private forks):

```bash
# on the server
ssh-keygen -t ed25519 -N "" -C "tamago deploy key (read-only)" -f ~/.ssh/github_obento
cat ~/.ssh/github_obento.pub
cat >> ~/.ssh/config <<'EOF'
Host github.com
  IdentityFile ~/.ssh/github_obento
  IdentitiesOnly yes
EOF
chmod 600 ~/.ssh/config

# on your Mac (or paste the .pub into GitHub → repo Settings → Deploy keys, leave "Allow write access" off)
ssh tamago cat .ssh/github_obento.pub > /tmp/tamago.pub
gh repo deploy-key add /tmp/tamago.pub -R <your-github>/obento --title "tamago (read-only)"

# on the server: check GitHub's key fingerprint against
# https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/githubs-ssh-key-fingerprints
# when asked, then clone
git clone git@github.com:<your-github>/obento.git ~/obento
```

Then, either way:

```bash
cd ~/obento
cp .env.example .env && chmod 600 .env && nano .env   # fill in every "change-me"; MODULES picks the optional parts
sudo ./install.sh
sudo tailscale up --ssh
sudo ./install.sh                          # again, now that Tailscale is up: sets up HTTPS for the apps
sudo systemctl status smartmontools        # you should get a "test" ntfy alert per drive
```

**In one pass, with an auth key** (handy on the bench, where nobody wants to sign in to Tailscale in a
browser): in the Tailscale admin console, **Settings → Keys → Generate auth key**, one-off (not reusable),
optionally with a tag such as `tag:obento` (the tag must be in the tailnet policy's `tagOwners`; a tagged
server's key never expires, and Tailscale SSH to it needs a policy rule for that tag). Put it in `.env` as
`TAILSCALE_AUTHKEY` (and the tag as `TAILSCALE_TAGS`), or keep it out of `.env` in a root-only file:

```bash
sudo install -d -m 700 /etc/obento
sudo sh -c 'umask 077; cat > /etc/obento/tailscale-authkey'   # paste the key, Enter, Ctrl-D
```

Then one `sudo ./install.sh` joins the tailnet (`tailscale up --ssh`) and sets up HTTPS in the same run.
Once the server is on the tailnet, `install.sh` blanks `TAILSCALE_AUTHKEY` in both copies of `.env` and
deletes the file, so the key doesn't stay on the server. If the key didn't work (expired, already used), it
says so and leaves it; make a new one or run `sudo tailscale up --ssh` by hand. HTTPS Certificates must still
be on for the tailnet (step 3).

Install the **ntfy** app on your phone and subscribe to your `NTFY_TOPIC`.

Email too (optional): ntfy.sh only emails for signed-in accounts. Create a free account at https://ntfy.sh/account,
verify your email address there, and create an access token (**Account → Access tokens**). Put the address in
`NTFY_EMAIL` and the token in `NTFY_TOKEN` in `.env`, then re-run `sudo ./install.sh`. Free accounts get 5 emails a day. High and urgent alerts (drive,
backup, pool, UPS problems) and Scrutiny's warnings are then also emailed; routine ones stay notification-only.
Test it with `sudo obento-notify high "Email test" "If this arrived by email, alerts will too."`

Later changes: edit and push from your Mac, then on the server `obento update` (it runs `git pull` and `sudo ./install.sh`).
Don't edit on the server: `install.sh` overwrites the installed copies, and a deploy key can't push.

With the `pi` module, `install.sh` also installs **pi** (the coding agent) and Node.js 22, and writes
`~/.pi/agent` for your account from `PI_URL` and `PI_MODEL` (once; an existing setup there is kept). Check it:

```bash
pi --list-models
pi -p "Say hello"
```

## 3. Apps (on the SSD until the drives arrive)

To set up devices to use them, see `docs/MAC-SETUP.md` (Tailscale, `ssh tamago`, OpenCloud, Bitwarden, Jellyfin)
and `docs/IOS-SETUP.md` (iPhone and iPad, for the whole family).

```bash
obento up        # starts every app (asks for your password); 'obento help' lists the other commands
obento status
sudo obento check   # one line per check (apps, drives, alerts, network); a failed one says what to do
```

Where to find them (on any device signed into Tailscale; at home you can also use the server's LAN IP):

| App | Address |
|---|---|
| Immich | https://tamago.<tailnet>.ts.net |
| Vaultwarden | https://tamago.<tailnet>.ts.net:8443 (HTTPS only) |
| OpenCloud | https://tamago.<tailnet>.ts.net:9200 (HTTPS only) |
| Jellyfin | https://tamago.<tailnet>.ts.net:8920 or http://tamago:8096 |
| AdGuard Home | http://tamago:3000 |
| Scrutiny | http://tamago:8080 |

With a domain of your own these become `photos.`, `passwords.`, `files.`, `media.`, `adblock.` and `drives.`
under it: see [Your own web addresses](#your-own-web-addresses-optional).

`install.sh` sets up the HTTPS addresses with `tailscale serve` once Tailscale is connected (it prints them at
the end). It needs **HTTPS Certificates** turned on in the Tailscale admin console (DNS page); if they're off,
`install.sh` says so. They're only reachable inside your tailnet, never from the internet.

- Immich: create the admin account, then **Account Settings → API Keys** → put it in `.env` as `IMMICH_API_KEY`
  and re-run `sudo ./install.sh` (copies .env). Administration → Settings → Machine Learning: OpenVINO is used automatically.
  Video transcoding → hardware acceleration: **Quick Sync**.
- AdGuard (network ad blocking), see "Ad blocking for the whole network" below.
- OpenCloud: set `OPENCLOUD_ADMIN_PASSWORD` in `.env` **before** its first start (it's only used then), sign in
  as `admin`, then create an account per person under **Admin settings → Users**. Install the OpenCloud desktop
  and phone apps and point them at https://tamago.<tailnet>.ts.net:9200. It needs the HTTPS address, so it only
  works once Tailscale is up and `install.sh` has run since.
- Vaultwarden: sign-ups are off by default. To create the family's accounts, run `obento signups on`,
  create them at https://tamago.<tailnet>.ts.net:8443, then `obento signups off` (any `obento up` also turns them off).
- Jellyfin: copy files into `Movies`, `Shows` and `Music` under `MEDIA_LOCATION` (`install.sh` makes them yours,
  so no sudo: `rsync -a --progress "Film (2008)" tamago:/srv/media/Movies/`). Name them like
  `Movies/Film (2008)/Film (2008).mkv` and `Shows/Show/Season 01/Show S01E01.mkv`, then add one library per
  folder in **Dashboard → Libraries** (Jellyfin sees them under `/media`).
- Scrutiny: `install.sh` points its alerts at your ntfy topic (early drive warnings, and a drive that stops
  reporting). Send a test alert with `curl -X POST http://tamago:8080/api/health/notify`.
- Test with a few hundred photos (phone app → backup).

**Start the Google Takeout now** (Google Photos only, .zip, 50 GB parts). It can take a day+ to prepare.
For **Delivery method**, choose **Add to Drive** (or Dropbox, OneDrive or Box) rather than a download link: the
server then fetches the parts itself (step 7), with no browser downloads onto the server. Google puts them in a
**Takeout** folder there, and they count against that account's storage while they're there, so the account
needs free space the size of the export (otherwise use another account's Dropbox or OneDrive, or the download
link). Takeout's email says how many files the export has; keep the number for step 7.

### Ad blocking for the whole network

1. Setup wizard at http://tamago:3000:
   - **Admin web interface: All interfaces, port 3000.** The wizard suggests 80, but only 3000 is published
     (compose), so 80 leaves the dashboard unreachable.
   - **DNS server: All interfaces, port 53.**
   - Create the admin login and save it in Vaultwarden.
2. **Settings → DNS settings**: upstream e.g. `https://dns.cloudflare.com/dns-query` and
   `https://dns.quad9.net/dns-query`. **Filters → DNS blocklists**: the AdGuard DNS filter is on by default.
3. Test from another machine: `dig @<server LAN IP> doubleclick.net +short` prints `0.0.0.0`.
4. Whole home network, in the Google Home app (Google/Nest Wifi; search the app's settings for "DNS" if the
   menus have moved):
   1. Reserve the server's address so it never changes: **Devices → Wi-Fi → Settings (gear) → Advanced
      networking → DHCP IP reservations → +** → pick the server → its current LAN IP → **Save**. Put the same
      address in `~/obento/.env` as `LAN_IP=` and run `sudo ./install.sh`: `obento check` (and the heartbeat,
      see "Health check and heartbeat") then fails if the server ever comes up on another address.
   2. **Same Advanced networking → DNS → Custom** → **Primary server**: the server's LAN IP. Leave
      **Secondary** empty (devices would sometimes use it and skip blocking) → **Save**. "If the server is
      down" below explains the trade-off.
   3. Devices pick it up within minutes (toggle Wi-Fi to hurry one). Check AdGuard's **Query log** while browsing.
   Google Wifi answers its devices' DNS itself and forwards to AdGuard, so the query log may show every request
   as coming from the router; blocking still covers every device. If the server is down,
   devices at home can't look up websites until it's back; to undo, set DNS back to **Automatic**.
5. Optional, away from home (wait until the server is reliably up): Tailscale admin console → **DNS** → add
   nameserver = the server's Tailscale IP, turn on **Override DNS servers** (older consoles: **Override local
   DNS**). If the server is down, tailnet devices can't look up websites while Tailscale is on. Turning the
   override off disables it again; the nameserver entry can stay.

If ads still get through, **Query log** shows which device asked for what (often a device using the router's IPv6 DNS).

**If the server is down** (or comes back on another address), every device at home loses DNS: the internet
seems broken although it isn't. Choose per household:

- **Blocking first** (the default above): Secondary stays empty. While the server is down there are no websites
  at home, until it's back or someone sets the router's DNS to **Automatic**; put that on the household's
  emergency sheet (HANDOVER.md). `LAN_IP` and the heartbeat make sure an outage or a moved address is noticed.
- **Internet first**: set **Secondary** to a public resolver such as `1.1.1.1`. Websites keep working while the
  server is down, but devices also use the secondary now and then while it's up, so some ads get through and
  the query log misses those requests. Routers differ in how often they use it.

With the secondary, your own web addresses (below) sometimes get their public answer instead of AdGuard's
rewrite: the Tailscale address, which works on devices with Tailscale on.

If the dashboard doesn't load after the wizard (it picked port 80):

```bash
sudo sed -i '/^http:/,/^[a-z]/ s/^\(  address: \).*/\10.0.0.0:3000/' /srv/adguard/conf/AdGuardHome.yaml
obento restart adguard
```

Forgot the admin password: from a Mac (it asks for the new password, then the server's sudo password):

```bash
HASH=$(htpasswd -nB -C 10 <user> | cut -d: -f2-) && ssh -t tamago "sudo sed -i '/^users:/,/^[a-z]/ s|^\(    password: \).*|\1$HASH|' /srv/adguard/conf/AdGuardHome.yaml && obento restart adguard"
```

### Your own web addresses (optional)

With a domain you own, apps get addresses like `photos.home.example.com` instead of
`tamago.<tailnet>.ts.net` ports. Nothing becomes reachable from the internet: the names point at the server's
Tailscale address, so they only work on devices signed into your tailnet.

| App | Address |
|---|---|
| Immich | `https://photos.home.example.com` |
| Vaultwarden | `https://passwords.home.example.com` |
| OpenCloud | `https://files.home.example.com` |
| Jellyfin | `https://media.home.example.com` |
| AdGuard Home | `https://adblock.home.example.com` (`http://tamago:3000` also keeps working) |
| Scrutiny | `https://drives.home.example.com` (`http://tamago:8080` also keeps working) |
| Portal: the family's home screen, with every app, whether it's up, and how the home is doing (hard drives, UPS battery) | `https://home.example.com` |

The `tamago.<tailnet>.ts.net` addresses stop working once you switch, so plan to update every device the same
day (step 5).

The names come from `HOSTS` in each module's `module.conf` (`HOST_<NAME>` in `.env` renames one); the
portal's tiles from each module's `portal.yaml` ([modules/README.md](../modules/README.md)). The portal is
an app built on the server (`modules/domain/portal/`), so the first `obento up` after turning on `domain`, or
after the update that replaced the old portal, takes a few minutes while it builds; later ones reuse the build
unless the portal changed.

How it works: Traefik (the `traefik` app) answers those names on port 443 with one Let's Encrypt certificate
for `*.home.example.com`. To get it, the server proves it owns the name through **deSEC**, a free DNS host with
an API. Only the `home` part is handed to deSEC; the rest of your domain (website, email) stays where it is.
Below, `home.example.com` stands for whatever you choose; it becomes `APPS_DOMAIN`.

1. **deSEC**: sign up at desec.io → **Domains → +** → enter `home.example.com` (the full name) → in that
   domain, add two records, both Type `A` with the server's Tailscale IP (`tailscale ip -4` on the server):
   Subname `*` (the apps) and Subname left empty (the portal at `home.example.com` itself) →
   **Token Management → +** → copy the token (shown once).
2. **Hand `home` to deSEC** at your domain's DNS host (Squarespace: **Domains** → your domain → **DNS** →
   **Custom records**), two records:

   | Host | Type | Data |
   |---|---|---|
   | `home` | NS | `ns1.desec.io` |
   | `home` | NS | `ns2.desec.org` |

   This needs DNSSEC off for the domain at Squarespace (check: `dig +short DS example.com` prints nothing).
   Check from the Mac after a few minutes: `dig +short photos.home.example.com` prints the Tailscale IP.
3. **Settings** in `~/obento/.env` on the server, then install and start:

   ```bash
   APPS_DOMAIN=home.example.com
   DESEC_TOKEN=<the deSEC token>
   MODULES=domain,opencloud,ups      # domain added to the modules you use
   ```

   ```bash
   cd ~/obento && sudo ./install.sh && obento up
   ```

   From here the old `tamago.<tailnet>.ts.net` addresses stop working.
4. **Check**: open `https://photos.home.example.com`. The certificate takes a minute or two the first time;
   if it doesn't load, `obento logs traefik | grep -i -E "acme|error"` says why.
5. **Move each app over**, on every device (docs/MAC-SETUP.md and docs/IOS-SETUP.md list the apps):
   - **Immich**: **Administration → Settings → Server → External Domain** → `https://photos.home.example.com`
     (used in shared links). On every phone, log out of the Immich app and log back in with the new address.
   - **OpenCloud**: everyone signs in again once (`install.sh` resets OpenCloud's sign-in addresses when its
     address changes). In the desktop app, remove the account and add it again with the new address; on
     phones, log out and back in.
   - **Bitwarden**: log out, change the self-hosted server URL to `https://passwords.home.example.com`, log in.
     The vault is kept on each device, so nothing is lost meanwhile.
   - **Jellyfin**: add the new address as a server in the app and sign in.

The certificate renews itself. If the server's Tailscale IP ever changes, update both A records at deSEC.

**Optional: the same addresses for devices without Tailscale at home** (a smart TV, a guest's phone). If the
home network's DNS goes through AdGuard (step 3, "Ad blocking for the whole network"), have AdGuard answer
with the server's home address: **Filters → DNS rewrites**, add `*.home.example.com` and `home.example.com`,
both → the server's LAN IP (`ip -4 addr` on the server; reserve it in your router so it doesn't change).
Traefik answers on that address too, with the same certificate. AdGuard gives rewritten answers the **Blocked
response TTL** (Settings → DNS settings), only 10 seconds by default, so syncing apps ask again every few
seconds and fill the query log; set it to `300`. Away from home nothing changes: public DNS
still gives the Tailscale IP. Check from a computer at home: `dig +short media.home.example.com` prints the
LAN IP.

## 4. Drives arrive → burn-in (~3 days)

```bash
lsblk -o NAME,SIZE,MODEL,SERIAL            # both 18 TB drives visible? If not: PWDIS / Molex
ls -l /dev/disk/by-id/ | grep -v part | grep ata-
sudo tmux new -s burnA 'sudo /opt/obento/scripts/burnin.sh /dev/disk/by-id/ata-WDC_WUH721818ALE604_AAAA'
# detach: Ctrl-b d
sudo tmux new -s burnB 'sudo /opt/obento/scripts/burnin.sh /dev/disk/by-id/ata-WDC_WUH721818ALE604_BBBB'
```

You'll get ntfy alerts on start, PASS or FAIL. A FAIL → warranty claim with ServerPartDeals.

If a burn-in stops partway (a reboot, a power cut, or a "Burn-in stopped" alert) after badblocks has finished,
you don't need to redo the ~40-hour write test. Continue from the SMART long self-test; it doesn't write to the
drive, so it won't ask for the serial number:

```bash
sudo tmux new -s burnA 'sudo /opt/obento/scripts/burnin.sh --resume /dev/disk/by-id/ata-WDC_WUH721818ALE604_AAAA'
```

smartd's daily short self-test can run into the burn-in: under badblocks' load it stalls for hours and then
finishes a few minutes after badblocks does. The script waits for it before starting the long test.

## 5. Create the pool

```bash
sudo /opt/obento/scripts/create-pool.sh /dev/disk/by-id/ata-..._AAAA /dev/disk/by-id/ata-..._BBBB
/opt/obento/scripts/print-scrutiny-devices.sh   # paste into ~/obento/compose scrutiny devices:, sudo ./install.sh, obento up scrutiny
```

## 6. Move Immich, Vaultwarden, OpenCloud and media onto the pool

```bash
obento stop immich-server immich-machine-learning vaultwarden opencloud jellyfin
obento stop sabnzbd sonarr radarr bazarr   # only with the downloads module: they write into the media folder
sudo rsync -aHAX --info=progress2 /srv/immich/library/ /tank/photos/
sudo rsync -aHAX /srv/vaultwarden/ /tank/vaultwarden/
sudo rsync -aHAX --info=progress2 /srv/opencloud/data/ /tank/opencloud/
sudo rsync -aHAX --info=progress2 /srv/media/ /tank/media/
# verify BEFORE switching (lesson: never trust a silent copy)
sudo rsync -aHAXn --checksum --itemize-changes /srv/immich/library/ /tank/photos/ | head   # must print nothing
sudo rsync -aHAXn --checksum --itemize-changes /srv/vaultwarden/ /tank/vaultwarden/ | head
sudo rsync -aHAXn --checksum --itemize-changes /srv/opencloud/data/ /tank/opencloud/ | head
sudo rsync -aHAXn --checksum --itemize-changes /srv/media/ /tank/media/ | head
```

Edit `.env`: `IMMICH_UPLOAD_LOCATION=/tank/photos`, `VAULTWARDEN_DATA=/tank/vaultwarden`,
`OPENCLOUD_DATA=/tank/opencloud`, `MEDIA_LOCATION=/tank/media` → `sudo ./install.sh` → `obento up`.
Check photos, files and media load, then delete the old copies on the SSD a week later.
`install.sh` gives you the `Movies`, `Shows` and `Music` folders on `/tank/media` too, so copying in stays sudo-free.
OpenCloud's config (`/srv/opencloud/config`, small, holds its keys) stays on the SSD and is backed up daily.

## 7. Import Google Photos and verify

Each person's photos go into their **own** Immich account, one person at a time, from a Google Takeout, from
iCloud, or from any folder. `obento migrate photos` does the whole import for one person: it uploads with
[immich-go](https://github.com/simulot/immich-go), tries again after server errors, uploads the Live Photo clips
Takeout leaves without a file extension, and then counts the source itself and compares it with Immich (lesson:
never trust a silent copy). Run the same command again after an interruption and it carries on where it
stopped; Immich never stores the same file twice.

**Get the Takeout onto the pool.** With the export delivered to Google Drive (step 3), connect that person's
Drive once (read-only; step 8 explains the Google sign-in), then let the server fetch it. In `tmux`:

```bash
sudo zfs create tank/import && sudo chown "$USER:" /tank/import   # once
obento drive connect alex                  # the rclone remote gdrive-alex
obento takeout pull alex --parts 20        # the number of files in Takeout's email
```

It looks in the Drive's `Takeout` folder for `takeout-*.zip`, copies each part to `/tank/import/takeout-alex` as
it appears (Takeout adds them over hours; it looks again after 5 minutes, then less and less often, up to
hourly), checks each copy against Drive's checksum, and tests every file's CRC inside each zip. It stops when
all parts are there and tested, and lists them; a part that's damaged on Drive itself needs a new export.
Interrupted? Run it again: finished parts are skipped. Other options (`obento takeout help`): `--match
'takeout-20261202T*.zip'` when the folder holds more than one export, `--from dropbox:<folder>` for another cloud
drive (any rclone remote), `--wait` to give up sooner than 72 hours. `obento takeout test <folder>` tests zips
that got there some other way. The zips are recorded as temporary ([Temporary access](#temporary-access)):
delete them only after the family has signed off the import.

**Once: immich-go on the server** (0.29 or newer: older versions wrote the API key into their log in full):

```bash
v=0.32.0   # newest at github.com/simulot/immich-go/releases
curl -fsSLo /tmp/immich-go.tgz "https://github.com/simulot/immich-go/releases/download/v$v/immich-go_Linux_x86_64.tar.gz"
sudo tar -xzf /tmp/immich-go.tgz -C /usr/local/bin immich-go && rm /tmp/immich-go.tgz && immich-go version
```

**For each person: an API key.** Sign in to Immich as that person (with them), then **Account Settings → API
Keys → New API Key**, all permissions, and copy it. The key decides whose account the photos land in, so the
command shows the account's name and asks before uploading. It asks for the key with typing hidden and keeps
it root-only in `/var/lib/obento/migrate/<person>/` until `--finish`; it never goes on a command line or into
a log. (`--key-file FILE` reads it from a file instead.)

### From Google Takeout

With the person's Takeout zips on the pool (above; no need to extract them):

```bash
sudo obento migrate photos --person alex --from takeout --source /tank/import/takeout-alex
```

What it does, step by step (`--steps` picks some; finished steps are skipped next time, `--again` repeats them):

1. **main**: immich-go uploads the Takeout with its albums and dates. Photos whose `.json` went missing are
   uploaded too (not silently skipped), and photos the person's Google partner shared with them are left out
   (the partner imports their own; `--include-partner` to include them). When an attempt has errors it waits a
   minute and tries again, more gently, up to `--retries` (3) times, and stops early once an attempt uploads
   nothing new.
2. **clips**: Takeout exports the moving part of many iPhone Live Photos as a file with no extension
   (`IMG_1234` next to `IMG_1234.HEIC`), which immich-go skips. These are recognised by their first bytes and
   staged as `IMG_1234.MOV` next to the source (`staging-alex`: hard links, or copies out of the zips), then
   uploaded.
3. **link**: Immich pairs a clip with its photo by itself when both carry Apple's Live Photo id, and the photo
   then plays as a Live Photo. Clips it didn't pair are paired with the one photo of the same name taken within
   3 seconds. Anything else stays a separate video (nothing is lost; the list is in
   `staging-alex/unlinked.tsv`). Immich reads new videos in the background, so run `--steps link` again later
   if it reports clips waiting.
4. **verify**: `verify-takeout.py` counts every photo and video in the Takeout (inside the zips, extensionless
   clips included) and lists what the person's Immich account doesn't have in
   `/var/lib/obento/migrate/alex/missing.txt`. It must be empty, or every line explained, before moving on;
   the explanations go in the verification report
   ([Before anything is deleted from Google](#before-anything-is-deleted-from-google)).

Logs (key removed) are in `/var/lib/obento/migrate/alex/logs`; `--status` shows what's done. Anything after
`--` goes to immich-go, for example `-- --manage-heic-jpeg=StackCoverJPG`.

Already uploaded the Takeout with immich-go by hand (as on the first server)? Do only the rest:

```bash
sudo obento migrate photos --person alex --from takeout --source /tank/import/takeout --steps clips,link,verify
```

Older immich-go versions wrote the API key into their logs: delete those logs, and that key in Immich.

### From iCloud

Most iPhones keep only small copies of older photos ("Optimize iPhone Storage"), so the originals come from
iCloud itself, downloaded with [icloudpd](https://github.com/icloud-photos-downloader/icloud_photos_downloader)
(run in Docker, image `icloudpd/icloudpd`, version pinned in the script) into `/tank/import/icloud-<person>`,
then uploaded like a folder.

The person does this with you, iPhone in hand. On the iPhone first: **Settings → [name] → iCloud → Access
iCloud Data on the Web** on. If **Advanced Data Protection** is on, add `--adp` and approve the request on the
iPhone. Check there's room: their iCloud storage size against `zfs list tank`.

```bash
sudo obento migrate photos --person alex --from icloud --apple-id alex@example.com
```

They type their Apple password and the code their iPhone shows into the terminal themselves; neither is
stored, and we never hold their password. What stays is Apple's sign-in session, root-only in
`/var/lib/obento/migrate/alex/icloud-session`, so a re-run carries on without signing in again (Apple ends it
after about two months); `--finish` deletes it. It downloads the originals of the personal library into
`personal/` and of the iCloud Shared Library into `shared/`, Live Photos as photo plus `_HEVC.MOV` clip (Immich
pairs them by their Live Photo id), then uploads and verifies as above. Edited versions aren't downloaded
unless `--with-edited` (they then arrive as duplicates to review). The download resumes where it stopped.

The iCloud path has been tested against stand-ins for icloudpd and Immich, not yet against a real iCloud
account: watch the first one closely.

### Duplicates: edited copies and "(1)" files

Immich never keeps two identical files, but Takeout also holds near-copies: an edited photo next to its
original (`IMG_1234-edited.JPG`), and files with the same name and different content (`IMG_1234(1).JPG`).
The import keeps them all and deletes nothing; the family chooses, in Immich:

1. **Administration → Settings → Machine Learning**: Smart Search and Duplicate Detection on. Edited copies
   (crops, filters) are often further apart than the default "maximum detection distance" of 0.01; 0.02 to 0.03
   catches them, with more false matches to skip.
2. **Administration → Jobs**: once Smart Search has finished, run **Duplicate Detection → All**.
3. Each person, signed in: **Utilities → Review duplicates**, and per group keep the version they want (often
   the edit). Immich suggests the largest file, which is usually the unedited original, so look before using
   the buttons that resolve every group at once. Removed photos go to the trash for 30 days.

Duplicate review only compares photos within one account, which is why the next rule matters.

### Two parents: one owner per photo

Every photo belongs to exactly one person's account; the other parent sees it through Immich's partner
sharing instead of a second copy.

- **Google**: each parent imports their own Takeout. Photos their partner shared with them through Google's
  partner sharing are left out by default (`--include-partner` brings them in).
- **iCloud Shared Library**: imported once, with the first parent's import. The second parent's run skips it
  and says so; use `--library personal` for them to make that explicit.
- **Then share**: each parent, in Immich, **Account Settings → Partner Sharing → Add partner**, and the
  partner turns on **Show in timeline**. Both then see all the family's photos in one timeline.
- Shared albums: recreate the ones they want in Immich from the owner's account and share them with the
  partner.

### When the family has signed off

```bash
sudo obento migrate photos --person alex --finish
```

deletes the stored API key, the iCloud session and the staged clip copies (the Takeout, the iCloud download and
the logs stay until you delete them). The import puts each of these on the [Temporary access](#temporary-access)
list when it makes them (`immich-key-alex`, `icloud-session-alex`, `staging-alex`; a re-run doesn't add them
twice), and `--finish` closes them there. The key also has to be deleted in Immich (the person's **Account
Settings → API Keys**; the entry names the key): in a terminal `--finish` asks whether that's done, otherwise
the entry stays open until `obento access close immich-key-alex`. The verifier also runs on its own:
`sudo python3 -I /opt/obento/scripts/verify-takeout.py <source> --key-file <file with the person's key>`.

## 8. Import Google Drive into OpenCloud

Do this after step 6, so files land on the pool instead of the SSD (and don't have to be moved again). Steps
1–3 below only need the SSD, so they can be done before the drives arrive, and step 2 tells you how big your
Drive is.

How it works: `rclone` on the server copies Drive to a folder on the pool (Google Docs, Sheets and Slides become
.docx, .xlsx and .pptx), checks the copy, then uploads that folder into your OpenCloud account. Files can't be
copied into OpenCloud's data folder directly: OpenCloud only knows about files uploaded through it.

1. **Google sign-in for rclone.** rclone's built-in Google key is shared by every rclone user and gets throttled,
   so Drive is read through a Google app of our own, the same one for every household we install:
   - **Once, for everyone (obento's app).** At console.cloud.google.com, in a project of our own (e.g.
     `obento-import`): **APIs & Services → Library** → enable **Google Drive API**. **Google Auth Platform**
     (older consoles: **OAuth consent screen**): **External**, app name "obento import", our support email
     and privacy page; **Data access** → add the scope `.../auth/drive.readonly`. **Clients** → **Desktop app**.
     Put its client ID and secret in each server's `~/obento/.env` as `GDRIVE_CLIENT_ID` and
     `GDRIVE_CLIENT_SECRET` (keep them in our vault; `.env` is never committed).
   - **Verification.** `drive.readonly` is a *restricted* scope. While the app is in **Testing**, only Google
     accounts listed under **Audience → Test users** can sign in (anyone else gets "has not completed the Google
     verification process"; up to 100 at a time, so remove a household's accounts once its import is done),
     Google shows "hasn't verified this app" (click **Continue**), and
     sign-ins last 7 days (enough for an import; `rclone config reconnect gdrive-<name>:` if one expires).
     Publishing it **In production**, without the warning or the 7-day limit, needs Google's verification of a
     restricted scope: a review (privacy policy, a demo video) plus a yearly third-party security assessment,
     which takes weeks and costs money. Stay in Testing until the number of installs justifies it.
   - **Without `GDRIVE_CLIENT_ID`** (your own server, not one we install): make the same kind of app in your own
     Google account, as above, with yourself and your family as test users; `obento drive connect` then asks
     for its client ID and secret.
2. **Connect Drive** (on the server; the browser sign-in happens on the Mac), once per person:
   ```bash
   obento drive connect alex          # creates the rclone remote gdrive-alex, read-only (drive.readonly)
                                      # "Use web browser to automatically authenticate?" → n
                                      # → run the 'rclone authorize "drive" "…"' command it prints on the Mac
                                      #   (brew install rclone), sign in as alex, paste the result back
                                      # "Configure this as a Shared Drive?" → n
   rclone size gdrive-alex:           # how much there is (Google Docs aren't counted)
   ```
   It's recorded as temporary access ([below](#temporary-access)): closing it deletes the remote and reminds you
   to remove the app's access in the Google account. A remote made by hand with `rclone config` (like `gdrive`)
   works the same way in the commands below.
3. **Try a small folder first**: `rclone copy "gdrive-alex:Some Folder" /tmp/gdrive-test --progress`, open a few
   files (including a Google Doc, now a .docx), then `rm -rf /tmp/gdrive-test`.
4. **Copy Drive to the pool** (in `tmux`; it resumes if you re-run it):
   ```bash
   sudo zfs create tank/import && sudo chown "$USER:" /tank/import   # unless step 7 made it
   rclone copy gdrive-alex: /tank/import/gdrive-alex --progress --transfers 8 \
     --log-file ~/gdrive-copy.log --log-level INFO
   rclone check gdrive-alex: /tank/import/gdrive-alex --one-way  # must end with "0 differences found"
   grep -c ERROR ~/gdrive-copy.log                             # must be 0
   ```
   - Google Docs exports have no checksum to compare, so `check` skips them; open a few to confirm.
   - Not included: **Shared with me** (add `--drive-shared-with-me` in a separate run into another folder), shared
     drives (`rclone config` a second remote and choose the shared drive), Google Forms, Sites and Maps (no export
     format; save them by hand).
   - A file Google marked as malware stops with "cannotDownloadAbusiveFile"; add `--drive-acknowledge-abuse` if
     you're sure you want it.
5. **Let rclone sign in to OpenCloud.** Set `OPENCLOUD_APP_TOKENS=true` in `~/obento/.env`, then
   `obento update && obento up opencloud`.
6. **Upload into OpenCloud** (in `tmux`):
   ```bash
   obento drive upload /tank/import/gdrive-alex --user alex     # alex's OpenCloud user; into "Google Drive"
   ```
   It asks for an app token and prints the command that makes one (valid 3 days; it isn't saved anywhere), then
   uploads 8 files at a time and checks every file against OpenCloud (size and SHA-1). OpenCloud finishes each
   upload in the background, so rclone's own "Failed to copy: object not found" lines during the upload aren't
   the test; the check is: it waits two minutes for OpenCloud to finish, sends what's missing or different
   again, and stops after four rounds. It ends with "Check passed", or lists what's still missing (run it again
   to carry on). The log is `~/opencloud-upload-alex.log`. `--to <folder>` changes the folder; if uploads fail
   outright, `--vendor owncloud` uses plain uploads instead of OpenCloud's resumable ones.
   Then open **Google Drive** in OpenCloud on the web and in the desktop app, and spot-check a few files.
7. **Family members**: repeat 2–6 per person, with their own remote (`obento drive connect <name>`, signing in to
   *their* Google account), folder (`/tank/import/gdrive-<name>`) and OpenCloud user.
8. **Clean up** once every check passed and the family has signed off: `obento access list` shows what the import
   opened (app tokens, Drive connections, Takeout zips), and `obento access close <id>` closes each one. Delete the
   copy (`sudo zfs destroy -r tank/import`) last. If this was your own Google app, delete its Google Cloud project.

Keep Google Drive as it is until step 9 (off-site backup) has finished and been verified.

## 9. Off-site backup

1. Backblaze: create a **private** bucket + an application key limited to that bucket. Fill the restic vars in `.env`.
   Better: let `scripts/b2-setup.sh` make both, with a key that can't delete backups (below).
2. Save `RESTIC_PASSWORD` in Vaultwarden **and** on paper in a drawer.
3. `sudo ./install.sh && sudo /opt/obento/scripts/backup.sh --init` (turns on the daily backup, the monthly
   read-back check and the [quarterly restore test](#quarterly-restore-test))
4. First run: `sudo systemctl start --no-block obento-backup` (without `--no-block` the command waits until the
   backup is done). It uploads photos, files, mail and the vault (not films/TV or the Takeout zips): hundreds of GB,
   a day or more on home upload speeds. Follow it with `journalctl -u obento-backup -f`; it ends with a "Backup OK"
   alert. Leave it running overnight: until the first backup finishes, a restart re-reads every file.
5. When it finishes: `sudo /opt/obento/scripts/backup.sh --verify`, then `sudo /opt/obento/scripts/restore-test.sh`
   (the first restore test; the family gets its report).

**Only now cancel Google One**, and only after the family has signed the verification report (next section).
Then go through [HANDOVER.md](HANDOVER.md) part 1 with another adult, so the backup can be read and the server
kept running without you.

## Before anything is deleted from Google

Two things, both on paper, before a single photo, file or message is removed from Google: the **sharing
audit** (what each person shares out and what's shared with them, each marked keep, move or drop), and the
**verification report** (per person and service: how much was in Google, how much is kept at home, and the
reason for every difference). The family signs the report. Both only read; nothing is changed anywhere.

### Sharing audit

Do this early, before the exports: links other people use stop working when a file leaves Google, and photos
in albums others shared are only in an export if they were saved to the library first.

**Google Drive**, per person, with the rclone remote from step 8. Reading sharing needs rclone **1.66 or
newer** (Drive permissions arrived in 1.65, folder metadata in 1.66); Ubuntu 24.04's rclone is 1.60. Get a
current copy next to it, in your home folder, without touching the system's (on an ARM board use
`linux-arm64`):

```bash
curl -fsSLo /tmp/rclone.zip https://downloads.rclone.org/rclone-current-linux-amd64.zip
mkdir -p ~/.local/bin
python3 -I -c 'import zipfile,sys; z=zipfile.ZipFile(sys.argv[1]); m=[n for n in z.namelist() if n.endswith("/rclone")][0]; open(sys.argv[2],"wb").write(z.read(m))' \
  /tmp/rclone.zip ~/.local/bin/rclone-new && chmod 755 ~/.local/bin/rclone-new && rm /tmp/rclone.zip
~/.local/bin/rclone-new version                    # 1.66 or newer

mkdir -p ~/reports && cd ~/reports
obento report sharing gdrive: --person alex --rclone ~/.local/bin/rclone-new
obento report sharing gdrive-sam: --person sam --rclone ~/.local/bin/rclone-new
```

Each run writes `sharing-<person>-<date>.md` (printable) and two `.csv` files (open in a spreadsheet): the
files and folders the person shares, with whom and how (people, "anyone with the link", a whole domain), and
"Shared with me". Everything inside a shared folder counts once, as the folder. The family writes keep, move
or drop next to each line. It reads every item's sharing, so a large Drive takes a while; on a Mac with
`brew install rclone` it works the same way with `--rclone rclone` and that Mac's own `gdrive:` remote.
Shared drives aren't listed: run it again with a remote set up for the shared drive.

**Google Photos** has no way to list sharing any more: go through [SHARING-CHECKLIST.md](SHARING-CHECKLIST.md)
with each person (shared albums, albums others share, partner sharing, links). Print one per person.

Acting on the decisions (saving what others shared, re-sharing from Immich and OpenCloud, telling people their
link changes) happens after the imports.

### Verification report

After the imports (steps 7–8, the mail archive) and the first backup (step 9):

1. **Settings**: `cd ~/obento && cp migration-report.example.toml migration-report.toml`, then per person where
   their exports and home copies are. It's git-ignored, like `.env`. Each person's photos need their own Immich
   API key (Immich lists only the key owner's photos): keep it in a file (`chmod 600`) and name it with
   `immich_key_file`, or use `IMMICH_API_KEY` from `.env` for your own.
2. **OpenCloud's list of files**, per person, with the app token of step 8.5 (in the same shell):
   `rclone lsjson -R --files-only "opencloud:Google Drive" > ~/reports/opencloud-alex.json`. Or put the remote
   (`home = "opencloud:Google Drive"`) straight into the settings.
3. **Decisions**: everything the family decided to leave out, or that can't be copied, goes in the settings as
   an `[[exception]]` with the reason they'll read: a folder left out on purpose, shortcuts to files that no
   longer exist, files still to import (`status = "pending"`). Spam and Trash left out of the mail archive, and
   the same message twice in a mail export, are explained automatically.
4. **Run it**: `cd ~/reports && obento report migration ~/obento/migration-report.toml`. It prints one line per
   person and service, for example "Photos: 53,891 of 53,925 kept. 34 explained below.", and writes
   `migration-report-<date>.html` (open it in a browser and print it) and `...-items.txt` with every item that
   isn't kept and why. It reads Takeout zips through their table of contents and streams mail, so a large
   household takes minutes, not hours.
5. **Until it says "Ready to sign"**, every line under "Not found at home yet" is either imported (re-run the
   import; the report counts again) or explained with an `[[exception]]` the family agrees with. Then go
   through it with the family; each person signs.

Run it as the user who owns `/tank/mail` (the first user, UID 1000), or with `sudo` if the mail archive isn't
readable; with `sudo`, use saved `.json` listings rather than rclone remotes (root has no rclone settings).

### Backups the server can't delete

The server needs a Backblaze key to upload backups. With an ordinary "Read and Write" key, anyone who takes
over the server (ransomware, a thief, or whoever looks after it) can also delete every backup with that key.
`scripts/b2-setup.sh` sets the bucket up so the server's key can add backups but never destroy them. Run it on
your own computer (not the server) with the family's Backblaze account; it needs the `b2` tool
(`brew install b2-tools`) and asks for a key that may create buckets and keys (the master application key):

```bash
scripts/b2-setup.sh new <bucket-name>          # a new install: bucket, lifecycle rule, keys
scripts/b2-setup.sh existing <bucket-name>     # an existing bucket: same rule and keys, every backup kept
```

What it does, and why each part matters:

- **The server's key has no `deleteFiles`** (only `listBuckets,listFiles,readFiles,writeFiles`, for this one
  bucket). On B2, deleting a file without that right only **hides** it: the file stays, and a key with
  `deleteFiles` can bring it back. Restic's S3 backend (the one obento uses) only ever hides files, so backups,
  `forget --prune` and `check` keep working unchanged with this key; `backup.sh` isn't changed.
- **A lifecycle rule keeps hidden files 30 days** (`--keep-hidden-days`), then B2 removes them for good. That's
  the window to notice an attack ("Backup FAILED" or no "Backup OK" alerts) and get everything back. It also
  means space freed by `prune` is only released after 30 days. Restic's own docs suggest one day to save space;
  don't use that here, it would undo the protection.
- **A second key for the family**, which can also delete, for that bucket only. It goes into the family's
  password manager, never onto the server: it's for bringing hidden files back and for retiring the bucket.
- **Optional: Object Lock** (`--lock-days N`): every upload can't be deleted by anyone, not even with the
  account's own login, for N days (compliance mode). It can't be turned off for the bucket. It hasn't been
  proven with restic on B2 yet (some tools fail to upload to locked buckets), so run a backup and
  `restic check` straight after, and turn the default lock off again if uploads fail
  (`b2 bucket update --default-retention-mode none <bucket>`).

The script writes the keys to two files only you can read, and prints nothing secret. The server's file holds
the lines for `~/obento/.env` (`RESTIC_REPOSITORY` for a new bucket, `AWS_ACCESS_KEY_ID`,
`AWS_SECRET_ACCESS_KEY`); copy it over (`scp`), replace those lines in `.env` with `nano`, `shred -u` the
copy, then `sudo ./install.sh`. The new key reads the backup too, so it's also the one for the emergency sheet
([HANDOVER part 5](HANDOVER.md#5-the-emergency-sheet)).

**Switching an existing server** (it keeps every backup; nothing is uploaded again): run
`scripts/b2-setup.sh existing <bucket>`. It shows the bucket's current lifecycle rules and asks before
replacing them. Then put the two `AWS_*` lines into `~/obento/.env` (the repository stays the same),
`sudo ./install.sh`, start a backup (`sudo systemctl start --no-block obento-backup`) and wait for "Backup OK".
Only then delete the old key in Backblaze (**Application Keys**): until it's gone, it can still delete backups.
Update the emergency sheet.

**Getting hidden files back** (someone deleted or hid the backup with the server's key): on a computer, with
the family's recovery key, copy the bucket as it was before the attack and read that copy with restic:

```bash
{ read -r  -p 'Recovery keyID: ' RCLONE_B2_ACCOUNT
read -rs -p 'Recovery applicationKey: ' RCLONE_B2_KEY; echo
export RCLONE_B2_ACCOUNT RCLONE_B2_KEY; }   # braces: bash reads all three lines before asking
rclone copy --b2-version-at "2026-12-01 00:00:00" :b2:<bucket>/nas ./backup-copy   # a time before the attack
restic -r ./backup-copy snapshots
```

or, for a few files, `b2 file unhide b2://<bucket>/<path>`. Do it within the lifecycle window (30 days).

What this does and doesn't protect against, honestly: the server's key can't remove a backup for good, so
ransomware on the server, or someone with root on it, can't destroy the off-site copy, only hide it for 30
days. Anyone with the Backblaze account's login or the recovery key can still delete everything, unless Object
Lock is on (then only what's older than the lock period). Keep both with the family, not with whoever looks
after the server.

## Automatic TV and film downloads (optional, after step 6)

Someone asks for a show or film on a request page, and it appears in Jellyfin by itself, with subtitles. Six
apps work together, each at its own address (the own-domain setup above is required):

| App | What it does | Address |
|---|---|---|
| Seerr | The request page for the family; signs in with Jellyfin accounts | `https://requests.home.example.com` |
| Sonarr | Finds and tracks TV shows, sorts them into `Shows` | `https://tv.home.example.com` |
| Radarr | The same for films, into `Movies` | `https://movies.home.example.com` |
| Prowlarr | Keeps the indexer accounts (where releases are found) and hands them to Sonarr and Radarr | `https://indexers.home.example.com` |
| SABnzbd | Downloads from your Usenet provider | `https://downloads.home.example.com` |
| Bazarr | Fetches subtitles for what Sonarr and Radarr have, in your languages | `https://subtitles.home.example.com` |

Turn it on after step 6, so downloads land on the pool rather than the SSD. You need two paid accounts: a
**Usenet provider** (the server you download from) and at least one **indexer** (the search that tells
Sonarr and Radarr what exists). Downloads from the provider are encrypted and nothing is uploaded, so no VPN
is needed.

Inside the apps, the media folder is `/data`: `/data/Shows`, `/data/Movies`, and `/data/Downloads` for
finished downloads, all on the same pool dataset so finished downloads move into place instantly.
Unfinished downloads stay on the SSD (`/srv/downloads/incomplete`).

**The quick way** (a few minutes):

1. In `~/obento/.env`: add `downloads` to `MODULES` (with `domain`), your Usenet provider (`USENET_HOST`,
   `USENET_USERNAME`, `USENET_PASSWORD`, and `USENET_PORT`/`USENET_CONNECTIONS` if they differ) and your indexer
   (`NZB_INDEXER` as Prowlarr names it, e.g. `NZBgeek`, and `NZB_INDEXER_API_KEY` from your account page on the
   indexer's site). For subtitles: `SUBTITLE_LANGUAGES` (two-letter codes, e.g. `en,es`; English if unset) and,
   optionally, a free [OpenSubtitles.com](https://www.opensubtitles.com) account (`OPENSUBTITLES_USERNAME`,
   `OPENSUBTITLES_PASSWORD`). Put values with spaces or symbols in single quotes.
2. `obento update && obento up && obento restart traefik portal`
3. `sudo obento setup downloads`. It asks for a username and password for the apps that don't have one yet
   (on a first run, one login for all of Sonarr, Radarr, Prowlarr, SABnzbd and Bazarr; apps that already have a
   login keep theirs; save it in Vaultwarden) and for your Jellyfin admin login, keeps none of them, and
   does every step below. It skips what's already set up, so run it again after fixing anything it reports.
4. Check with step 10 below.

**By hand**, or to see what the script does:

1. **Switch it on**: in `~/obento/.env`, add `downloads` to `MODULES`, then
   `obento update && obento up && obento restart traefik portal`.
2. **Sign-ins first.** Sonarr, Radarr and Prowlarr ask for a username and password on first visit: choose
   **Forms** and **Enabled** (not "Disabled for local addresses": through Traefik every visitor looks
   local). Save them in Vaultwarden. Leave **Allowed Hosts** (Settings → General) empty: the apps reach
   each other as `sonarr`, `radarr` and `prowlarr`, and a list with only the web address locks them out.
3. **SABnzbd** (`downloads.`): the wizard asks for your Usenet provider (server, port 563 with SSL, username,
   password). Then **Config → Folders**: temporary folder `/incomplete`, completed folder `/data/Downloads`.
   **Config → Categories**: add `tv` and `movies`. Note the API key (**Config → General**).
4. **Sonarr** (`tv.`): **Settings → Media Management** → add root folder `/data/Shows`. **Settings → Download
   Clients** → SABnzbd, host `sabnzbd`, port `8080`, the API key, category `tv`. Note Sonarr's API key
   (**Settings → General**).
5. **Radarr** (`movies.`): the same with root folder `/data/Movies` and category `movies`. Then **Settings →
   Profiles → HD-1080p**: untick **Remux-1080p** (untouched disc copies, 20-40 GB a film for no visible gain).
6. **Prowlarr** (`indexers.`): **Indexers → Add** your indexer. **Settings → Apps** → add Sonarr
   (`http://sonarr:8989`, its API key, Prowlarr server `http://prowlarr:9696`) and Radarr
   (`http://radarr:7878`). Prowlarr now keeps their indexer lists in step.
7. **Tell Jellyfin when something arrives**, so it shows up right away instead of at the next library scan:
   in Jellyfin, **Dashboard → API Keys → +** (name it `sonarr-radarr`). In Sonarr and in Radarr, **Settings →
   Connect → + → Emby / Jellyfin**: host `jellyfin`, port `8096`, the API key, **Update Library** on, and
   **Map Paths From** `/data/` **To** `/media/` (Jellyfin sees the media folder as `/media`; without this it
   ignores the update and new films only appear at its next full scan).
8. **Seerr** (`requests.`): Jellyfin needs its libraries first (**Dashboard → Libraries**: Shows at
   `/media/Shows`, Movies at `/media/Movies`; Jellyfin sees the media folder as `/media`). Then in Seerr choose Jellyfin, server `jellyfin` port `8096` (no SSL), sign in as the Jellyfin
   admin, and set the external URL to `https://media.home.example.com`. Pick the libraries, then add Sonarr
   (`sonarr`, `8989`, root `/data/Shows`) and Radarr (`radarr`, `7878`, root `/data/Movies`) as the default
   servers. **Users → Import Jellyfin users**, and give family members the **Request** and **Auto-approve**
   permissions if their requests should start without you.
9. **Bazarr** (`subtitles.`): **Settings → General → Security**: Forms login. **Settings → Languages**: add a
   profile with your languages and make it the default for series and movies. **Settings → Providers**: add
   Podnapisi and, with a free account, OpenSubtitles.com. **Settings → Sonarr** (`sonarr`, `8989`, Sonarr's API
   key) and **Settings → Radarr** (`radarr`, `7878`). No path mappings: Bazarr sees the media folder as `/data`
   like Sonarr and Radarr. Subtitles are saved next to each video, and Jellyfin picks them up.
10. **Check**: request a film in Seerr (a show asks for whole seasons). It should appear in SABnzbd's queue,
   then in Radarr as imported, then in Jellyfin within a minute (if not, check the Connect entry in Radarr:
   **Test**).

Settings live in `/srv/{seerr,sonarr,radarr,prowlarr,sabnzbd,bazarr}` on the SSD; they aren't in the off-site
backup, but setting them up again takes the steps above.

## Mail archive (optional, after step 6)

A copy of every Gmail account in the family (and any other email account with IMAP) on the server, searchable and kept current every 5 minutes. It's an
archive, not a move away from Gmail: everyone keeps using Gmail, and the archive keeps everything, including
mail later deleted in Gmail. People read it in any mail app (`mail.home.example.com`, IMAP on port 993) or in
the **mail app** at `https://mail.home.example.com`, which signs in with the same name and password. They can
read, search, star and mark read, but not delete or move anything; in the mail app they can also write, reply
and forward, sent from their own accounts ("Writing mail" below).

How it works: **Dovecot** holds the mail on its own pool dataset (`tank/mail`: one file per message, snapshots,
the daily B2 backup) and indexes it for search. Each person has one archive account, with one folder per Gmail
account. **imapsync** copies Gmail's **All Mail** folder into it every 5 minutes (`obento-mailsync.timer`):
messages from the last 14 days each time, every message once a week. It never deletes anything in Gmail or in
the archive. Gmail only lets an account download about 2.5 GB a day over IMAP, so the history comes from a
**Takeout** export (one download) and imapsync fills in what's newer; it recognises imported messages by their
Message-ID instead of downloading them again.

**For each Gmail account** (personal and Google Workspace alike):

1. **App password**: turn on 2-Step Verification, then create one at
   [myaccount.google.com/apppasswords](https://myaccount.google.com/apppasswords) (name it "mail archive").
   It's a 16-letter password just for this; changing the Google password cancels it, and so does removing it
   there. **Google Workspace**: in the admin console, IMAP access must be on (**Apps → Google Workspace → Gmail →
   End user access**) and the account allowed 2-Step Verification.
2. **Gmail settings → See all settings**: under **Forwarding and POP/IMAP**, **Folder size limits** must be "Do
   not limit"; under **Labels**, **All Mail** must have **Show in IMAP** ticked. The sync copies Gmail's English
   folder name `[Gmail]/All Mail`: an account in another language (where it's called something else) isn't
   supported yet.
3. **Takeout** ([takeout.google.com](https://takeout.google.com)): deselect all, select **Mail** (all mail,
   MBOX format), export once, as `.zip`. Download it onto the pool the same way as the photo Takeout (step 7),
   into the account's own folder, named `<person>-<folder>` in lower case: `/tank/import/takeout-mail/alex-gmail`
   for alex's folder Gmail. Put the zip there as it is; `obento mail add` takes the mail out of it. A large
   mailbox is split over several zips: put them all there (or only the one holding
   `Takeout/Mail/All mail Including Spam and Trash.mbox`). Spam and trash are left out by the import. To fetch
   it from Drive:

   ```bash
   obento takeout pull alex --to /tank/import/takeout-mail/alex-gmail --match 'takeout-<date of this export>*.zip'
   ```

**Then on the server:**

1. **Switch it on**: in `~/obento/.env`, add `mail` to `MODULES` (with `domain`) and `MAIL_LOCATION=/tank/mail`,
   then `obento update && obento up && obento restart traefik portal`. `install.sh` creates `tank/mail`.
2. **Each account**, in a tmux window (a large mailbox takes an hour or more):

   ```bash
   sudo obento mail add alex alex@gmail.com
   ```

   It asks for the app password (it isn't shown as you type) and signs in to Gmail with it before changing
   anything. Then it adds the account's line to `~/obento/mail-accounts` (created if needed, `chmod 600`, out of
   git like `.env`), asks for a password for the person if they're new (what they sign in to the archive with,
   as `alex`; save it in Vaultwarden), creates the folder (`Gmail`; another name with `--folder`), imports the
   Takeout, runs the first sync for that account (everything newer than the Takeout; the rest is compared), and
   prints what to enter on the person's phone. While it works, the 5-minute sync leaves that account alone.
   It stops before changing anything when it finds no Takeout; `--no-takeout` downloads the whole mailbox over
   IMAP instead (fine for a small one: Gmail allows about 2.5 GB a day). Safe to run again: an account already
   in the list isn't added twice, and an import or first sync that finished isn't repeated; an interrupted one
   carries on. `--mbox <file>` names a Takeout kept somewhere else; `sudo obento mail help` lists the options.
3. **Check**: `sudo obento mail list` shows each account, its message count and when it last synced; the count
   should be close to the account's message count in Gmail (Takeout also has chats, which Gmail's All Mail
   folder doesn't). Search for an old message by a word in its text, and open one with an attachment. After
   that the timer keeps it current (`journalctl -u obento-mailsync` shows each run; an account that hasn't
   synced for a day sends an alert).
4. **Devices**: [MAC-SETUP.md](MAC-SETUP.md#mail-archive) and [IOS-SETUP.md](IOS-SETUP.md) "Mail archive".

`sudo obento setup mail --password alex` chooses a new archive password for someone.

**By hand** (what `obento mail add` does, for accounts added before it existed): one line per account in
`~/obento/mail-accounts` (see `mail-accounts.example`), `obento update && sudo obento setup mail`, then the
import, `sudo python3 -I /opt/obento/modules/mail/mail-import.py alex Gmail "<the .mbox>"`, and the first sync,
`sudo /opt/obento/modules/mail/mail-sync.sh --full` (or `--account alex/Gmail --full` for one account).

**Other email accounts (not Gmail)**: any provider with IMAP works:

```bash
sudo obento mail add alex alex@example.net --imap mail.example.net
```

The provider's help pages give the IMAP server; port 993 is assumed unless written as `server:port`, when that
port must offer STARTTLS. `--login` gives the sign-in name when it isn't the address, and the folder is named
after the domain (`Example`) unless `--folder` says otherwise. In `mail-accounts` this is the line
`<person> <folder> <login> imap=<server> <password>` (the password is the rest of the line, spaces included);
add `smtp=<server>` before the password to send from it ("Writing mail").
iCloud (`imap.mail.me.com`), Yahoo, AOL and Fastmail want an app-specific password from their account settings;
Outlook.com and Microsoft 365 don't allow passwords for IMAP at all, so they can't be added this way. Every
folder is copied except trash, junk and drafts, under `<folder>/` (the inbox as `<folder>/INBOX`); a message
that moves between folders on the server is kept in both. There's no Takeout, so the first sync copies
everything over IMAP: add the account in the morning, as it keeps the drives busy for a while.

**Writing mail**: the mail app's Write, Reply and Forward, and Chat ("Chat" below), send through **mail-send** (Postfix
on the server), which passes each message on to the sender's own provider, signed in as that account with the
password from `mail-accounts`: Gmail and Google Workspace through `smtp.gmail.com`, another provider through its
`smtp=` server. The provider keeps the sent copy (Gmail saves it in Sent) and the sync brings it back into the
archive within 5 minutes; the archive itself still can't be changed, except the **Drafts** folder where
the mail app keeps unsent mail. People can send only from their own addresses in `mail-accounts` (the mail app
offers exactly those); mail-send refuses any other sender, and takes mail only from someone signed in with an
archive password. Attachments go up to 18 MB per message. Not yet: Proton Mail accounts, providers
without `smtp=`, and logins that aren't the address; their mail is read, not sent. A provider that doesn't keep
mail sent this way (most do; check its Sent folder) leaves no copy in the archive. Mail apps on phones and
computers still only read the archive: write in the mail app or in the account's own app.

**All accounts in one place**: each account is its own folder and INBOX stays empty, so every person also has
**Unified/All mail**, a virtual folder over all their accounts (nothing is copied), newest first and searchable
across them; the mail app opens there. `install.sh` writes its definition into each person's archive
(`<MAIL_LOCATION>/<person>/virtual/All mail/dovecot-virtual`); mail apps see it as a folder too. There's no
merged Gmail inbox: the archive copies All Mail, which doesn't say what was in the inbox.

**The mail app** (`modules/mail/web`, the `webmail` app; it replaced Roundcube in 2026-12) is built on the server
by `obento up`. It reads each person's archive through Dovecot as that person, so it can do only what they
can, and keeps nothing of its own: sign-ins live in the browser, sealed with a key `install.sh` makes once
(`/srv/mail/web/secret`; deleting it signs everyone out), for 30 days. Messages written as HTML are cleaned
and shown with pictures from the internet hidden until the person asks, so senders can't tell when mail was
opened. Old webmail links (in Chat's earlier answers) open the same message in the mail app. Roundcube's
settings in `/srv/roundcube` and `/srv/mail/webmail` (under `SSD_DATA`) aren't used any more and can be removed once the
mail app has been working for a while: `sudo rm -r /srv/roundcube /srv/mail/webmail`.

**Inboxes in the mail app**: the mail app opens on each person's real inboxes (all accounts together, or one at
a time), in conversations, and what they do there happens in Gmail (or the account's own server) itself:
archive, delete, mark read or unread, star, labels and spam, with Gmail's own search. **mail-live** (Python,
the `mail-live` app, no published port) does this: it's the one part of the mail app that holds the accounts'
passwords (`/srv/mail/live/accounts`, written by `install.sh` from `mail-accounts`, readable only by it), and it
checks each person's archive password with Dovecot before acting on their accounts. **Deleting never loses mail**:
before anything goes to the provider's trash or spam, mail-live makes sure the archive holds it, adding it
through its own **keep login** (`<person>*keep`, made by `install.sh`, which may only look, read and add) when
the sync hasn't yet (only a message with exactly the same Message-ID counts as already there: Dovecot's search
also finds near matches); if the archive can't be reached, nothing is deleted. Accounts on other servers have
no conversations or labels; archiving moves mail to their Archive folder (or says there isn't one). Gmail's
Trash and Spam must show in IMAP (Gmail settings, **Labels**, on by default); if one doesn't, deleting there is
refused rather than guessed at. When an account's app password stops working, its inbox says it can't be
reached and the rest carry on (see "When an alert says an account isn't syncing" below).

**New mail is pushed, not polled**: mail-live keeps one more connection per account waiting in IMAP IDLE on its
inbox. When something changes there (new mail, or mail read or archived in another app), an open inbox in the
mail app shows itself again within a second or two (it waits while conversations are chosen). New mail also
leaves a file named `<person>-<folder>` in `/srv/mail/live-signal`, where `obento-mailsync-now.path` picks it up
and syncs just that account (`mail-sync.sh --signalled`, the last two days only), so it's in the archive within
a minute; the 5-minute timer stays as the fallback. **Check for new mail** (on the inbox and the archive's lists)
asks for the same sync of all the person's accounts. `systemctl status obento-mailsync-now.path` shows the
watcher; `journalctl -u obento-mailsync-now` shows each sync it started. mail-live logs `watching=dropped` when
an account's push connection drops (it reconnects by itself) and `watching=no IDLE` for a server without push,
whose inbox then updates when it's opened, when its tab comes back into view, or with Check for new mail.

**When the mail app feels slow**: both parts log a line for anything that kept a page waiting more than a
second or so, saying what it was waiting on: `sudo docker logs webmail 2>&1 | grep slow` (the archive's sign-in,
folders, a list or a message; or mail-live) and `sudo docker logs mail-live 2>&1 | grep -E 'slow|reconnect'`
(Gmail itself; `reconnect` means a connection left idle had been dropped and was replaced). mail-live opens two
connections per account when it starts (one for the inbox list, one for reading and changes, besides the push
one above) and keeps them
open with a NOOP every few minutes (an account whose password is refused is tried again every half hour or when
someone opens it); it fetches each inbox message's
headers and preview once; the mail app asks the archive for its folders every few minutes, not on every page.

**Search** uses Dovecot's full-text index, built as mail arrives. Dovecot skips batches of more than 999
messages (a Takeout import, a first sync), so after every sync the account is queued for its indexer, which
fills in what's missing in the background; `sudo obento setup mail` queues every account. Until it catches
up, the first search of a big folder is slow, and Chat answers that the index is still being built.
Listing the newest mail needs no index.

**When an alert says an account isn't syncing**: usually the app password was cancelled (the Google password
changed): make a new one, put it in `~/obento/mail-accounts` in place of the old one, `obento update`, and run
the sync by hand to see it work (`sudo /opt/obento/modules/mail/mail-sync.sh --account alex/Gmail`).
`journalctl -u obento-mailsync` shows imapsync's own explanation. "Could not create folder ... NOPERM" came
from Dovecot settings older than 2026-12-13, which didn't let the sync create an account's folder:
`obento update` fixes it, and the next sync creates the folder.

Mail lives in `/tank/mail/<person>/mail/<folder>/cur` (plain files, readable without Dovecot); the search index
next to it is rebuilt if lost, so the backup leaves it out. Passwords: `/srv/mail/auth` (hashes),
`/etc/obento/mail-sync.secret` (the sync login) and `/srv/mail/search` (Chat's read-only search login, its send login
and each person's token, as a hash; "Chat" below). The sending passwords are in `/srv/mail/send` (from
`mail-accounts`, root only). Turning the module off stops the apps; the timer then does
nothing, and the mail stays.

## Temporary access

A migration opens things that shouldn't stay open: OpenCloud app tokens, a read-only connection to someone's
Google Drive, the Takeout zips (a full copy of everything), maybe a shared folder or a firewall port. The
commands that open them record them (`obento migrate photos` records each person's Immich API key, iCloud
session and staged clip copies); anything opened by hand gets recorded with `obento access open`:

```bash
obento access list                       # what's still open, and for how many days
obento access list --stale 14            # only what's been open more than 14 days (--tsv for scripts)
obento access close takeout-alex         # shows what closing does, asks, then does it
obento access open immich-key-sam "Immich API key 'backup script' in sam's account" \
  --manual "In Immich, sam's Account Settings > API Keys: delete the key 'backup script'"
obento access open samba --since 2026-11-20   # a Samba share and port 445 from before obento access existed
```

Each entry has a command that closes it (run as root after you confirm) or a step to do by hand, or both; it
stays on the list until it's done. `obento access open samba` knows how to close a Samba share: it removes
Samba (`apt-get purge samba samba-common`, then `autoremove`) and every firewall rule for port 445, found by
matching the rule rather than by its number; the shared folder's files stay. The list lives in
`/var/lib/obento/temporary-access` (one small file per entry, written only by root; never put a password or
token in it). Close everything once the family has signed off the import.

## Share links for people without Tailscale (optional)

Immich can share an album or a few photos with a link, but the link only opens on devices in your tailnet.
The `share` module puts one small page on the internet so anyone with a link can open it (grandparents,
friends), and nothing else: not Immich's sign-in, not the other apps, not the albums nobody shared.

How it works: **Immich Public Proxy** ([github.com/alangrainger/immich-public-proxy](https://github.com/alangrainger/immich-public-proxy),
actively maintained, AGPL-3.0, run unmodified from its `alangrainger/immich-public-proxy:4` image) sits between
the internet and Immich. It has no Immich login or API key: for each link it asks Immich, as any visitor would,
for what that link shares, and it answers every other address with an error. It only reads; it can't change or
delete anything in Immich. It listens on `127.0.0.1:3013` only, and **Tailscale Funnel** publishes that one port
on the internet as `https://tamago.<tailnet>.ts.net:10000`. Immich itself, and every other app, stays on the
tailnet as before. Password-protected and expiring links keep working: the page asks for the password, and an
expired link shows an error.

Why port 10000: Funnel only offers 443, 8443 and 10000 on the server's `ts.net` name, and 443 and 8443 are
already the apps' (Traefik answers 443 with the `domain` module; without it, `tailscale serve` uses 443 and
8443). Some office and school networks block unusual ports; at home and on phones it works.

1. **Allow Funnel for the server** in the Tailscale admin console → **Access controls**. In the policy file, add
   (or extend) `nodeAttrs` (for a server tagged `tag:obento`, use that tag as the target; tamago itself isn't
   tagged, so name its owner's account or `autogroup:member`):

   ```json
   "nodeAttrs": [
     { "target": ["tag:obento"], "attr": ["funnel"] }
   ]
   ```

   HTTPS Certificates must be on (the DNS page), as for the apps.
2. **Turn it on**: add `share` to `MODULES` in `~/obento/.env`, then `obento update && obento up`. `install.sh`
   prints the page's address and starts Funnel on port 10000 (`sudo tailscale funnel status` shows
   `https://tamago.<tailnet>.ts.net:10000 (Funnel on)` pointing at `http://127.0.0.1:3013`, and nothing else).
3. **Tell Immich to make links with that address**: Immich → **Administration → Settings → Server → External
   Domain** → `https://tamago.<tailnet>.ts.net:10000` → **Save**. Links made before still carry the old address;
   copy them again from **Sharing** if they were sent already. (With the `domain` module this replaces
   `https://photos.home.example.com` there; Immich only uses it for share links.)
4. **Check from outside the tailnet** (phone on mobile data with Tailscale off): open a shared link; it shows the
   photos. `https://tamago.<tailnet>.ts.net:10000/` and any made-up address give an error, and
   `https://tamago.<tailnet>.ts.net` (Immich) doesn't answer at all.

What's public, exactly: whatever someone shared with a link in Immich, while the link is valid, to anyone who
has the link (links are long random keys, but can be forwarded). The server's `ts.net` name becomes visible on
the internet (it was already in public certificate logs). Downloads are off on the page by default; Immich's
"Allow download" on a link doesn't change that. To allow them, change `CONFIG` in `modules/share/compose.yml`
(`"allowDownload": 1`, [IPP's options](https://docs.ipp.nz/config/)).

**Your own tunnel instead of Funnel** (for example **Cloudflare Tunnel** with your own name such as
`share.example.com`): set `SHARE_TUNNEL=none` and `SHARE_PUBLIC_URL=https://share.example.com` in `.env`, point
the tunnel at `http://127.0.0.1:3013` only, and use that address as Immich's External Domain. In Cloudflare,
add a cache rule that bypasses the cache for `/share/video/*`, or videos may not play. Note that Cloudflare
then decrypts the traffic, so it can see the shared photos; Funnel passes them through encrypted.

**Off**: remove `share` from `MODULES`, then `obento update && obento up`. `install.sh` turns off the Funnel on
port 10000 (only if it points at the share page) and `obento up` removes the app. Set Immich's External Domain
back; links already sent stop working.

## Support access (optional)

For a server someone else looks after (an installer, a relative): a separate account for them that can't sign
in until the family lets it, for as long as the family chooses, with every session recorded where the family
can see it. The owner's own account and access aren't changed.

**On the server** (`support` module):

```bash
sudo obento support on [hours]   # let the support account sign in, for 4 hours (SUPPORT_HOURS) or as many as given (up to 168)
sudo obento support off          # lock it again now; ends its open sessions
sudo obento support status       # on or off, until when, what's running
sudo obento support log          # when it was on and off, each session, and every recorded session
sudo obento support log <TSID>   # replay one recorded session, as it looked on screen
```

Turning it on or off, and the first session in each half hour, also send an alert to the family's phones.
When the time runs out, a timer (`obento-support-expire.timer`, every minute) locks the account and ends its
sessions.

To set it up: add `support` to `MODULES` (optionally `OPERATOR_USER`, `OPERATOR_SSH_KEYS`, `SUPPORT_HOURS` in
`.env`), then `obento update`. `install.sh` creates the account (`obento-support`, home `/var/lib/obento-support`,
no password) locked. It refuses to manage an account it didn't create, so it can't lock out the owner by
mistake.

How it works:

- **Off**: the account has no sudo rule, its login shell is `nologin` and it has expired, so neither SSH with a
  key nor Tailscale SSH can start a session or a command.
- **On**: `/etc/sudoers.d/obento-support` gives it sudo, and its login shell is `support-shell.sh`, which runs
  every session (interactive, a single command, `scp`) through `sudo`. sudo's own I/O logging records
  everything typed and shown, in that session and in every `sudo` inside it, to `/var/log/obento-support`
  (root only; `sudoreplay` plays it back). Session start and end, and on/off, go to the journal
  (`journalctl -t obento-support`).
- **Keys**: over Tailscale SSH, who may sign in as the account is decided by the tailnet policy (below).
  `OPERATOR_SSH_KEYS` adds keys for plain SSH from the home network, in a root-owned file the account can't
  change.

**The tailnet policy.** The family's tailnet decides who can even reach the server. A starting point is
[`modules/support/tailscale-policy.json`](../modules/support/tailscale-policy.json) (Tailscale's policy file is
HuJSON, so comments are allowed when you paste it; the file itself is plain JSON). Replace the email addresses
and `family-admin` (the owner's account name on the server). It:

- tags the server `tag:obento` (owned by the family's admins; join it with `sudo tailscale up --ssh
  --advertise-tags=tag:obento`). Tagging changes who the server belongs to in Tailscale, and the default rule
  ("everyone may SSH into their own devices") then no longer covers it, which is why the policy has its own
  rules for the family. On a server the owner already reaches with their own account (like tamago), put the
  family rules in the policy before tagging it, or the owner's own Tailscale SSH stops working.
- gives the family (`group:family`) every port on the server, and their own devices to each other.
- gives the support people (`group:obento-support`) **only port 22** on the server, not the apps, and only as
  the `obento-support` account, with `"action": "check"`: Tailscale makes them sign in again in the browser
  at least every hour (`checkPeriod`).

What the family toggles, and where:

| To | Do | Enforced by |
|---|---|---|
| Let support in for a while | `sudo obento support on 4` | The server: the account is locked otherwise |
| End it now | `sudo obento support off` | The server |
| See what was done | `sudo obento support log` | The server's recording (see the limits below) |
| Stop a support company for good | Admin console → **Access controls**: remove them from `group:obento-support` (or **Users** → remove) | Tailscale |

Give support people the **Member** role in the tailnet, not Admin: an admin can edit the policy file and so
change these rules.

**What is and isn't enforced**, honestly:

- Enforced: the account can't sign in while support is off, by any route (Tailscale SSH or plain SSH). It's
  locked again when the time runs out, even across a reboot. Support people can't reach the apps' ports over
  the tailnet with the policy above. The owner's account, SSH settings and firewall aren't changed.
- Recorded on the server, so not tamper-proof: while support is on, the account has root (it needs it to
  work), and root can in principle delete or edit local logs, extend its own time (the alert then says the
  support account did it), or leave something running. What it can't take back are the alerts already on the
  family's phones: on, off, and "Support is working on the server" at the start of each session. The
  recording also captures anything typed in a session, passwords included, so it's root only.
- Recordings off the server: Tailscale can record Tailscale SSH sessions to a separate recorder machine that
  support can't reach (`"recorder"` and `"enforceRecorder": true` on the support rule). As of December 2026
  Tailscale no longer offers this (`tsrecorder`) to new tailnets, and ends it for existing ones in August
  2027; its replacement, Tailscale PAM, is a paid enterprise product. Until there's a practical option, the
  server's own recording plus the phone alerts are what backs "every session is logged".

## Calendars (optional, with the mail archive)

Module `calendar`: a calendar server at home that the family's phones and Macs sync with, each person's Google
calendars kept in step with it both ways, a Family calendar everyone shares, the **Calendar** page in the mail app,
and answering invitations from email. Turn it on by adding `calendar` to `MODULES` (it needs `mail`), then
`obento update && obento up`.

**What each person gets**, signed in with their mail app name and password everywhere:

- **Calendar**, their own, and **Family**, one calendar shared by everyone (each person sees it in their own list;
  anyone can add or change events in it).
- **Copies of their Google calendars**, one per calendar in each Gmail account in `mail-accounts`, named and
  coloured as in Google. A change on either side reaches the other within about five minutes; when both changed
  the same event, Google's version wins. Calendars someone shared read-only (holidays, a colleague's) stay
  read-only here: a change made to the copy is put back. A calendar deleted in Google keeps its copy here.
- **Phones and Macs**: the calendar server is `calendar.<APPS_DOMAIN>` (CalDAV; IOS-SETUP.md and MAC-SETUP.md
  say how to add it). It holds everything above, so Google's own calendar account can come off the device.
- **The mail app**: **Calendar** in the sidebar (`g` then `k`): the next four weeks, and making, changing and
  deleting events. A repeating event's times are changed on a phone or in Google Calendar (the page changes the
  rest of it, or deletes the whole series).
- **Invitations**: an invitation in email (in the inbox or the archive) shows the event with **Yes / Maybe / No**.
  The answer goes to the organiser from the person's own address, as their calendar app would send it, and the
  event goes on their calendar with the answer (the copy already there, for instance from the Google sync,
  else their own Calendar; a No adds nothing).

**How it works**: Radicale (the `radicale` app, port 5232, built on the server from Alpine's packages by
`obento up`) keeps the calendars as plain files in `collections/` under `CALENDAR_DATA` (default `$SSD_DATA/calendar`),
which the nightly backup includes. People's passwords are checked by Dovecot, like the mail app's
(`modules/calendar/obento_dovecot_auth.py`: Radicale's own Dovecot support can't talk to Dovecot 2.4). The
Family calendar is `family/calendar`, linked into each person's list by `install.sh`, which also makes each
person's Calendar.

**The Google sync** (`obento-calsync.timer`, every 5 minutes; `modules/calendar/calendar-sync.sh`) runs
vdirsyncer in the calendar image with each Gmail account's app password from `mail-accounts` (the same one the
mail archive uses) and signs in to Radicale as `<person>*calsync`, a login made by `install.sh` that Dovecot
allows for the calendar server only, never for mail. It talks to Google's **old** calendar address
(`https://www.google.com/calendar/dav/<address>/user/`): Google's current one only takes Google sign-ins
(OAuth), and the old one still takes app passwords (checked 2026-12-18). Google calls it deprecated, so it may
stop one day; the sync then alerts (below), and the way on would be setting up Google sign-in (a Google Cloud
project) instead. Accounts on other servers have no calendar sync. `CALENDAR_GOOGLE=off` in `.env` leaves
Google alone (the home calendars keep working).

The old address lists only each account's own main calendar. A calendar someone else shares with the account
(another person's Google calendar, a family or school calendar) is added by its **Calendar ID**, found in Google
Calendar under the calendar's settings, "Integrate calendar": `CALENDAR_GOOGLE_SHARED="<person>/<folder>=<id>,<id>"`
in `.env` (several accounts separated by spaces), then `obento update`. It's synced from the next run, read-only
when it's shared read-only. An ID Google doesn't know for that account makes the sync fail with "check its
Calendar ID".

- See which calendars it syncs, without syncing: `sudo /opt/obento/modules/calendar/calendar-sync.sh --list`
- Run it now: `sudo systemctl start obento-calsync`; what it did: `journalctl -u obento-calsync`
- The calendar server's log: `obento logs radicale`
- When a sync fails with "Unknown error" or "cannot rollback", see the whole error: `sudo
  /opt/obento/modules/calendar/calendar-sync.sh --debug` (a real sync, printing only the errors' tracebacks; no
  passwords or events). A "Bad PUT request" in the calendar server's log names the event file it refused.

**When an alert says calendars aren't syncing** (one a day per account, after a day without a good sync): the
message says why. "Google refused the app password" means a new app password for that account (then
`mail-accounts` and `obento update`, as for the mail archive), or Google has closed the old calendar address if
mail with the same password still works.

## Notes (optional)

The `notes` module runs **nori**, the owner's own notes app, at `notes.<APPS_DOMAIN>`. Notes are written as
blocks that link to pages and to each other, with backlinks, undo, and search that understands meaning
("car maintenance" finds "the minivan needs an oil change"), and voice notes: the microphone in its bar
records you, and the transcript appears under the recording. Search by meaning and transcripts use models on
the server (Ollama with nomic-embed-text, and whisper.cpp), so notes and recordings never leave it. Photos,
scans and PDFs can be attached too, and their text is found by search (see "Attached files" below). Everyone
who opens notes signs in with one password.

nori isn't a downloaded image: it's built on the server from a clone of its repository, which is private,
so the server pulls it with its own read-only deploy key (like obento's).

1. Clone nori as yourself (once):

   ```sh
   ssh-keygen -t ed25519 -N "" -C "$(hostname) read-only deploy key for nori" -f ~/.ssh/github_nori
   cat >> ~/.ssh/config <<'SSH'

   # Read-only deploy key for brandonkrull/nori (pull only)
   Host github-nori
     HostName github.com
     User git
     IdentityFile ~/.ssh/github_nori
     IdentitiesOnly yes
   SSH
   ```

   Add `~/.ssh/github_nori.pub` to the nori repository as a read-only deploy key, then:

   ```sh
   git clone git@github-nori:brandonkrull/nori.git ~/nori
   ```

2. In `~/obento/.env`, add `notes` to `MODULES`, set `NOTES_SOURCE` to the clone (`/home/<you>/nori`) and
   `NOTES_DATA=/tank/notes` (once the pool exists), then:

   ```sh
   obento update && obento up
   ```

   The first `obento up` builds nori (several minutes), and `notes-whisper` downloads its speech model
   (about 600 MB) on its first start. Until step 3, `obento check` shows `nori` restarting: it won't start
   without a password.

3. Download the search model and choose the password:

   ```sh
   sudo obento setup notes
   ```

4. Open `https://notes.<APPS_DOMAIN>` and sign in. On the portal, the Notes tile goes green.

**Updating nori**: `obento update && obento up`. With notes on, `obento update` pulls the nori clone too,
and `obento up` rebuilds it; database changes apply on start.
**New password** (a lost device): `sudo obento setup notes --password` signs every device out.
**Agents** use access tokens instead of the password: `docker exec nori nori token create <name>`.
**Voice notes from an iPhone** without opening notes: a Shortcut ("Record Audio", then "Get Contents of URL"
posting the recording to `https://notes.<APPS_DOMAIN>/api/recordings` with an access token) files them on
today's page; start it from the Action button or Back Tap. Steps in nori's `docs/DEPLOY.md` ("From an iPhone").
The phone needs Tailscale on. `docker exec nori nori voice list` shows recent voice notes and their transcripts.
**Attached files**: paste, drop or "attach a file" in notes. PDF pages that hold text are read on the server.
Photos and scanned pages need a vision model, which wants a GPU, so it runs on another machine at home: a
model server ("Model server" below; `MODEL_SERVER` in `~/obento/.env`), or any Ollama 0.40 or newer with
`ollama pull llamaindex/ocria-1` (`NOTES_OCR_URL=http://<its tailscale ip>:11434`); then `obento up`. Those files are sent to that machine to be read, and
nowhere else. When it's off, files wait and are read once it's back. `docker exec nori nori attach list`
shows recent files and how reading went.
**Backups**: `backup.sh` makes a consistent copy of nori's database first (`/tank/notes/backups`) and sends
that off-site; the live file isn't copied. Voice notes' audio (`/tank/notes/recordings`) and attached files
(`/tank/notes/attachments`) go off-site as they are.

What's where: the database, voice notes' audio and attached files in `NOTES_DATA` (owned by UID 10001, the app's user), the
models in `/srv/notes-ollama` and `/srv/notes-whisper` (re-downloadable), the address in `/opt/obento/generated/notes.env`. Turning the
module off removes the apps and the address; the database stays.

## Model server (optional)

A **model server** is another machine at home with an Nvidia GPU (a DGX Spark, a gaming PC) that runs models for
the home server: reading attached photos and scans, search by meaning and transcribing voice notes for notes,
and a large model for pi. The home server does the same jobs more slowly on its own models (all but reading
photos), and goes back to them whenever the model server is off, so nothing the family uses depends on it.

It's a lighter install than the home server: obento runs there from a clone, as you, with Docker Compose. No
`install.sh`, root, system services, alerts or addresses; the machine can keep being used for other things. It
keeps itself up to date (see "Updating" below) and tells the home server how that went. It
needs Docker with the NVIDIA Container Toolkit (`docker info` lists the `nvidia` runtime) and Tailscale.

1. On the model server, clone obento and make its settings from `models.env.example`:

   ```sh
   git clone https://github.com/brandonkrull/obento.git ~/obento
   cp ~/obento/models.env.example ~/obento/.env
   ln -s ~/obento/scripts/obento ~/.local/bin/obento   # or anywhere on your PATH
   ```

   In `~/obento/.env`, choose the modules (`MODULES=ollama,speech,llm`), set `SPEECH_CUDA_ARCH` for the GPU and,
   for `llm`, `LLM_MODELS_DIR` and `LLM_ARGS`. `obento modules` lists them. Add `voice` for text-to-speech (see
   "Reading aloud" below).

   **Taking over apps that already run there** (an Ollama, a llama.cpp server): obento uses the same ports, so
   stop those first, without deleting their data: `docker compose -f <their file> rm -sf <service>`. Set
   `OLLAMA_VOLUME` to the old Ollama's volume (`docker volume ls`) to keep its models, and point `LLM_MODELS_DIR`,
   `LLM_ARGS` and `OBENTO_IMAGE_LLM` at what the old server used. Anything that found Ollama by its compose
   name (Open WebUI's `http://ollama:11434`) now reaches it on the machine's address instead:
   `http://host.docker.internal:11434`, with `extra_hosts: ["host.docker.internal:host-gateway"]`.

2. Start it, download the models, and check:

   ```sh
   obento up              # the first time builds speech-to-text for the GPU (10-20 minutes)
   obento setup ollama    # the reading and search models (about 6 GB)
   obento check           # each app answers, and how the last update went
   ```

   The first `obento up` also sets up the nightly update (a timer of yours, `systemctl --user list-timers`). It
   runs while you're logged out only with lingering on: `loginctl show-user $USER -p Linger` says `yes`, or
   `sudo loginctl enable-linger $USER` once.

3. On the home server, in `~/obento/.env`: `MODEL_SERVER=<the model server's Tailscale IP>` (and
   `PI_URL=http://<that IP>:11440/v1` for pi), remove `NOTES_OCR_URL` if it's set, then
   `obento update && obento up`. `sudo obento check` shows "Model server" as ok, or as a warning while it's off.
   Notes then also has a small model there (`gemma4:e4b`) read settled notes and suggest tags, to-dos and due
   dates, which you accept or reject in notes like the gardener's other suggestions.

**Reading aloud** (module `voice`): text-to-speech in English and Japanese, for apps at home that speak. Add
`voice` to `MODULES` on the model server, then `obento update && obento up`: the first time builds it (about 10
minutes) and downloads the model and two voices (about 350 MB); `obento check` shows it once it answers. It
speaks on the GPU, and on the CPU, more slowly, if the GPU can't be used: `curl -s http://127.0.0.1:11460/` there
shows which (`"device": "cuda"` or `"cpu"`), and `obento logs voice` says why. To hear it, from any machine on the
tailnet:

```sh
curl -s http://<the model server's Tailscale IP>:11460/v1/audio/speech -H 'Content-Type: application/json' \
  -d '{"input": "Hello from the model server.", "voice": "af_heart"}' -o hello.mp3
```

`"voice": "jf_alpha"` speaks Japanese; a voice's first letter is its language. `response_format` is `mp3` (the
default), `wav`, `aac`, `opus` or `flac`, and `speed` is 0.5 to 2. `VOICE_DEFAULT` and `VOICE_PRELOAD` in `.env`
choose the voice used when none is named and the voices kept ready. Text is turned into audio in memory;
neither is kept or logged.

**Updating**: the model server updates itself every night between 4 and 5 a.m.: it pulls this clone and, when
something changed, runs `obento up`, which rebuilds what changed. A clone with changes of its own isn't updated;
the update says so instead. `obento update && obento up` does the same by hand, and `obento upgrade` downloads
newer images (Ollama, llama.cpp). `UPDATES=manual` in its `.env`, then `obento up`, turns the nightly update off.
Each update and `obento up` write the version running and how the last update went to a small status page on
port 11400 (the version, the modules on and off; nothing the models read or wrote). The home server's
`obento check` reads it as "Model updates" and warns when an update failed, none has run for two days, or a new
version waits to start, and shows both machines' versions. With a heartbeat set up, those results reach whoever
looks after the server too, the same way as the other checks.
**What leaves the home server**: attached photos and scans, the text of notes (to be indexed), voice notes'
audio and text to be read aloud go to the model server to be processed, and nothing is kept there except the
models. Its apps have no
password, so keep it on your tailnet or home network, never the internet.
**Turning it off**: remove `MODEL_SERVER` on the home server and `obento up`; on the model server, `obento down`.

## Chat (optional, with a model server)

The `chat` module runs **Open WebUI** at `chat.<APPS_DOMAIN>`: a chat page for the models on the model server
("Model server" above), with its large model and Ollama's models to pick from, talking to it (speech-to-text on
the model server), and documents dropped into a chat searched with the same model as notes. It also adds a
**Models** area to the portal: each model (reading photos and scans, search by meaning, tags and to-dos,
voice notes, the large model), what it does for the family and whether it answers.

1. In `~/obento/.env` (with `MODEL_SERVER` set): add `chat` to `MODULES`, and `LARGE_MODEL_NAME` (the name
   the portal shows for the large model), then `obento update && obento up`.
2. Open `https://chat.<APPS_DOMAIN>` and create the first account: it's the admin. Family members sign up
   there too and wait until the admin approves them (Admin Panel, Users).
   Then `sudo obento setup chat --models`, so a small model does the work around each chat (its title, tags,
   follow-up questions, the search queries it writes, autocomplete, image prompts) instead of the model being
   chatted with, which would keep the large model busy with one-line jobs. It picks from the models the model
   server has: the one notes already keeps loaded (`NOTES_TAG_MODEL`, `gemma4:e4b`) when it's there, otherwise
   the smallest capable one; `--models <name>` chooses another. A new server starts with that setting already;
   run it after changing the model server's models. It shows in Chat under Admin Panel, Settings, System Model.
3. With notes on, connect Chat to them: `sudo obento setup chat` makes nori's token for Chat and shows what
   to paste into Open WebUI once (External Tools, then the nori tool on a model). Chat can then search,
   read and write notes, and links the notes it mentions. Its changes show in notes as `token:chat` and can
   be undone there; everyone approved in Chat can use them, so approve only people who may see the notes.
   `--new-token` replaces a lost token.
4. With the mail archive on ("Mail archive" above), Chat can search, read and write someone's mail too, one
   person at a time: `sudo obento setup chat --mail alex` makes a token for alex alone and shows what to paste
   into Open WebUI (a connection named "Alex's mail" and a private model with it, shared with alex only).
   Chat reads the archive through a login that can only look and read: it can't change, flag or delete
   anything, or even mark a message read. Answers link to the message in the mail app. It reads attachments
   too: documents and PDFs by their own text, and scanned pages and photos with the notes' vision model
   (`NOTES_OCR_URL`, else the model server's; the first five pages, a few minutes the first time, so Chat may
   say it's still reading and ask again). What it read is kept in `$SSD_DATA/mail/search-cache` for 60 days so
   each file is read once; that folder holds the text of attachments Chat was asked about. To write, it prepares
   the whole email, shows it, and sends it only after alex says yes, from alex's own accounts ("Writing mail"
   above); it can't tell alex's yes from its own mistake, so read before saying yes. `--read-only` makes a
   token that can't write. Anyone who can use that connection or model can read alex's mail and send as alex,
   so check from another account that it isn't offered there. Running it again replaces the token; `sudo
   obento setup chat --mail-revoke alex` cuts Chat off. The searches go to the model server like any chat;
   the archive itself isn't copied anywhere.

The model addresses are set on Open WebUI's first start; after that, change them in its Admin Panel
(Settings, Connections). Chats, accounts and uploads are in `CHAT_DATA` (default `/srv/chat`); `backup.sh`
copies its database consistently and sends the folder off-site. While the model server is off, Chat has no
models: the page opens but can't answer.

## Kids' page (optional)

The `kids` module gives the children their own page at `kids.<APPS_DOMAIN>`, apart from the adults' portal, with
big buttons to what's for them. Each thing lives at a path under that address rather than an address of its own.
The first is **Pip's shell** at `kids.<APPS_DOMAIN>/pip/`: a tiny shell and typing tutor with Pip the cat, where
children learn `ls`, `cd` and `cat` through quests, play typing games and look after Pip. It's the same program a
Raspberry Pi can run as a child's login shell (`modules/kids/kids-typing`, its README), in a browser tab here, so
any computer at home can open it. The second is **Gametime** at `kids.<APPS_DOMAIN>/gametime/`: the owner's
learning game (math, reading comprehension, Japanese), with a dashboard for grown-ups at `/gametime/admin` and its
own database. Gametime lives in its own private repository: `obento update` fetches its `main` branch with a
read-only deploy key the server makes, so there's nothing to clone by hand.

1. In `~/obento/.env`: add `kids` to `MODULES`, then `obento update && obento up`. The first build takes a few
   minutes (it compiles Pip's shell). The kids' page and Pip work from here; Gametime needs steps 2 to 4.
2. The first `obento update` can't fetch Gametime yet: it prints this server's read-only deploy key
   (`ssh-ed25519 ...`, also in `/var/lib/obento/gametime-deploy-key.pub`). On GitHub, in gametime's Settings, Deploy
   keys, add it with "Allow write access" off (or `gh repo deploy-key add <file> -R <owner>/gametime` from your
   computer). The repository's address is in `modules/kids/install.sh`.
3. `obento update && obento up` again: it fetches Gametime and builds it (a few minutes).
4. `sudo obento setup kids`: choose Gametime's parent login, then it loads the lessons (the packs in Gametime's
   `packs/`) and the children. Safe to re-run; `--password` chooses a new login.
5. Open `https://kids.<APPS_DOMAIN>` and press Enter (or click) on Pip; each child picks or types their name.
   For Gametime, sign in once on each computer with the parent login, then each child picks themselves.

The page works without a mouse: the first button is chosen, the arrow keys move, Enter opens. Each open Pip starts
its own Pip's shell. It can't run other programs and only reads and writes its own playground folder, so there's
no password: like the other apps, only the home network and the tailnet reach it. Children share one playground
(the garden, the treehouse and what they make there); quests, stars and best scores are kept for each player.
`exit` (or Ctrl+D) goes back to the kids' page. Everything is in `KIDS_DATA` (default `/srv/kids`), backed up
nightly. Two children playing at the same moment can each lose a few seconds of progress, because the last one to
save wins; one at a time is fine.

The browser keeps a few keys for itself: Ctrl+W closes the tab and Ctrl+T opens one, so a child can close Pip by
accident. Reopening the address picks up where they left off. To change the program, edit
`modules/kids/kids-typing` (its AGENTS.md has the rules), check it with `cargo test` there, and deploy as usual.
To add a button, add it to `modules/kids/page/index.html`, and the app's address to `HOSTS` in
`modules/kids/module.conf` with its own path.

To update Gametime, push to its `main` branch, then `obento update && obento up` on the server, and
`sudo obento setup kids` when packs changed (it imports new pack versions and skips the rest). Only committed
`main` reaches the server. The copy it builds from is `/var/lib/obento/gametime`, replaced on every update: never
edit it. If GitHub can't be reached, `obento update` warns and the copy fetched before keeps running. The
children's names and which packs they get are in Gametime's `src/lib/profiles.ts`. Gametime's data is in
`GAMETIME_DATA` (default `/srv/gametime`): the database, the pack pictures and sounds, the children's recordings,
and the database's password and sign-in key (`secrets/`, made once by `obento update`). `backup.sh` dumps the
database nightly and sends the dumps and files off-site.

## Proton Mail (optional, with the mail archive)

For a family whose email moved to Proton Mail: the archive keeps copying it from Proton, the way it copies
Gmail. Proton's mail is encrypted, so ordinary mail apps can't read it; **Proton Mail Bridge** (Proton's own
program, which needs a paid Proton plan) signs in to Proton on the server and offers the mailbox over IMAP to
the sync only: it has no address and no open port. It runs as the app `proton-bridge`, built on the server by
`obento up` from Proton's own Linux package (checked against the checksum Proton publishes; see
`modules/proton/Dockerfile`).

1. **Switch it on**: add `proton` to `MODULES` (it needs `mail`), then `obento update && obento up`. The first
   `obento up` builds Bridge, which takes a few minutes.
2. **Sign in, once, with the account's owner at the keyboard**: `sudo obento setup proton`. It pauses Bridge and
   opens Bridge's own command line: `login`, then their Proton address, password and two-factor code (and the
   mailbox password, for accounts with a second one). Then `info` shows the IMAP **Username** and **Password**
   for this account: note the password (it's Bridge's own, not the Proton password), then `exit`. Bridge then
   downloads and decrypts the mailbox into its own copy (`/srv/proton-bridge`), which takes a while for a large
   one; the archive sees the mail as Bridge gets it.
3. **Add the account**: `sudo obento mail add alex alex@proton.me --imap proton-bridge`, with Bridge's password.
   It goes into the folder `Proton`, with Proton's folders under it (`Proton/INBOX`, `Proton/Sent`,
   `Proton/Archive`, `Proton/Folders/...`). Proton's labels, Starred and All Mail only repeat messages that are
   already in a folder, so they're left out, like trash, spam and drafts.

Mail moved into Proton with Proton's import (Easy Switch) shows up in the `Proton` folder too, next to its
copy in `Gmail`: nothing is lost, and search finds both. Bridge needs updating every few months, as Proton
stops accepting very old versions: the Dockerfile's first lines say how. If Proton signs Bridge out (a changed
Proton password, for example), the sync alerts after a day; run `sudo obento setup proton` again, `login`, and
check `info`: if Bridge's password for the account changed, put the new one in `~/obento/mail-accounts` and
`obento update`. `/srv/proton-bridge` holds Bridge's sign-in and is deliberately not in the off-site backup:
after a rebuild, sign in again the same way (the archive itself is in the backup).

## Routine (automatic)

The jobs that keep the hard drives busy for long (scrub, SMART self-tests, backup, the mail archive's weekly
check) run in the daytime, so the drives are quiet at night if the server sits near where people sleep. The
apps' own night jobs are set in each app: see "Quiet nights" below.

| What | When | Alert |
|---|---|---|
| SMART short / long self-tests | daily 1 pm / 1st Saturday 10 am | on any change |
| ZFS events (errors, degraded) | instantly | urgent |
| Scrub | 1st Sunday monthly, 10 am | result either way |
| Capacity ≥ 80% / pool not ONLINE | hourly check | high / urgent |
| Drive health + latency report | Mondays 8 am | weekly |
| Snapshots (sanoid) | hourly, kept 24h/30d/12m | — |
| Mail archive sync (module mail) | every 5 minutes (the weekly full check starts 9 am–10 pm) | when an account hasn't synced for a day |
| B2 backup | daily 1:30 pm | OK / FAILED |
| B2 read-back check (5%) | monthly, the 15th at 2 pm | result |
| Restore test: a sample of photos, the photo database, passwords, files and mail from B2 | quarterly, the 20th of Jan/Apr/Jul/Oct at 10:30 am | report either way (email too) |
| Health check (`obento check`) and heartbeat | every 15 minutes | once when the backup is older than 2 days; when it restarts a failed network connection; heartbeat to `HEARTBEAT_URL` |
| UPS on battery / low battery | instantly | auto-shutdown on low battery |
| Support access runs out (module support) | checked every minute | "Support access off" |
| Updates: Ubuntu, Docker, Tailscale, Node.js (not the kernel) | nightly, ~6 am | — (log: `/var/log/unattended-upgrades/`) |
| Docker cleanup (old image layers, build cache) + reboot check | Sundays 4:30 am | "Reboot needed" when an update asks for one |

### Quiet nights

Some apps schedule heavy work at night by default; move it to the daytime in each app's settings:

- **Immich**: Administration → Settings → **Nightly Tasks** → start time (for example 12:00), and **Backup
  Settings** → the database backup schedule (for example `0 13 * * *`). A big import makes Immich convert videos
  for hours; to stop that until the day, set Video Transcoding → Transcode policy to "Don't transcode any videos"
  and set it back later (pausing the queues doesn't always stop it).
- **Jellyfin**: Dashboard → Scheduled Tasks: move "Scan Media Library", "Generate Trickplay Images" and
  "Extract Chapter Images" to a daytime hour.
- **SABnzbd** (module downloads): Config → Scheduling: "Pause" at 22:00 and "Resume" at 08:00.

## Health check and heartbeat

`obento check` answers "is everything all right?" in one go, with one line per check: the apps run and answer
on their ports, AdGuard answers DNS, the pool is ONLINE, the monthly scrub and the daily drive self-tests are
recent, there's disk space, the last off-site backup is recent, no setting still holds an example value from
`.env.example` (those are public: it names the settings, never their values), alerts are set up, the UPS reads (module `ups`),
your own web addresses lead here with a valid certificate (module `domain`), and the server is on its usual LAN
address (`LAN_IP`), which AdGuard's rewrites point at, asking for it by MAC (`dhcp-identifier: mac`). It changes
nothing and exits with status 1 when a check fails, so it works as the acceptance test after an install too.

```bash
obento check                          # what your user can see; the rest is listed as skipped
sudo obento check                     # every check
sudo obento check --send-test-alert   # also send one test alert (it reaches everyone's phones)
```

Every 15 minutes `obento-heartbeat.timer` runs the same checks as root. When the last good backup is more than
2 days old (`BACKUP_MAX_AGE_DAYS`) and none is running, it alerts once (high, so by email too with
`NTFY_EMAIL`), and again only after a newer backup has succeeded and fallen behind too. A server without the
off-site backup set up gets no such alert.

The timer also restarts the wired connection when systemd-networkd has given up on it (`networkctl` shows it as
`failed`), and alerts (high) when it does. A link in that state keeps its address only until the DHCP lease
runs out, then the server drops off the network and every device in the house loses DNS. It happened once,
after the server ran out of memory (2026-12-18); if it happens again, look for what used the memory
(`journalctl -k | grep -i oom`).

**Heartbeat (optional, for whoever looks after the server).** A server that is off, offline or frozen sends no
alerts at all. With a ping URL in `HEARTBEAT_URL`, the timer pings it every 15 minutes when no check failed,
and pings `<HEARTBEAT_URL>/fail` when one did; the service alerts you when the pings stop or fail, and shows all
your servers on one status page. Each ping carries every check's one-line result as JSON (`sudo obento check
--json` shows exactly what), and the hardware it runs on (board, CPU, memory, drives with their serial numbers,
UPS, OS) for the operator's records: how the server is, never what's on it, so no file, account or person names.
Without `HEARTBEAT_URL` nothing is sent anywhere. The obento fleet receiver accepts the same pings, so a
server moves from healthchecks.io to it by changing only this URL.

1. At [healthchecks.io](https://healthchecks.io) (free for up to 20 servers; or run your own Healthchecks, it's
   open source), add a check per server: name it after the server, period **15 minutes**, grace **30 minutes**,
   and connect it to your own email or phone (not the family's).
2. Copy its ping URL (`https://hc-ping.com/<uuid>`) into `~/obento/.env` as `HEARTBEAT_URL=`, then
   `sudo ./install.sh`. Treat the URL like a password: whoever has it can ping it.
3. `sudo obento check` shows "Heartbeat ... last ping N minutes ago" after the next quarter hour, and the check
   turns green on the status page.

## Quarterly restore test

A backup only counts if it can be restored. Four times a year (`obento-restore-test.timer`, the 20th of January,
April, July and October at 10:30) `scripts/restore-test.sh` restores a random sample from the newest off-site
backup: 20 photos (`RESTORE_TEST_FILES`), the newest photo database dump, and a few passwords, files and emails
when they're backed up. It compares each with the server's copy (files changed since the backup are skipped)
and sends a short report: "Restore test passed" (low, and by email with `NTFY_EMAIL`) or "Restore test FAILED"
(high) with what didn't match. The restored copies go to a private folder under `/var/tmp` and are deleted
afterwards; videos over 500 MB are left out so a test takes minutes.

`backup.sh --init` turns the timer on. On a server whose backup was set up before the restore test existed:

```bash
sudo systemctl enable --now obento-restore-test.timer
sudo /opt/obento/scripts/restore-test.sh      # run one now; journalctl -u obento-restore-test for the details
```

To look at a few restored photos yourself (not the whole library: it would fill the SSD):

```bash
sudo bash -c 'source /opt/obento/scripts/lib.sh; load_env; export RESTIC_REPOSITORY RESTIC_PASSWORD AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY
restic ls --recursive latest /tank/photos/library | grep -i "\.jpg$" | shuf -n 5 | while read -r f; do
  restic restore latest --target /tmp/restore-test --include "$f" --verify >/dev/null; done'
# open them from /tmp/restore-test, then rm -rf /tmp/restore-test
```

## Replacing a drive (the article's failure mode — follow in order)

1. `zpool status -v tank` and `sudo smartctl -a` on **every** drive; check Scrutiny history.
2. If more than one drive shows errors: **stop.** Make sure last night's B2 backup succeeded (or run one) before touching anything.
3. Replace the **weakest** drive first. Burn in the new drive (step 4) unless the pool is degraded and urgent.
4. `sudo zpool replace tank <old-by-id> /dev/disk/by-id/<new>` and watch `zpool status` until the resilver finishes.
5. Scrub afterwards: `sudo /opt/obento/scripts/scrub.sh`.

Container logs are capped at 3 × 10 MB per app (`/etc/docker/daemon.json`). Docker upgrades don't stop the
apps (live-restore). Nothing reboots on its own: when you get "Reboot needed", run `sudo reboot` at a quiet
time. To see what ran: `journalctl -u obento-maintenance` and `sudo unattended-upgrade --dry-run -d`.

## Moving the server from Wi-Fi to Ethernet

For a server set up on Wi-Fi before the cable was run. The router's address reservation belongs to the Wi-Fi
connection, and the home network's DNS (step 3) and AdGuard's DNS rewrites point at that address. Done in the
wrong order, the server comes back on a new address and every device at home loses DNS. While the server is
off, devices at home can't look up websites either; for a long job, set the router's DNS to **Automatic**
first and back to the server's address afterwards.

1. Shut down, plug in the cable, start the server. It comes back on Wi-Fi at its usual address.
2. Add Ethernet. While both are connected the server prefers Ethernet (networkd gives it the lower route
   metric), and `ip -br addr` shows a second, temporary address on `eno1`:

   ```bash
   sudo tee /etc/netplan/01-ethernet.yaml >/dev/null <<'EOF'
   network:
     version: 2
     ethernets:
       eno1:
         dhcp4: true
         dhcp-identifier: mac    # so the reservation by MAC (next step) applies
   EOF
   sudo chmod 600 /etc/netplan/01-ethernet.yaml
   sudo netplan apply
   cat /sys/class/net/eno1/address              # the Ethernet MAC, to find it in the router
   ```

3. Google Home app, **DHCP IP reservations** (same place as step 3): delete the server's Wi-Fi reservation,
   then reserve the same address for the Ethernet device (match the MAC).
4. Turn off Wi-Fi and restart, so Ethernet asks for its address again:

   ```bash
   sudo mv /etc/netplan/02-wifi.yaml /root/     # kept in /root in case you need Wi-Fi back
   sudo reboot
   ```

5. Check: on the server, `ip -br addr` shows the usual address on `eno1` only. From another computer at home,
   `dig @<server LAN IP> doubleclick.net +short` prints `0.0.0.0`, and `dig +short media.home.example.com`
   prints the LAN IP.

Tailscale, Traefik and the apps don't care which port the server uses; nothing else changes.

## Kernel updates (manual)

```bash
KERNEL_PKGS="linux-image-generic-hwe-24.04 linux-headers-generic-hwe-24.04 linux-generic-hwe-24.04"
sudo apt-mark unhold $KERNEL_PKGS
sudo apt update && sudo apt full-upgrade
sudo apt-mark hold $KERNEL_PKGS
sudo reboot
```

If something breaks (NVMe, ZFS, network): reboot, choose **Advanced options for Ubuntu** in GRUB and boot the
previous kernel. Ubuntu keeps it installed. Don't pick the original 6.8 kernel on an Ethernet-only server: it
can't see the Ethernet port, so the server has no network until you bring Wi-Fi back at its keyboard
(`sudo mv /root/02-wifi.yaml /etc/netplan/ && sudo netplan apply`).

## Updating several servers (canary first)

With more than one server, update one first (the canary: `tamago`), live with it for a few days, then bring
the others to exactly what it runs. Each server is still updated over SSH, one at a time; there's no central
switch.

**What each server runs.** `obento version` prints the obento commit `install.sh` last installed and every
running app's exact image (tag, version and digest). Run it when you hand a server over, and paste the output
into your notes for that household.

**App versions.** The compose files name tags (`latest`, `release`, `4`), so `obento upgrade` gets whatever is
newest that day. To give every server the same tested versions:

1. On the canary, put `OBENTO_PINS=off` in its `.env` (then `obento update`): it always follows the newest
   versions and is what the others are pinned to.
2. Upgrade the canary: `obento update && obento upgrade`. Check it over the next days: every app opens, phones
   back up photos, Immich's version matches its release notes' requirements, the weekly report and backups
   arrive.
3. Freeze what it runs, on your Mac, and commit it:

   ```bash
   ssh -t tamago 'obento version --freeze > /tmp/versions.env'   # asks for the sudo password
   scp tamago:/tmp/versions.env compose/versions.env
   git diff compose/versions.env                                  # only versions moving forward
   git add compose/versions.env && git commit -m "Pin app versions from tamago" && git push
   ```

   Every app running on the canary is pinned by digest (`OBENTO_IMAGE_<APP>`); apps it doesn't run (modules it
   doesn't have) keep their compose tags, and the freeze says which.
4. On each other server, one at a time: `obento update && obento upgrade`, then `obento status` and
   `obento version`. `obento upgrade` downloads exactly the pinned images.

Never move a pin backwards, and never pin a server to versions older than it already runs: Immich and other
apps upgrade their databases on start and can't go back. A server that got ahead (someone ran `obento upgrade`
before pins existed, or on a newer canary) waits until the canary catches up. Immich's server and
machine-learning images must come from the same release, which a freeze from one running server guarantees;
the Immich database image (`OBENTO_IMAGE_DATABASE`) only changes when the compose file's tag does, following
Immich's release notes. To hold one server back on one app, put that app's `OBENTO_IMAGE_<APP>` line in its
own `.env`: `.env` wins over `compose/versions.env`. Without `compose/versions.env` in the repo, nothing is
pinned and every server behaves as before.

**obento itself.** Every server pulls the same branch, so a commit reaches a server when someone runs
`obento update` there. Run it on the canary first, and on the others after a few quiet days.

**Kernels.** Kernels are held everywhere and upgraded by hand ("Kernel updates" above). Upgrade the canary,
use it for a week, then the others one at a time, at a time nobody needs them, each with someone able to
reach it if it doesn't come back. Check after each reboot: `uname -r`, `ip -br addr` (the usual address on
the Ethernet port), `obento status`, `zpool status`.

**Reboots.** Ubuntu's own updates install themselves every night everywhere; "Reboot needed" alerts say when a
server wants a restart. Reboot the canary first, then the others, at quiet times, one at a time.
