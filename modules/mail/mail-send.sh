#!/bin/sh
# Starts Postfix for sending from the archive (module mail; mail-send in compose.yml): its settings from
# /obento (mail-send.cf, copied by install.sh) and the maps from /maps (written by install.sh from mail-accounts,
# root only), then Postfix in the foreground with its log on stdout.
set -eu
cp /obento/mail-send.cf /etc/postfix/main.cf
mkdir -p /etc/postfix/obento
for map in transport sasl_passwd sender_login; do
  install -m 600 "/maps/$map" "/etc/postfix/obento/$map"
  postmap "lmdb:/etc/postfix/obento/$map"
done
# Submission on 587 for the webmail and Chat, on Docker's network only; implicit TLS (smtps) for providers on 465.
postconf -M submission/inet="submission inet n - n - - smtpd"
postconf -M smtps/unix="smtps unix - - n - - smtp -o smtp_tls_wrappermode=yes"
postconf -M -X smtp/inet
exec postfix start-fg
