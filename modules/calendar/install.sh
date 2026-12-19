# shellcheck shell=bash
# Module calendar: run by install.sh (helpers from install.sh and scripts/lib.sh; MODULE_DIR is this folder).
# Radicale's data, the calendar sync's login, each person's calendars and the sync timer. RUNBOOK "Calendars".

calendar_dir="${CALENDAR_DATA:-$SSD_DATA/calendar}"
calendar_root="$calendar_dir/collections/collection-root"
# Radicale runs as 10005 and owns the calendars; the sync's state and login are root's (calendar-sync.sh).
install -d -m 755 "$calendar_dir"
install -d -m 750 -o 10005 -g 10005 "$calendar_dir/collections" "$calendar_root"
install -d -m 700 "$calendar_dir/sync"

# The calendar sync's login, <person>*calsync: Dovecot allows it for Radicale only (dovecot.conf, protocol
# radicale), so it can change calendars but never read mail. Made once; its hash goes into masters-calendar.
if [[ ! -s "$calendar_dir/sync/calsync-secret" ]] || ! grep -q '^calsync:' "$SSD_DATA/mail/auth/masters-calendar" 2>/dev/null; then
  ( source "$(dirname "$MODULE_DIR")/mail/accounts.sh"
    install -m 600 /dev/null "$calendar_dir/sync/calsync-secret"
    openssl rand -base64 32 | tr -d '\n' > "$calendar_dir/sync/calsync-secret"
    set_hash "$SSD_DATA/mail/auth/masters-calendar" calsync "$(hash_line calsync "$(cat "$calendar_dir/sync/calsync-secret")")" )
  log "Made the calendar sync's login (changes calendars only)"
fi

# props <file> <json>: a calendar's name and colour, written only when it's new (people may rename it).
calendar_props() {
  [[ -f "$1" ]] && return 0
  printf '%s' "$2" > "$1"
}

# The Family calendar, shared by everyone: one calendar, linked into each person's list as "family", so it shows
# on every phone with the person's own sign-in. Each person also gets their own Calendar.
install -d -m 750 -o 10005 -g 10005 "$calendar_root/family" "$calendar_root/family/calendar"
calendar_props "$calendar_root/family/calendar/.Radicale.props" \
  '{"tag": "VCALENDAR", "D:displayname": "Family", "ICAL:calendar-color": "#2f855aff"}'
if [[ -f /etc/obento/mail-accounts ]]; then
  while read -r person; do
    [[ "$person" =~ ^[a-z0-9._-]+$ ]] || continue
    install -d -m 750 -o 10005 -g 10005 "$calendar_root/$person"
    if [[ ! -e "$calendar_root/$person/calendar" ]]; then
      install -d -m 750 -o 10005 -g 10005 "$calendar_root/$person/calendar"
      calendar_props "$calendar_root/$person/calendar/.Radicale.props" '{"tag": "VCALENDAR", "D:displayname": "Calendar"}'
      log "Made $person's calendar"
    fi
    [[ -e "$calendar_root/$person/family" ]] || ln -s ../family/calendar "$calendar_root/$person/family"
  done < <( source "$(dirname "$MODULE_DIR")/mail/accounts.sh"; MAIL_ACCOUNTS=/etc/obento/mail-accounts read_accounts && account_people )
fi
chown -R -h 10005:10005 "$calendar_root"

# Google calendars, both ways, every 5 minutes (calendar-sync.sh), with the accounts' app passwords from
# mail-accounts. CALENDAR_GOOGLE=off leaves Google alone.
for u in obento-calsync.service obento-calsync.timer; do
  install_conf 644 root "$MODULE_DIR/$u" "/etc/systemd/system/$u"
done
systemctl daemon-reload
systemctl enable --now obento-calsync.timer
