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
  MAIL_WEB_URL        the webmail's address, for links to each message (written by install.sh)
  MAIL_SEND_SMTP      mail-send's submission address inside Docker's network, host:port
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
import smtplib
import socket
import sys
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


def mutf7(name):
    """A folder name in IMAP's modified UTF-7, as the webmail (Roundcube) names folders in its links."""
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
    return f"{WEB_URL}/?_task=mail&_mbox={quote(mutf7(folder), safe='')}&_uid={uid}&_action=show"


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


def body_text(msg):
    """The message's readable text (plain text preferred, HTML turned into text) and its attachments."""
    plain, rich, attachments = [], [], []
    for part in msg.walk():
        if part.is_multipart():
            continue
        kind = part.get_content_type()
        filename = part.get_filename()
        if filename or part.get_content_disposition() == "attachment":
            size = len(part.get_payload(decode=True) or b"")
            attachments.append(f"{header_text(filename) or '(no name)'} ({kind}, {max(1, size // 1024)} KB)")
            continue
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
    return text.strip(), attachments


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


def read_message(person, args):
    uid, _, folder = str(args.get("id") or "").partition(":")
    if not uid.isdigit() or not folder:
        raise ToolError("'id' is the id search_mail showed, like 1234:Gmail.")
    max_chars = max(500, min(int(args.get("max_chars") or 12000), 50000))
    with Archive(person) as archive:
        if folder not in {f for f, _ in archive.folders()}:
            raise ToolError(f"There's no folder '{folder}' in this archive.")
        archive.examine(folder)
        data = archive.uid_command("FETCH", uid, "(BODY.PEEK[])")
    raw = next((item[1] for item in data if isinstance(item, tuple)), None)
    if raw is None:
        raise ToolError(f"There's no message {uid} in {folder}.")
    msg = email.message_from_bytes(raw, policy=email.policy.default)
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
        out.append("Attachments: " + "; ".join(attachments))
    out.append("")
    if len(text) > max_chars:
        text = text[:max_chars] + f"\n\n[… {len(text) - max_chars} more characters; ask with a larger max_chars]"
    out.append(text or "(no text)")
    return "\n".join(out), 1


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
    query = {"_task": "mail", "_action": "compose"}
    query.update({f"_{k}": v for k, v in fields.items() if v})
    return f"{WEB_URL}/?{urlencode(query)}"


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
        "description": "Read one message from the archive: its headers, text and the names of its attachments.",
        "inputSchema": {"type": "object", "required": ["id"], "properties": {
            "id": {"type": "string", "description": "The id search_mail showed, like 1234:Gmail"},
            "max_chars": {"type": "integer", "description": "Longest text to return (default 12000)"},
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
                "instructions": f"Searches and reads {person}'s email archive"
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
    log(listening=LISTEN_PORT, imap=f"{IMAP_HOST}:{IMAP_PORT}")
    server.serve_forever()


if __name__ == "__main__":
    main()
