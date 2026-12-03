"""
The household record: twelve letter-size pages, filled from the household's intake and the box's .env, printed
at install and kept with the family's will (docs/HOUSEHOLD-TOOLS.md). household.py reads the files; this module
turns what they say into pages, and never touches the disk except to read its template.

  build_fields()  every value the pages show, each with a rule for how it may appear on paper (Fill)
  render()        the filled page and its stamp (page fingerprints, never values)
  compare()       which pages changed since a stamp
  serve()         hand the page to the browser from memory, once, then forget it

The template is templates/record/record.html (string.Template: one $name per value, no logic); the canvas
"Obento household record" is its design reference. Bump TEMPLATE_VERSION when a template change matters on paper.
"""
import base64
import datetime
import hashlib
import html
import json
import re
import secrets
import string
import sys
import threading
from dataclasses import dataclass
from enum import Enum
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

TEMPLATE_DIR = Path(__file__).resolve().parent / "templates" / "record"
TEMPLATE_VERSION = 2
PAGES = {
    1: "Cover", 2: "How to use this record", 3: "What your family has", 4: "Emergency sheet",
    5: "Sealed backup key", 6: "Accounts and renewals", 7: "If something happens to one of us",
    8: "For the executor or trustee", 9: "Getting the photos back", 10: "Who may instruct Obento",
    11: "The Obento Promises", 12: "How to reach us and revisions",
}
# The only page that may ever show a secret (tests hold every other page to it).
SECRET_PAGE = 5
# The computers page 9 can give recovery steps for: templates/record/recover-<name>.html.
RECOVERY_COMPUTERS = {"mac": "a Mac", "windows": "a Windows PC"}
# Fields shown only through a fragment (a sentence or the seal), not by a placeholder of their own.
FRAGMENT_FIELDS = {"registrar", "domain_renews", "key_id", "app_key", "backup_password"}
# Placeholders that differ between printings of the same record, so they're left out of fingerprints.
UNSTAMPED = {"prepared_on", "screen_notes", "fingerprint"}
FONTS = [("Fraunces", "fraunces"), ("Inter", "inter")]
LATIN = ("U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, "
         "U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD")
LATIN_EXT = ("U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, "
             "U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, "
             "U+A720-A7FF")
PAGE_SECTION = re.compile(r'<section class="page[^"]*" data-page="(\d+)">.*?</section>', re.S)


class Fill(Enum):
    PRINT = "print"    # printed from the data; a ruled blank when there's none
    HAND = "hand"      # always a ruled blank: things that change, or that we shouldn't hold
    SECRET = "secret"  # a ruled blank unless the backup key is asked for (page 5 only)
    CHECK = "check"    # a checkbox, ticked when the data says so


@dataclass(frozen=True)
class Field:
    label: str
    value: str | None
    fill: Fill = Fill.PRINT


BLANK = '<span class="blank"></span>'


def cell(field: Field, with_secrets: bool) -> str:
    """The one place a value becomes HTML; everything else that reaches the page is a fragment built here."""
    if field.fill is Fill.CHECK:
        return '<span class="box checked"></span>' if field.value else '<span class="box"></span>'
    if field.fill is Fill.HAND or not field.value:
        return BLANK
    if field.fill is Fill.SECRET:
        return f'<span class="secret">{html.escape(field.value)}</span>' if with_secrets else BLANK
    return html.escape(field.value)


def text(value) -> str | None:
    """A value from the intake as text, or None when it's empty."""
    if value is None or value == "" or value == []:
        return None
    if isinstance(value, list):
        return ", ".join(str(v) for v in value)
    return str(value)


def flag(value) -> str | None:
    return "yes" if value is True else None


# ---------- the values ----------

def recovery_computer(intake: dict) -> str:
    """Which computer page 9's steps are for: [succession] recover_on, or else a Windows PC when an adult has
    one and none has a Mac, or else a Mac."""
    chosen = str(intake.get("succession", {}).get("recover_on") or "").lower()
    if chosen:
        if chosen not in RECOVERY_COMPUTERS:
            raise ValueError(f"[succession] recover_on must be one of: {', '.join(RECOVERY_COMPUTERS)}.")
        return chosen
    devices = {str(d).lower() for p in intake.get("people", []) if p.get("role") == "adult"
               for d in p.get("devices", [])}
    return "windows" if "windows" in devices and "mac" not in devices else "mac"


def build_fields(intake: dict, env: dict, addr: dict, mods: list, today: datetime.date) -> dict[str, Field]:
    """Every value the record shows, keyed by its placeholder in record.html."""
    hh, net, backup, care, succ = (intake.get(n, {}) for n in ("household", "network", "backup", "care",
                                                                 "succession"))
    adults = [p.get("name") for p in intake.get("people", []) if p.get("role") == "adult" and p.get("name")]
    second = next((a for a in adults if a != hh.get("runs_it")), None)
    admins = net.get("tailscale_admins", [])
    web = env.get("APPS_DOMAIN") or ", ".join(v for k, v in addr.items() if k in ("photos", "files"))
    S = Fill.SECRET
    return {
        "household_name": Field("Household name", text(hh.get("name"))),
        "prepared_on": Field("Date", today.isoformat()),
        "prepared_by": Field("Prepared by", text(care.get("by")) or "Obento"),
        "copy_number": Field("Copy number", None, Fill.HAND),
        "location": Field("Where the server stands", text(hh.get("location"))),
        "server": Field("Server name", text(hh.get("server"))),
        "alerts_to": Field("Who gets alerts", text(adults)),
        "installed_on": Field("Installed on", text(hh.get("installed_on"))),
        "runs_it": Field("Who runs it", text(hh.get("runs_it"))),
        "second_adult": Field("Second adult", second),
        "helper": Field("Helper", text(hh.get("helper"))),
        "web": Field("Web addresses", text(web)),
        "bitwarden_organization": Field("Bitwarden organization", text(hh.get("bitwarden_organization"))),
        "restic_repository": Field("Backup repository", text(env.get("RESTIC_REPOSITORY"))),
        "backblaze_account": Field("Backblaze account", text(backup.get("backblaze_account"))),
        "tailscale_login": Field("Tailscale login", text(net.get("tailscale_login"))),
        "tailscale_admins": Field("Tailscale admins", text(admins)),
        "registrar": Field("Domain registrar", text(net.get("registrar")) if "domain" in mods else None),
        "domain_renews": Field("Domain renewal date", text(net.get("domain_renews")) if "domain" in mods else None),
        "desec_account": Field("deSEC account", text(net.get("desec_account")) if "domain" in mods else None),
        "code": Field("Where the setup's code is", text(hh.get("code"))),
        "key_id": Field("Backup key ID", text(env.get("AWS_ACCESS_KEY_ID")), S),
        "app_key": Field("Backup application key", text(env.get("AWS_SECRET_ACCESS_KEY")), S),
        "backup_password": Field("Backup password", text(env.get("RESTIC_PASSWORD")), S),
        "waiting_days": Field("Emergency access waiting period", text(succ.get("waiting_days"))),
        "box_emergency_access": Field("Emergency access", flag(succ.get("emergency_access")), Fill.CHECK),
        "box_photos_shared": Field("Photo libraries shared", flag(succ.get("photos_shared")), Fill.CHECK),
        "box_second_admin": Field("Second adult is an admin", flag(bool(second) and second in admins), Fill.CHECK),
        "box_google_inactive": Field("Google Inactive Account Manager",
                                     flag(succ.get("google_inactive_manager")), Fill.CHECK),
        "box_apple_legacy": Field("Apple Legacy Contact", flag(succ.get("apple_legacy_contact")), Fill.CHECK),
        "care_by": Field("Who looks after it", text(care.get("by")) or "Obento"),
        "care_contact": Field("Care contact", text(care.get("contact"))),
        "care_phone": Field("Care phone", text(care.get("phone"))),
        "care_email": Field("Care email", text(care.get("email"))),
        "care_hours": Field("When to call", text(care.get("hours"))),
        "care_partner": Field("Partner if we can't be reached", text(care.get("partner"))),
    }


def missing(fields: dict[str, Field], mods: list) -> list[str]:
    """What will print as a blank only because the data doesn't say: worth filling in or deliberately leaving."""
    skip = set() if "domain" in mods else {"registrar", "domain_renews", "desec_account"}
    return [f.label for k, f in fields.items()
            if f.fill is Fill.PRINT and not f.value and k not in skip]


# ---------- the parts that repeat or vary ----------

def fragments(intake: dict, env: dict, mods: list, fields: dict[str, Field], promises: list,
              with_secrets: bool) -> dict[str, str]:
    """Prebuilt, already-escaped HTML for the placeholders that hold more than one value."""
    esc = html.escape
    c = {k: cell(f, with_secrets) for k, f in fields.items()}

    inventory = [("Photos and videos", "Immich, on the server", "Yes", "Yes: ordinary photo and video files"),
                 ("Albums, faces, sharing", "Immich's database", "Yes, daily", "No: needs the server rebuilt")]
    if "opencloud" in mods:
        inventory.append(("Files and documents", "OpenCloud, on the server", "Yes", "No: needs the server rebuilt"))
    if "mail" in mods:
        inventory.append(("Email archive", "The mail archive, updated every 30 minutes", "Yes",
                          "Yes: one file per message"))
        inbox = "Proton, in your name" if "proton" in mods else "Gmail, in your name"
        inventory.append(("Email inbox", inbox, "Copied home", "Yes, with your sign-in"))
    inventory += [("Passwords", "Bitwarden vault on the server; a copy on every device", "Yes",
                   "Yes: every Bitwarden app keeps an offline copy"),
                  ("Films and TV", "Jellyfin, on the server", "No", "Not backed up; can be found again")]
    inventory_rows = "\n".join(f"<tr><th>{esc(a)}</th><td>{esc(b)}</td><td>{esc(o)}</td><td>{esc(r)}</td></tr>"
                               for a, b, o, r in inventory)

    accounts = [("Backblaze B2", "the offsite backup",
                 "<strong>Suspended, then the backup is deleted.</strong> Keep this paid above all.",
                 "Card ending ______, monthly"),
                ("Tailscale", "the private network", "Phones can't reach the server away from home", "Free")]
    if "domain" in mods:
        accounts.append(("Web address", text(intake.get("network", {}).get("domain")) or "your domain",
                         "App addresses stop working; nothing is lost",
                         f'Renews on {c["domain_renews"]}'))
    if "proton" in mods:
        accounts.append(("Proton Family", "your email", "Email stops; the copy at home remains", ""))
    accounts += [("Obento care plan", "", "The server keeps working, but nobody watches it or updates it", "Monthly"),
                 ("Google accounts", "", "Anything not moved home is lost", ""),
                 ("Apple accounts", "", "Phones stop syncing; photos at home are safe", ""),
                 ("Internet and power", "", "Phones stop backing up until it's back", "")]
    def account_row(name, sub, lapse, paid):
        under = f'<span class="sub">{esc(sub)}</span>' if sub else ""
        whose = "Obento, for you" if name == "Obento care plan" else ""
        return (f'<tr><th>{esc(name)}{under}</th><td>{lapse}</td><td class="line">{whose}</td>'
                f'<td class="line pair">{paid}</td></tr>')
    account_rows = "\n".join(account_row(*a) for a in accounts)

    printed = with_secrets and all(fields[k].value for k in ("key_id", "app_key", "backup_password"))
    repo = fields["restic_repository"].value

    def seal_line(label, key, lines):
        if printed:
            return (f'<div class="field"><span class="label">{label}</span>'
                    f'<span class="line">{c[key]}</span></div>')
        rules = "".join('<span class="line"></span>' for _ in range(lines))
        return f'<div class="field"><span class="label">{label}</span>{rules}</div>'

    seal_fields = "\n".join([
        '<div class="field"><span class="label">Repository</span>'
        f'<span class="line mono">{esc(repo) if repo else "s3:"}</span></div>',
        seal_line("Key ID", "key_id", 1),
        seal_line("Application key", "app_key", 2),
        seal_line("Backup password", "backup_password", 2),
        '<p class="fine">Printed from the server’s settings. Check each one against Bitwarden before sealing.</p>'
        if printed else
        '<p class="fine">Write in capitals, one character per stroke. Mark zero as Ø and the letter O plainly.</p>',
    ])
    seal_how = ("They’re printed below from the server’s settings." if printed
                else "Fill them in from Bitwarden.")

    computer = recovery_computer(intake)
    upload = env.get("IMMICH_UPLOAD_LOCATION") or "/tank/photos"
    target = "$HOME\\Restore" if computer == "windows" else "~/Restore"
    restore_photos = esc(f"restic restore latest --target {target} --include {upload}/library "
                         f"--include {upload}/upload")
    mail_location = env.get("MAIL_LOCATION") or "/tank/mail"
    restore_mail = (f'For the email archive, run it again with <code>--include {esc(mail_location)}</code>.'
                    if "mail" in mods else "")
    recovery_steps = string.Template((TEMPLATE_DIR / f"recover-{computer}.html").read_text()).substitute(
        restore_photos=restore_photos, restore_mail=restore_mail)

    instruct = [p for p in intake.get("succession", {}).get("instruct", []) if isinstance(p, dict)]
    rows = []
    for i in range(max(3, len(instruct))):
        p = instruct[i] if i < len(instruct) else {}
        cells = "".join(f"<td>{esc(text(p.get(k)) or '')}</td>" for k in ("name", "relationship", "phone", "email"))
        rows.append(f"<tr><td>{i + 1}</td>{cells}</tr>")
    instruct_rows = "\n".join(rows)

    promise_items = "\n".join(
        f'<li><span class="n">{i}</span><div><span class="t">{esc(t)}</span><span class="d">{esc(d)}</span></div></li>'
        for i, (t, d) in enumerate(promises, 1))

    gaps = missing(fields, mods)
    screen_notes = (f'<p class="screen-note">Left blank to fill in by hand: {esc(", ".join(gaps))}. '
                    'Add them to the intake and run it again, or write them in. This note isn’t printed.</p>'
                    if gaps else "")

    pair = {k: c[k] for k in ("registrar", "domain_renews")}
    registrar_renews = (f'{pair["registrar"]}, renews on {pair["domain_renews"]}' if "domain" in mods
                        else "No web address of its own")
    return {"inventory_rows": inventory_rows, "account_rows": account_rows, "seal_fields": seal_fields,
            "seal_how": seal_how, "recovery_steps": recovery_steps,
            "recovery_computer": RECOVERY_COMPUTERS[computer],
            "instruct_rows": instruct_rows, "promise_items": promise_items, "screen_notes": screen_notes,
            "registrar_renews": registrar_renews}


# ---------- the page ----------

def fonts_css() -> str:
    """The fonts as @font-face rules with the files inline, so printing never loads anything from the web."""
    rules = []
    for family, stem in FONTS:
        for subset, ranges in (("latin-ext", LATIN_EXT), ("latin", LATIN)):
            path = TEMPLATE_DIR / "fonts" / f"{stem}-{subset}.woff2"
            if not path.is_file():
                continue
            data = base64.b64encode(path.read_bytes()).decode()
            rules.append(f"@font-face {{ font-family: '{family}'; font-style: normal; font-weight: 400 600; "
                         f"font-display: block; src: url(data:font/woff2;base64,{data}) format('woff2'); "
                         f"unicode-range: {ranges}; }}")
    return "\n".join(rules)


def template_text() -> str:
    return (TEMPLATE_DIR / "record.html").read_text()


def page_placeholders(template: str) -> dict[int, tuple[str, list[str]]]:
    """Each page's template source and the placeholders it uses, in order."""
    out = {}
    for m in PAGE_SECTION.finditer(template):
        names = [g["named"] or g["braced"] for g in string.Template.pattern.finditer(m.group(0))
                 if g["named"] or g["braced"]]
        out[int(m.group(1))] = (m.group(0), names)
    return out


def fingerprints(template: str, values: dict[str, str]) -> tuple[str, dict[int, str]]:
    """A short fingerprint per page from its template and the values it prints, plus one for the whole record.
    Made with the secrets blanked, so a fingerprint never depends on a secret."""
    pages = {}
    for n, (source, names) in page_placeholders(template).items():
        used = {k: values[k] for k in names if k in values and k not in UNSTAMPED and not re.fullmatch(r"fp\d+", k)}
        blob = json.dumps([TEMPLATE_VERSION, source, used], sort_keys=True, ensure_ascii=False)
        pages[n] = hashlib.sha256(blob.encode()).hexdigest()[:6]
    whole = hashlib.sha256(json.dumps(pages, sort_keys=True).encode()).hexdigest()[:6]
    return whole, pages


def render(intake: dict, env: dict, addr: dict, mods: list, promises: list, today: datetime.date,
           with_secrets: bool = False, embed_fonts: bool = True) -> tuple[str, dict]:
    """The filled record as one HTML page, and its stamp: {template, printed, record, pages, backup_key_printed}."""
    fields = build_fields(intake, env, addr, mods, today)
    template = template_text()

    def values(secrets_shown: bool) -> dict[str, str]:
        v = {k: cell(f, secrets_shown) for k, f in fields.items()}
        v |= fragments(intake, env, mods, fields, promises, secrets_shown)
        return v

    whole, pages = fingerprints(template, values(False))
    filled = values(with_secrets)
    filled |= {f"fp{n}": fp for n, fp in pages.items()}
    name = fields["household_name"].value or "Your household"
    filled |= {"fingerprint": whole, "title": html.escape(f"{name} record"),
               "footer_name": html.escape(f"{name} record"),
               "css": (TEMPLATE_DIR / "record.css").read_text(),
               "fonts": fonts_css() if embed_fonts else ""}
    page = string.Template(template).substitute(filled)
    stamp = {"template": TEMPLATE_VERSION, "printed": today.isoformat(), "record": whole,
             "pages": {str(n): fp for n, fp in sorted(pages.items())},
             "backup_key_printed": bool(with_secrets and fields["key_id"].value)}
    return page, stamp


def compare(stamp: dict, current: dict) -> list[str]:
    """What changed since the printing a stamp describes, one line per page; empty when nothing did."""
    if stamp.get("template") != current["template"]:
        return [f"The record's layout changed (template {stamp.get('template')} → {current['template']}): "
                "reprint all of it."]
    old = stamp.get("pages", {})
    return [f"Page {n}: {PAGES[int(n)]}" for n, fp in current["pages"].items() if old.get(n) != fp]


# ---------- printing from memory ----------

def serve(page: str, open_url, wait) -> None:
    """Serve the page once, from memory, at a random address on this computer; then stop and forget it.

    open_url(url) shows it (or prints the address); wait(served) returns when the operator is done, where served
    is a threading.Event set once the browser has the page. A second request gets 410: nothing else can read it.
    """
    body = page.encode()
    token = secrets.token_urlsafe(24)
    served = threading.Event()
    lock = threading.Lock()

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):  # noqa: N802 (http.server's name)
            if self.path != f"/{token}":
                self.send_error(404)
                return
            with lock:
                first = not served.is_set()
                served.set()
            if not first:
                self.send_error(410, "Already opened: run the command again to see it again")
                return
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("Referrer-Policy", "no-referrer")
            self.send_header("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; "
                             "font-src data:; img-src data:; script-src 'unsafe-inline'")
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, *args):  # the address holds the token; don't log it
            pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        open_url(f"http://127.0.0.1:{server.server_address[1]}/{token}")
        wait(served)
    finally:
        server.shutdown()
        server.server_close()


def wait_for_operator(what: str):
    """The usual wait: until Return on the terminal, or (no terminal) until the browser has fetched the page."""
    def wait(served: threading.Event) -> None:
        try:
            with open("/dev/tty") as tty:
                print(f"Press Return when it's printed, to close the {what}... ", end="", file=sys.stderr,
                      flush=True)
                tty.readline()
                return
        except OSError:
            pass
        if not served.wait(300):
            print("The browser didn't open it within 5 minutes.", file=sys.stderr)
    return wait


def today() -> datetime.date:
    return datetime.date.today()
