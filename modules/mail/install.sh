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
for f in users masters masters-send masters-calendar; do
  [[ -f "$SSD_DATA/mail/auth/$f" ]] || install -m 640 -o root -g 1000 /dev/null "$SSD_DATA/mail/auth/$f"
done

# Chat's mail search (mail-search in compose.yml): its program, restarted when it changes, and its settings,
# readable by its user (10002) only. 'sudo obento setup chat --mail <person>' fills in the login and tokens.
# Attachments it has read are kept in search-cache (its user's only), so each is read once.
install -d -m 755 "$SSD_DATA/mail/search-app"
install -d -m 700 -o 10002 -g 10002 "$SSD_DATA/mail/search-cache"
search_changed=0
for f in mail-search.py ocria-prompt.txt; do
  if ! cmp -s "$MODULE_DIR/$f" "$SSD_DATA/mail/search-app/$f"; then
    install -m 644 "$MODULE_DIR/$f" "$SSD_DATA/mail/search-app/$f"
    search_changed=1
  fi
done
if (( search_changed )); then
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

# Live mail for the mail app (mail-live in compose.yml): its program, restarted when it changes, and its settings,
# readable by its user (10004) only: each account with its password (below) and the keep login's password,
# made here once (dovecot.conf: <person>*keep may look, read and add, to keep a copy before a delete).
install -d -m 755 "$SSD_DATA/mail/live-app"
if ! cmp -s "$MODULE_DIR/mail-live.py" "$SSD_DATA/mail/live-app/mail-live.py"; then
  install -m 644 "$MODULE_DIR/mail-live.py" "$SSD_DATA/mail/live-app/mail-live.py"
  if docker ps --format '{{.Names}}' | grep -qx mail-live; then
    docker restart mail-live >/dev/null
    log "Restarted mail-live (program changed)"
  fi
fi
install -d -m 750 -o root -g 10004 "$SSD_DATA/mail/live"
# Where mail-live asks for an account's archive sync when new mail arrives (obento-mailsync-now.path, below).
install -d -m 700 -o 10004 -g 10004 "$SSD_DATA/mail/live-signal"
if [[ ! -s "$SSD_DATA/mail/live/keep-secret" ]] || ! grep -q '^keep:' "$SSD_DATA/mail/auth/masters"; then
  ( source "$MODULE_DIR/accounts.sh"
    install -m 640 -o root -g 10004 /dev/null "$SSD_DATA/mail/live/keep-secret"
    openssl rand -base64 32 | tr -d '\n' > "$SSD_DATA/mail/live/keep-secret"
    set_hash "$SSD_DATA/mail/auth/masters" keep "$(hash_line keep "$(cat "$SSD_DATA/mail/live/keep-secret")")" )
  log "Made the mail app's keep login (copies mail into the archive before a delete)"
fi

# Which Gmail accounts go where, with their app passwords: ~/obento/mail-accounts (not in git), root only here.
if [[ -f "$REPO_DIR/mail-accounts" ]]; then
  install -m 600 "$REPO_DIR/mail-accounts" /etc/obento/mail-accounts
else
  warn "No mail-accounts in $REPO_DIR: copy mail-accounts.example to mail-accounts there and fill it in (RUNBOOK \"Mail archive\")."
fi

# Writing mail (mail-send in compose.yml): Postfix's settings and start script and its maps from mail-accounts
# (the passwords, root only), restarted when they change. The mail app (webmail) and Chat get the list of which
# folder is which address (no passwords).
# put <mode> <owner> <group> <source> <target>: copy when different; says (status 0) whether it copied.
put() { cmp -s "$4" "$5" && return 1; install -m "$1" -o "$2" -g "$3" "$4" "$5"; }
install -d -m 755 "$SSD_DATA/mail/send-app"
install -d -m 700 "$SSD_DATA/mail/send"
send_changed="" live_changed=""
put 644 root root "$MODULE_DIR/mail-send.cf" "$SSD_DATA/mail/send-app/mail-send.cf" && send_changed=1
put 755 root root "$MODULE_DIR/mail-send.sh" "$SSD_DATA/mail/send-app/mail-send.sh" && send_changed=1
# The mail app's settings, readable by its user (10003) only: the account list (below) and the key that seals
# people's sign-ins in their browsers, made once (a new key signs everyone out).
install -d -m 750 -o root -g 10003 "$SSD_DATA/mail/web"
if [[ ! -s "$SSD_DATA/mail/web/secret" ]]; then
  ( umask 077; head -c 32 /dev/urandom > "$SSD_DATA/mail/web/secret" )
  chown root:10003 "$SSD_DATA/mail/web/secret"
  chmod 640 "$SSD_DATA/mail/web/secret"
fi
maps="$(mktemp -d)"
if [[ -f /etc/obento/mail-accounts ]] \
   && ( source "$MODULE_DIR/accounts.sh"; MAIL_ACCOUNTS=/etc/obento/mail-accounts read_accounts && write_send_maps "$maps" ); then
  for map in transport sasl_passwd sender_login; do
    put 600 root root "$maps/$map" "$SSD_DATA/mail/send/$map" && send_changed=1
  done
  # Each person's unified folder (dovecot.conf, namespace virtual): every folder but Drafts, all messages.
  printf '*\n-Drafts\n-Unified/*\n  all\n' > "$maps/dovecot-virtual"
  cut -d' ' -f1 "$maps/accounts" | sort -u | while read -r person; do
    install -d -m 700 -o 1000 -g 1000 "$MAIL_DIR/$person" "$MAIL_DIR/$person/virtual" "$MAIL_DIR/$person/virtual/All mail"
    put 600 1000 1000 "$maps/dovecot-virtual" "$MAIL_DIR/$person/virtual/All mail/dovecot-virtual" || true
  done
  put 640 root 10002 "$maps/accounts" "$SSD_DATA/mail/search/accounts" || true
  put 640 root 10003 "$maps/accounts" "$SSD_DATA/mail/web/accounts" || true
  ( source "$MODULE_DIR/accounts.sh"; MAIL_ACCOUNTS=/etc/obento/mail-accounts read_accounts && write_live_accounts "$maps/live" )
  put 640 root 10004 "$maps/live" "$SSD_DATA/mail/live/accounts" && live_changed=1
else
  [[ ! -f /etc/obento/mail-accounts ]] || warn "Sending keeps its previous settings until mail-accounts is fixed (above)."
  for map in transport sasl_passwd sender_login; do
    [[ -f "$SSD_DATA/mail/send/$map" ]] || install -m 600 /dev/null "$SSD_DATA/mail/send/$map"
  done
  [[ -f "$SSD_DATA/mail/web/accounts" ]] || install -m 640 -o root -g 10003 /dev/null "$SSD_DATA/mail/web/accounts"
  [[ -f "$SSD_DATA/mail/live/accounts" ]] || install -m 640 -o root -g 10004 /dev/null "$SSD_DATA/mail/live/accounts"
  [[ -f "$SSD_DATA/mail/search/accounts" ]] || install -m 640 -o root -g 10002 /dev/null "$SSD_DATA/mail/search/accounts"
fi
rm -rf "$maps"
if [[ -n "$send_changed" ]] && docker ps --format '{{.Names}}' | grep -qx mail-send; then
  docker restart mail-send >/dev/null
  log "Restarted mail-send (settings changed)"
fi
# mail-live reads its account list at each request; a restart drops connections made with old passwords.
if [[ -n "$live_changed" ]] && docker ps --format '{{.Names}}' | grep -qx mail-live; then
  docker restart mail-live >/dev/null
fi
# Roundcube's settings and database, from before the mail app replaced it (2026-12): nothing reads them now.
# Left in place; RUNBOOK "Mail archive" says when they can go.

# Every 5 minutes: new Gmail messages into the archive; and right away for an account mail-live heard new mail
# for (the path unit watches the folder it leaves a file in, which follows the data to /tank).
for u in obento-mailsync.service obento-mailsync.timer obento-mailsync-now.service; do
  install_conf 644 root "$MODULE_DIR/$u" "/etc/systemd/system/$u"
done
mailsync_path="$(mktemp)"
sed "s|@SIGNAL@|$SSD_DATA/mail/live-signal|" "$MODULE_DIR/obento-mailsync-now.path" > "$mailsync_path"
install_conf 644 root "$mailsync_path" /etc/systemd/system/obento-mailsync-now.path
rm -f "$mailsync_path"
systemctl daemon-reload
systemctl enable --now obento-mailsync.timer obento-mailsync-now.path
restart_if_stale obento-mailsync-now.path /etc/systemd/system/obento-mailsync-now.path
