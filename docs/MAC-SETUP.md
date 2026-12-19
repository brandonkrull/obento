# Mac setup

Everything a Mac needs to use the home server (tamago): getting on the tailnet, signing in to the server, and the
apps for files, passwords, media, photos and alerts. Do it once per Mac; it doesn't change anything on the server.

Addresses below come in two styles. If the server has its own web addresses (`APPS_DOMAIN` in its `.env`,
for example `home.example.com`), use the first one, like `https://photos.home.example.com`. Otherwise use the
`tamago.<tailnet>.ts.net` one; find your tailnet name in the Tailscale admin console (DNS page)
or with `tailscale status --json | jq -r .MagicDNSSuffix` once step 1 is done.

## Quick version

```bash
brew install --cask tailscale-app bitwarden opencloud jellyfin-media-player
brew install immich-go            # only needed for the Google Takeout import (RUNBOOK step 7)
```

Then do steps 1–2 and sign in to each app as described in step 3.

## 1. Tailscale (required)

Every app is reachable only inside your tailnet, so start here.

1. Install Tailscale: `brew install --cask tailscale-app` (or the Mac App Store version).
2. Open it, sign in with the same account as the server, and approve the system prompts.
3. Leave **Use Tailscale DNS** on (menu bar icon → Settings), so names like `tamago` work.
4. Check: `ping -c 3 tamago` should get replies.

### Ad blocking, everywhere

At home, the Wi-Fi already sends every device through the server's ad blocker (AdGuard).

Away from home it's optional and set for the whole tailnet by the admin (RUNBOOK, "Ad blocking for the whole
network", step 5; it's off until the server is reliably up). When it's on, there's nothing to set up on the Mac:
while Tailscale is connected and **Use Tailscale DNS** is on, every app and browser goes through AdGuard on any
network.

- Check it: `dig +short doubleclick.net` prints `0.0.0.0`, or open https://d3ward.github.io/toolz/adblock in a
  browser. Away-from-home blocking is on when `tailscale dns status` lists the server's Tailscale IP under
  **Resolvers**.
- If a site or app breaks because something it needs is blocked, the admin can allow it in AdGuard
  (the ad blocking admin address below → **Query log** → **Unblock**).
- Macs you only *shared* tamago with (instead of inviting to the tailnet) don't get this: ad blocking comes with
  the tailnet's DNS settings, which shared devices don't use.
- With away-from-home blocking on, websites won't load while Tailscale is on and the server is off: quit
  Tailscale until it's back.

## 2. Command line access to the server

The server runs Tailscale SSH, so any Mac on your tailnet can sign in without copying a key. Add a shortcut so
`ssh tamago` works:

```bash
mkdir -p ~/.ssh && chmod 700 ~/.ssh
cat >> ~/.ssh/config <<'EOF'
Host tamago
  HostName tamago
  User <you>
EOF
chmod 600 ~/.ssh/config
ssh tamago
```

- The first time, check the host key fingerprint matches the server's (`ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub`
  on the server) before typing `yes`.
- Every so often Tailscale prints a `login.tailscale.com` link before letting you in; open it and sign in.
- `scp file.txt tamago:` and `rsync -a folder/ tamago:folder/` use the same shortcut.

## 3. Apps

| What | Mac app | Server address to enter |
|---|---|---|
| Files (Google Drive replacement) | **OpenCloud**: `brew install --cask opencloud` | `https://files.<your domain>`, or `https://tamago.<tailnet>.ts.net:9200` |
| Passwords | **Bitwarden**: `brew install --cask bitwarden`, plus the Bitwarden browser extension | `https://passwords.<your domain>`, or `https://tamago.<tailnet>.ts.net:8443` |
| Media | **Jellyfin Media Player**: `brew install --cask jellyfin-media-player` | `https://media.<your domain>`, or `https://tamago.<tailnet>.ts.net:8920` |
| Mail archive (every email, kept even after it's deleted in Gmail) | **Mail** (built in), or the browser | Mail app: `mail.<your domain>`; browser: `https://mail.<your domain>` |
| Photos | Immich has no Mac app: use the browser (phones use the Immich app) | `https://photos.<your domain>`, or `https://tamago.<tailnet>.ts.net` |
| Alerts | ntfy in the browser (allow notifications), or the phone app | `<NTFY_URL>/<NTFY_TOPIC>` from `.env`, e.g. `https://ntfy.sh/your-topic` |
| Ad blocking admin | browser | `https://adblock.<your domain>`, or `http://tamago:3000` |
| Drive health | browser | `https://drives.<your domain>`, or `http://tamago:8080` |

### OpenCloud

1. Open **OpenCloud**, enter the server address, and sign in in the browser window it opens.
2. Pick a folder on the Mac to sync (e.g. `~/OpenCloud`). Files there sync to the server and your other devices.

Accounts are created by the admin in OpenCloud (**Admin settings → Users**), not by signing up.

### Bitwarden (Vaultwarden)

1. Open **Bitwarden**, and before logging in choose **Self-hosted** (the region selector on the login screen).
2. Server URL: the Passwords address from the table above, then log in with your Vaultwarden account.
3. Do the same in the browser extension.

New accounts need sign-ups switched on for a moment: `obento signups on` on the server, create the account,
then `obento signups off`.

### Jellyfin

Open **Jellyfin Media Player**, enter the server address when it asks for one, and sign in with your Jellyfin account.

### Mail archive

A copy of your Gmail (or Proton Mail), updated every few minutes, that stays even when something is deleted
there. It's for finding old mail; you keep using your email as usual. In the browser you can also write and
answer mail from it (below).

1. **Mail → Settings → Accounts → +** (or **Mail → Add Account**), choose **Other Mail Account**.
2. Name and email: anything (for example "Mail archive" and your Gmail address). Password: your archive
   password (ask whoever runs the server; it isn't your Google password).
3. When Mail asks for server details: account type **IMAP**, incoming and outgoing server
   `mail.<your domain>`, user name your archive name (for example `alex`).
4. Mail checks the account and adds it. If it asks about the outgoing server, leave it: the archive doesn't send.
5. Each email account is a folder in it, and **Unified → All mail** has all of them together, newest first.
   Search works across all of it, old messages included.

Messages there can be read and flagged but not deleted or moved. In the browser, `https://mail.<your domain>`
opens on your real inboxes (sign in with the same name and password): there you can archive, delete, label and
mark mail read just as in Gmail, and it happens in Gmail too, while the copy at home keeps everything, even what
you delete. New mail appears there by itself as it arrives (no need to reload), and **Check for new mail**
copies it into the archive right away. The same page shows the archive under **Kept at home**, and **Write**, **Reply** and
**Forward** send mail from your own email accounts: it goes out through Gmail (or your provider) as if you'd
written it there, and shows in its Sent folder. Pictures from the internet stay hidden in the browser until you
choose **Show pictures**, so senders can't tell when you opened their mail. Pictures and PDFs attached to a message open
right there. Gmail's keyboard shortcuts work too (**c** to write, **j**/**k** to move, **r** to reply, **⌘ Enter**
to send; **?** lists them all).

### Calendars

Your calendars at home: your own, the Family calendar everyone shares, and your Google calendars, which stay in
step with Google both ways.

1. **Calendar → Settings → Accounts → +**, choose **Other CalDAV Account**.
2. Account type **Manual**. User name and password: the same as for the mail app (for example `alex`). Server
   address: `calendar.<your domain>`.
3. **Sign In**. Your calendars show up in the sidebar within a minute.
4. Your Google calendars are now there twice: in **Calendar → Settings → Accounts**, select your Google account
   and untick **Enable this account** (or remove it), so each event shows once.

The same calendars are on the **Calendar** page of the mail app in the browser, where invitations in your email
can be answered with Yes, Maybe or No.

### Google Photos import

`immich-go` uploads a Google Takeout export into Immich. RUNBOOK step 7 runs it on the server (`obento migrate
photos`, which also checks nothing was missed). To run it from the Mac instead, get an Immich API key from
**Account Settings → API Keys**, then:

```bash
read -rs IMMICH_GO_UPLOAD_API_KEY && export IMMICH_GO_UPLOAD_API_KEY   # paste the key; it isn't shown
immich-go upload from-google-photos --server=https://photos.home.example.com takeout-*.zip
```

## When something doesn't load

- Check Tailscale is connected (menu bar icon) and `ping tamago` works.
- No websites load at all with Tailscale on, but they do with it off: the server (and its ad blocker) is down
  and away-from-home blocking is on. Quit Tailscale until it's back.
- On the server: `obento status` shows which apps are running, `obento logs <app>` shows why one isn't.
- HTTPS addresses are set up by `sudo ./install.sh` on the server; it prints them at the end.
