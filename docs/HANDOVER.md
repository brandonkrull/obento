# Handover and recovery

For the family, and for whoever helps them, when the person who runs the home server (tamago) can't. It covers
what to set up now so nothing depends on one person, what the server does by itself, new and lost devices, and
how to get everything back if the server breaks or is lost.

Read part 1 together with the person who runs the server, and do it now: most of it can't be done later without
them. The rest is for when you need it.

No passwords or keys are in this document. They're on the **emergency sheet** (part 5), printed and kept in a
safe place, and in a shared Bitwarden collection.

## 1. Before it's needed (do this together)

The server looks after itself, but some things depend on one person's accounts. Each step below removes one of
those.

1. **Share the server's passwords.** In Bitwarden (on the web, at the Passwords address), create an
   organization (for example "Household") with a collection "Home server", and invite the other adult
   (**Members → Invite**). Once they show as **Accepted** (straight away when the server sends no email),
   **Confirm** them. Move these into the collection:
   - the server's sign-in (user name and password)
   - the admin accounts of Immich, OpenCloud, Jellyfin and AdGuard
   - the Backblaze, Tailscale, domain registrar, deSEC and GitHub sign-ins
   - the ntfy topic and the mail archive passwords
   - the Backblaze recovery key, if `scripts/b2-setup.sh` made one (it can delete the backup, so it lives
     here and never on the server)

   Why: your own vault opens only with your master password. A shared collection gives the other adult just
   these items, and every Bitwarden app keeps an offline copy, so they can read them even when the server is
   down.
2. **Make the other adult a Tailscale admin**: Tailscale admin console → **Users** → their name → **⋯** →
   **Edit role** → **Admin**. Without an admin nobody can add a new device or replace the server.
3. **Stop the server's Tailscale sign-in from expiring**: **Machines** → tamago → **⋯** → **Disable key
   expiry**. By default a machine's sign-in ends after 180 days, and then no device can reach the server until
   an admin signs it in again at the server itself.
4. **Put the bills on automatic renewal** with a card that won't expire soon:
   - **Backblaze**, the off-site backup (a few dollars a month). If payment stops, Backblaze eventually
     suspends the account and deletes the backup.
   - **The domain**, if the server has its own web addresses (the registrar, renewed yearly). If it lapses, the
     app addresses stop working.
   - Tailscale and deSEC are free.
5. **Send the server's alerts to the other adult's phone too**: the ntfy app with the same topic
   ([IOS-SETUP](IOS-SETUP.md#ntfy-server-alerts-for-whoever-looks-after-the-server)).
6. **Fill in and print the emergency sheet** (part 5). Make two copies: one at home, and one somewhere else
   (with a relative, or in a safe deposit box). A fire takes the server and the drawer at the same time.
7. **Name a helper**: someone comfortable with a Linux command line, who can follow the
   [RUNBOOK](RUNBOOK.md). Write their name on the sheet. They only need access when something breaks.
8. **Practise once**: the other adult copies a few photos out of the backup onto their own Mac with part 4A. It
   takes about 20 minutes, and it proves the sheet is complete.
9. **Recommended: store photos by date.** Immich gives files random names unless its storage template is on.
   With it on, photos copied straight out of the backup land in folders by year and date with their original
   names. To turn it on:
   - Immich → **Administration → Settings → Storage Template**: turn it on, then **Save**.
   - **Administration → Jobs → Storage Template Migration → Start**.
   - Start it in the daytime: the migration moves every photo. The backup won't upload them again.

## 2. What runs by itself, and what needs a person

**By itself:**
- **Backups:** phones back up their photos to Immich, the mail archive copies new mail every 30 minutes, and the
  drives keep hourly and daily snapshots. Everything is copied to Backblaze every day at 1:30 pm.
- **Checks:** the backup is read back once a month, and the drives are tested on a schedule.
- **System updates:** the system installs its own security updates.

**Needs a person.** Alerts on the phone say when.

| Alert or situation | What to do |
|---|---|
| "Reboot needed" | At a quiet time, press the server's power button once. It shuts down cleanly, then press it again to start. Or the helper runs `sudo reboot`. |
| A drive problem ("SMART", "pool degraded") | Nothing is lost yet: the pool keeps working with one drive. Order a drive of the same size and call the helper ([RUNBOOK: Replacing a drive](RUNBOOK.md#replacing-a-drive-the-articles-failure-mode--follow-in-order)). |
| "Backup FAILED" | Once can happen (the internet was down). Two days in a row: check the Backblaze bill, then call the helper. |
| Power cut | The battery (UPS) shuts the server down cleanly. It turns itself on when the power returns; if not, press the power button. |
| "Disk space" warnings | Delete what isn't needed (old downloads, films) or call the helper. |
| App updates | Apps update only when someone runs `obento upgrade` on the server. Every month or two is fine. |
| Someone who looks after the server asks to come in (module `support`) | `sudo obento support on 4` on the server lets their account in for 4 hours; `sudo obento support off` ends it sooner. Afterwards `sudo obento support log` shows what they did ([RUNBOOK: Support access](RUNBOOK.md#support-access-optional)). |
| Websites stop loading at home | The server is off or broken, and it's also the home network's ad blocker. In the router app, set DNS to **Automatic** until it's back (RUNBOOK step 3). |

## 3. Devices

**A new phone or computer for someone who already has accounts.** Follow [IOS-SETUP](IOS-SETUP.md) or
[MAC-SETUP](MAC-SETUP.md) and sign in with that person's accounts. Their photos are already on the server, and
Immich on the new phone uploads only the photos the server doesn't have yet.

**A new person.** An admin creates their accounts first, then they set up their devices with the guides above:

| App | Where the admin creates the account |
|---|---|
| Tailscale | Admin console → **Users** → **Invite** (or **Machines** → tamago → **Share**) |
| Immich (photos) | **Administration → Users → Create user** |
| OpenCloud (files) | **Admin settings → Users** |
| Bitwarden (passwords) | `obento signups on` on the server, they create their account, then `obento signups off` |
| Jellyfin (films and TV) | **Dashboard → Users → +** |
| Mail archive | `sudo obento mail add <name> <their address>` ([RUNBOOK: Mail archive](RUNBOOK.md#mail-archive-optional-after-step-6)) |

**Someone without Tailscale** (grandparents, friends) only needs a link: in Immich, share the album or photos
with **Share → Create link**. With the `share` module, the link opens anywhere
([RUNBOOK](RUNBOOK.md#share-links-for-people-without-tailscale-optional)); without it, only inside the tailnet.

**A lost or stolen device.**
1. Tailscale admin console → **Machines** → that device → **Remove**. It can no longer reach the server.
2. Find My (Apple) → erase the device.
3. Bitwarden on the web → **Account settings → Security → Deauthorize sessions**. Change the master password if
   the device was unlocked.
4. Immich → **Account settings → Authorized devices** → log that device out.
5. Change the OpenCloud and mail archive passwords if they were saved on it.

## 4. Getting things back

What is kept where:

| What | Off-site backup | Readable without the server? |
|---|---|---|
| Photos and videos (the originals) | yes | Yes: ordinary photo and video files (with random names unless step 1.9 was done) |
| Albums, faces, sharing in Immich | yes (the database, daily) | No: restore the server |
| Files (OpenCloud) | yes | No: OpenCloud stores files under internal IDs. Restore the server to get them back |
| Passwords (Vaultwarden) | yes | Every Bitwarden app keeps an offline copy. A full restore needs the server |
| Mail archive | yes | Yes: one file per message; rename one to `.eml` and it opens in Mail |
| Settings and secrets (`/etc/obento`), the obento repo | yes | Yes |
| Films and TV | **no** | They can be downloaded again |
| Jellyfin, AdGuard and downloads app settings | **no** | They're set up again (RUNBOOK step 3, "Automatic TV and film downloads") |

**Deleted something by mistake** and the server is fine? The drives keep daily snapshots for a month and monthly
ones for a year (photos, files, mail, passwords), so the helper can get it back without the off-site backup
(`ls /tank/<dataset>/.zfs/snapshot/`).

### A. Copy photos (or anything) out of the backup onto a Mac or a Windows PC

No server needed, just the emergency sheet. The whole backup is about 350 GB (2026), most of it photos, so check there's space.

1. Install Homebrew (instructions at https://brew.sh), then in Terminal: `brew install restic`.
2. Type `bash` and press Return, then paste these lines. They ask for the four backup values from the sheet; the
   two secret ones don't show as you type. The braces make bash read every line before asking: without them, a
   pasted line would be taken as the answer to the question before it.

   ```bash
   { read -r  -p 'Repository (starts with s3:): ' RESTIC_REPOSITORY
   read -r  -p 'Key ID: ' AWS_ACCESS_KEY_ID
   read -rs -p 'Application key: ' AWS_SECRET_ACCESS_KEY; echo
   read -rs -p 'Backup password: ' RESTIC_PASSWORD; echo
   export RESTIC_REPOSITORY AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY RESTIC_PASSWORD
   restic snapshots; }       # the daily backups, newest last: if this lists them, the sheet is right
   ```

3. Copy out what you need into a folder called `Restore` in your home folder:

   ```bash
   restic restore latest --target ~/Restore --include /tank/photos/library --include /tank/photos/upload  # photos
   restic restore latest --target ~/Restore --include /tank/mail                                       # mail
   ```

On a Windows PC, in PowerShell: `winget install --exact --id restic.restic`, close PowerShell and open it again,
then paste the block below (restic asks for the backup password itself, at every step) and restore with
`--target $HOME\Restore` instead of `~/Restore`. The household record's page 9 prints these steps for the
family's own computer (`recover_on` in the intake).

```powershell
& {
$env:RESTIC_REPOSITORY = Read-Host 'Repository'
$env:AWS_ACCESS_KEY_ID = Read-Host 'Key ID'
$env:AWS_SECRET_ACCESS_KEY = Read-Host 'Application key'
restic snapshots }
```

   For the practice run in part 1, copy out a few photos instead:
   `restic ls --recursive latest /tank/photos | grep -i -m 5 '\.jpg$'`, then `restic restore latest --target ~/Restore
   --include <one of those paths>`.
4. Photos: in the Photos app, choose **File → Import** and pick the `Restore` folder. Dates come from the
   photos themselves.

### B. One hard drive fails

Everything keeps working on the other drive. Follow [RUNBOOK: Replacing a drive](RUNBOOK.md#replacing-a-drive-the-articles-failure-mode--follow-in-order).

### C. The server breaks, but the hard drives are fine

For the helper. The computer or its SSD failed; the pool (`tank`) on the hard drives still holds the photos,
files, mail, passwords and the latest database dumps. Lost with the SSD: the system, Immich's database (rebuilt
from the dump), OpenCloud's settings and the mail logins (both in the off-site backup), and the settings that
aren't backed up (see the table above).

1. In the Tailscale admin console, remove the old tamago, so the new install gets the same name.
2. [RUNBOOK](RUNBOOK.md) step 1: install Ubuntu with the same host name and user name.
3. Bring back the settings and the pool before anything else (`install.sh` would otherwise create empty
   folders where the pool mounts):

   ```bash
   sudo apt-get install -y restic zfsutils-linux
   sudo -i                                   # the rest as root; set the four restic values as in 4A
   zpool import -f tank                      # the hard drives, as they were
   restic restore latest --target / --include /etc/obento --include /srv --include /home
   ```

   That puts back `/etc/obento` (settings and secrets), the repo clone with its `.env` in the user's home
   folder, OpenCloud's settings and the mail logins on the SSD. Without a restore of `/home` (for example if
   the snapshot predates the repo being backed up), clone the repo from GitHub and copy
   `/etc/obento/.env` and `/etc/obento/mail-accounts` into it.
4. RUNBOOK step 2 from `sudo ./install.sh` on (Tailscale sign-in, `install.sh` again). Don't start the apps
   yet.
5. If the server's Tailscale IP changed (`tailscale ip -4`), update the two A records at deSEC
   ([RUNBOOK: Your own web addresses](RUNBOOK.md#your-own-web-addresses-optional)).
6. Restore Immich's database (below), then `obento up`.
7. Set up again what wasn't backed up: Scrutiny's drive list (RUNBOOK step 5), AdGuard and Jellyfin
   (step 3), the downloads apps. Then start a backup: `sudo systemctl start --no-block obento-backup`.

**Restoring Immich's database.** Start only the database, load the newest dump, then everything else. Run it
before Immich's server has ever started on an empty database; if it has, stop the apps (`obento stop`) and
empty the folder `IMMICH_DB_LOCATION` in `.env` points to first.

```bash
obento up database
sleep 20
dump="$(sudo ls -t /tank/backups/immich-db/immich-*.sql.gz | head -1)"; echo "$dump"
sudo gunzip --stdout "$dump" \
  | sed "s/SELECT pg_catalog.set_config('search_path', '', false);/SELECT pg_catalog.set_config('search_path', 'public, pg_catalog', true);/g" \
  | sudo docker exec -i immich_postgres psql --dbname=postgres --username=postgres
obento up
```

Immich also keeps its own dumps in `/tank/photos/backups`; either works.

### D. Everything is gone (fire, theft)

For the helper. New computer and drives ([README: What you need](../README.md#what-you-need)), then:

1. RUNBOOK steps 0, 1 and 4 (hardware, Ubuntu, drive burn-in).
2. As root, install restic and ZFS and set the restic values (C.3), then bring back the settings and repo first:
   `restic restore latest --target / --include /etc/obento --include /home`.
3. Create the pool with `create-pool.sh` from the restored repo (RUNBOOK step 5). It creates the same
   datasets as before.
4. Restore everything else: `restic restore latest --target /`. About 350 GB (2026): most of a day at home download
   speeds.
5. Continue with C.4 to C.7.

Until it's done, part 4A gets photos and mail out of the backup onto any Mac.

## 5. The emergency sheet

Copy this onto paper by hand (don't save a filled-in copy on a computer), and keep it like a passport. With the
four backup values alone, anyone can read the backup. To print it filled in from the server's settings instead,
use `household/household record` ([HOUSEHOLD-TOOLS](HOUSEHOLD-TOOLS.md#the-household-record)): it's page 4
of the household record, which is printed without ever being saved on the computer.

```
HOME SERVER EMERGENCY SHEET                                   filled in on: ____________

Runs it: ______________________   Helper (name, phone): __________________________________
The server: where it stands ______________________   web addresses: _____________________
Passwords: Bitwarden organization ______________, collection "Home server"

OFF-SITE BACKUP (Backblaze B2, read with restic; see docs/HANDOVER.md part 4A)
  Repository:       s3:___________________________________________________________
  Key ID:           ______________________________________   (the server's key; it can't delete backups)
  Application key:  ______________________________________
  Backup password:  ____________________________________________________________
  Backblaze account (email): ___________________________ password and recovery key: in Bitwarden

ACCOUNTS THAT KEEP IT RUNNING (sign-ins are in Bitwarden)
  Tailscale: signs in with ______________________   admins: _______________________
  Domain: registrar __________________  renews on ____________  deSEC account __________
  The setup's code: github.com/__________________/obento
```

Update the sheet whenever one of these changes (a new Backblaze key, a new domain).
