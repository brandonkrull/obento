#!/usr/bin/env python3
"""Keeps each person's Google calendars and their copies in Radicale in step, both ways (module calendar).

Run by calendar-sync.sh (obento-calsync.timer, every 5 minutes) in the calendar image, as Radicale's user, with:
  /run/sync/accounts       person, folder, address (tab-separated), one Gmail account a line
  /run/sync/pw-<n>         that account's app password (line n of accounts, from 1)
  /run/sync/calsync        the calendar sync's password: it signs in to Radicale as <person>*calsync
  /status                  vdirsyncer's memory of what it last saw, kept between runs
For each account: the calendars Google lists for it, each copied to <person>/google-<folder>-<name> in Radicale
(made the first time, named and coloured as in Google), then vdirsyncer syncs every pair. A change on either side
reaches the other; when both changed the same event, Google's wins. Calendars someone else shares read-only
(holidays, a colleague's) stay read-only: a change made to the copy is put back. A calendar gone from Google
keeps its copy here.

Google's current CalDAV address wants OAuth; its older one (CALENDAR_GOOGLE_URL) still takes app passwords
(owner's test, 2026-12-18). Google calls it deprecated: when it refuses, this says so and the host script alerts.

Prints one line per account for calendar-sync.sh: "ok <person>/<folder> <calendars>" or
"fail <person>/<folder> <reason>". With --list it only shows what it would sync.
"""
import hashlib
import json
import os
import re
import subprocess
import sys
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from base64 import b64encode

SYNC = os.environ.get("CALENDAR_SYNC_DIR", "/run/sync")
STATUS = os.environ.get("CALENDAR_SYNC_STATUS", "/status")
RADICALE = os.environ.get("CALENDAR_RADICALE_URL", "http://radicale:5232").rstrip("/")
# {address} is the account's address. Its children are the account's calendars.
GOOGLE_URL = os.environ.get("CALENDAR_GOOGLE_URL", "https://www.google.com/calendar/dav/{address}/user/")
TIMEOUT = 60
NS = {"d": "DAV:", "c": "urn:ietf:params:xml:ns:caldav", "a": "http://apple.com/ns/ical/"}

LIST_BODY = b"""<?xml version="1.0" encoding="utf-8"?>
<d:propfind xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:a="http://apple.com/ns/ical/">
  <d:prop><d:resourcetype/><d:displayname/><a:calendar-color/><d:current-user-privilege-set/>
  <c:supported-calendar-component-set/></d:prop>
</d:propfind>"""


class Refused(Exception):
    pass


def request(method, url, user, password, body=None, depth=None, content_type="application/xml; charset=utf-8"):
    headers = {"Authorization": "Basic " + b64encode(f"{user}:{password}".encode()).decode()}
    if body is not None:
        headers["Content-Type"] = content_type
    if depth is not None:
        headers["Depth"] = depth
    req = urllib.request.Request(url, data=body, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=TIMEOUT) as response:
            return response.status, response.read()
    except urllib.error.HTTPError as e:
        return e.code, e.read()


def listed(body, base):
    """[(url, calendar id, name, colour, writable)] for the event calendars in a PROPFIND answer."""
    found = []
    for response in ET.fromstring(body).findall("d:response", NS):
        href = response.findtext("d:href", "", NS)
        prop = response.find("d:propstat/d:prop", NS)
        if prop is None or prop.find("d:resourcetype/c:calendar", NS) is None:
            continue
        kinds = {c.get("name") for c in prop.findall("c:supported-calendar-component-set/c:comp", NS)}
        if kinds and "VEVENT" not in kinds:
            continue
        rights = {p.tag.split("}")[-1] for p in prop.iter() if p.tag.startswith("{DAV:}") and
                  p.tag.split("}")[-1] in ("write", "write-content", "all")}
        parts = [urllib.parse.unquote(p) for p in href.split("/") if p]
        ident = parts[-2] if parts and parts[-1] == "events" and len(parts) > 1 else (parts[-1] if parts else href)
        name = (prop.findtext("d:displayname", "", NS) or ident).strip()
        colour = (prop.findtext("a:calendar-color", "", NS) or "").strip()
        found.append((urllib.parse.urljoin(base, href), ident, name, colour, bool(rights)))
    return found


def refused(status):
    return Refused(f"Google refused the app password ({status}): a new app password, or Google has closed the "
                   "old calendar address (RUNBOOK \"Calendars\")")


def calendars(address, password, shared=()):
    """[(url, calendar id, name, colour, writable)] for the account, its main calendar first: those Google lists
    for it, and the calendars shared with it named by their Calendar ID in CALENDAR_GOOGLE_SHARED (Google's old
    address lists only the account's own main calendar)."""
    base = GOOGLE_URL.format(address=urllib.parse.quote(address, safe="@"))
    status, body = request("PROPFIND", base, address, password, LIST_BODY, "1")
    if status in (401, 403):
        raise refused(status)
    if status != 207:
        raise Refused(f"Google answered {status} listing the calendars")
    found = listed(body, base)
    if not found:
        # Nothing listed: the main calendar, which always answers at <address>/events/, beside <address>/user/.
        main = urllib.parse.urljoin(base, "../events/")
        found.append((main, address, address, "", True))
    for ident in shared:
        if any(c[1] == ident for c in found):
            continue
        url = urllib.parse.urljoin(GOOGLE_URL.format(address=urllib.parse.quote(ident, safe="@")), "../events/")
        status, body = request("PROPFIND", url, address, password, LIST_BODY, "0")
        if status == 401:
            raise refused(status)
        if status != 207:
            raise Refused(f"Google answered {status} for the shared calendar {ident}: check its Calendar ID, and "
                          f"that it's shared with {address}")
        found += [(u, ident, name, colour, writable) for u, _, name, colour, writable in listed(body, url)][:1]
    found.sort(key=lambda c: (c[1] != address, c[2].lower()))
    return found


def shared_calendars(person, folder):
    """The Calendar IDs CALENDAR_GOOGLE_SHARED names for this account: "<person>/<folder>=<id>,<id> ..."."""
    ids = []
    for entry in os.environ.get("CALENDAR_GOOGLE_SHARED", "").split():
        account, _, named = entry.partition("=")
        if account == f"{person}/{folder}":
            ids += [i.strip() for i in named.split(",") if i.strip()]
    return ids


def home_name(folder, ident, address):
    """The copy's name in the person's Radicale: stable as long as the Google calendar exists."""
    slug = "main" if ident == address else hashlib.sha256(ident.encode()).hexdigest()[:10]
    return f"google-{re.sub(r'[^a-z0-9]+', '-', folder.lower()).strip('-')}-{slug}"


def ensure_copy(person, calsync, collection, name, colour, writable):
    url = f"{RADICALE}/{urllib.parse.quote(person)}/{collection}/"
    user = f"{person}*calsync"
    status, _ = request("PROPFIND", url, user, calsync, b'<?xml version="1.0"?><d:propfind xmlns:d="DAV:"><d:prop>'
                        b"<d:resourcetype/></d:prop></d:propfind>", "0")
    if status == 207:
        # Kept up to date: Google's sharing can change.
        change = ("<d:remove><d:prop><o:read-only/></d:prop></d:remove>" if writable else
                  "<d:set><d:prop><o:read-only>yes</o:read-only></d:prop></d:set>")
        request("PROPPATCH", url, user, calsync, f'<?xml version="1.0" encoding="utf-8"?><d:propertyupdate '
                f'xmlns:d="DAV:" xmlns:o="https://obento.dev/ns">{change}</d:propertyupdate>'.encode())
        return url
    colour_prop = f"<a:calendar-color>{escape(colour)}</a:calendar-color>" if colour else ""
    # The mail app shows a copy of a calendar shared read-only as read-only (a change to it would be put back).
    colour_prop += "" if writable else '<o:read-only xmlns:o="https://obento.dev/ns">yes</o:read-only>'
    body = (f'<?xml version="1.0" encoding="utf-8"?><d:mkcol xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav" '
            f'xmlns:a="http://apple.com/ns/ical/"><d:set><d:prop><d:resourcetype><d:collection/><c:calendar/>'
            f"</d:resourcetype><d:displayname>{escape(name)}</d:displayname>{colour_prop}</d:prop></d:set>"
            f"</d:mkcol>").encode()
    status, answer = request("MKCOL", url, user, calsync, body)
    if status not in (200, 201):
        raise Refused(f"the calendar server wouldn't make {collection} ({status})")
    return url


def escape(text):
    return text.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


def toml(value):
    return json.dumps(value)


def sync_account(index, person, folder, address, calsync, listing, debug):
    password = read(f"pw-{index}")
    found = calendars(address, password, shared_calendars(person, folder))
    if listing:
        for url, ident, name, _, writable in found:
            print(f"  {person}/{folder}: {name} ({'read and write' if writable else 'read only'}) -> "
                  f"{person}/{home_name(folder, ident, address)}")
        return len(found)
    lines = [f"[general]\nstatus_path = {toml(os.path.join(STATUS, 'status'))}\n"]
    pairs = []
    for n, (url, ident, name, colour, writable) in enumerate(found):
        collection = home_name(folder, ident, address)
        home = ensure_copy(person, calsync, collection, name, colour, writable)
        key = re.sub(r"[^a-z0-9_]", "_", f"{person}_{collection}".lower())
        pairs.append(key)
        lines.append(f"""[pair {key}]
a = {toml("g_" + key)}
b = {toml("h_" + key)}
collections = null
conflict_resolution = "a wins"
{'partial_sync = "revert"' if not writable else ''}

[storage g_{key}]
type = "caldav"
url = {toml(url)}
username = {toml(address)}
password.fetch = ["command", "cat", {toml(os.path.join(SYNC, f"pw-{index}"))}]
read_only = {"false" if writable else "true"}

[storage h_{key}]
type = "caldav"
url = {toml(home)}
username = {toml(person + "*calsync")}
password.fetch = ["command", "cat", {toml(os.path.join(SYNC, "calsync"))}]
""")
    config = os.path.join(STATUS, f"config-{index}")
    with open(config, "w") as f:
        f.write("\n".join(lines))
    # discover records each pair (new calendars too) before the first sync; it asks nothing with collections = null.
    for command in (["discover"], ["sync"]):
        program = ["python3", "-c", FULL_ERRORS] if debug else ["vdirsyncer"]
        run = subprocess.run([*program, "-c", config, *command, *pairs], capture_output=True, text=True,
                             timeout=1800, input="")
        if run.returncode != 0:
            break
    if run.returncode != 0 and debug:
        print("\n".join(tracebacks(run.stderr)), flush=True)
    if run.returncode != 0:
        problem = [l for l in (run.stderr + run.stdout).splitlines() if "error" in l.lower()][-3:]
        raise Refused("vdirsyncer: " + " | ".join(problem or [f"exit {run.returncode}"]))
    return len(found)


# vdirsyncer, printing each unexpected error's whole traceback, with the error that led to it: its own -vdebug
# shows only the last one ("cannot rollback" hides why the sync stopped), and also logs requests and events.
FULL_ERRORS = """
import sys, traceback
import vdirsyncer.cli.tasks as tasks, vdirsyncer.cli.utils as utils
handle = utils.handle_cli_error
def full(status_name=None, e=None):
    sys.stderr.write("".join(traceback.format_exception(e or sys.exc_info()[1])))
    handle(status_name, e)
tasks.handle_cli_error = utils.handle_cli_error = full
sys.argv[0] = "vdirsyncer"
from vdirsyncer.cli import app
sys.exit(app())
"""


def tracebacks(log):
    """Only the tracebacks and errors from what vdirsyncer printed."""
    kept, inside = [], False
    for line in log.splitlines():
        if "Traceback (most recent call last)" in line or "During handling of the above" in line:
            inside = True
        elif line.startswith(("debug:", "info:", "warning:", "error:")):
            inside = False
        if inside or line.startswith("error:"):
            kept.append(line)
    return kept


def read(name):
    with open(os.path.join(SYNC, name), encoding="utf-8") as f:
        return f.read().strip()


def main():
    listing = "--list" in sys.argv[1:]
    debug = "--debug" in sys.argv[1:]
    os.makedirs(STATUS, exist_ok=True)
    calsync = read("calsync")
    failed = False
    with open(os.path.join(SYNC, "accounts"), encoding="utf-8") as f:
        accounts = [line.rstrip("\n").split("\t") for line in f if line.strip()]
    for index, (person, folder, address) in enumerate(accounts, 1):
        try:
            count = sync_account(index, person, folder, address, calsync, listing, debug)
            print(f"ok {person}/{folder} {count}", flush=True)
        except (Refused, OSError, ET.ParseError, subprocess.TimeoutExpired) as e:
            failed = True
            print(f"fail {person}/{folder} {' '.join(str(e).split())[:400]}", flush=True)
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
