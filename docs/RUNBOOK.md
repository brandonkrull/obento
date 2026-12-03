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

SSH from your Mac, then reserve the server's address in your router (Google Home app) so it doesn't change.
Reservations follow the network port, so make it after the switch to Ethernet:

```bash
ip -br addr                                   # on the server: note the address
ssh-copy-id -i ~/.ssh/id_ed25519.pub <you>@<server-ip>   # on the Mac; asks for the server password once
ssh <you>@<server-ip>                         # should log in without the password
```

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
      networking → DHCP IP reservations → +** → pick the server → its current LAN IP → **Save**.
   2. **Same Advanced networking → DNS → Custom** → **Primary server**: the server's LAN IP. Leave
      **Secondary** empty (devices would sometimes use it and skip blocking) → **Save**.
   3. Devices pick it up within minutes (toggle Wi-Fi to hurry one). Check AdGuard's **Query log** while browsing.
   Google Wifi answers its devices' DNS itself and forwards to AdGuard, so the query log may show every request
   as coming from the router; blocking still covers every device. If the server is down,
   devices at home can't look up websites until it's back; to undo, set DNS back to **Automatic**.
5. Optional, away from home (wait until the server is reliably up): Tailscale admin console → **DNS** → add
   nameserver = the server's Tailscale IP, turn on **Override DNS servers** (older consoles: **Override local
   DNS**). If the server is down, tailnet devices can't look up websites while Tailscale is on. Turning the
   override off disables it again; the nameserver entry can stay.

If ads still get through, **Query log** shows which device asked for what (often a device using the router's IPv6 DNS).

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
| Portal: every app on one page, with status lights, free space on the hard drives and the UPS battery | `https://home.example.com` |

The `tamago.<tailnet>.ts.net` addresses stop working once you switch, so plan to update every device the same
day (step 5).

The names come from `HOSTS` in each module's `module.conf` (`HOST_<NAME>` in `.env` renames one); the
portal's tiles from each module's `portal.yaml` ([modules/README.md](../modules/README.md)).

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

```bash
# immich-go (github.com/simulot/immich-go) — check its README for the current syntax
immich-go upload from-google-photos --server=http://localhost:2283 --api-key=$IMMICH_API_KEY /path/to/takeout-*.zip
# extract the Takeout zips to a folder, then compare independently:
python3 -I /opt/obento/scripts/verify-takeout.py /path/to/extracted/Takeout --env /etc/obento/.env
```

`missing.txt` must be empty (or every line explained) before moving on.

## 8. Import Google Drive into OpenCloud

Do this after step 6, so files land on the pool instead of the SSD (and don't have to be moved again). Steps
1–3 below only need the SSD, so they can be done before the drives arrive, and step 2 tells you how big your
Drive is.

How it works: `rclone` on the server copies Drive to a folder on the pool (Google Docs, Sheets and Slides become
.docx, .xlsx and .pptx), checks the copy, then uploads that folder into your OpenCloud account. Files can't be
copied into OpenCloud's data folder directly: OpenCloud only knows about files uploaded through it.

1. **Google sign-in for rclone.** rclone's built-in Google key is shared by every rclone user and gets throttled.
   Make your own (once, ~10 minutes) at console.cloud.google.com:
   - New project (e.g. `tamago`) → **APIs & Services → Library** → enable **Google Drive API**.
   - **Google Auth Platform** (older consoles: **OAuth consent screen**) → set up as **External**.
   - **Audience → Test users → Add users**: every Google account whose Drive you'll copy. Without this, sign-in
     fails with "tamago has not completed the Google verification process".
   - **Clients** (or **Credentials → Create credentials → OAuth client ID**) → **Desktop app**. Keep the client ID
     and secret for the next step.

   While the app is in "Testing", sign-ins last 7 days; enough for the import (re-connect with
   `rclone config reconnect gdrive:` if it expires).
2. **Connect Drive** (on the server; the browser sign-in happens on the Mac):
   ```bash
   # rclone is installed by install.sh; on the Mac: brew install rclone
   rclone config     # n (new remote) → name: gdrive → storage: drive → paste client ID and secret
                     # scope: drive.readonly (read everything, change nothing; drive.file and
                     #   drive.appfolder can't see your existing files)
                     # service_account_file: blank → advanced config: n
                     # "Use web browser to automatically authenticate?" → n
                     # → run the 'rclone authorize "drive" "…"' command it prints on the Mac, sign in
                     #   (click Continue at "Google hasn't verified this app"), paste the token back
                     # "Configure this as a Shared Drive?" → n → keep the remote
   rclone size gdrive:                # how much there is (Google Docs aren't counted)
   ```
3. **Try a small folder first**: `rclone copy "gdrive:Some Folder" /tmp/gdrive-test --progress`, open a few
   files (including a Google Doc, now a .docx), then `rm -rf /tmp/gdrive-test`.
4. **Copy Drive to the pool** (in `tmux`; it resumes if you re-run it):
   ```bash
   sudo zfs create tank/import && sudo chown "$USER:" /tank/import
   rclone copy gdrive: /tank/import/gdrive-$USER --progress --transfers 8 \
     --log-file ~/gdrive-copy.log --log-level INFO
   rclone check gdrive: /tank/import/gdrive-$USER --one-way    # must end with "0 differences found"
   grep -c ERROR ~/gdrive-copy.log                             # must be 0
   ```
   - Google Docs exports have no checksum to compare, so `check` skips them; open a few to confirm.
   - Not included: **Shared with me** (add `--drive-shared-with-me` in a separate run into another folder), shared
     drives (`rclone config` a second remote and choose the shared drive), Google Forms, Sites and Maps (no export
     format; save them by hand).
   - A file Google marked as malware stops with "cannotDownloadAbusiveFile"; add `--drive-acknowledge-abuse` if
     you're sure you want it.
5. **Let rclone sign in to OpenCloud.** Set `OPENCLOUD_APP_TOKENS=true` in `~/obento/.env`, then
   `sudo ./install.sh && obento up opencloud`. Create a token for your OpenCloud account (valid 3 days) and give it
   to rclone without saving it anywhere:
   ```bash
   sudo docker exec opencloud opencloud auth-app create --user-name=<your OpenCloud user> --expiration=72h
   read -rs TOKEN                     # paste the token, then Enter (nothing is shown)
   export RCLONE_CONFIG_OPENCLOUD_TYPE=webdav RCLONE_CONFIG_OPENCLOUD_VENDOR=owncloud \
     RCLONE_CONFIG_OPENCLOUD_URL=<OpenCloud's address>/remote.php/webdav \
     RCLONE_CONFIG_OPENCLOUD_USER=<your OpenCloud user> \
     RCLONE_CONFIG_OPENCLOUD_PASS="$(printf %s "$TOKEN" | rclone obscure -)"
   unset TOKEN
   rclone lsd opencloud:              # lists your OpenCloud folders
   ```
   OpenCloud's address is `https://files.<APPS_DOMAIN>` with your own web addresses, otherwise
   `https://tamago.<tailnet>.ts.net:9200`.
6. **Upload into OpenCloud** (same shell, so the settings above still apply), then check:
   ```bash
   rclone copy /tank/import/gdrive-$USER "opencloud:Google Drive" --progress --transfers 4 \
     --log-file ~/opencloud-upload.log --log-level INFO
   rclone check /tank/import/gdrive-$USER "opencloud:Google Drive" --one-way   # "0 differences found"
   ```
   Then open **Google Drive** in OpenCloud on the web and in the desktop app, and spot-check a few files.
7. **Family members**: repeat 4–6 per person, with their own remote (`rclone config` → name `gdrive-<name>`,
   signing in to *their* Google account), folder (`/tank/import/gdrive-<name>`) and OpenCloud user.
8. **Clean up**: set `OPENCLOUD_APP_TOKENS=false` again, `sudo ./install.sh && obento up opencloud`. Once every
   check passed, delete the copy (`sudo zfs destroy tank/import`). Remove rclone's access in your Google account
   (myaccount.google.com → **Security** → **Third-party apps**) and delete the Google Cloud project.

Keep Google Drive as it is until step 9 (off-site backup) has finished and been verified.

## 9. Off-site backup

1. Backblaze: create a **private** bucket + an application key limited to that bucket. Fill the restic vars in `.env`.
   Better: let `scripts/b2-setup.sh` make both, with a key that can't delete backups (below).
2. Save `RESTIC_PASSWORD` in Vaultwarden **and** on paper in a drawer.
3. `sudo ./install.sh && sudo /opt/obento/scripts/backup.sh --init`
4. First run: `sudo systemctl start --no-block obento-backup` (without `--no-block` the command waits until the
   backup is done). It uploads photos, files, mail and the vault (not films/TV or the Takeout zips): hundreds of GB,
   a day or more on home upload speeds. Follow it with `journalctl -u obento-backup -f`; it ends with a "Backup OK"
   alert. Leave it running overnight: until the first backup finishes, a restart re-reads every file.
5. When it finishes: `sudo /opt/obento/scripts/backup.sh --verify`.

**Only now cancel Google One.** Then go through [HANDOVER.md](HANDOVER.md) part 1 with another adult, so the
backup can be read and the server kept running without you.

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
read -r  -p 'Recovery keyID: ' RCLONE_B2_ACCOUNT
read -rs -p 'Recovery applicationKey: ' RCLONE_B2_KEY; echo
export RCLONE_B2_ACCOUNT RCLONE_B2_KEY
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

A copy of every Gmail account in the family (and any other email account with IMAP) on the server, searchable and kept current every 30 minutes. It's an
archive, not a move away from Gmail: everyone keeps using Gmail, and the archive keeps everything, including
mail later deleted in Gmail. People read it in any mail app (`mail.home.example.com`, IMAP on port 993) or in
Roundcube at `https://mail.home.example.com`. They can read, search and flag, but not delete or move anything.

How it works: **Dovecot** holds the mail on its own pool dataset (`tank/mail`: one file per message, snapshots,
the daily B2 backup) and indexes it for search. Each person has one archive account, with one folder per Gmail
account. **imapsync** copies Gmail's **All Mail** folder into it every 30 minutes (`obento-mailsync.timer`):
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
   MBOX format), export once, as `.zip`. Download it onto the pool, into its own folder per account, the same
   way as the photo Takeout (step 7), and take the mail out of it (the server has Python, not `unzip`):

   ```bash
   mkdir -p /tank/import/takeout-mail/alex-gmail
   python3 -I -c 'import zipfile,sys; zipfile.ZipFile(sys.argv[1]).extract("Takeout/Mail/All mail Including Spam and Trash.mbox", sys.argv[2])' \
     /tank/import/takeout/takeout-<...>.zip /tank/import/takeout-mail/alex-gmail
   ```

   The file to import is `Takeout/Mail/All mail Including Spam and Trash.mbox` (spam and trash are left out by
   the import). A large mailbox is split over several zips; the `.mbox` is in one of them (Python's
   `zipfile.ZipFile(...).namelist()` shows which).

**Then on the server:**

1. **Which accounts**: `cd ~/obento && cp mail-accounts.example mail-accounts && chmod 600 mail-accounts`,
   then one line per account: the person whose archive it goes into, a folder name, the address and its app
   password (other IMAP accounts: see below). Like `.env`, this file stays out of git.
2. **Switch it on**: in `~/obento/.env`, add `mail` to `MODULES` (with `domain`) and `MAIL_LOCATION=/tank/mail`,
   then `obento update && obento up && obento restart traefik portal`. `install.sh` creates `tank/mail`.
3. `sudo obento setup mail`: asks for a password for each person (what they sign in to the archive with; save
   it in Vaultwarden) and creates their folders. Safe to re-run; `sudo obento setup mail --password alex`
   chooses a new password for someone.
4. **Import each account's Takeout**, in a tmux window (a large mailbox takes an hour or more; run it again
   after an interruption, it skips what's there):

   ```bash
   sudo python3 -I /opt/obento/modules/mail/mail-import.py alex Gmail \
     "/tank/import/takeout-mail/alex-gmail/Takeout/Mail/All mail Including Spam and Trash.mbox"
   ```

5. **First sync**, which copies everything newer than the Takeout and compares the rest:
   `sudo /opt/obento/modules/mail/mail-sync.sh --full`. After that the timer keeps it current
   (`journalctl -u obento-mailsync` shows each run; an account that hasn't synced for a day sends an alert).
6. **Check**: `sudo docker exec dovecot doveadm mailbox status -u alex messages '*'` gives each folder's count,
   which should be close to the account's message count in Gmail (Takeout also has chats, which Gmail's All Mail
   folder doesn't). Search for an old message by a word in its text, and open one with an attachment.
7. **Devices**: [MAC-SETUP.md](MAC-SETUP.md#mail-archive) and [IOS-SETUP.md](IOS-SETUP.md) "Mail archive".

**Adding an account later**: add its line to `~/obento/mail-accounts`, then `obento update && sudo obento setup
mail`, import its Takeout if it's large, and `sudo /opt/obento/modules/mail/mail-sync.sh --full`.

**Other email accounts (not Gmail)**: any provider with IMAP works with the line
`<person> <folder> <login> imap=<server> <password>`, for example
`alex Old alex@example.net imap=mail.example.net the password` (the password is the rest of the line, spaces
included; the provider's help pages give the IMAP server, and port 993 is assumed unless written as
`imap=server:port`, when that port must offer STARTTLS). iCloud (`imap.mail.me.com`), Yahoo, AOL and Fastmail
want an app-specific password from their account settings; Outlook.com and Microsoft 365 don't allow passwords
for IMAP at all, so they can't be added this way. Every folder is copied except trash, junk and drafts, under
`<folder>/` (the inbox as `<folder>/INBOX`); a message that moves between folders on the server is kept in both.
There's no Takeout, so the first sync copies everything over IMAP: add the account in the morning, as it keeps
the drives busy for a while (after 22:00 the sync only fetches the last 14 days until the next morning).

**When an alert says an account isn't syncing**: usually the app password was cancelled (the Google password
changed): make a new one, put it in `~/obento/mail-accounts`, `obento update`, and run the sync by hand to see
it work. `journalctl -u obento-mailsync` shows imapsync's own explanation.

Mail lives in `/tank/mail/<person>/mail/<folder>/cur` (plain files, readable without Dovecot); the search index
next to it is rebuilt if lost, so the backup leaves it out. Passwords: `/srv/mail/auth` (hashes) and
`/etc/obento/mail-sync.secret` (the sync login). Turning the module off stops the apps; the timer then does
nothing, and the mail stays.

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
| Mail archive sync (module mail) | every 30 minutes (the weekly full check starts 9 am–10 pm) | when an account hasn't synced for a day |
| B2 backup | daily 1:30 pm | OK / FAILED |
| B2 read-back check (5%) | monthly, the 15th at 2 pm | result |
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

## Quarterly restore test

```bash
sudo bash -c 'source /opt/obento/scripts/lib.sh; load_env; export RESTIC_REPOSITORY RESTIC_PASSWORD AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY
restic restore latest --target /tmp/restore-test --include "/tank/photos/library" --verify 2>&1 | tail -5'
# open a few random photos from /tmp/restore-test, then rm -rf /tmp/restore-test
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
