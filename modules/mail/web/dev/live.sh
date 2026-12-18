#!/bin/sh
# Live mail for the local test setup (after dev/up.sh): two fake Gmail-like servers (../tests/fake_gmail.py) for
# alex's accounts, Gmail on 31993 and Work on 31994 (a plain IMAP server to mail-live, without labels), and
# mail-live on 31808 in front of them. Stops them all on Ctrl-C. Start the app with MAIL_LIVE_URL=http://127.0.0.1:31808.
# New mail by hand: kill -USR1 on a fake (lsof -ti tcp:31993 -sTCP:LISTEN); mail-live then leaves a file in
# run/live-signal, where the computer's path unit would start the archive sync. FAKE_DELAY=0.15 makes each fake
# answer take as long as Gmail's do over the internet.
set -eu
cd "$(dirname "$0")"
mkdir -p run/live run/live-signal
printf 'alex\tGmail\talex@example.com\tgmail\tapp-password\nalex\tWork\talex@work.example\t127.0.0.1:31994\twork-password\n' > run/live/accounts
printf 'keep-password\n' > run/live/keep-secret
trap 'kill 0' INT TERM EXIT
python3 -I ../../tests/fake_gmail.py --port 31993 --address alex@example.com --password app-password --delay "${FAKE_DELAY:-0}" &
python3 -I ../../tests/fake_gmail.py --port 31994 --address alex@work.example --password work-password --delay "${FAKE_DELAY:-0}" &
sleep 1
MAIL_LIVE_CONFIG=run/live MAIL_LIVE_SIGNAL=run/live-signal MAIL_LIVE_PLAIN=1 MAIL_LIVE_GMAIL=127.0.0.1:31993 MAIL_LIVE_ARCHIVE=127.0.0.1:31143 \
  MAIL_LIVE_PORT=31808 python3 -I ../../mail-live.py &
wait
