#!/bin/sh
# Starts the local mail archive for the mail app (dev/compose.yml) with two people and some mail:
#   alex / alex-password   folders Gmail (alex@example.com) and Work (alex@work.example, can't send)
#   sam  / sam-password    folder Gmail (sam@example.com)
# and the calendar server (module calendar) at http://127.0.0.1:35232, signed in the same way.
# The sync login (person*sync, sync-password) fills the folders. Run from modules/mail/web: sh dev/up.sh
set -eu
cd "$(dirname "$0")"
run=run
mkdir -p "$run/auth" "$run/vmail" "$run/send-app" "$run/send"
printf '%s\n' 'alex:{PLAIN}alex-password::::' 'sam:{PLAIN}sam-password::::' > "$run/auth/users"
printf '%s\n' 'sync:{PLAIN}sync-password::::' 'keep:{PLAIN}keep-password::::' 'search:{PLAIN}search-password::::' > "$run/auth/masters"
: > "$run/auth/masters-send"
# The calendar sync's login (module calendar), for Radicale only.
printf '%s\n' 'calsync:{PLAIN}calsync-password::::' > "$run/auth/masters-calendar"
mkdir -p "$run/calendar/collections/collection-root"
chmod -R a+rwX "$run/calendar"
# mail-send as on the computer, except that the "provider" (Mailpit) has no TLS.
cp ../../mail-send.sh "$run/send-app/"
{ cat ../../mail-send.cf; printf '%s\n' 'smtp_tls_security_level = none' 'smtp_sasl_security_options ='; } > "$run/send-app/mail-send.cf"
printf '%s\n' 'alex@example.com smtp:[mailpit]:1025' 'sam@example.com smtp:[mailpit]:1025' > "$run/send/transport"
printf '%s\n' 'alex@example.com alex@example.com:x' 'sam@example.com sam@example.com:x' > "$run/send/sasl_passwd"
printf '%s\n' 'alex@example.com alex' 'sam@example.com sam' > "$run/send/sender_login"
# What install.sh writes for the mail app: person, folder, address, whether it can send.
printf '%s\n' 'alex Gmail alex@example.com yes' 'alex Work alex@work.example no' 'sam Gmail sam@example.com yes' > "$run/accounts"
# Each person's unified folder, as install.sh writes it.
for person in alex sam; do
  mkdir -p "$run/vmail/$person/virtual/All mail"
  printf '*\n-Drafts\n-Unified/*\n  all\n' > "$run/vmail/$person/virtual/All mail/dovecot-virtual"
done
chmod -R a+rwX "$run/vmail"
docker compose up -d --build --wait
node seed.mjs
