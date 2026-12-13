#!/usr/bin/env python3
"""Mail search for Chat (module mail; RUNBOOK "Mail archive", "Chat").

A small MCP server (Streamable HTTP, JSON responses) that lets Chat (Open WebUI) search and read one person's
mail archive. Each token belongs to one person ('sudo obento setup chat --mail <person>'), and every call signs
in to Dovecot as that person through the search login (<person>*search), which may only look up and read
(dovecot.conf): it can't add, flag, move or delete anything, and it can't see anyone else's archive.

Searches use the archive's own full-text index (Dovecot's flatcurve); nothing is copied or indexed here. The
log says who searched, which tool and how many results, never what was searched for.

Python's standard library only. Settings (from compose.yml):
  MAIL_SEARCH_CONFIG  folder with 'secret' (the search login's password) and 'tokens' ("<person> <sha256>")
  MAIL_SEARCH_IMAP    Dovecot's IMAP address inside Docker's network, host:port
  MAIL_WEB_URL        the webmail's address, for links to each message (written by install.sh)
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
import sys
import time
from datetime import date, datetime, timezone
from email.utils import parsedate_to_datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import quote

CONFIG = os.environ.get("MAIL_SEARCH_CONFIG", "/config")
IMAP_HOST, _, IMAP_PORT = os.environ.get("MAIL_SEARCH_IMAP", "dovecot:31143").partition(":")
WEB_URL = os.environ.get("MAIL_WEB_URL", "").rstrip("/")
LISTEN_PORT = int(os.environ.get("MAIL_SEARCH_PORT", "8080"))
MAX_BODY = 1 << 20
PROTOCOLS = ("2025-06-18", "2025-03-26", "2024-11-05")
MONTHS = ("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")


def log(**fields):
    print("mail-search " + " ".join(f"{k}={v}" for k, v in fields.items()), file=sys.stderr, flush=True)


class ToolError(Exception):
    """A problem to report back to the chat as the tool's answer, in plain words."""


# ------------------------------------------------------------------------------------------- who is asking

def person_for(token):
    """The person a bearer token belongs to, or None. Read on every request, so new tokens apply at once."""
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
        if len(parts) == 2 and hmac.compare_digest(parts[1], digest):
            found = parts[0]
    return found


def search_password():
    try:
        with open(os.path.join(CONFIG, "secret"), encoding="utf-8") as f:
            return f.read().strip()
    except OSError:
        raise ToolError("The mail search isn't set up yet: run 'sudo obento setup chat --mail <person>' on the server.")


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
            if raw.upper() == "INBOX":
                continue                        # each account is its own folder; INBOX stays empty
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
    if not terms:
        raise ToolError("Say what to look for: words, a sender, a recipient, a subject or dates.")
    return " ".join(terms)


def chosen_folders(archive, account):
    folders = archive.folders()
    if not account:
        return folders
    wanted = [f for f in folders if f[1].lower() == str(account).lower()]
    if not wanted:
        names = ", ".join(sorted({a for _, a in folders})) or "none yet"
        raise ToolError(f"There's no account '{account}' in this archive. Accounts: {names}.")
    return wanted


def search_mail(person, args):
    limit = max(1, min(int(args.get("limit") or 10), 50))
    terms = criteria(args)
    hits, total = [], 0
    with Archive(person) as archive:
        for folder, account in chosen_folders(archive, args.get("account")):
            archive.examine(folder)
            data = archive.uid_command("SORT", "(REVERSE DATE)", "UTF-8", terms)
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
                if not uid:
                    continue
                msg = email.message_from_bytes(item[1], policy=email.policy.default)
                preview = re.search(rb'PREVIEW "((?:[^"\\]|\\.)*)"', head)
                hits.append({
                    "uid": int(uid.group(1)), "folder": folder, "account": account, "msg": msg,
                    "when": message_date(msg) or datetime.fromtimestamp(0, timezone.utc),
                    "preview": re.sub(rb"\\(.)", rb"\1", preview.group(1)).decode("utf-8", "replace")
                    if preview else "",
                })
    hits.sort(key=lambda h: h["when"], reverse=True)
    hits = hits[:limit]
    if not hits:
        return "No messages match.", 0
    matches = f"{total} message matches" if total == 1 else f"{total:,} messages match"
    lines = [f"{matches}; the newest {len(hits)}:" if total > len(hits) else f"{matches}:"]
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
            totals[account] = totals.get(account, 0) + archive.count(folder)
    if not totals:
        return "This archive has no accounts yet.", 0
    lines = [f"{person}'s mail archive:"]
    lines += [f"- {a}: {n:,} message{'s' if n != 1 else ''}" for a, n in sorted(totals.items())]
    return "\n".join(lines), len(totals)


TOOLS = {
    "search_mail": (search_mail, {
        "description": "Search the person's email archive (every account they keep there, including mail since "
                       "deleted in Gmail). Matches whole words in the text and headers; combine fields to narrow "
                       "it down. Returns the newest matches first, each with an id for read_message and a link "
                       "to open the message in the webmail.",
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
    "list_accounts": (list_accounts, {
        "description": "List the email accounts in the person's archive, with how many messages each holds.",
        "inputSchema": {"type": "object", "properties": {}},
        "annotations": {"readOnlyHint": True},
    }),
}


# ------------------------------------------------------------------------------------------- MCP over HTTP

def answer(person, request):
    method, params = request.get("method"), request.get("params") or {}
    if method == "initialize":
        asked = params.get("protocolVersion")
        return {"protocolVersion": asked if asked in PROTOCOLS else PROTOCOLS[0],
                "capabilities": {"tools": {"listChanged": False}},
                "serverInfo": {"name": "obento-mail", "version": "1"},
                "instructions": f"Searches and reads {person}'s email archive. Read-only."}
    if method == "ping":
        return {}
    if method == "tools/list":
        return {"tools": [{"name": name, **spec} for name, (_, spec) in TOOLS.items()]}
    if method == "tools/call":
        name = params.get("name")
        if name not in TOOLS:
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
        person = person_for(auth[7:].strip() if auth[:7].lower() == "bearer " else "")
        if not person:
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
                replies.append({"jsonrpc": "2.0", "id": request["id"], "result": answer(person, request)})
            except LookupError as e:
                replies.append({"jsonrpc": "2.0", "id": request["id"], "error": {"code": -32601, "message": str(e)}})
            except Exception as e:              # a bug here shouldn't take the chat down with it
                log(person=person, error=e.__class__.__name__)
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
