#!/usr/bin/env bash
# Joining the tailnet without a second install run. Sourced by install.sh (after lib.sh); don't run it.
#
# With a one-time auth key, install.sh joins the tailnet itself, so the HTTPS addresses are set up in the same
# run. The key comes from TAILSCALE_AUTHKEY in .env or, kept out of .env, the root-only file below. Once the
# server is on a tailnet the key is forgotten: blanked in both copies of .env and the file deleted. Without a
# key nothing here does anything, and 'sudo tailscale up --ssh' by hand works as before.

TS_AUTHKEY_FILE="${TS_AUTHKEY_FILE:-/etc/obento/tailscale-authkey}"

tailscale_joined() { tailscale status >/dev/null 2>&1; }

# tailscale_join: 'tailscale up --ssh' with the auth key (and TAILSCALE_TAGS, e.g. tag:obento) when this
# server isn't on a tailnet yet. The key goes to tailscale as a file, so it never shows in the process list.
tailscale_join() {
  local keyfile tmp="" tags=() rc=0
  tailscale_joined && return 0
  if [[ -n "${TAILSCALE_AUTHKEY:-}" ]]; then
    tmp="$(mktemp)"   # mode 600
    printf '%s\n' "$TAILSCALE_AUTHKEY" > "$tmp"
    keyfile="$tmp"
  elif [[ -s "$TS_AUTHKEY_FILE" ]]; then
    keyfile="$TS_AUTHKEY_FILE"
  else
    return 0
  fi
  [[ -n "${TAILSCALE_TAGS:-}" ]] && tags=(--advertise-tags="$TAILSCALE_TAGS")
  log "Joining the tailnet with the auth key${TAILSCALE_TAGS:+ (tags $TAILSCALE_TAGS)}"
  timeout 120 tailscale up --ssh --auth-key="file:$keyfile" "${tags[@]}" || rc=$?
  [[ -z "$tmp" ]] || rm -f "$tmp"
  (( rc == 0 )) || warn "Couldn't join the tailnet with the auth key (expired, used up, or tags it doesn't allow?). Make a new key, or run 'sudo tailscale up --ssh', then re-run install.sh."
}

# tailscale_forget_key <env file...>: once on a tailnet, blank TAILSCALE_AUTHKEY in these files and delete the
# key file, so a used (or unneeded) key doesn't stay on the server. Files without a key aren't touched.
tailscale_forget_key() {
  local f
  tailscale_joined || return 0
  for f in "$@"; do
    [[ -f "$f" ]] || continue
    grep -q '^TAILSCALE_AUTHKEY=..*' "$f" || continue
    sed -i 's/^TAILSCALE_AUTHKEY=.*/TAILSCALE_AUTHKEY=/' "$f"
    log "Removed the Tailscale auth key from $f (on the tailnet now; it's not needed again)"
  done
  if [[ -e "$TS_AUTHKEY_FILE" ]]; then
    rm -f "$TS_AUTHKEY_FILE"
    log "Removed $TS_AUTHKEY_FILE"
  fi
  TAILSCALE_AUTHKEY=""
}
