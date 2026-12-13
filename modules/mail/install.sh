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
  fi
fi
# Password hashes, readable by Dovecot (1000) but not other users. 'obento setup mail' fills them in.
install -d -m 750 -o root -g 1000 "$SSD_DATA/mail/auth"
for f in users masters; do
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

# Every 30 minutes: new Gmail messages into the archive.
for u in obento-mailsync.service obento-mailsync.timer; do
  install_conf 644 root "$MODULE_DIR/$u" "/etc/systemd/system/$u"
done
systemctl daemon-reload
systemctl enable --now obento-mailsync.timer
