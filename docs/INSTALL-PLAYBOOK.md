# Install playbook

How a family goes from first call to a running, handed-off obento when we install it for them as a service,
and where the software still makes us do it by hand. Gaps are flagged inline and collected in the
[gap register](#gap-register) at the end. For the server-side steps themselves, [RUNBOOK.md](RUNBOOK.md) is
the authority; this playbook is the order of work around it.

_Drafted 2026-12-02._

## At a glance

Five phases over about three weeks, with one visit to the home. The service's unit economics budget 17 hours
of our time per install; today it would take far more, mostly in migration.

| Phase | Where | Elapsed | Our hours (target) | Automated today |
| --- | --- | --- | --- | --- |
| 1. Before the visit | Remote, with the family | Week 1 | 2 | Little: all checklists and manual account setup |
| 2. Bench build | Our bench | 3–4 days, mostly burn-in | 4 | Partly: install.sh and burn-in run themselves; OS install and settings are manual |
| 3. Install day | The family's home | Half a day | 3 | Little: device setup follows docs by hand |
| 4. Migration | Remote | 1–2 weeks | 6 | Partly: tools exist, but each step is run, checked and retried by hand |
| 5. Handoff and first 30 days | Remote, one call | 30 days | 2 | Little: cleanup and checks are manual |

## Phase 1: Before the visit

The goal is that install day starts with every account ready and the Google exports already downloading.
Exports take days, so they start here.

1. **Discovery call (45 min).** Who's in the household, which phones and computers, which Google and Apple
   accounts, how big each photo library is, and what they share with whom. Pick the tier.
   - **Gap: no intake form.** Capture all of this in a structured form that writes the household's settings
     file, instead of notes.
2. **Sharing audit, part 1.** List shared albums, partner sharing, Drive files they share out and "Shared with
   me". The family marks each: keep, move, or drop.
   - **Gap: no audit tool.** Today this is clicking through Google by hand. A script that reads Drive sharing
     through the API and a guided checklist for Photos would make it repeatable.
3. **Accounts in the family's name.** The family creates, with us on the call: a Tailscale network, a
   Backblaze B2 account and bucket, and, for the Private tier, Proton Family. We are invited as admin, except
   in Tailscale, where we are a Member: an admin could rewrite the rules that keep us out until invited. They
   keep the owner login and the billing.
   - **Gap: every account is set up by hand.** Write a guided checklist, and a script that creates the
     append-only B2 key and the Tailscale tags and rules once we're invited.
4. **Start the Google exports.** The family requests a Google Takeout for Photos and Drive, and a mail-only
   Takeout for each Gmail account, delivered to their Google Drive or a cloud drive we can pull from.
   - **Gap: getting Takeout to the server.** On our pilot this meant a temporary Samba share and browser
     downloads of 863 GB of zips. Pull exports straight from the cloud drive with rclone, with a script that
     waits and resumes.
5. **Order hardware** for the standard build, delivered to us.

## Phase 2: Bench build

Everything that takes days or can fail happens at our bench, so the family's home only sees a box that already
works.

1. **Assemble and set the BIOS** (power-on after outage, boot order, iGPU on;
   [RUNBOOK step 0](RUNBOOK.md#0-hardware-and-bios-once)). Label the case with the household name.
   - **Gap: BIOS settings are by hand.** Fine at low volume; a one-page checklist per standard board is enough.
2. **Install Ubuntu Server 24.04** on the NVMe.
   - **Gap: manual OS install, network config, SSH key and kernel step**
     ([RUNBOOK steps 1–2](RUNBOOK.md#1-install-ubuntu-server-2404-lts)). Build an Ubuntu autoinstall USB that
     does all of it unattended.
3. **Write the household's settings** (`.env`): passwords, ntfy topic, B2 keys, tier and modules.
   - **Gap: `.env` is filled in by hand,** with secrets typed into a file. Generate it from the intake form,
     keep the secrets in our own vault, and never show them on screen.
4. **Run install.sh and join their Tailscale network.** Today this is install, `tailscale up`, install again.
   - **Gap: the two-pass install.** Join with a one-time Tailscale auth key carrying our operator tag, so one
     unattended run does it all.
5. **Burn in the drives (about 3 days), then create the pool**
   ([RUNBOOK steps 4–5](RUNBOOK.md#4-drives-arrive--burn-in-3-days)). `burnin.sh` already resumes and sends
   alerts.
6. **Smoke test.** Every app up, a test photo uploaded and restored from B2, alerts arriving, UPS read.
   - **Gap: no automated acceptance test.** Write `obento check` that runs these and prints pass or fail; it
     doubles as the remote health check later.
7. **Pin versions.** Record the app image versions and the obento commit this box shipped with.
   - **Gap: images aren't pinned and updates are per box.** See the fleet items in the register.

## Phase 3: Install day

Half a day in the home. The family should leave able to back up a photo, find a password and know who to call.

1. **Place the box.** Near the router, on Ethernet, plugged into the UPS, somewhere ventilated and out of reach
   of kids. Unplug-test the UPS.
   - **Gap: the server's address on the home network.** Our pilot needed a DHCP reservation and a networking
     fix to keep its address. Make the install set this and check it.
2. **Router.** Network-wide ad blocking is opt-in. If they want it, point the router's DNS at the box and write
   down how to undo it ([RUNBOOK step 3](RUNBOOK.md#ad-blocking-for-the-whole-network)).
   - **Gap: every router is different, and if the box is down the internet looks broken.** Keep it opt-in and
     add an automatic fallback DNS where the router allows it.
3. **Set up every family device.** Tailscale, the Immich app with backup on, the Bitwarden app, and ntfy on the
   adults' phones.
   - **Gap: done by hand from [IOS-SETUP](IOS-SETUP.md) and [MAC-SETUP](MAC-SETUP.md).** Build a per-household
     setup page with a QR code per person: install, sign in, done.
4. **Passwords.** Export from Google Password Manager, iCloud Passwords and browsers, import into each person's
   vault, then delete the export files and turn off saving in the old places. Set up account recovery and
   emergency access between the adults, and test it.
   - **Gap: no import script.** Plain-text password files sit on a laptop until someone remembers to delete
     them. Script the import and shred the files.
5. **Household record.** Print and walk through: the emergency sheet ([HANDOVER part 5](HANDOVER.md#5-the-emergency-sheet)),
   the sealed backup key, the promises card, and how to reach us. One copy at home, one somewhere else.
   - **Gap: the emergency sheet is copied out by hand.** Generate a filled-in record from the household's
     settings, printed and never saved.

## Phase 4: Migration

The longest and riskiest phase, done remotely over one to two weeks. Nothing is deleted from Google until the
family signs the verification report.

1. **Photos.** Import each person's Takeout with immich-go, then check every file against the export with
   `verify-takeout.py` ([RUNBOOK step 7](RUNBOOK.md#7-import-google-photos-and-verify)).
   - **Gap: run, check and retry by hand.** Our pilot needed a second run for 34 files, left about 6,000 Live
     Photo clips with no file extension, and created edited/original duplicates. Wrap it in one resumable
     `obento migrate photos` that handles all three.
   - **Gap: no iCloud path.** Most LA/OC families are on iPhone, and with "Optimize Storage" the originals
     aren't on the phone. Add an iCloud import (for example with icloudpd) before selling to iPhone households.
   - **Gap: two-parent duplicates.** Partner sharing and shared libraries put the same photo in two accounts.
     Pick one owner per photo and use Immich partner sharing.
2. **Files.** Copy Drive with rclone, check it, then upload into OpenCloud
   ([RUNBOOK step 8](RUNBOOK.md#8-import-google-drive-into-opencloud)). Run "Shared with me" and shared drives
   separately.
   - **Gap: each household needs its own Google Cloud OAuth client,** and the OpenCloud upload ran for days with
     noisy errors. Use one obento OAuth app, and speed up or batch the upload.
3. **Mail.** Import each account's mail-only Takeout, then keep it current with the `mail` module
   ([RUNBOOK: Mail archive](RUNBOOK.md#mail-archive-optional-after-step-6)). For the Private tier, move the
   inbox and address to Proton.
   - **Gap: about seven manual steps per account** (app password, IMAP setting, accounts file, setup, import,
     first full sync). Make it one command per account.
   - **Gap: no Proton path.** Proton's own import tool handles the move, but keeping the home copy current from
     Proton needs Proton Mail Bridge running on the server. Not built.
4. **Sharing audit, part 2.** Act on what the family marked in Phase 1: save what others shared with them,
   re-share from Immich and OpenCloud, and warn the people whose links will break.
   - **Gap: outside sharing doesn't work yet.** obento puts nothing on the internet, so grandparents can't open
     an Immich link. Build a public share-links page that exposes nothing else.
5. **Verification report.** Counts per person and service: found in Google, imported, explained exceptions. The
   family signs it.
   - **Gap: no report.** `verify-takeout.py` writes a missing-files list for photos only. Extend it to files and
     mail, and produce one readable report.

## Phase 5: Handoff and first 30 days

The install is done when the family can run without us and we can see that it's healthy without logging in.

1. **Google cleanup, only after sign-off.** Home tier: the family decides what, if anything, to delete; Google
   can stay as a guest. Private tier: delete Google Photos and Drive content, keep the account for sign-ins and
   anything shared with them.
2. **Remove temporary access.** Close anything opened for migration (shared folders, firewall ports, app
   tokens, Immich API keys) and delete the Takeout zips once the report is signed.
   - **Gap: temporary access is tracked in notes.** On our pilot, a Samba share and an open port were left
     waiting for cleanup. Have migration commands record what they open and close it at the end.
3. **First restore test.** Restore a sample of photos from B2 and send the family the result.
   - **Gap: the [quarterly restore test](RUNBOOK.md#quarterly-restore-test) is a manual command.** Automate it
     and email the family a short report each quarter.
4. **Lock down our access.** Switch our operator access to invite-only and turn on session recording, so the
   access promise is true from day 30.
   - **Gap: today the operator has standing root over Tailscale SSH.** Build a separate operator account,
     Tailscale rules the family can toggle, and logged sessions.
5. **Join the fleet.** The box reports in so we see silence, failed backups and full drives without waiting for
   the family to call.
   - **Gap: no fleet view.** Alerts go only to the family's phone, and a dead box sends nothing. How the fleet
     should work, and its own gap list, is in [FLEET.md](https://github.com/brandonkrull/obento-fleet/blob/main/FLEET.md).
6. **30-day call.** Walk through anything odd, confirm emergency access works, and set the care plan.

## Gap register

Twenty-three gaps, ranked by what they block. P1 items block selling at all or eat most of the install hours;
P2 items make each install slower or a promise weaker; P3 items are polish. "Built" means the code and its
docs exist and were tested against stand-ins; each still needs its first real run, and tamago goes first
wherever it can.

| Gap and proposed fix | Phase | Why it matters | Priority | Status |
| --- | --- | --- | --- | --- |
| One resumable `obento migrate photos`: retries, Live Photo clips, edited/original duplicates | 4 | The biggest hour sink in every install | P1 | Built (`obento migrate photos`); first real run: tamago's ~6,000 Live Photo clips |
| Pull Takeout straight from a cloud drive with rclone, waiting and resuming | 1, 4 | Replaces browser downloads and the temporary Samba share | P1 | Built (`obento takeout pull`); untested against real Takeout delivery |
| iCloud photo import (originals, Shared Library) | 4 | Most LA/OC families are on iPhone | P1 | Built (icloudpd, in `obento migrate photos --from icloud`); untested against real iCloud |
| Public share-links page that exposes nothing else | 4 | Without it, families keep Google just to share with grandparents | P1 | Built (module `share`: Immich Public Proxy over Tailscale Funnel); off by default, untested live |
| One verification report for photos, files and mail | 4 | Nothing gets deleted without the family's signature | P1 | Built (`obento report migration`); first report: tamago |
| Fleet heartbeat, backup-age check and one status page | 5 | A dead box sends no alerts; we'd find out from the family | P1 | Box side built (`HEARTBEAT_URL` ping, backup-age alert); the fleet view is in [FLEET.md](https://github.com/brandonkrull/obento-fleet/blob/main/FLEET.md) |
| Operator account, family-toggled Tailscale rules, session recording | 5 | Makes the "only when invited" promise true | P1 | Built (module `support`, policy template); recording is on the box, so not tamper-proof (Tailscale is retiring its recorder) |
| Ubuntu autoinstall USB and one-pass install with a Tailscale auth key | 2 | Removes RUNBOOK steps 1–2 and the second install run | P1 | Built (`make-autoinstall.sh`, `TAILSCALE_AUTHKEY`); not yet boot-tested on hardware |
| Mail archive set up with one command per account | 4 | About seven manual steps per account today | P2 | Built (`obento mail add`); untested against real Gmail |
| Generate `.env` from the intake; secrets kept in our vault | 2 | No hand-typed secrets, no copy-paste errors | P2 | Built (`household env`, Bitwarden CLI); untested against a real vault |
| `obento check` acceptance and health test | 2, 5 | One pass/fail at the bench and remotely | P2 | Built (`obento check`); first run: tamago |
| Pinned image versions; staged fleet updates, kernels and reboots | 5 | Today every box is updated by hand over SSH | P2 | Opt-in pins (`obento version --freeze`) and a canary procedure in the RUNBOOK; fleet rollout in [FLEET.md](https://github.com/brandonkrull/obento-fleet/blob/main/FLEET.md) |
| Automated quarterly restore test with a family report | 5 | Makes the "tested" promise run itself | P2 | Built (quarterly timer, report by alert and email); first run: tamago |
| Per-household device setup page with a QR code per person | 3 | Cuts install day and makes it work for non-technical family | P2 | Built (`household devices`); first pages: tamago |
| Scripted password import that shreds the export files | 3 | Plain-text password files must not linger | P2 | Built (`password-import.sh`, RAM disk); untested against a real vault |
| Sharing audit tool: Drive sharing via the API, guided Photos checklist | 1, 4 | Avoids breaking links people depend on | P2 | Built (`obento report sharing`, [SHARING-CHECKLIST.md](SHARING-CHECKLIST.md)); needs rclone 1.66+ |
| Account setup script: append-only B2 key, Tailscale tags and rules | 1 | Backs the backup and "if we go away" promises | P2 | B2 part built (`b2-setup.sh`: server key can't delete); Tailscale rules are a template (`modules/support`) |
| One obento Google OAuth app; faster OpenCloud upload | 4 | No per-household Google Cloud setup; uploads in hours, not days | P2 | Upload built (`obento drive upload`, rclone 1.76); the OAuth app itself is a Google verification step, documented |
| Proton Mail Bridge on the server for the Private tier | 4 | Keeps the home mail copy current after moving to Proton | P3 | Built (module `proton`); untested against a real Proton account |
| Household record generated from settings, printed, never saved | 3 | No hand-copied emergency sheet | P3 | Built (`household record`); first record: tamago |
| Migration commands record and close temporary access | 5 | Nothing left open after migration | P3 | Built (`obento access`); first entry: tamago's Samba share |
| Intake form that writes the household's settings | 1 | Discovery feeds straight into the build | P3 | Built (`household/intake.example.toml`) |
| Check the server keeps its LAN address; DNS fallback if it's down | 3 | Fewer "the internet is broken" calls | P3 | Built (`obento check`, `LAN_IP`); DNS fallback is a documented router choice |
