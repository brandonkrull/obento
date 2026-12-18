# Mail app: the family's mail in the browser

Purpose: The mail app at `https://mail.<APPS_DOMAIN>`: each person's real inboxes (in conversations, with
archive, delete, read, star, labels and spam done in Gmail or the account's own server), their mail archive
(All mail, each account, Drafts), search, reading, and writing, replying and forwarding from their own accounts.
A small Next.js app in the Obento look that replaced Roundcube.

Owner: The mail module (`modules/mail`), which builds and runs it as the `webmail` container and owns its route,
its settings and the archive it reads.

Authority: This folder is the app's source. Mail lives in Dovecot and with each provider, is reached live through
mail-live (`modules/mail/mail-live.py`, which alone holds the accounts' passwords) and goes out through
mail-send; the app keeps none of it. Which accounts are whose comes from `/config/accounts` and the sign-in key from `/config/secret`, both
written by `modules/mail/install.sh`; edit `mail-accounts`, never the generated files.

Retention: Source only. `node_modules/`, `.next/` and `dev/run/` are generated and safe to delete. The container
keeps no data: it runs read-only, and sign-ins live in each browser's cookie.

## How it works

- `src/mail/`: the rules, free of React, IMAP and HTTP, each with tests. `folders.ts` orders and names folders
  (All mail, the accounts by address, Drafts; Dovecot's empty INBOX, Sent, Junk and Trash hidden); `search.ts`
  reads the search box (`from:`, `to:`, `subject:`, `"phrases"`, `is:unread`, `is:starred`); `html.ts` cleans
  a message's HTML; `compose.ts` starts replies and forwards; `session.ts` seals the sign-in cookie; `links.ts`
  is the app's addresses, including Roundcube's old ones, which Chat's earlier answers carry.
- `src/server/`: the one place that touches the computer. `archive.ts` signs in to Dovecot as the person (so
  Dovecot's rules decide what they may do) with one connection per request, and sorts by arrival with IMAP
  SORT (through ImapFlow's command runner, which has no SORT method: pinned with ImapFlow, covered by the
  walkthrough below); `outgoing.ts` sends through mail-send as the person; `mail.ts` composes settings, the key,
  the account list and sessions; `pages.ts` turns the archive's answers into "sign in again", 404 or "can't be
  reached".
- A message's HTML gets three layers: `sanitize-html` keeps only formatting (no scripts, forms, frames, SVG,
  event handlers or `javascript:` links); a content security policy inside the document blocks every load
  except pictures carried in the message, until the person chooses **Show pictures**; and it's shown in a
  sandboxed frame without `allow-scripts` (`allow-same-origin` only lets the page measure its height).
- Live inboxes: `src/server/live.ts` asks mail-live as the person (HTTP Basic with their archive name and
  password, which mail-live checks with Dovecot): `/inbox` (all accounts, or one), `/c/<account>/<thread>` (a
  conversation; opening it marks it read), `/live-attachment/...`, and `app/live/actions.ts` for the changes
  (chosen in the list as `<account>:<thread>`, `src/mail/selection.ts`). Without `MAIL_LIVE_URL` the app shows
  the archive only and opens on All mail. mail-live keeps a copy in the archive before anything is deleted, and
  refuses the delete when it can't (see its own docstring and `modules/mail/tests/test_mail_live.py`).
- Attachments: pictures show as previews, and PDF, plain text, sound and video open in a new tab
  (`src/mail/attachments.ts`: `inline` with `nosniff`, text always as plain text, a sandbox policy for all but
  PDF, whose viewer it would turn off). HTML, SVG, XML and everything else are only ever downloads, never shown
  at the app's own address, where they could run as part of it.
- Keyboard shortcuts as in Gmail (`src/mail/shortcuts.ts`, `components/Shortcuts.tsx`, listed behind `?`):
  pages mark what a key does with `data-shortcut="<key>"` on a link or button, and list rows carry `data-row`
  for j and k. The listener sits in the root layout so it keeps working while pages change. ⌘ Enter (Ctrl
  Enter) sends from the compose form.
- The icon (`src/app/icon.svg`, and `apple-icon.png` for phones' home screens, a 180 px rendering of it on a
  square) and `manifest.ts` let people add the app to a phone's home screen.
- Sign-ins: the person's archive name and password, sealed (AES-256-GCM) in an `httpOnly`, `SameSite=Lax`
  cookie, `Secure` behind Traefik, for 30 days and renewed as they use it. Dovecot and mail-send check the
  password on every request, so a changed password ends the session at the next page.
- Sending: only from the person's addresses that `accounts` marks as able to send, up to 18 MB of attachments
  (mail-send takes 25 MB after encoding). No sent copy is saved: the provider keeps it and the sync brings it
  back. Drafts are saved in the archive's Drafts, the one folder people can change.
- Words on screen follow `docs/BRAND-BRIEF.md`: plain, warm, "the computer", never "server".

Dependencies are `next`, `react`, `react-dom`, `lucide-react`, `imapflow`, `mailparser`, `nodemailer` and
`sanitize-html`, plus build and test tools. All are permissively licensed (MIT, MIT-0); Next's optional `sharp`
is removed from the image.

## Run it locally

`dev/` runs a small archive with the module's real Dovecot settings and mail-send, and Mailpit standing in for
Gmail's outgoing server; `dev/live.sh` adds two fake Gmail-like accounts (`modules/mail/tests/fake_gmail.py`, which
speaks Gmail's conversations, labels and search) and mail-live in front of them (Gmail on 31993, Work, a plain IMAP
account to mail-live, on 31994, mail-live on 31808). People are `alex` / `alex-password` and `sam` / `sam-password`; Mailpit is at http://127.0.0.1:38025:

```sh
cd modules/mail/web
npm ci
npm test && npm run typecheck && npm run lint
sh dev/up.sh                    # Docker: dovecot, mail-send, mailpit, and some mail
sh dev/live.sh &                # the fake accounts and mail-live (python3)
python3 -I -m unittest discover -s ../tests   # mail-live's tests (the archive ones need dev/up.sh)
mkdir -p dev/run/config && cp dev/run/accounts dev/run/config/ && head -c 32 /dev/urandom > dev/run/config/secret
npm run build
PORT=8090 HOSTNAME=127.0.0.1 MAIL_IMAP_HOST=127.0.0.1 MAIL_SMTP_HOST=127.0.0.1 MAIL_SMTP_PORT=31587 \
  MAIL_LIVE_URL=http://127.0.0.1:31808 MAIL_CONFIG=$PWD/dev/run/config npm start
```

Open http://127.0.0.1:8090/. `docker compose -f dev/compose.yml down` stops the archive; `rm -rf dev/run` starts
it over.

Before a change goes in, walk through it in a browser against `dev/`: the inbox (both accounts, then one), a
conversation (labels added and removed, star, reply lands back in it), archive with e, delete with # (the Gmail
one is kept in All mail first; the Work one is refused, as the test archive has no Work/INBOX), sign in (and a wrong password), a folder,
paging, search, the HTML test message (nothing from `tracker.example.net` loads before **Show pictures**), an
attachment, reply and send (it arrives in Mailpit), a draft saved and sent, and a phone-width page.

## On the computer

`obento up` builds the image from this folder (`Dockerfile`: `npm ci`, an offline `next build`, a standalone
runner on `node:24-alpine`) and runs it as user 10003 on a read-only root filesystem, on Docker's network beside
`dovecot` and `mail-send`, published on `127.0.0.1:8090` for Traefik. Settings: `MAIL_IMAP_HOST`,
`MAIL_IMAP_PORT`, `MAIL_SMTP_HOST`, `MAIL_SMTP_PORT`, `MAIL_LIVE_URL`, `MAIL_CONFIG` and `TZ` (in
`modules/mail/compose.yml`).
