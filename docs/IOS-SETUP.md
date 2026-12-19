# iPhone and iPad setup

Everything an iPhone or iPad needs to use the home server (tamago): getting on the tailnet, then the apps for
photos, files, passwords, media and alerts. Do it once per device; it doesn't change anything on the server.
Use it for the whole family: each person signs in with their own accounts.

Addresses below come in two styles. If the server has its own web addresses (ask whoever runs it; for example
`https://photos.home.example.com`), use the first one. Otherwise use the `tamago.<tailnet>.ts.net` one; find
your tailnet name in the Tailscale admin console (DNS page).

## 1. Tailscale (required)

Every app is reachable only inside your tailnet, at home and away, so start here.

1. Install **Tailscale** from the App Store.
2. Open it, sign in, and allow it to add a VPN configuration.
   Family members sign in with their own account once they've been invited to the tailnet
   (Tailscale admin console → **Users** → **Invite**), or you share tamago with them (**Machines** → tamago → **Share**).
3. In Tailscale's settings, leave **Use Tailscale DNS** on so `tamago` addresses work.
4. Check: open the Photos address from the table below in Safari. You should see Immich's sign-in page.

Tailscale needs to be connected for the apps below to work. Turning on **VPN On Demand** (Settings → VPN →
Tailscale → ⓘ) keeps it connected automatically.

### Ad blocking, everywhere

At home, the Wi-Fi already sends every device through the server's ad blocker (AdGuard).

Away from home it's optional and set for the whole tailnet by the admin (RUNBOOK, "Ad blocking for the whole
network", step 5; it's off until the server is reliably up). When it's on, there's nothing to set up on the
phone: while Tailscale is connected and **Use Tailscale DNS** is on, websites and apps go through AdGuard on any
Wi-Fi or mobile data.

- Check it: open https://d3ward.github.io/toolz/adblock in Safari; most tests should show as blocked.
- If a site or app breaks because something it needs is blocked, the admin can allow it in AdGuard
  (`https://adblock.<your domain>` or `http://tamago:3000` → **Query log** → **Unblock**).
- Family members you only *shared* tamago with (instead of inviting them to the tailnet) don't get this: ad
  blocking comes with the tailnet's DNS settings, which shared devices don't use.
- With away-from-home blocking on, websites won't load while Tailscale is on and the server is off: turn
  Tailscale off until it's back.

## 2. Apps

| What | App Store app | Server address to enter |
|---|---|---|
| Photos | **Immich** | `https://photos.<your domain>`, or `https://tamago.<tailnet>.ts.net` |
| Files (Google Drive replacement) | **OpenCloud** | `https://files.<your domain>`, or `https://tamago.<tailnet>.ts.net:9200` |
| Passwords | **Bitwarden** | `https://passwords.<your domain>`, or `https://tamago.<tailnet>.ts.net:8443` |
| Media | **Jellyfin** (or **Swiftfin**, a native player) | `https://media.<your domain>`, or `https://tamago.<tailnet>.ts.net:8920` |
| Mail archive | **Mail** (built in) | `mail.<your domain>` (only with the server's own web addresses) |
| Alerts (admins only) | **ntfy** | your `NTFY_URL` and `NTFY_TOPIC` from `.env` |

### Immich (photo backup)

1. Open **Immich**, enter the server address, and sign in. The admin creates accounts in Immich
   (**Administration → Users**).
2. Allow access to **All Photos** when asked (limited access only backs up the photos you pick).
3. Tap the cloud icon → choose the albums to back up (usually **Recents**) → turn on backup.
4. For the first big backup, keep the app open and the phone plugged in on Wi-Fi: iOS pauses apps in the
   background, so it goes much faster in the foreground. After that, background backup keeps up.

### OpenCloud (files)

1. Open **OpenCloud**, enter the server address, and sign in in the page it opens. Accounts are created by the
   admin in OpenCloud (**Admin settings → Users**).
2. Your files show up in the app and in the **Files** app under **Locations → OpenCloud**
   (turn it on under **Browse → ⋯ → Edit** if it isn't listed).
3. Turn on **Auto upload** in OpenCloud's settings only if you want photos in OpenCloud too; Immich already
   backs them up.

### Bitwarden (passwords)

1. Open **Bitwarden** and, before logging in, change **Logging in on** to **Self-hosted**.
2. Server URL: the Passwords address from the table above, then log in with your Vaultwarden account.
3. Let it fill passwords: Settings → General → **AutoFill** (or **Passwords → Password Options** on older iOS)
   → turn on **Bitwarden**.

New accounts need sign-ups switched on for a moment: `obento signups on` on the server, create the account
(easiest from a computer), then `obento signups off`.

Your vault is stored on the phone too, so saved passwords still fill in when Tailscale is off; new changes sync
the next time it's connected.

### Jellyfin (movies and shows)

Open **Jellyfin** or **Swiftfin**, add a server with the address above, and sign in with your Jellyfin account.
Either works; try the other if a video won't play.

### Mail archive (old email, kept)

A copy of your Gmail (or Proton Mail) that stays even when something is deleted there, for finding old
mail. Keep using your email as usual for everything else.

1. **Settings → Apps → Mail → Mail Accounts → Add Account → Other → Add Mail Account.**
2. Name and email: anything (for example "Mail archive" and your Gmail address). Password: your archive
   password (from whoever runs the server; not your Google password).
3. Choose **IMAP**. Incoming and outgoing host name: `mail.<your domain>`, user name: your archive name
   (for example `alex`). Leave the outgoing password empty: the archive doesn't send.
4. **Save**, then turn off **Notes** for that account if it offers it. Each email account is a folder.

Messages there can be read and flagged but not deleted or moved. For your real inboxes (archive, delete and
label mail as in Gmail, with the copy at home kept), and to write or answer mail, open `https://mail.<your
domain>` in Safari and sign in with the same name and password; **Share → Add to Home Screen** keeps it one tap
away. New mail shows up there by itself while it's open.

### Calendars

Your calendars at home: your own, the Family calendar everyone shares, and your Google calendars, which stay in
step with Google both ways.

1. **Settings → Calendar → Accounts → Add Account → Other → Add CalDAV Account.**
2. Server: `calendar.<your domain>`. User name and password: the same as for the mail app (for example `alex`).
3. **Next**, then **Save**. Your calendars show up in the Calendar app within a minute.
4. Your Google calendars are now there twice. In **Settings → Calendar → Accounts**, open your Google account and
   turn **Calendars** off, so each event shows once.

New events go to your default calendar: choose it in **Settings → Calendar → Default Calendar**. The same calendars
are on the **Calendar** page of the mail app, where invitations in your email can be answered with Yes, Maybe or No.

### ntfy (server alerts, for whoever looks after the server)

1. Open **ntfy** and allow notifications.
2. Tap **+**, enter your `NTFY_TOPIC`. If `NTFY_URL` is not `https://ntfy.sh`, turn on **Use another server**
   and enter it.
3. Alerts from the server (drive problems, failed backups, power cuts) now arrive as notifications.

## When something doesn't load

- Check Tailscale is connected (the VPN icon at the top of the screen, or open the Tailscale app).
- No websites load at all with Tailscale on, but they do with it off: the server (and its ad blocker) is down
  and away-from-home blocking is on. Leave Tailscale off until it's back.
- Try the address in Safari: if Safari can't reach it either, the problem is Tailscale or the server, not the app.
- On the server: `obento status` shows which apps are running, `obento logs <app>` shows why one isn't.
