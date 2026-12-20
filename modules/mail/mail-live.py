#!/usr/bin/env python3
"""Live mail for the mail app (module mail; RUNBOOK "Mail archive").

The mail app shows each person's real inboxes and acts on them: archive, delete, mark read or unread, star,
labels and spam, in Gmail (or the account's own IMAP server) itself. This service is the only part that holds
the accounts' passwords; the mail app never sees them. It listens on Docker's network only.

Every request carries the person's archive name and password (HTTP Basic), which this service checks with
Dovecot, as mail-send does, and then it acts only on that person's accounts.

Deleting never loses mail: before a message goes to the provider's trash (or spam), this service makes sure the
archive holds it, copying it in through the keep login (<person>*keep, which may only look, read and add) when
the sync hasn't yet. The sync recognises it by its
Message-ID afterwards and doesn't copy it again.

Gmail: conversations are Gmail's own (X-GM-THRID), search is Gmail's own (X-GM-RAW), archiving removes the Inbox
label and labels are X-GM-LABELS. Other IMAP servers: each message is its own conversation, archive and trash
are the account's Archive and Trash folders, and there are no labels.

Python's standard library only. Settings (from compose.yml):
  MAIL_LIVE_CONFIG   folder with 'accounts' ("<person>\\t<folder>\\t<address>\\t<server|gmail>\\t<password>", root
                     and this service only) and 'keep-secret' (the keep login's password), both from install.sh
  MAIL_LIVE_ARCHIVE  Dovecot's IMAP address inside Docker's network, host:port
  MAIL_LIVE_PORT     where this listens (8080)
  MAIL_LIVE_PLAIN    "1" lets accounts on ports other than 993 sign in without TLS (the local test setup only)
  MAIL_LIVE_GMAIL    Gmail's IMAP address, host:port (imap.gmail.com:993; the tests point it at a fake)
  MAIL_LIVE_SIGNAL   folder where new mail leaves a file per account (<person>-<folder>); a systemd path unit
                     (obento-mailsync-now.path) copies those accounts into the archive right away. Unset: none

New mail is pushed, not polled: one more connection per account waits in IMAP IDLE on its inbox. Whatever it
hears (new mail, mail read or archived elsewhere) moves the person's change counter, which the mail app waits on
(GET /changes?since=<n>) to refresh an open inbox; new mail also asks for that account's archive sync.
"""
import base64
import email
import quopri
import email.policy
import hashlib
import hmac
import html
import imaplib
import json
import os
import re
import select
import sys
import threading
import time
from collections import OrderedDict
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlsplit

CONFIG = os.environ.get("MAIL_LIVE_CONFIG", "/config")
ARCHIVE_HOST, _, ARCHIVE_PORT = os.environ.get("MAIL_LIVE_ARCHIVE", "dovecot:31143").partition(":")
LISTEN_PORT = int(os.environ.get("MAIL_LIVE_PORT", "8080"))
ALLOW_PLAIN = os.environ.get("MAIL_LIVE_PLAIN") == "1"
GMAIL_HOST, _, GMAIL_PORT = os.environ.get("MAIL_LIVE_GMAIL", "imap.gmail.com:993").partition(":")
PAGE_SIZE = 50
MAX_PAGES = 10
SNIPPET_BYTES = 6000
MAX_THREAD_MESSAGES = 30
MAX_BODY = 1 << 16
# Every account's connections are opened when this starts and kept open, parked where they're needed (Inbox,
# and All Mail for reading), so nobody waits for Gmail's sign-in or a big All Mail to open. A NOOP every few
# minutes keeps them from being dropped; after a refused sign-in they're left alone for a while.
LANES = ("inbox", "mail")
WARM_EVERY = 60
KEEP_ALIVE = 240
RETRY_REFUSED = 1800
SIGNAL = os.environ.get("MAIL_LIVE_SIGNAL", "")
IDLE_RENEW = 540                               # servers may end an IDLE after 30 minutes; Gmail's NAT sooner
CHANGES_WAIT = 25
# A connection unused this long is checked with a quick NOOP before use: a home router may have dropped it
# without either side noticing, and a command on it would otherwise wait the whole TIMEOUT.
IDLE_CHECK = 60
CHECK_TIMEOUT = 8
PERSON_CHECK_TTL = 300
LABELS_TTL = 120
SUMMARY_CACHE = 2000
SLOW_REQUEST = 1.5
TIMEOUT = 30
MONTHS = ("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")
ACTIONS = {"archive", "inbox", "trash", "spam", "read", "unread", "star", "unstar", "label", "unlabel"}


def log(**fields):
    print("mail-live " + " ".join(f"{k}={v}" for k, v in fields.items()), file=sys.stderr, flush=True)


class Refused(Exception):
    """The request can't be done as asked; the message is for the person (HTTP 4xx)."""

    def __init__(self, status, message):
        super().__init__(message)
        self.status = status


class Unreachable(Exception):
    """The provider couldn't be reached or refused the account's password (HTTP 502)."""


# ------------------------------------------------------------------------------------------- IMAP pieces

def imap_quote(value):
    """A quoted IMAP string."""
    value = " ".join(str(value).replace("\0", " ").splitlines())
    return '"' + value.replace("\\", "\\\\").replace('"', '\\"') + '"'


def mutf7_encode(name):
    """A folder or label name in IMAP's modified UTF-7 (RFC 3501 5.1.3)."""
    out, chunk = [], ""
    for ch in name + "\0":
        if ch != "\0" and not (" " <= ch <= "~"):
            chunk += ch
            continue
        if chunk:
            b64 = base64.b64encode(chunk.encode("utf-16-be")).decode().rstrip("=").replace("/", ",")
            out.append(f"&{b64}-")
            chunk = ""
        if ch != "\0":
            out.append("&-" if ch == "&" else ch)
    return "".join(out)


def mutf7_decode(name):
    def one(m):
        if m.group(1) == "":
            return "&"
        data = m.group(1).replace(",", "/")
        data += "=" * (-len(data) % 4)
        return base64.b64decode(data).decode("utf-16-be", errors="replace")
    return re.sub(r"&([^-]*)-", one, name)


LIST_LINE = re.compile(rb'^\((?P<flags>[^)]*)\) (?P<sep>"(?:[^"\\]|\\.)*"|NIL) (?P<name>.*)$')


def parse_list(data):
    """LIST answers as (flags, name) with the name still in modified UTF-7."""
    found = []
    for item in data:
        if isinstance(item, tuple):          # a name sent as a literal
            m = LIST_LINE.match(item[0].rstrip(b"{0123456789}").rstrip() + b" x")
            flags, name = (m.group("flags") if m else b""), item[1]
        elif item:
            m = LIST_LINE.match(item)
            if not m:
                continue
            flags, name = m.group("flags"), m.group("name")
            if name.startswith(b'"'):
                name = re.sub(rb"\\(.)", rb"\1", name[1:-1])
        else:
            continue
        found.append((flags.decode("ascii", "replace").lower().split(), name.decode("utf-8", "replace")))
    return found


def tokenize(data):
    """An IMAP response line (bytes with literals already inlined as bytes) as nested lists of atoms and strings."""
    pos, stack, out = 0, [], []
    current = out
    n = len(data)
    while pos < n:
        c = data[pos:pos + 1]
        if c in b" \r\n":
            pos += 1
        elif c == b"(":
            stack.append(current)
            current.append([])
            current = current[-1]
            pos += 1
        elif c == b")":
            current = stack.pop() if stack else out
            pos += 1
        elif c == b'"':
            end, buf = pos + 1, bytearray()
            while end < n and data[end:end + 1] != b'"':
                if data[end:end + 1] == b"\\":
                    end += 1
                buf += data[end:end + 1]
                end += 1
            current.append(bytes(buf))
            pos = end + 1
        elif isinstance(data, LiteralLine) and pos in data.literals:
            value, length = data.literals[pos]
            current.append(value)
            pos += length
        else:
            m = re.compile(rb"[^\s()\"]+(\[[^\]]*\](<[\d.]+>)?)?").match(data, pos)
            token = m.group(0) if m else data[pos:pos + 1]
            current.append(Atom(token))
            pos += len(token)
    return out


class Atom(bytes):
    """An unquoted IMAP atom, told apart from a quoted string."""


class LiteralLine(bytes):
    """A response with its literals replaced by placeholders, and where they were."""
    literals = {}


def join_literals(parts):
    """imaplib's FETCH answer for one message (a tuple per literal, then the rest) as one LiteralLine."""
    buf, literals = bytearray(), {}
    for part in parts:
        if isinstance(part, tuple):
            head, value = part
            head = re.sub(rb"\{\d+\}$", b"", head)
            buf += head
            placeholder = b"\x00" * 1
            literals[len(buf)] = (value, len(placeholder))
            buf += placeholder
        elif part:
            buf += part
    line = LiteralLine(bytes(buf))
    line.literals = literals
    return line


def fetch_items(data):
    """imaplib's FETCH data as one dict per message: {"UID": b"12", "FLAGS": [...], "BODY[HEADER]": b"...", ...}."""
    messages, pending = [], []
    for part in data:
        if part is None:
            continue
        pending.append(part)
        # A message's answer ends with a closing parenthesis outside any literal.
        if isinstance(part, bytes) and part.rstrip().endswith(b")"):
            messages.append(pending)
            pending = []
    if pending:
        messages.append(pending)
    found = []
    for parts in messages:
        tokens = tokenize(join_literals(parts))
        items = next((t for t in tokens if isinstance(t, list)), None)
        if items is None:
            continue
        found.append({bytes(items[i]).decode("ascii", "replace").upper(): items[i + 1]
                      for i in range(0, len(items) - 1, 2)})
    return found


def item(found, prefix):
    """A FETCH item by its name's start (BODY[HEADER] answers as BODY[HEADER], BODY[TEXT]<0> and so on)."""
    for key, value in found.items():
        if key.startswith(prefix):
            return value
    return None


def as_text(value):
    return value.decode("utf-8", "replace") if isinstance(value, bytes) else str(value or "")


def as_list(value):
    return [as_text(v) for v in value] if isinstance(value, list) else []


def arrival(value):
    """Seconds since 1970 from an INTERNALDATE ("08-Dec-2026 10:00:00 -0800")."""
    try:
        return datetime.strptime(as_text(value), "%d-%b-%Y %H:%M:%S %z").timestamp()
    except ValueError:
        return 0.0


def imap_date(seconds):
    day = datetime.fromtimestamp(seconds, timezone.utc)
    return f"{day.day}-{MONTHS[day.month - 1]}-{day.year}"


# ------------------------------------------------------------------------------------------- messages

def html_text(markup):
    markup = re.sub(r"(?is)<(script|style|head)[^>]*>.*?</\1>", " ", markup)
    markup = re.sub(r"(?s)<[^>]+>", " ", markup)
    return html.unescape(markup)


def has_attachments(structure, related=False):
    """Whether a BODYSTRUCTURE holds a file someone attached: a part marked as an attachment or with a file name,
    or a forwarded message. Pictures a message's own HTML shows (multipart/related, with a Content-ID) aren't."""
    if not isinstance(structure, list) or not structure:
        return False
    if isinstance(structure[0], list):     # multipart: its parts, then its subtype
        count = next((i for i, p in enumerate(structure) if not isinstance(p, list)), len(structure))
        subtype = as_text(structure[count]).lower() if count < len(structure) else ""
        return any(has_attachments(p, subtype == "related") for p in structure[:count])
    kind, subtype = as_text(structure[0]).lower(), as_text(structure[1]).lower() if len(structure) > 1 else ""
    if kind == "message" and subtype == "rfc822":
        return True
    content_id = structure[3] if len(structure) > 3 else None
    if related and isinstance(content_id, bytes) and not isinstance(content_id, Atom):
        return False
    params = structure[2] if len(structure) > 2 and isinstance(structure[2], list) else []
    named = any(as_text(params[i]).lower() == "name" for i in range(0, len(params) - 1, 2))
    for field in structure[7:]:
        if isinstance(field, list) and field and as_text(field[0]).lower() in ("attachment", "inline"):
            extra = field[1] if len(field) > 1 and isinstance(field[1], list) else []
            named = named or any(as_text(extra[i]).lower() == "filename" for i in range(0, len(extra) - 1, 2))
            return named or as_text(field[0]).lower() == "attachment"
    return named


def snippet(header, text):
    """A short preview from a message's headers and the start of its body (which may be cut off)."""
    try:
        msg = email.message_from_bytes(header + b"\r\n" + text, policy=email.policy.default)
    except Exception:
        return ""
    found = ""
    for part in msg.walk() if msg.is_multipart() else [msg]:
        kind = part.get_content_type()
        if kind not in ("text/plain", "text/html") or part.get_content_disposition() == "attachment":
            continue
        payload = part.get_payload(decode=False)
        if not isinstance(payload, str):
            continue
        encoding = str(part.get("Content-Transfer-Encoding", "")).lower()
        try:
            if encoding == "base64":
                raw = re.sub(r"[^A-Za-z0-9+/]", "", payload)
                body = base64.b64decode(raw[: len(raw) // 4 * 4] or b"")
            elif encoding == "quoted-printable":
                body = quopri.decodestring(payload.encode("ascii", "replace"))
            else:
                body = payload.encode("utf-8", "replace")
            value = body.decode(part.get_content_charset() or "utf-8", "replace")
        except Exception:
            continue
        found = html_text(value) if kind == "text/html" else value
        if kind == "text/plain":
            break
    found = re.sub(r"(?m)^>.*$", " ", found)
    return " ".join(found.split())[:200]


def header_fields(header):
    msg = email.message_from_bytes(header, policy=email.policy.default)

    def addresses(name):
        try:
            return [{"name": a.display_name or "", "address": a.addr_spec}
                    for a in (msg[name].addresses if msg[name] is not None else ()) if a.addr_spec]
        except Exception:
            return []

    def plain(name):
        try:
            return " ".join(str(msg[name] or "").split())
        except Exception:
            return ""

    return {
        "from": (addresses("From") or [None])[0],
        "to": addresses("To"),
        "cc": addresses("Cc"),
        "subject": plain("Subject") or "(no subject)",
        "messageId": plain("Message-ID") or None,
    }


# ------------------------------------------------------------------------------------------- accounts

class Account:
    def __init__(self, person, folder, address, server, password):
        self.person, self.folder, self.address = person, folder, address
        self.server, self.password = server, password
        self.gmail = server == "gmail"

    def public(self):
        return {"folder": self.folder, "address": self.address, "kind": "gmail" if self.gmail else "imap"}


def read_accounts():
    accounts = []
    try:
        with open(os.path.join(CONFIG, "accounts"), encoding="utf-8") as f:
            lines = f.read().splitlines()
    except OSError:
        return accounts
    for line in lines:
        fields = line.split("\t")
        if len(fields) == 5 and all(fields[:4]) and fields[4]:
            accounts.append(Account(*fields))
    return accounts


def accounts_of(person):
    return [a for a in read_accounts() if a.person == person]


def account_of(person, folder):
    for account in accounts_of(person):
        if account.folder == folder:
            return account
    raise Refused(404, "There's no such account.")


# ------------------------------------------------------------------------------------------- who is asking

_checked = {}
_checked_lock = threading.Lock()


def check_person(person, password):
    """True when the archive accepts this name and password (asked of Dovecot, remembered for a few minutes)."""
    if not re.fullmatch(r"[a-z0-9]([a-z0-9-]*[a-z0-9])?", person or "") or not password:
        return False
    digest = hashlib.sha256(f"{person}\0{password}".encode()).digest()
    now = time.monotonic()
    with _checked_lock:
        known = _checked.get(person)
        if known and known[1] > now and hmac.compare_digest(known[0], digest):
            return True
    try:
        conn = imaplib.IMAP4(ARCHIVE_HOST, int(ARCHIVE_PORT or 31143), timeout=TIMEOUT)
    except OSError as e:
        raise Unreachable(f"the archive: {e}") from e
    try:
        conn.login(person, password)
    except imaplib.IMAP4.error:
        return False
    finally:
        try:
            conn.logout()
        except Exception:
            pass
    with _checked_lock:
        _checked[person] = (digest, now + PERSON_CHECK_TTL)
    return True


# ------------------------------------------------------------------------------------------- providers

class Remote:
    """One live IMAP connection to an account's provider, kept open between requests and used one at a time.
    Each account has two (lanes): one for its inbox list and one for reading and changes, so Gmail doesn't
    switch between Inbox and All Mail (slow on a big account) every time someone opens a conversation and
    goes back."""

    def __init__(self, account):
        self.account = account
        self.lock = threading.Lock()
        self.conn = None
        self.selected = None
        self.uidvalidity = None
        self.used = 0.0
        self.special = {}
        # What a message says doesn't change, so its summary is fetched once; flags and labels every time.
        self.summaries_seen = OrderedDict()
        self.labels_seen = (0.0, None)
        self.failed = None                     # when keeping it open last failed (a refused sign-in, say)

    # Connection --------------------------------------------------------------------------------

    def connect(self):
        if self.account.gmail:
            host, port = GMAIL_HOST, int(GMAIL_PORT or 993)
        else:
            host, _, port = self.account.server.partition(":")
            port = int(port or 993)
        try:
            if port == 993:
                conn = imaplib.IMAP4_SSL(host, port, timeout=TIMEOUT)
            else:
                conn = imaplib.IMAP4(host, port, timeout=TIMEOUT)
                if "STARTTLS" in conn.capabilities:
                    conn.starttls()
                elif not ALLOW_PLAIN:
                    raise Unreachable(f"{host}:{port} offers no TLS")
            conn.login(self.account.address, self.account.password)
            # What the server offers once signed in (MOVE, Gmail's extensions), which can differ from before.
            typ, data = conn.capability()
            if typ == "OK" and data and data[-1]:
                conn.capabilities = tuple(as_text(data[-1]).upper().split())
        except imaplib.IMAP4.error as e:
            log(person=self.account.person, account=self.account.folder, error="sign-in refused")
            raise Unreachable("the provider refused the account's password (a new app password may be needed)") from e
        except OSError as e:
            raise Unreachable(f"{host} can't be reached: {e}") from e
        self.conn, self.selected = conn, None
        self.special = self.find_special()

    def close(self):
        if self.conn is not None:
            try:
                self.conn.logout()
            except Exception:
                pass
        self.conn, self.selected = None, None

    def park(self, lane):
        """Leaves the connection where its next use will be: the inbox, or All Mail (Gmail) for reading."""
        target = self.special.get("\\all") if lane == "mail" and self.account.gmail else None
        target = target or "INBOX"
        if not (self.selected and self.selected[0] == target):   # already there (writable after a change) is fine
            self.select(target)

    def alive(self):
        """False when a connection that sat unused doesn't answer a NOOP quickly (and closes it)."""
        if time.monotonic() - self.used < IDLE_CHECK:
            return True
        try:
            self.conn.sock.settimeout(CHECK_TIMEOUT)
            typ, _ = self.conn.noop()
            self.conn.sock.settimeout(TIMEOUT)
            if typ == "OK":
                return True
        except (imaplib.IMAP4.error, OSError):
            pass
        try:
            self.conn.shutdown()               # no LOGOUT: it would wait on the dead connection too
        except OSError:
            pass
        self.conn, self.selected = None, None
        return False

    def run(self, fn, write=False):
        """Runs fn with the connection open. A dropped connection is reopened once, for reading only: a change
        is never sent twice."""
        with self.lock:
            for attempt in (1, 2):
                if self.conn is not None and not self.alive():
                    log(person=self.account.person, account=self.account.folder, reconnect="idle connection dropped")
                if self.conn is None:
                    self.connect()
                try:
                    result = fn()
                    self.used = time.monotonic()
                    self.failed = None
                    return result
                except (imaplib.IMAP4.abort, OSError) as e:
                    self.close()
                    if write or attempt == 2:
                        raise Unreachable(f"the connection to the provider dropped: {e}") from e

    def check(self, typ, data, what):
        if typ != "OK":
            detail = as_text(data[0] if data else "")
            raise Refused(409, f"The provider couldn't {what}: {detail}")
        return data

    def select(self, folder, readonly=True):
        if self.selected == (folder, readonly):
            return
        if self.selected and not self.selected[1]:
            self.conn.close()                  # leave a writable folder before opening another
        typ, data = self.conn.select(imap_quote(folder), readonly=readonly)
        if typ != "OK":
            self.selected = None
            raise Refused(409, f"The provider has no folder {mutf7_decode(folder)}.")
        self.selected = (folder, readonly)
        _, validity = self.conn.response("UIDVALIDITY")
        self.uidvalidity = (folder, as_text(validity[0]) if validity and validity[0] else None)

    def find_special(self):
        """The provider's All Mail, Trash, Spam and Archive folders, by their special-use flags (or usual names)."""
        typ, data = self.conn.list()
        found = {}
        names = []
        for flags, name in parse_list(data if typ == "OK" else []):
            names.append(name)
            for use in ("\\all", "\\trash", "\\junk", "\\archive"):
                if use in flags:
                    found.setdefault(use, name)
        for use, usual in (("\\trash", ("Trash", "Deleted Items", "Deleted Messages")), ("\\junk", ("Junk", "Spam")),
                           ("\\archive", ("Archive", "Archives"))):
            if use not in found:
                match = next((n for n in names if n in usual or n.split("/")[-1].split(".")[-1] in usual), None)
                if match:
                    found[use] = match
        found["names"] = names
        return found

    def uid(self, *args):
        typ, data = self.conn.uid(*args)
        return self.check(typ, data, args[0].lower())

    def search(self, *criteria):
        data = self.uid("SEARCH", *criteria)
        return [int(n) for n in (data[0] or b"").split()]

    # Lists ---------------------------------------------------------------------------------------

    def inbox(self, query, limit):
        """The newest `limit` inbox messages (newest first), the inbox's size and how many are unread."""
        def work():
            self.selected = None               # selected afresh, so mail archived meanwhile has left it
            self.select("INBOX")
            if query and self.account.gmail:
                uids = self.search("X-GM-RAW", imap_quote(query))
            elif query:
                uids = self.search("CHARSET", "UTF-8", "TEXT", imap_quote(query))
            else:
                uids = self.search("ALL")
            unread = len(self.search("UNSEEN"))
            uids.sort(reverse=True)
            total = len(uids)
            return self.summaries(uids[:limit]), total, unread
        return self.run(work)

    def summaries(self, uids):
        """The messages' summaries, newest first. Headers and previews come from the provider only for messages
        not seen before (per folder and UIDVALIDITY); flags and labels always do."""
        if not uids:
            return []
        gmail = " X-GM-LABELS" if self.account.gmail else ""
        cache = self.uidvalidity if self.uidvalidity and self.uidvalidity[1] else None
        known = {u: self.summaries_seen[(cache, u)] for u in uids if cache and (cache, u) in self.summaries_seen}
        new = [u for u in uids if u not in known]
        found = []
        if new:
            wanted = "(UID FLAGS INTERNALDATE BODYSTRUCTURE BODY.PEEK[HEADER] BODY.PEEK[TEXT]<0.%d>%s)" % (
                SNIPPET_BYTES, " X-GM-THRID X-GM-MSGID" + gmail if self.account.gmail else "")
            for f in fetch_items(self.uid("FETCH", ",".join(map(str, new)), wanted)):
                uid = int(as_text(f.get("UID") or 0))
                header = item(f, "BODY[HEADER]") or b""
                text = item(f, "BODY[TEXT]") or b""
                content = {
                    **header_fields(header if isinstance(header, bytes) else b""),
                    "id": as_text(f.get("X-GM-MSGID")) if self.account.gmail else str(uid),
                    "thread": as_text(f.get("X-GM-THRID")) if self.account.gmail else str(uid),
                    "arrived": arrival(f.get("INTERNALDATE")),
                    "attachments": has_attachments(f.get("BODYSTRUCTURE")),
                    "preview": snippet(header if isinstance(header, bytes) else b"",
                                       text if isinstance(text, bytes) else b""),
                }
                if cache:
                    self.remember((cache, uid), content)
                found.append({**content, **self.state(f)})
        if known:
            for f in fetch_items(self.uid("FETCH", ",".join(map(str, known)), "(UID FLAGS%s)" % gmail)):
                uid = int(as_text(f.get("UID") or 0))
                if uid in known:
                    found.append({**known[uid], **self.state(f)})
        found.sort(key=lambda m: m["arrived"], reverse=True)
        return found

    def remember(self, key, content):
        self.summaries_seen[key] = content
        while len(self.summaries_seen) > SUMMARY_CACHE:
            self.summaries_seen.popitem(last=False)

    @staticmethod
    def state(f):
        """What can change about a message: read, starred, its labels."""
        flags = as_list(f.get("FLAGS"))
        return {
            "seen": "\\Seen" in flags,
            "flagged": "\\Flagged" in flags,
            "labels": [mutf7_decode(l) for l in as_list(f.get("X-GM-LABELS"))],
        }

    # Reading -------------------------------------------------------------------------------------

    def all_mail(self):
        name = self.special.get("\\all")
        if not name:
            raise Refused(409, "This Gmail account doesn't show All Mail over IMAP (Gmail settings, Labels).")
        return name

    def thread_uids(self, thread):
        """A conversation's messages, oldest first: Gmail's whole thread, or one message elsewhere."""
        if not re.fullmatch(r"\d{1,20}", thread or ""):
            raise Refused(404, "There's no such conversation.")
        if self.account.gmail:
            self.select(self.all_mail())
            return sorted(self.search("X-GM-THRID", thread))
        self.select("INBOX")
        return [int(thread)] if self.search("UID", thread) else []

    def message_uid(self, message_id):
        if not re.fullmatch(r"\d{1,20}", message_id or ""):
            raise Refused(404, "There's no such message.")
        if self.account.gmail:
            self.select(self.all_mail())
            found = self.search("X-GM-MSGID", message_id)
        else:
            self.select("INBOX")
            found = self.search("UID", message_id)
        if not found:
            raise Refused(404, "That message isn't there any more.")
        return found[0]

    def raw_messages(self, uids):
        wanted = "(UID FLAGS INTERNALDATE BODY.PEEK[]%s)" % (" X-GM-MSGID X-GM-LABELS" if self.account.gmail else "")
        data = self.uid("FETCH", ",".join(map(str, uids)), wanted)
        found = []
        for f in fetch_items(data):
            uid = int(as_text(f.get("UID") or 0))
            raw = item(f, "BODY[]") or b""
            flags = as_list(f.get("FLAGS"))
            found.append({
                "id": as_text(f.get("X-GM-MSGID")) if self.account.gmail else str(uid),
                "arrived": arrival(f.get("INTERNALDATE")),
                "seen": "\\Seen" in flags,
                "flagged": "\\Flagged" in flags,
                "labels": [mutf7_decode(l) for l in as_list(f.get("X-GM-LABELS"))],
                "raw": base64.b64encode(raw if isinstance(raw, bytes) else b"").decode(),
            })
        found.sort(key=lambda m: m["arrived"])
        return found

    def thread(self, thread):
        def work():
            uids = self.thread_uids(thread)
            if not uids:
                raise Refused(404, "That conversation isn't there any more.")
            return self.raw_messages(uids[-MAX_THREAD_MESSAGES:]), len(uids)
        return self.run(work)

    def message(self, message_id):
        def work():
            found = self.raw_messages([self.message_uid(message_id)])
            if not found:
                raise Refused(404, "That message isn't there any more.")
            return found[0]
        return self.run(work)

    def labels(self):
        """Gmail's own labels (not its system folders), as people named them."""
        if not self.account.gmail:
            return []
        at, labels = self.labels_seen
        if labels is not None and time.monotonic() - at < LABELS_TTL:
            return labels

        def work():
            typ, data = self.conn.list()
            return sorted(mutf7_decode(name) for flags, name in parse_list(data if typ == "OK" else [])
                          if not name.startswith("[Gmail]") and name != "INBOX" and "\\noselect" not in flags)
        labels = self.run(work)
        self.labels_seen = (time.monotonic(), labels)
        return labels

    # Changes -------------------------------------------------------------------------------------

    def act(self, ids, action, label, keep):
        """Does action to the conversations (Gmail) or messages (elsewhere) with these ids. keep(account, raws)
        is called with the messages before they leave for trash or spam, to make sure the archive holds them."""
        def work():
            if self.account.gmail:
                self.select(self.all_mail(), readonly=False)
                uids = sorted({u for t in ids for u in self.search("X-GM-THRID", t)}) if ids else []
            else:
                self.select("INBOX", readonly=False)
                wanted = [int(i) for i in ids]
                uids = [u for u in wanted if self.search("UID", str(u))]
            if not uids:
                raise Refused(404, "Those messages aren't there any more.")
            numbers = ",".join(map(str, uids))
            if action in ("trash", "spam"):
                keep(self.account, self.raw_messages(uids))
                target = self.special.get("\\trash" if action == "trash" else "\\junk")
                if not target:
                    raise Refused(409, "This account has no " + ("Trash" if action == "trash" else "Spam") + " folder.")
                self.move(numbers, target)
            elif action == "archive":
                if self.account.gmail:
                    self.uid("STORE", numbers, "-X-GM-LABELS", "(\\Inbox)")
                else:
                    target = self.special.get("\\archive")
                    if not target:
                        raise Refused(409, "This account has no Archive folder to move mail to.")
                    self.move(numbers, target)
            elif action == "inbox":
                if not self.account.gmail:
                    raise Refused(409, "Only Gmail can put mail back in the inbox from here.")
                self.uid("STORE", numbers, "+X-GM-LABELS", "(\\Inbox)")
            elif action in ("read", "unread"):
                self.uid("STORE", numbers, "+FLAGS" if action == "read" else "-FLAGS", "(\\Seen)")
            elif action == "star":
                # As in Gmail: the newest message of each conversation gets the star.
                self.uid("STORE", str(uids[-1]), "+FLAGS", "(\\Flagged)")
            elif action == "unstar":
                self.uid("STORE", numbers, "-FLAGS", "(\\Flagged)")
            elif action in ("label", "unlabel"):
                if not self.account.gmail:
                    raise Refused(409, "Labels are Gmail's; this account has folders instead.")
                if not label or len(label) > 200 or label.startswith("[Gmail]") or "\\" in label:
                    raise Refused(400, "That isn't a label name.")
                self.uid("STORE", numbers, "+X-GM-LABELS" if action == "label" else "-X-GM-LABELS",
                         "(" + imap_quote(mutf7_encode(label)) + ")")
            return len(uids)
        return self.run(work, write=True)

    def move(self, numbers, target):
        if "MOVE" in self.conn.capabilities:
            self.uid("MOVE", numbers, imap_quote(target))
            return
        self.uid("COPY", numbers, imap_quote(target))
        self.uid("STORE", numbers, "+FLAGS.SILENT", "(\\Deleted)")
        self.uid("EXPUNGE", numbers)


_remotes = {}
_remotes_lock = threading.Lock()


def remote(account, lane="mail"):
    """The account's connection for its inbox list (lane "inbox") or for reading and changes ("mail")."""
    key = (account.person, account.folder, lane)
    with _remotes_lock:
        found = _remotes.get(key)
        # A changed password in mail-accounts starts over with a fresh connection.
        if found is None or found.account.password != account.password or found.account.server != account.server:
            if found is not None:
                found.close()
            found = _remotes[key] = Remote(account)
        return found


def warm_once():
    """Opens or refreshes every account's connections, and closes those of accounts no longer listed."""
    current = read_accounts()
    listed = {(a.person, a.folder) for a in current}
    with _remotes_lock:
        gone = [_remotes.pop(key) for key in [k for k in _remotes if k[:2] not in listed]]
    for r in gone:
        with r.lock:
            r.close()
    now = time.monotonic()
    for account in current:
        for lane in LANES:
            r = remote(account, lane)
            if (r.failed is not None and now - r.failed < RETRY_REFUSED) or (r.conn is not None and now - r.used < KEEP_ALIVE):
                continue
            try:
                r.run(lambda r=r, lane=lane: r.park(lane))
            except (Unreachable, Refused):
                r.failed = time.monotonic()


def keep_warm():
    while True:
        try:
            warm_once()
            keep_watching()
        except Exception as e:                 # the next round tries again
            log(error=e.__class__.__name__, detail=str(e)[:200], during="keeping connections open")
        time.sleep(WARM_EVERY)


# ------------------------------------------------------------------------------------------- push

_changes = threading.Condition()
_versions = {}
# A counter per person that starts from the clock, so a page that knew the one before a restart refreshes once.
_start = int(time.time())


def changed(person):
    with _changes:
        _versions[person] = _versions.get(person, _start) + 1
        _changes.notify_all()


def wait_for_change(person, since):
    """The person's change counter once it differs from since (or after CHANGES_WAIT seconds, unchanged)."""
    deadline = time.monotonic() + CHANGES_WAIT
    with _changes:
        while _versions.get(person, _start) == since and time.monotonic() < deadline:
            _changes.wait(deadline - time.monotonic())
        return _versions.get(person, _start)


def ask_for_sync(account):
    """Leaves a file the path unit picks up: copy this account into the archive now, not at the next timer."""
    if not SIGNAL or not re.fullmatch(r"[A-Za-z0-9._@+-]+", f"{account.person}-{account.folder}"):
        return
    try:
        with open(os.path.join(SIGNAL, f"{account.person}-{account.folder}"), "w"):
            pass
    except OSError as e:
        log(person=account.person, account=account.folder, error="couldn't ask for a sync", detail=str(e)[:200])


def readable(conn, seconds):
    """Whether the server said something within seconds (TLS may hold bytes already read off the socket)."""
    pending = getattr(conn.sock, "pending", None)
    if pending is not None and pending():
        return True
    return bool(select.select([conn.sock], [], [], seconds)[0])


def read_line(conn):
    """One line from the server. A closed connection stays readable but has nothing to read: that's an abort,
    never an empty line (a loop collecting those grew to 26 GB on tamago and took the house's network down)."""
    line = conn.readline()
    if not line:
        raise imaplib.IMAP4.abort("connection closed")
    return line


class Watcher:
    """Waits in IDLE on one account's inbox and reports what it hears."""

    def __init__(self, account):
        self.account = account
        self.stopped = False

    def run(self):
        pause = 5
        while not self.stopped:
            try:
                self.watch()
                pause = 5
            except Unreachable as e:
                log(person=self.account.person, account=self.account.folder, watching="stopped", detail=str(e)[:200])
                pause = RETRY_REFUSED if "refused" in str(e) else min(pause * 2, 300)
            except (imaplib.IMAP4.error, OSError) as e:
                pause = min(pause * 2, 300)
                log(person=self.account.person, account=self.account.folder, watching="dropped", detail=str(e)[:200])
            deadline = time.monotonic() + pause
            while not self.stopped and time.monotonic() < deadline:
                time.sleep(1)

    def watch(self):
        r = Remote(self.account)
        r.connect()
        conn = r.conn
        try:
            if "IDLE" not in conn.capabilities:
                log(person=self.account.person, account=self.account.folder, watching="no IDLE, not pushed")
                self.stopped = True
                return
            # Unbuffered, so readable() sees every byte the server sent (a buffered reader could hold some back).
            conn.file = conn.sock.makefile("rb", buffering=0)
            r.select("INBOX")
            while not self.stopped:
                self.idle_once(conn)
        finally:
            r.close()

    def idle_once(self, conn):
        tag = conn._new_tag().decode()
        conn.send(f"{tag} IDLE\r\n".encode())
        if not conn.readline().startswith(b"+"):
            raise imaplib.IMAP4.abort("IDLE refused")
        heard = []
        try:
            if readable(conn, IDLE_RENEW):
                heard.append(read_line(conn))
                while readable(conn, 1):       # a burst (several messages at once) is one change
                    heard.append(read_line(conn))
        except imaplib.IMAP4.abort:
            self.report(heard)                 # what came before the server hung up still counts
            raise
        conn.send(b"DONE\r\n")
        while True:
            line = read_line(conn)
            if line.startswith(tag.encode()):
                conn.tagged_commands.pop(tag.encode(), None)
                break
            heard.append(line)
        self.report(heard)

    def report(self, heard):
        """'* 12 EXISTS' is new mail; EXPUNGE (gone from the inbox) and FETCH (read, starred) are changes too."""
        untagged = [line.split() for line in heard if line.startswith(b"* ")]
        if any(len(words) > 1 and words[1].upper() == b"BYE" for words in untagged):
            raise imaplib.IMAP4.abort("the server ended the connection")
        kinds = {words[2].upper() for words in untagged if len(words) > 2}
        if not kinds & {b"EXISTS", b"EXPUNGE", b"FETCH"}:
            return
        if b"EXISTS" in kinds:
            ask_for_sync(self.account)
        changed(self.account.person)


_watchers = {}


def keep_watching():
    """One watcher per listed account; a removed account's (or one whose password changed) stops."""
    current = {(a.person, a.folder): a for a in read_accounts()}
    for key, w in list(_watchers.items()):
        account = current.get(key)
        if account is None or account.password != w.account.password or account.server != w.account.server:
            w.stopped = True
            del _watchers[key]
    for key, account in current.items():
        if key not in _watchers:
            w = _watchers[key] = Watcher(account)
            threading.Thread(target=w.run, daemon=True).start()


# ------------------------------------------------------------------------------------------- the archive's copy

def keep_secret():
    with open(os.path.join(CONFIG, "keep-secret"), encoding="utf-8") as f:
        return f.read().strip()


def archive_folder(account):
    """Where the sync keeps this account's inbox mail: Gmail's All Mail copy, or <folder>/INBOX for others."""
    return account.folder if account.gmail else f"{account.folder}/INBOX"


def search_uids(data):
    """The UIDs in a SEARCH answer (Dovecot may add progress lines while its index catches up)."""
    return [n.decode() for line in data if isinstance(line, bytes) for n in line.split() if n.isdigit()]


def holds(conn, message_id, since):
    """Whether the selected archive folder has a message with exactly this Message-ID. Dovecot's search answers
    from its full-text index, which also finds near matches (shared words), so each candidate is checked."""
    typ, data = conn.uid("SEARCH", "SINCE", since, "HEADER", "Message-ID", imap_quote(message_id))
    candidates = search_uids(data) if typ == "OK" else []
    if not candidates:
        return False
    typ, data = conn.uid("FETCH", ",".join(candidates), "(UID BODY.PEEK[HEADER])")
    if typ != "OK":
        return False
    for f in fetch_items(data):
        header = item(f, "BODY[HEADER]") or b""
        found = email.message_from_bytes(header if isinstance(header, bytes) else b"", policy=email.policy.compat32)
        if " ".join(str(found.get("Message-ID", "")).split()) == message_id:
            return True
    return False


def keep_in_archive(account, messages):
    """Makes sure the archive holds each message before it leaves the inbox for trash or spam: a message the sync
    hasn't copied yet is added now, through the keep login, with its arrival time and read state. The sync then
    sees its Message-ID and leaves it."""
    if not messages:
        return
    try:
        conn = imaplib.IMAP4(ARCHIVE_HOST, int(ARCHIVE_PORT or 31143), timeout=TIMEOUT)
        conn.login(f"{account.person}*keep", keep_secret())
    except (OSError, imaplib.IMAP4.error) as e:
        raise Unreachable(f"the archive, to keep a copy first (nothing was deleted): {e}") from e
    try:
        folder = imap_quote(mutf7_encode(archive_folder(account)))
        typ, _ = conn.select(folder)
        if typ != "OK":
            raise Refused(409, "The archive has no folder for this account yet, so nothing was deleted.")
        added = 0
        for message in messages:
            raw = base64.b64decode(message["raw"])
            header = email.message_from_bytes(raw.split(b"\r\n\r\n", 1)[0] + b"\r\n\r\n", policy=email.policy.compat32)
            message_id = " ".join(str(header.get("Message-ID", "")).split())
            if message_id and holds(conn, message_id, imap_date(message["arrived"] - 2 * 86400)):
                continue
            when = datetime.fromtimestamp(message["arrived"] or time.time(), timezone.utc)
            flags = "(\\Seen)" if message["seen"] else "()"
            typ, data = conn.append(folder, flags, imaplib.Time2Internaldate(when), raw)
            if typ != "OK":
                raise Refused(409, "The archive couldn't keep a copy, so nothing was deleted.")
            added += 1
        if added:
            log(person=account.person, account=account.folder, kept=added)
    finally:
        try:
            conn.logout()
        except Exception:
            pass


# ------------------------------------------------------------------------------------------- answers

def merged_inbox(person, folder, query, page):
    """Conversations in one inbox or all of them ("*"), newest first, a page at a time."""
    page = max(1, min(int(page or 1), MAX_PAGES))
    chosen = accounts_of(person) if folder == "*" else [account_of(person, folder)]
    limit = page * PAGE_SIZE + PAGE_SIZE // 2

    def one(account):
        try:
            return remote(account, "inbox").inbox(query, limit)
        except Unreachable as e:
            return e

    # The accounts are asked at the same time, so the slowest one decides how long the list takes.
    with ThreadPoolExecutor(max_workers=max(1, len(chosen))) as pool:
        answers = list(pool.map(one, chosen))
    threads, total, unread, problems = {}, 0, 0, []
    for account, answered in zip(chosen, answers):
        if isinstance(answered, Unreachable):
            problems.append({"account": account.folder, "address": account.address, "problem": str(answered)})
            continue
        messages, count, unseen = answered
        total += count
        unread += unseen
        for m in messages:
            key = (account.folder, m["thread"])
            entry = threads.setdefault(key, {"account": account.folder, "address": account.address,
                                             "thread": m["thread"], "messages": []})
            entry["messages"].append(m)
    found = []
    for entry in threads.values():
        messages = sorted(entry["messages"], key=lambda m: m["arrived"], reverse=True)
        latest = messages[0]
        people = []
        for m in messages:
            name = (m["from"] or {}).get("name") or (m["from"] or {}).get("address") or ""
            if name and name not in people:
                people.append(name)
        found.append({
            "account": entry["account"], "address": entry["address"], "thread": entry["thread"],
            "latest": {k: latest[k] for k in ("id", "from", "subject", "arrived", "preview", "labels")},
            "people": people[:3], "count": len(messages),
            "unread": any(not m["seen"] for m in messages), "starred": any(m["flagged"] for m in messages),
            "attachments": any(m.get("attachments") for m in messages),
        })
    found.sort(key=lambda t: t["latest"]["arrived"], reverse=True)
    start = (page - 1) * PAGE_SIZE
    return {"threads": found[start:start + PAGE_SIZE], "total": total, "unread": unread, "page": page,
            "more": len(found) > start + PAGE_SIZE and page < MAX_PAGES, "problems": problems}


def answer(person, method, path, query, body):
    if method == "GET" and path == "/accounts":
        return {"accounts": [a.public() for a in accounts_of(person)]}
    if method == "GET" and path == "/inbox":
        return merged_inbox(person, query.get("account", "*"), query.get("q", "").strip()[:500], query.get("page", "1"))
    if method == "GET" and path == "/thread":
        account = account_of(person, query.get("account", ""))
        messages, total = remote(account).thread(query.get("id", ""))
        return {"account": account.folder, "address": account.address, "kind": account.public()["kind"],
                "messages": messages, "total": total}
    if method == "GET" and path == "/message":
        account = account_of(person, query.get("account", ""))
        return {"account": account.folder, "message": remote(account).message(query.get("id", ""))}
    if method == "GET" and path == "/labels":
        return {"labels": remote(account_of(person, query.get("account", "")), "inbox").labels()}
    if method == "GET" and path == "/changes":
        since = query.get("since", "")
        return {"version": wait_for_change(person, int(since) if since.isdigit() else -1)}
    if method == "POST" and path == "/check":
        # "Check for new mail": the archive copies this person's accounts now (the inboxes are always live).
        for account in accounts_of(person):
            ask_for_sync(account)
        return {"asked": bool(SIGNAL)}
    if method == "POST" and path == "/act":
        account = account_of(person, str(body.get("account", "")))
        action = str(body.get("action", ""))
        ids = [str(i) for i in body.get("ids", []) if re.fullmatch(r"\d{1,20}", str(i))][:200]
        if action not in ACTIONS or not ids:
            raise Refused(400, "Say what to do, and to which messages.")
        changed = remote(account).act(ids, action, str(body.get("label", "")), keep_in_archive)
        if action in ("label", "unlabel"):
            remote(account, "inbox").labels_seen = (0.0, None)
        log(person=person, account=account.folder, action=action, messages=changed)
        return {"changed": changed}
    raise Refused(404, "not found")


class Handler(BaseHTTPRequestHandler):
    server_version = "obento-mail-live"
    protocol_version = "HTTP/1.1"

    def log_message(self, *_):
        pass

    def reply(self, status, body):
        data = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        if status == 401:
            self.send_header("WWW-Authenticate", 'Basic realm="obento-mail-live"')
        self.end_headers()
        self.wfile.write(data)

    def caller(self):
        auth = self.headers.get("Authorization", "")
        if auth[:6].lower() != "basic ":
            return None
        try:
            person, _, password = base64.b64decode(auth[6:].strip()).decode("utf-8").partition(":")
        except ValueError:
            return None
        return person if check_person(person, password) else None

    def handle_any(self, method):
        url = urlsplit(self.path)
        if url.path == "/health":
            return self.reply(200, {"ok": True})
        body = {}
        if method == "POST":
            length = int(self.headers.get("Content-Length") or 0)
            if length <= 0 or length > MAX_BODY:
                return self.reply(400, {"error": "bad request size"})
            try:
                body = json.loads(self.rfile.read(length))
            except ValueError:
                return self.reply(400, {"error": "not JSON"})
            if not isinstance(body, dict):
                return self.reply(400, {"error": "not an object"})
        started = time.monotonic()
        try:
            person = self.caller()
            if person is None:
                return self.reply(401, {"error": "Sign in with the archive's name and password."})
            query = {k: v[0] for k, v in parse_qs(url.query).items()}
            result = answer(person, method, url.path, query, body)
            took = time.monotonic() - started
            if took > SLOW_REQUEST and url.path != "/changes":     # that one waits on purpose
                log(person=person, slow=url.path, account=query.get("account", body.get("account", "")), seconds=f"{took:.1f}")
            return self.reply(200, result)
        except Refused as e:
            return self.reply(e.status, {"error": str(e)})
        except Unreachable as e:
            return self.reply(502, {"error": str(e)})
        except Exception as e:                 # a bug here shouldn't take the mail app down with it
            log(error=e.__class__.__name__, detail=str(e)[:200])
            return self.reply(500, {"error": "Something went wrong reaching your mail."})

    def do_GET(self):
        self.handle_any("GET")

    def do_POST(self):
        self.handle_any("POST")


def main():
    threading.Thread(target=keep_warm, daemon=True).start()
    server = ThreadingHTTPServer(("0.0.0.0", LISTEN_PORT), Handler)
    server.daemon_threads = True
    log(listening=LISTEN_PORT, archive=f"{ARCHIVE_HOST}:{ARCHIVE_PORT}", accounts=len(read_accounts()))
    server.serve_forever()


if __name__ == "__main__":
    main()
