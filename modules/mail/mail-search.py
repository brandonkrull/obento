#!/usr/bin/env python3
"""Mail for Chat (module mail; RUNBOOK "Mail archive", "Chat").

A small MCP server (Streamable HTTP, JSON responses) that lets Chat (Open WebUI) search and read one person's
mail archive, and write mail from that person's own accounts. Each token belongs to one person ('sudo obento setup chat --mail <person>'), and every call signs
in to Dovecot as that person through the search login (<person>*search), which may only look up and read
(dovecot.conf): it can't add, flag, move or delete anything, and it can't see anyone else's archive.

Searches use the archive's own full-text index (Dovecot's flatcurve); nothing is copied or indexed here. The
log says who searched, which tool and how many results, never what was searched for.

Writing takes two calls: prepare_mail shows the finished email and holds it for an hour, and send_mail sends it
once the person has said yes. It goes to mail-send (Postfix) signed in as <person>*send, which accepts only the
person's own addresses and passes it on to their provider; the provider keeps the sent copy, and the sync brings
it back into the archive. Tokens made with --read-only can't write.

Python's standard library only. Settings (from compose.yml):
  MAIL_SEARCH_CONFIG  folder with 'secret' (the search login's password), 'send-secret' (the send login's),
                      'tokens' ("<person> <sha256> [read]") and 'accounts' ("<person> <folder> <address> yes|no")
  MAIL_SEARCH_IMAP    Dovecot's IMAP address inside Docker's network, host:port
  MAIL_WEB_URL        the mail app's address, for links to each message (written by install.sh)
  MAIL_SEND_SMTP      mail-send's submission address inside Docker's network, host:port
  MAIL_SEARCH_OCR_URL an Ollama server with a vision model that reads scans and photos (the notes module's,
                      NOTES_OCR_URL or the model server); without it, only files with their own text are read
  MAIL_SEARCH_OCR_MODEL  that model (default llamaindex/ocria-1, read with its own prompt, ocria-prompt.txt)
  MAIL_SEARCH_CACHE   a writable folder for attachments' text, so each is read (and OCR'd) once

Attachments are read with Poppler's pdftotext and pdftoppm (the image's only additions to Python), run as
separate programs with a time limit.
"""
import base64
import email
import email.policy
import hashlib
import hmac
import html.parser
import imaplib
import json
import os
import re
import secrets
import shutil
import smtplib
import socket
import subprocess
import sys
import tempfile
import urllib.error
import urllib.request
import threading
import time
from datetime import date, datetime, timezone
from email.message import EmailMessage
from email.utils import formatdate, getaddresses, make_msgid, parsedate_to_datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import quote, urlencode

CONFIG = os.environ.get("MAIL_SEARCH_CONFIG", "/config")
IMAP_HOST, _, IMAP_PORT = os.environ.get("MAIL_SEARCH_IMAP", "dovecot:31143").partition(":")
WEB_URL = os.environ.get("MAIL_WEB_URL", "").rstrip("/")
LISTEN_PORT = int(os.environ.get("MAIL_SEARCH_PORT", "8080"))
SMTP_HOST, _, SMTP_PORT = os.environ.get("MAIL_SEND_SMTP", "mail-send:587").partition(":")
DRAFT_LIFETIME = 3600
MAX_RECIPIENTS = 20
# A search that takes longer is answered with "still indexing" rather than keeping the chat waiting.
SEARCH_DEADLINE = int(os.environ.get("MAIL_SEARCH_DEADLINE", "25"))
MAX_BODY = 1 << 20
PROTOCOLS = ("2025-06-18", "2025-03-26", "2024-11-05")
OCR_URL = re.sub(r"/v1/?$", "", os.environ.get("MAIL_SEARCH_OCR_URL", "").rstrip("/"))
OCR_MODEL = os.environ.get("MAIL_SEARCH_OCR_MODEL") or "llamaindex/ocria-1"
CACHE = os.environ.get("MAIL_SEARCH_CACHE", "/cache")
# Scans are read a page at a time by the vision model, which takes a minute or more a page on a GPU: only the
# first few pages, in the background, and a call waits this long before saying it's still reading.
OCR_PAGES = 5
OCR_WAIT = int(os.environ.get("MAIL_SEARCH_OCR_WAIT", "50"))
OCR_TIMEOUT = 15 * 60
PDF_PAGES = 60
# A PDF with less text than this a page is a scan (or mostly pictures) and is read with OCR instead.
TEXT_PER_PAGE = 80
CACHE_DAYS = 60
MAX_ATTACHMENT = 40 << 20
MONTHS = ("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")


def log(**fields):
    print("mail-search " + " ".join(f"{k}={v}" for k, v in fields.items()), file=sys.stderr, flush=True)


class ToolError(Exception):
    """A problem to report back to the chat as the tool's answer, in plain words."""


# ------------------------------------------------------------------------------------------- who is asking

class Caller:
    def __init__(self, person, can_send):
        self.person, self.can_send = person, can_send


def person_for(token):
    """Who a bearer token belongs to (a Caller), or None. Read on every request, so new tokens apply at once."""
    if not token:
        return None
    digest = hashlib.sha256(token.encode()).hexdigest()
    try:
        with open(os.path.join(CONFIG, "tokens"), encoding="utf-8") as f:
            lines = f.read().splitlines()
    except OSError:
        return None
    found = None
    for line in lines:
        parts = line.split()
        if len(parts) in (2, 3) and hmac.compare_digest(parts[1], digest):
            found = Caller(parts[0], can_send=parts[2:] != ["read"])
    return found


def config_secret(name):
    try:
        with open(os.path.join(CONFIG, name), encoding="utf-8") as f:
            return f.read().strip()
    except OSError:
        raise ToolError("Chat's mail isn't set up yet: run 'sudo obento setup chat --mail <person>' on the server.")


def search_password():
    return config_secret("secret")


def own_accounts(person):
    """The person's accounts from mail-accounts: [(folder, address, can_send)], in the file's order."""
    try:
        with open(os.path.join(CONFIG, "accounts"), encoding="utf-8") as f:
            rows = [line.split() for line in f]
    except OSError:
        return []
    return [(r[1], r[2], r[3] == "yes") for r in rows if len(r) == 4 and r[0] == person]


# ------------------------------------------------------------------------------------------- IMAP

def imap_string(value):
    """A quoted IMAP string. UTF-8 is fine inside it once UTF8=ACCEPT is on (Archive)."""
    value = " ".join(str(value).replace("\0", " ").splitlines())
    return '"' + value.replace("\\", "\\\\").replace('"', '\\"') + '"'


LIST_LINE = re.compile(rb'^\((?P<flags>[^)]*)\) (?P<sep>"(?:[^"\\]|\\.)*"|NIL) (?P<name>.*)$')


class Archive:
    """One person's archive, signed in through the search login for the length of one tool call."""

    def __init__(self, person):
        self.person = person
        try:
            self.imap = imaplib.IMAP4(IMAP_HOST, int(IMAP_PORT or 31143), timeout=60)
        except OSError as e:
            raise ToolError(f"The mail archive isn't answering right now ({e.__class__.__name__}). Try again in a minute.")
        try:
            self.imap.login(f"{person}*search", search_password())
        except imaplib.IMAP4.error:
            self.close()
            raise ToolError("The mail archive refused the search sign-in. On the server, run "
                            f"'sudo obento setup chat --mail {person}' again.")
        # UTF-8 in searches and folder names as they are, instead of literals and modified UTF-7.
        self.check(*self.imap.enable("UTF8=ACCEPT"), "switch to UTF-8")

    interrupted = False

    def interrupt(self):
        """Cut the connection off (from another thread): the call waiting on it fails at once."""
        self.interrupted = True
        try:
            self.imap.sock.shutdown(socket.SHUT_RDWR)
        except OSError:
            pass

    def close(self):
        try:
            self.imap.logout()
        except Exception:
            pass

    def __enter__(self):
        return self

    def __exit__(self, *_):
        self.close()

    def check(self, typ, data, what):
        if typ != "OK":
            detail = data[0].decode(errors="replace") if data and isinstance(data[0], bytes) else ""
            raise ToolError(f"The mail archive couldn't {what}: {detail}")
        return data

    def folders(self):
        """Selectable folders: (raw name, account), where the account is the top-level folder."""
        data = self.check(*self.imap.list(), "list its folders")
        found = []
        for item in data:
            if isinstance(item, tuple):          # a name sent as a literal
                m = re.match(rb"^\(([^)]*)\)", item[0])
                flags, name = (m.group(1) if m else b""), item[1]
            elif item:
                m = LIST_LINE.match(item)
                if not m:
                    continue
                flags, name = m.group("flags"), m.group("name")
                if name.startswith(b'"'):
                    name = re.sub(rb"\\(.)", rb"\1", name[1:-1])
            else:
                continue
            if b"\\noselect" in flags.lower() or b"\\nonexistent" in flags.lower():
                continue
            raw = name.decode("utf-8", errors="replace") if isinstance(name, bytes) else name
            if raw.upper() == "INBOX" or raw.startswith("Unified/"):
                continue                        # INBOX stays empty; Unified/ repeats every account's mail
            found.append((raw, raw.split("/", 1)[0]))
        return sorted(found)

    def examine(self, folder):
        self.check(*self.imap.select(imap_string(folder), readonly=True), f"open the folder {folder}")

    def count(self, folder):
        typ, data = self.imap.status(imap_string(folder), "(MESSAGES)")
        if typ != "OK" or not data or not data[0]:
            return 0
        m = re.search(rb"MESSAGES (\d+)", data[0])
        return int(m.group(1)) if m else 0

    def uid_command(self, *args):
        return self.check(*self.imap.uid(*args), "search")


# ------------------------------------------------------------------------------------------- messages

def header_text(value):
    return " ".join(str(value or "").split())


def arrival_time(internaldate):
    """Seconds since 1970 from an IMAP INTERNALDATE ("08-Dec-2026 10:00:00 -0800"), 0 if it can't be read."""
    try:
        return datetime.strptime(internaldate, "%d-%b-%Y %H:%M:%S %z").timestamp()
    except ValueError:
        return 0.0


def message_date(msg):
    try:
        when = parsedate_to_datetime(msg["Date"])
        return when if when.tzinfo else when.replace(tzinfo=timezone.utc)
    except (TypeError, ValueError, IndexError):
        return None


def web_link(folder, uid):
    if not WEB_URL:
        return ""
    return f"{WEB_URL}/read/{uid}/{quote(folder, safe='/')}"


class TextOfHtml(html.parser.HTMLParser):
    BLOCKS = {"p", "div", "br", "tr", "li", "h1", "h2", "h3", "h4", "table", "blockquote"}

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.parts, self.skip = [], 0

    def handle_starttag(self, tag, attrs):
        if tag in ("script", "style", "head"):
            self.skip += 1
        elif tag in self.BLOCKS:
            self.parts.append("\n")

    def handle_endtag(self, tag):
        if tag in ("script", "style", "head") and self.skip:
            self.skip -= 1

    def handle_data(self, data):
        if not self.skip:
            self.parts.append(data)

    def text(self):
        lines = (" ".join(line.split()) for line in "".join(self.parts).splitlines())
        return re.sub(r"\n{3,}", "\n\n", "\n".join(lines)).strip()


def attachment_parts(msg):
    """The message's attachments, numbered as the mail app numbers them (its /attachment links): every part
    that isn't the message's own text, in order, pictures the HTML shows included. Each is (number, part,
    shown): shown is False for those pictures, which aren't worth listing."""
    found = []

    def visit(part, related):
        if part.get_content_type() == "message/rfc822":
            found.append((len(found), part, True))
        elif part.is_multipart():
            for child in part.iter_parts():
                visit(child, part.get_content_subtype() == "related")
        elif part.get_content_disposition() == "attachment" or part.get_content_type() not in ("text/plain", "text/html"):
            found.append((len(found), part, not (related and part["Content-ID"])))

    visit(msg, False)
    return found


def attachment_name(part, number):
    return header_text(part.get_filename()) or f"attachment-{number + 1}"


def part_bytes(part):
    if part.get_content_type() == "message/rfc822":
        inner = part.get_payload()
        return (inner[0] if isinstance(inner, list) and inner else part).as_bytes()
    return part.get_payload(decode=True) or b""


def body_text(msg):
    """The message's readable text (plain text preferred, HTML turned into text) and its attachments."""
    plain, rich = [], []
    numbered = {id(part) for _, part, _ in attachment_parts(msg)}
    for part in msg.walk():
        if part.is_multipart() or id(part) in numbered:
            continue
        kind = part.get_content_type()
        try:
            content = part.get_content()
        except (LookupError, ValueError, AssertionError):
            content = (part.get_payload(decode=True) or b"").decode("utf-8", errors="replace")
        if not isinstance(content, str):
            continue
        if kind == "text/plain":
            plain.append(content)
        elif kind == "text/html":
            parser = TextOfHtml()
            parser.feed(content)
            rich.append(parser.text())
    text = "\n\n".join(plain) if any(p.strip() for p in plain) else "\n\n".join(rich)
    attachments = [f"[{number}] {attachment_name(part, number)} ({part.get_content_type()}, "
                   f"{max(1, len(part_bytes(part)) // 1024)} KB)"
                   for number, part, shown in attachment_parts(msg) if shown]
    return text.strip(), attachments


# ------------------------------------------------------------------------------------------- attachments
# An attachment's text: its own (text files, HTML, PDFs with text), else what the vision model reads in it
# (scanned PDFs, photos). Kept in the cache by the file's hash, so asking again is instant and the model reads
# each file once; nothing else is kept.

def ocr_prompt():
    try:
        with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "ocria-prompt.txt")) as f:
            return f.read()
    except OSError:
        return "Transcribe this page in markdown, as accurately as possible. Do not describe or summarize."


def cached(key):
    try:
        with open(os.path.join(CACHE, key + ".txt"), encoding="utf-8") as f:
            return f.read()
    except OSError:
        return None


def keep(key, text):
    try:
        os.makedirs(CACHE, mode=0o700, exist_ok=True)
        path = os.path.join(CACHE, key + ".txt")
        with open(path + ".part", "w", encoding="utf-8") as f:
            f.write(text)
        os.chmod(path + ".part", 0o600)
        os.replace(path + ".part", path)
    except OSError as e:
        log(problem="cache", error=json.dumps(str(e)[:80]))


def forget_old():
    """Text read more than CACHE_DAYS ago goes (the file is read again if it's asked for)."""
    cutoff = time.time() - CACHE_DAYS * 86400
    try:
        for name in os.listdir(CACHE):
            path = os.path.join(CACHE, name)
            if os.path.getmtime(path) < cutoff:
                shutil.rmtree(path, ignore_errors=True) if os.path.isdir(path) else os.remove(path)
    except OSError:
        pass


def run(args, data=None, timeout=60):
    """A Poppler program's output, or None when it fails or isn't there."""
    try:
        done = subprocess.run(args, input=data, capture_output=True, timeout=timeout, check=False)
    except (OSError, subprocess.TimeoutExpired):
        return None
    return done.stdout if done.returncode == 0 else None


def pdf_text(content):
    """(text, pages read, pages in all) from the PDF's own text, or None without pdftotext."""
    out = run(["pdftotext", "-l", str(PDF_PAGES), "-enc", "UTF-8", "-", "-"], content)
    if out is None:
        return None
    text = out.decode("utf-8", errors="replace")
    pages = max(1, text.count("\f"))
    info = run(["pdfinfo", "-"], content, timeout=20) or b""
    total = int(m.group(1)) if (m := re.search(rb"^Pages:\s+(\d+)", info, re.M)) else pages
    return text.replace("\f", "\n\n").strip(), min(pages, total), total


def ocr_page(image):
    """The text the vision model reads on one page (a PNG or JPEG)."""
    body = json.dumps({
        "model": OCR_MODEL, "stream": False, "think": False, "keep_alive": "5m",
        "messages": [{"role": "system", "content": ocr_prompt()},
                     {"role": "user", "content": "", "images": [base64.b64encode(image).decode()]}],
        "options": {"temperature": 0, "num_ctx": 32768, "num_predict": 24576},
    }).encode()
    request = urllib.request.Request(f"{OCR_URL}/api/chat", data=body, headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(request, timeout=OCR_TIMEOUT) as response:
        text = (json.load(response).get("message") or {}).get("content", "").strip()
    # It sometimes wraps the page in a ```markdown fence.
    return re.sub(r"^```(?:markdown)?\s*\n(.*?)\n?```$", r"\1", text, flags=re.S).strip()


def ocr_images(kind, content, work):
    """The pages to read: a photo as it is, or a PDF's first OCR_PAGES pages as pictures."""
    if kind != "application/pdf":
        return [content]
    source = os.path.join(work, "file.pdf")
    with open(source, "wb") as f:
        f.write(content)
    if run(["pdftoppm", "-r", "150", "-png", "-l", str(OCR_PAGES), source, os.path.join(work, "page")], timeout=180) is None:
        raise OSError("couldn't turn the PDF's pages into pictures")
    pages = sorted(n for n in os.listdir(work) if n.startswith("page") and n.endswith(".png"))
    images = []
    for name in pages:
        with open(os.path.join(work, name), "rb") as f:
            images.append(f.read())
    return images


_reading = {}
_reading_lock = threading.Lock()
_one_at_a_time = threading.Lock()   # the model reads one page at a time anyway


def read_with_ocr(key, kind, content, total):
    """Starts reading the file with the vision model (once, in the background) and waits up to OCR_WAIT
    seconds. Returns the text when it's done, else None."""
    def work():
        with _one_at_a_time:
            if cached(key) is not None:
                return
            folder = tempfile.mkdtemp(dir=CACHE)
            try:
                texts = [ocr_page(image) for image in ocr_images(kind, content, folder)]
                text = "\n\n".join(f"[page {n}]\n{t}" if len(texts) > 1 else t for n, t in enumerate(texts, 1))
                if total > len(texts):
                    text += f"\n\n[read the first {len(texts)} of {total} pages; open the file for the rest]"
                keep(key, text or "(no text found in it)")
            except (OSError, urllib.error.URLError, ValueError) as e:
                log(problem="ocr", error=json.dumps(str(e)[:80]))
            finally:
                shutil.rmtree(folder, ignore_errors=True)
                with _reading_lock:
                    _reading.pop(key, None)

    with _reading_lock:
        thread = _reading.get(key)
        if thread is None:
            os.makedirs(CACHE, mode=0o700, exist_ok=True)
            thread = _reading[key] = threading.Thread(target=work, daemon=True)
            thread.start()
    thread.join(OCR_WAIT)
    return cached(key)


def still_reading(text, note):
    return (text, None) if text else (None, note)


OCR_KINDS = ("image/jpeg", "image/png", "image/webp", "image/gif", "image/tiff", "image/bmp")


def attachment_text(part):
    """(text, note): the attachment's text, or None with a note saying why there isn't any (yet)."""
    content, kind = part_bytes(part), part.get_content_type()
    if len(content) > MAX_ATTACHMENT:
        return None, "It's too big to read here."
    key = hashlib.sha256(content).hexdigest()
    if (text := cached(key)) is not None:
        return text, None
    if kind == "message/rfc822":
        inner = email.message_from_bytes(content, policy=email.policy.default)
        text = "\n".join(f"{h}: {header_text(inner[h])}" for h in ("Subject", "From", "To", "Date") if inner[h])
        return text + "\n\n" + body_text(inner)[0], None
    if kind.startswith("text/") or kind in ("application/json", "application/xml", "application/csv"):
        decoded = content.decode(part.get_content_charset() or "utf-8", errors="replace")
        if kind == "text/html":
            parser = TextOfHtml()
            parser.feed(decoded)
            decoded = parser.text()
        return decoded, None
    if kind == "application/pdf":
        own = pdf_text(content)
        if own is None:
            return None, "PDFs can't be read on this computer (Poppler is missing)."
        text, pages, total = own
        if len(text) >= TEXT_PER_PAGE * pages:
            if total > pages:
                text += f"\n\n[read the first {pages} of {total} pages; open the file for the rest]"
            keep(key, text)
            return text, None
        if not OCR_URL:
            return (text or None), "It's a scan with little text of its own, and nothing here reads scans."
        return still_reading(read_with_ocr(key, kind, content, total),
                             "It's a scan: its pages are being read now, which takes a few minutes. Ask again shortly.")
    if kind in OCR_KINDS:
        if not OCR_URL:
            return None, "It's a picture, and nothing here reads text in pictures."
        return still_reading(read_with_ocr(key, kind, content, 1),
                             "It's a picture: the text in it is being read now, which can take a minute or two. "
                             "Ask again shortly.")
    return None, "This kind of file can't be read here."


def attachment_link(folder, uid, number):
    if not WEB_URL:
        return ""
    return f"{WEB_URL}/attachment/{uid}/{number}/{quote(folder, safe='/')}?view=1"


# ------------------------------------------------------------------------------------------- tools

def parse_day(value, name):
    try:
        day = date.fromisoformat(str(value))
    except ValueError:
        raise ToolError(f"'{name}' should be a date like 2024-05-31.")
    return f"{day.day}-{MONTHS[day.month - 1]}-{day.year}"


def criteria(args):
    terms = []
    for key, imap_key in (("query", "TEXT"), ("from", "FROM"), ("to", "TO"), ("subject", "SUBJECT")):
        value = str(args.get(key) or "").strip()
        if value:
            terms += [imap_key, imap_string(value)]
    if args.get("since"):
        terms += ["SINCE", parse_day(args["since"], "since")]
    if args.get("before"):
        terms += ["BEFORE", parse_day(args["before"], "before")]
    # Nothing to look for: the newest mail, which needs no search index and answers at once.
    return " ".join(terms) or "ALL"


def chosen_folders(archive, account):
    folders = archive.folders()
    if not account:
        return folders
    wanted = [f for f in folders if f[1].lower() == str(account).lower()]
    if not wanted:
        names = ", ".join(sorted({a for _, a in folders})) or "none yet"
        raise ToolError(f"There's no account '{account}' in this archive. Accounts: {names}.")
    return wanted


def indexing_progress(archive):
    """What Dovecot last said about a slow search ("Searched 37% of the mailbox, ETA 4:10"), if anything."""
    said = [x.decode(errors="replace") if isinstance(x, bytes) else str(x)
            for x in archive.imap.untagged_responses.get("OK", [])]
    found = [m for m in (re.search(r"Searched (\d+%)[^,]*(?:, ETA ([\d:]+))?", s) for s in said) if m]
    if not found:
        return ""
    percent, eta = found[-1].groups()
    return f" ({percent} done" + (f", about {eta} to go" if eta else "") + ")"


def search_mail(person, args):
    limit = max(1, min(int(args.get("limit") or 10), 50))
    terms = criteria(args)
    with Archive(person) as archive:
        # Dovecot builds missing parts of its search index during the search, sending progress all along, so
        # the connection never goes quiet: cut it off after SEARCH_DEADLINE seconds and say so instead.
        watchdog = threading.Timer(SEARCH_DEADLINE, archive.interrupt)
        watchdog.start()
        try:
            hits, total = matches(archive, args, terms, limit)
        except (imaplib.IMAP4.abort, OSError):
            if not archive.interrupted:
                raise ToolError("The mail archive stopped answering. Try again in a minute.")
            if terms == "ALL":
                raise ToolError("The archive is busy and didn't answer in time. Try again in a minute.")
            raise ToolError("The archive is still building its search index for this mail"
                            f"{indexing_progress(archive)}. That happens once after a big import or a first "
                            "sync; the server carries on with it, so try again in a few minutes.")
        finally:
            watchdog.cancel()
    hits.sort(key=lambda h: h["arrived"], reverse=True)
    hits = hits[:limit]
    if not hits:
        return "No messages match.", 0
    count = f"{total} message matches" if total == 1 else f"{total:,} messages match"
    lines = [f"{count}; the newest {len(hits)}:" if total > len(hits) else f"{count}:"]
    for n, h in enumerate(hits, 1):
        msg = h["msg"]
        when = h["when"].strftime("%Y-%m-%d") if h["when"].year > 1970 else "no date"
        lines.append("")
        lines.append(f"{n}. {header_text(msg['Subject']) or '(no subject)'}")
        lines.append(f"   {when} · from {header_text(msg['From'])} · to {header_text(msg['To'])}")
        lines.append(f"   account {h['account']}"
                     + (f" (folder {h['folder']})" if h["folder"] != h["account"] else "")
                     + f" · id {h['uid']}:{h['folder']}")
        link = web_link(h["folder"], h["uid"])
        if link:
            lines.append(f"   open: {link}")
        if h["preview"]:
            lines.append(f"   {h['preview'][:240]}")
    return "\n".join(lines), len(hits)


def matches(archive, args, terms, limit):
    """The newest `limit` matches in each chosen folder, and how many match in all."""
    hits, total = [], 0
    for folder, account in chosen_folders(archive, args.get("account")):
        archive.examine(folder)
        # Newest by arrival (Gmail's received time, kept by the sync): Dovecot has it in its index, where
        # sorting by each message's Date header opens every message the first time.
        data = archive.uid_command("SORT", "(REVERSE ARRIVAL)", "UTF-8", terms)
        uids = data[0].split() if data and data[0] else []
        total += len(uids)
        if not uids:
            continue
        fetched = archive.uid_command(
            "FETCH", b",".join(uids[:limit]),
            "(INTERNALDATE BODY.PEEK[HEADER.FIELDS (DATE FROM TO SUBJECT)] PREVIEW)")
        for item in fetched:
            if not isinstance(item, tuple):
                continue
            head = item[0]
            uid = re.search(rb"UID (\d+)", head)
            arrived = re.search(rb'INTERNALDATE "([^"]+)"', head)
            if not uid:
                continue
            msg = email.message_from_bytes(item[1], policy=email.policy.default)
            preview = re.search(rb'PREVIEW "((?:[^"\\]|\\.)*)"', head)
            hits.append({
                "uid": int(uid.group(1)), "folder": folder, "account": account, "msg": msg,
                "when": message_date(msg) or datetime.fromtimestamp(0, timezone.utc),
                "arrived": arrival_time(arrived.group(1).decode()) if arrived else 0.0,
                "preview": re.sub(rb"\\(.)", rb"\1", preview.group(1)).decode("utf-8", "replace")
                if preview else "",
            })
    return hits, total


def fetch_message(person, args):
    """(folder, uid, message) for the id search_mail showed."""
    uid, _, folder = str(args.get("id") or "").partition(":")
    if not uid.isdigit() or not folder:
        raise ToolError("'id' is the id search_mail showed, like 1234:Gmail.")
    with Archive(person) as archive:
        if folder not in {f for f, _ in archive.folders()}:
            raise ToolError(f"There's no folder '{folder}' in this archive.")
        archive.examine(folder)
        data = archive.uid_command("FETCH", uid, "(BODY.PEEK[])")
    raw = next((item[1] for item in data if isinstance(item, tuple)), None)
    if raw is None:
        raise ToolError(f"There's no message {uid} in {folder}.")
    return folder, uid, email.message_from_bytes(raw, policy=email.policy.default)


def cut(text, max_chars):
    if len(text) <= max_chars:
        return text
    return text[:max_chars] + f"\n\n[… {len(text) - max_chars} more characters; ask with a larger max_chars]"


def read_message(person, args):
    max_chars = max(500, min(int(args.get("max_chars") or 12000), 50000))
    folder, uid, msg = fetch_message(person, args)
    text, attachments = body_text(msg)
    out = [f"Subject: {header_text(msg['Subject']) or '(no subject)'}",
           f"From: {header_text(msg['From'])}",
           f"To: {header_text(msg['To'])}"]
    if msg["Cc"]:
        out.append(f"Cc: {header_text(msg['Cc'])}")
    out.append(f"Date: {header_text(msg['Date'])}")
    link = web_link(folder, uid)
    if link:
        out.append(f"Open: {link}")
    if attachments:
        out.append("Attachments (read one with read_attachment and its number): " + "; ".join(attachments))
    out.append("")
    out.append(cut(text, max_chars) or "(no text)")
    return "\n".join(out), 1


def read_attachment(person, args):
    max_chars = max(500, min(int(args.get("max_chars") or 20000), 80000))
    number = args.get("number")
    if not isinstance(number, int) and not str(number or "").isdigit():
        raise ToolError("'number' is the attachment's number read_message showed, like 0.")
    folder, uid, msg = fetch_message(person, args)
    parts = {n: part for n, part, _ in attachment_parts(msg)}
    part = parts.get(int(number))
    if part is None:
        raise ToolError(f"That message has no attachment {number}; read_message lists them.")
    content = part_bytes(part)
    out = [f"Attachment: {attachment_name(part, int(number))} ({part.get_content_type()}, "
           f"{max(1, len(content) // 1024)} KB)"]
    link = attachment_link(folder, uid, int(number))
    if link:
        out.append(f"Open: {link}")
    text, note = attachment_text(part)
    if note:
        out.append(note)
    out.append("")
    out.append(cut(text, max_chars) if text else "(no text)")
    return "\n".join(out), 1 if text else 0


def list_accounts(person, _args):
    totals = {}
    with Archive(person) as archive:
        for folder, account in archive.folders():
            if account != "Drafts":     # the webmail's drafts, not an account
                totals[account] = totals.get(account, 0) + archive.count(folder)
    if not totals:
        return "This archive has no accounts yet.", 0
    known = {f: (a, ok) for f, a, ok in own_accounts(person)}
    lines = [f"{person}'s mail archive:"]
    for account, n in sorted(totals.items()):
        address, can_send = known.get(account, ("", False))
        lines.append(f"- {account}{f' ({address})' if address else ''}: {n:,} message{'s' if n != 1 else ''}"
                     + ("; can send from here" if can_send else ""))
    return "\n".join(lines), len(totals)


# ------------------------------------------------------------------------------------------- writing

DRAFTS = {}
DRAFTS_LOCK = threading.Lock()


def addresses(value, name):
    """A list of addresses from a string ("a@x, B <b@y>") or a list; refuses anything that isn't one."""
    items = value if isinstance(value, list) else [value] if value else []
    found = []
    for item in items:
        for _, address in getaddresses([str(item)]):
            if not re.fullmatch(r"[^@\s<>,;]+@[^@\s<>,;]+\.[^@\s<>,;]+", address):
                raise ToolError(f"'{str(item).strip()}' in {name} isn't a list of email addresses.")
            found.append(address)
    return found


def compose_link(fields):
    if not WEB_URL:
        return ""
    return f"{WEB_URL}/write?{urlencode({k: v for k, v in fields.items() if v})}"


def prepare_mail(person, args):
    accounts = own_accounts(person)
    sendable = {a.lower(): (f, a) for f, a, ok in accounts if ok}
    if not sendable:
        raise ToolError(f"None of {person}'s accounts can send from here yet (RUNBOOK \"Writing mail\").")
    to = addresses(args.get("to"), "to")
    cc, bcc = addresses(args.get("cc"), "cc"), addresses(args.get("bcc"), "bcc")
    subject = header_text(args.get("subject"))
    body = str(args.get("body") or "").strip()
    sender = str(args.get("from") or "").strip().lower()
    headers = {}
    reply_id = str(args.get("reply_to_id") or "").strip()
    if reply_id:
        uid, _, folder = reply_id.partition(":")
        if not uid.isdigit() or not folder:
            raise ToolError("'reply_to_id' is the id search_mail showed, like 1234:Gmail.")
        with Archive(person) as archive:
            if folder not in {f for f, _ in archive.folders()}:
                raise ToolError(f"There's no folder '{folder}' in this archive.")
            archive.examine(folder)
            data = archive.uid_command("FETCH", uid, "(BODY.PEEK[HEADER])")
        raw = next((item[1] for item in data if isinstance(item, tuple)), None)
        if raw is None:
            raise ToolError(f"There's no message {uid} in {folder}.")
        original = email.message_from_bytes(raw, policy=email.policy.default)
        if not to:
            to = addresses(header_text(original["Reply-To"] or original["From"]), "the original's sender")
        old_subject = header_text(original["Subject"])
        subject = subject or (old_subject if old_subject.lower().startswith("re:") else f"Re: {old_subject}")
        if original["Message-ID"]:
            headers["In-Reply-To"] = header_text(original["Message-ID"])
            headers["References"] = " ".join(filter(None, [header_text(original["References"]),
                                                           header_text(original["Message-ID"])]))
        if not sender:      # reply from the account the message came to
            account = folder.split("/", 1)[0]
            sender = next((a.lower() for f, a, ok in accounts if ok and f == account), "")
    if not to:
        raise ToolError("Who is it to? Give 'to' (or 'reply_to_id' to answer a message).")
    if len(to) + len(cc) + len(bcc) > MAX_RECIPIENTS:
        raise ToolError(f"That's more than {MAX_RECIPIENTS} recipients; send it from Gmail instead.")
    if not body:
        raise ToolError("The email has no text: give 'body'.")
    sender = sender or next(iter(sendable))
    if sender not in sendable:
        raise ToolError(f"{person} can't send as {sender}. Their addresses: {', '.join(a for _, a in sendable.values())}.")
    msg = EmailMessage()
    msg["From"] = sendable[sender][1]
    msg["To"] = ", ".join(to)
    if cc:
        msg["Cc"] = ", ".join(cc)
    msg["Subject"] = subject or "(no subject)"
    msg["Date"] = formatdate(localtime=True)
    msg["Message-ID"] = make_msgid(domain=sendable[sender][1].split("@", 1)[1])
    for k, v in headers.items():
        msg[k] = v
    msg.set_content(body + "\n")
    draft = secrets.token_urlsafe(9)
    with DRAFTS_LOCK:
        now = time.monotonic()
        for key in [k for k, d in DRAFTS.items() if now - d["at"] > DRAFT_LIFETIME]:
            del DRAFTS[key]
        DRAFTS[draft] = {"person": person, "msg": msg, "rcpts": to + cc + bcc, "at": now}
    lines = ["Prepared, NOT sent yet. Show it to them exactly as below and send it with send_mail only after "
             "they clearly say yes.", "",
             f"From: {msg['From']}", f"To: {msg['To']}"]
    if cc:
        lines.append(f"Cc: {msg['Cc']}")
    if bcc:
        lines.append(f"Bcc: {', '.join(bcc)}")
    lines += [f"Subject: {msg['Subject']}", "", body, "", f"draft_id: {draft} (good for an hour)"]
    link = compose_link({"to": ", ".join(to), "cc": ", ".join(cc), "bcc": ", ".join(bcc),
                         "subject": msg["Subject"], "body": body})
    if link and not headers:
        lines.append(f"To change it by hand instead, open it in the webmail: {link}")
    return "\n".join(lines), 1


def send_mail(person, args):
    draft_id = str(args.get("draft_id") or "").strip()
    with DRAFTS_LOCK:
        draft = DRAFTS.get(draft_id)
        if not draft or draft["person"] != person or time.monotonic() - draft["at"] > DRAFT_LIFETIME:
            raise ToolError("There's no prepared email with that draft_id (they last an hour): prepare it again.")
        del DRAFTS[draft_id]      # one send per draft, even if the call is repeated
    msg = draft["msg"]
    try:
        with smtplib.SMTP(SMTP_HOST, int(SMTP_PORT or 587), timeout=60) as smtp:
            smtp.login(f"{person}*send", config_secret("send-secret"))
            smtp.send_message(msg, to_addrs=draft["rcpts"])
    except smtplib.SMTPAuthenticationError:
        raise ToolError(f"The mail server refused Chat's sign-in: run 'sudo obento setup chat --mail {person}' again.")
    except smtplib.SMTPRecipientsRefused as e:
        raise ToolError("Not sent: the mail server refused " + ", ".join(e.recipients) + ".")
    except smtplib.SMTPSenderRefused:
        raise ToolError(f"Not sent: {person} can't send as {msg['From']} from here.")
    except (smtplib.SMTPException, OSError) as e:
        raise ToolError(f"Not sent: the mail server isn't answering ({e.__class__.__name__}). Prepare it again later.")
    return (f"Sent from {msg['From']} to {', '.join(draft['rcpts'])}. It's on its way through the account's own "
            "provider; the copy in its Sent folder reaches the archive within a few minutes."), 1


WRITING = {"prepare_mail", "send_mail"}

TOOLS = {
    "search_mail": (search_mail, {
        "description": "Search the person's email archive (every account they keep there, including mail since "
                       "deleted in Gmail), newest first. With no query or other fields it lists their latest "
                       "mail: use that for 'my last email' or 'what came in today' (with since). 'query' matches "
                       "whole words in the text and headers, so give real words (a name, a topic), never filler "
                       "like 'the'. Each result has an id for read_message and a link to open it in the webmail.",
        "inputSchema": {"type": "object", "properties": {
            "query": {"type": "string", "description": "Words to find anywhere in the message"},
            "from": {"type": "string", "description": "Sender's name or address (or part of it)"},
            "to": {"type": "string", "description": "Recipient's name or address (or part of it)"},
            "subject": {"type": "string", "description": "Words in the subject"},
            "since": {"type": "string", "description": "On or after this date, YYYY-MM-DD"},
            "before": {"type": "string", "description": "Before this date, YYYY-MM-DD"},
            "account": {"type": "string", "description": "Only this account (a name from list_accounts)"},
            "limit": {"type": "integer", "description": "How many to return (default 10, at most 50)"},
        }},
        "annotations": {"readOnlyHint": True},
    }),
    "read_message": (read_message, {
        "description": "Read one message from the archive: its headers, text and its attachments, numbered for "
                       "read_attachment.",
        "inputSchema": {"type": "object", "required": ["id"], "properties": {
            "id": {"type": "string", "description": "The id search_mail showed, like 1234:Gmail"},
            "max_chars": {"type": "integer", "description": "Longest text to return (default 12000)"},
        }},
        "annotations": {"readOnlyHint": True},
    }),
    "read_attachment": (read_attachment, {
        "description": "Read the text of one attachment of a message: documents and PDFs, and scanned pages or "
                       "photos, whose text is read by a vision model (that takes a few minutes the first time; if "
                       "it says it's still reading, ask again shortly). Always returns a link that opens the file "
                       "in the mail app; give the person that link to see it. Use this, never display_file, for "
                       "email attachments.",
        "inputSchema": {"type": "object", "required": ["id", "number"], "properties": {
            "id": {"type": "string", "description": "The message's id, like 1234:Gmail"},
            "number": {"type": "integer", "description": "The attachment's number read_message showed, like 0"},
            "max_chars": {"type": "integer", "description": "Longest text to return (default 20000)"},
        }},
        "annotations": {"readOnlyHint": True},
    }),
    "prepare_mail": (prepare_mail, {
        "description": "Write an email from one of the person's own accounts, or a reply to a message from the "
                       "archive. Nothing is sent: it returns the finished email and a draft_id. Always show the "
                       "person the whole email and wait for them to clearly say yes before calling send_mail; if "
                       "they want changes, prepare it again.",
        "inputSchema": {"type": "object", "properties": {
            "to": {"type": "string", "description": "Recipients' addresses, comma-separated (optional for a reply)"},
            "cc": {"type": "string", "description": "Copy to, comma-separated"},
            "bcc": {"type": "string", "description": "Blind copy to, comma-separated"},
            "subject": {"type": "string", "description": "Subject (a reply gets Re: and the original's)"},
            "body": {"type": "string", "description": "The text of the email, plain text"},
            "from": {"type": "string", "description": "Which of their addresses to send from (default: the "
                                                     "account the replied-to message came to, else their first)"},
            "reply_to_id": {"type": "string", "description": "To answer a message: the id search_mail showed"},
        }, "required": ["body"]},
    }),
    "send_mail": (send_mail, {
        "description": "Send an email prepared with prepare_mail, only after the person has seen it and clearly "
                       "said yes to sending it. Each draft_id sends once.",
        "inputSchema": {"type": "object", "required": ["draft_id"], "properties": {
            "draft_id": {"type": "string", "description": "The draft_id prepare_mail returned"},
        }},
        "annotations": {"destructiveHint": True},
    }),
    "list_accounts": (list_accounts, {
        "description": "List the email accounts in the person's archive: address, how many messages each holds "
                       "and whether mail can be sent from it.",
        "inputSchema": {"type": "object", "properties": {}},
        "annotations": {"readOnlyHint": True},
    }),
}


# ------------------------------------------------------------------------------------------- MCP over HTTP

def answer(caller, request):
    person = caller.person
    method, params = request.get("method"), request.get("params") or {}
    if method == "initialize":
        asked = params.get("protocolVersion")
        return {"protocolVersion": asked if asked in PROTOCOLS else PROTOCOLS[0],
                "capabilities": {"tools": {"listChanged": False}},
                "serverInfo": {"name": "obento-mail", "version": "1"},
                "instructions": f"Searches and reads {person}'s email archive (attachments with read_attachment)"
                + (" and writes email from their own accounts: always show the prepared email and send it only "
                   "after they clearly say yes." if caller.can_send else ". Read-only.")}
    if method == "ping":
        return {}
    if method == "tools/list":
        return {"tools": [{"name": name, **spec} for name, (_, spec) in TOOLS.items()
                          if caller.can_send or name not in WRITING]}
    if method == "tools/call":
        name = params.get("name")
        if name not in TOOLS or (name in WRITING and not caller.can_send):
            raise LookupError(f"unknown tool {name}")
        started = time.monotonic()
        try:
            text, count = TOOLS[name][0](person, params.get("arguments") or {})
            log(person=person, tool=name, results=count, ms=int((time.monotonic() - started) * 1000))
            return {"content": [{"type": "text", "text": text}], "isError": False}
        except ToolError as e:
            log(person=person, tool=name, error=json.dumps(str(e)[:80]))
            return {"content": [{"type": "text", "text": str(e)}], "isError": True}
    raise LookupError(f"unknown method {method}")


class Handler(BaseHTTPRequestHandler):
    server_version = "obento-mail-search"
    protocol_version = "HTTP/1.1"

    def log_message(self, *_):
        pass

    def reply(self, status, body=None, headers=()):
        data = json.dumps(body).encode() if body is not None else b""
        self.send_response(status)
        for k, v in headers:
            self.send_header(k, v)
        if body is not None:
            self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        if self.path == "/health":
            return self.reply(200, {"ok": True})
        # No server-initiated messages: no event stream to open.
        self.reply(405, None, [("Allow", "POST")])

    def do_DELETE(self):
        self.reply(405, None, [("Allow", "POST")])

    def do_POST(self):
        if self.path.split("?")[0] != "/mcp":
            return self.reply(404, {"error": "not found"})
        auth = self.headers.get("Authorization", "")
        caller = person_for(auth[7:].strip() if auth[:7].lower() == "bearer " else "")
        if not caller:
            return self.reply(401, {"error": "a token from 'sudo obento setup chat --mail <person>' is needed"},
                              [("WWW-Authenticate", 'Bearer realm="obento-mail"')])
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0 or length > MAX_BODY:
            return self.reply(413 if length > MAX_BODY else 400, {"error": "bad request size"})
        try:
            message = json.loads(self.rfile.read(length))
        except ValueError:
            return self.reply(400, {"jsonrpc": "2.0", "id": None, "error": {"code": -32700, "message": "parse error"}})
        batch = message if isinstance(message, list) else [message]
        replies = []
        for request in batch:
            if not isinstance(request, dict) or "id" not in request:
                continue                        # notifications and responses need no answer
            try:
                replies.append({"jsonrpc": "2.0", "id": request["id"], "result": answer(caller, request)})
            except LookupError as e:
                replies.append({"jsonrpc": "2.0", "id": request["id"], "error": {"code": -32601, "message": str(e)}})
            except Exception as e:              # a bug here shouldn't take the chat down with it
                log(person=caller.person, error=e.__class__.__name__)
                replies.append({"jsonrpc": "2.0", "id": request["id"],
                                "error": {"code": -32603, "message": "the mail search failed"}})
        if not replies:
            return self.reply(202)
        self.reply(200, replies if isinstance(message, list) else replies[0])


def main():
    server = ThreadingHTTPServer(("0.0.0.0", LISTEN_PORT), Handler)
    server.daemon_threads = True
    forget_old()
    log(listening=LISTEN_PORT, imap=f"{IMAP_HOST}:{IMAP_PORT}", ocr=OCR_URL.split("://")[-1] or "off",
        pdf="on" if shutil.which("pdftotext") else "off")
    server.serve_forever()


if __name__ == "__main__":
    main()
