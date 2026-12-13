# shellcheck shell=bash
# Module mail: run by install.sh (helpers from install.sh and scripts/lib.sh; MODULE_DIR is this folder).
log "Mail archive: after 'obento up', 'sudo obento setup mail' sets the passwords (RUNBOOK \"Mail archive\")"

# The archive itself: its own pool dataset (snapshots, backup), owned by Dovecot (vmail, 1000:1000).
MAIL_DIR="${MAIL_LOCATION:-$SSD_DATA/mail/data}"
if [[ "$MAIL_DIR" == "/$POOL_NAME/mail" ]] && zpool list "$POOL_NAME" >/dev/null 2>&1 \
   && ! zfs list "$POOL_NAME/mail" >/dev/null 2>&1; then
  log "Creating dataset $POOL_NAME/mail"
  zfs create "$POOL_NAME/mail"
fi
install -d -m 700 -o 1000 -g 1000 "$MAIL_DIR"

# Dovecot's settings (they replace the image's conf.d); restart it when they change.
install -d -m 755 "$SSD_DATA/mail" "$SSD_DATA/mail/conf.d"
if ! cmp -s "$MODULE_DIR/dovecot.conf" "$SSD_DATA/mail/conf.d/obento.conf"; then
  install -m 644 "$MODULE_DIR/dovecot.conf" "$SSD_DATA/mail/conf.d/obento.conf"
  if docker ps --format '{{.Names}}' | grep -qx dovecot; then
    docker restart dovecot >/dev/null
    log "Restarted dovecot (settings changed)"
    # mail-send checks passwords through Dovecot and would fail its next sign-in after the restart.
    if docker ps --format '{{.Names}}' | grep -qx mail-send; then docker restart mail-send >/dev/null; fi
  fi
fi
# Password hashes, readable by Dovecot (1000) but not other users. 'obento setup mail' fills them in.
install -d -m 750 -o root -g 1000 "$SSD_DATA/mail/auth"
for f in users masters masters-send; do
  [[ -f "$SSD_DATA/mail/auth/$f" ]] || install -m 640 -o root -g 1000 /dev/null "$SSD_DATA/mail/auth/$f"
done
install -d -m 755 -o 33 -g 33 "$SSD_DATA/roundcube"

# Chat's mail search (mail-search in compose.yml): its program, restarted when it changes, and its settings,
# readable by its user (10002) only. 'sudo obento setup chat --mail <person>' fills in the login and tokens.
install -d -m 755 "$SSD_DATA/mail/search-app"
if ! cmp -s "$MODULE_DIR/mail-search.py" "$SSD_DATA/mail/search-app/mail-search.py"; then
  install -m 644 "$MODULE_DIR/mail-search.py" "$SSD_DATA/mail/search-app/mail-search.py"
  if docker ps --format '{{.Names}}' | grep -qx mail-search; then
    docker restart mail-search >/dev/null
    log "Restarted mail-search (program changed)"
  fi
fi
install -d -m 750 -o root -g 10002 "$SSD_DATA/mail/search"
[[ -f "$SSD_DATA/mail/search/tokens" ]] || install -m 640 -o root -g 10002 /dev/null "$SSD_DATA/mail/search/tokens"
install -d -m 755 /opt/obento/generated
search_env="$(mktemp)"
printf 'MAIL_WEB_URL=https://%s.%s\n' "$(host_name mail)" "$APPS_DOMAIN" > "$search_env"
install_conf 644 root "$search_env" /opt/obento/generated/mail-search.env
rm -f "$search_env"

# Which Gmail accounts go where, with their app passwords: ~/obento/mail-accounts (not in git), root only here.
if [[ -f "$REPO_DIR/mail-accounts" ]]; then
  install -m 600 "$REPO_DIR/mail-accounts" /etc/obento/mail-accounts
else
  warn "No mail-accounts in $REPO_DIR: copy mail-accounts.example to mail-accounts there and fill it in (RUNBOOK \"Mail archive\")."
fi

# Writing mail (mail-send in compose.yml, and the webmail): Postfix's settings and start script, its maps from
# mail-accounts (the passwords, root only), the webmail's settings and identities, and Chat's list of which
# folder is which address. mail-send and the webmail restart when theirs change.
# put <mode> <owner> <group> <source> <target>: copy when different; says (status 0) whether it copied.
put() { cmp -s "$4" "$5" && return 1; install -m "$1" -o "$2" -g "$3" "$4" "$5"; }
install -d -m 755 "$SSD_DATA/mail/send-app" "$SSD_DATA/mail/webmail"
install -d -m 700 "$SSD_DATA/mail/send"
send_changed="" webmail_changed=""
put 644 root root "$MODULE_DIR/mail-send.cf" "$SSD_DATA/mail/send-app/mail-send.cf" && send_changed=1
put 755 root root "$MODULE_DIR/mail-send.sh" "$SSD_DATA/mail/send-app/mail-send.sh" && send_changed=1
put 644 root root "$MODULE_DIR/roundcube.php" "$SSD_DATA/mail/webmail/obento.php" && webmail_changed=1
# Written in place (cp keeps the file), as the webmail mounts this one file and wouldn't see a new one.
if ! cmp -s "$MODULE_DIR/roundcube-start.php" "$SSD_DATA/mail/webmail/obento_start.php"; then
  cp "$MODULE_DIR/roundcube-start.php" "$SSD_DATA/mail/webmail/obento_start.php"
  chmod 644 "$SSD_DATA/mail/webmail/obento_start.php"
  webmail_changed=1
fi
maps="$(mktemp -d)"
if [[ -f /etc/obento/mail-accounts ]] \
   && ( source "$MODULE_DIR/accounts.sh"; MAIL_ACCOUNTS=/etc/obento/mail-accounts read_accounts && write_send_maps "$maps" ); then
  for map in transport sasl_passwd sender_login; do
    put 600 root root "$maps/$map" "$SSD_DATA/mail/send/$map" && send_changed=1
  done
  put 644 root root "$maps/virtuser" "$SSD_DATA/mail/webmail/virtuser" || true
  # Each person's unified folder (dovecot.conf, namespace virtual): every folder but Drafts, all messages.
  printf '*\n-Drafts\n-Unified/*\n  all\n' > "$maps/dovecot-virtual"
  cut -d' ' -f1 "$maps/accounts" | sort -u | while read -r person; do
    install -d -m 700 -o 1000 -g 1000 "$MAIL_DIR/$person" "$MAIL_DIR/$person/virtual" "$MAIL_DIR/$person/virtual/All mail"
    put 600 1000 1000 "$maps/dovecot-virtual" "$MAIL_DIR/$person/virtual/All mail/dovecot-virtual" || true
  done
  put 640 root 10002 "$maps/accounts" "$SSD_DATA/mail/search/accounts" || true
else
  [[ ! -f /etc/obento/mail-accounts ]] || warn "Sending keeps its previous settings until mail-accounts is fixed (above)."
  for map in transport sasl_passwd sender_login; do
    [[ -f "$SSD_DATA/mail/send/$map" ]] || install -m 600 /dev/null "$SSD_DATA/mail/send/$map"
  done
  [[ -f "$SSD_DATA/mail/webmail/virtuser" ]] || install -m 644 /dev/null "$SSD_DATA/mail/webmail/virtuser"
  [[ -f "$SSD_DATA/mail/search/accounts" ]] || install -m 640 -o root -g 10002 /dev/null "$SSD_DATA/mail/search/accounts"
fi
rm -rf "$maps"
for app in ${send_changed:+mail-send} ${webmail_changed:+roundcube}; do
  if docker ps --format '{{.Names}}' | grep -qx "$app"; then
    docker restart "$app" >/dev/null
    log "Restarted $app (settings changed)"
  fi
done

# Every 5 minutes: new Gmail messages into the archive.
for u in obento-mailsync.service obento-mailsync.timer; do
  install_conf 644 root "$MODULE_DIR/$u" "/etc/systemd/system/$u"
done
systemctl daemon-reload
systemctl enable --now obento-mailsync.timer
