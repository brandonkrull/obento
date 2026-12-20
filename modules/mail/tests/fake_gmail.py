"""A stand-in for Gmail's IMAP, for testing mail-live and the mail app without a real account.

It speaks the parts of IMAP that mail-live uses, with Gmail's extensions: conversations (X-GM-THRID), message ids
(X-GM-MSGID), labels (X-GM-LABELS), Gmail search (X-GM-RAW, matched as plain words), All Mail, Trash and Spam
folders, and MOVE. No TLS: mail-live talks to it with MAIL_LIVE_PLAIN=1.

  python3 -I modules/mail/tests/fake_gmail.py --port 31993 --address alex@example.com --password app-password

Tests start it in-process (FakeGmail) and look at .messages to see what changed.
"""
import argparse
import re
import select
import signal
import socket
import socketserver
import threading
import time
from email import message_from_bytes, policy
from email.utils import format_datetime, parsedate_to_datetime

ALL, TRASH, SPAM, SENT = "[Gmail]/All Mail", "[Gmail]/Trash", "[Gmail]/Spam", "[Gmail]/Sent Mail"


class Message:
    def __init__(self, uid, raw, thread, labels=(), flags=(), arrived=None):
        self.uid, self.raw, self.thread = uid, raw, thread
        self.msgid = 1_700_000_000_000_000 + uid
        self.labels, self.flags = set(labels), set(flags)
        self.place = "all"                   # all, trash or spam
        head = message_from_bytes(raw, policy=policy.compat32)
        try:
            self.arrived = arrived or parsedate_to_datetime(head["Date"]).timestamp()
        except (TypeError, ValueError):
            self.arrived = time.time()

    def in_folder(self, folder):
        if folder == TRASH:
            return self.place == "trash"
        if folder == SPAM:
            return self.place == "spam"
        if self.place != "all":
            return False
        if folder == ALL:
            return True
        if folder == "INBOX":
            return "\\Inbox" in self.labels
        if folder == SENT:
            return "\\Sent" in self.labels
        return folder in self.labels

    def header(self):
        return self.raw.split(b"\r\n\r\n", 1)[0] + b"\r\n\r\n"

    def text(self):
        parts = self.raw.split(b"\r\n\r\n", 1)
        return parts[1] if len(parts) > 1 else b""


def tokens(line):
    """An IMAP command's arguments: atoms, "strings" and (lists)."""
    out, stack = [], []
    current = out
    for m in re.finditer(r'"((?:[^"\\]|\\.)*)"|\(|\)|[^\s()"]+(?:\[[^\]]*\](?:<[\d.]+>)?)?', line):
        token = m.group(0)
        if token == "(":
            stack.append(current)
            current.append([])
            current = current[-1]
        elif token == ")":
            current = stack.pop()
        elif m.group(1) is not None:
            current.append(re.sub(r"\\(.)", r"\1", m.group(1)))
        else:
            current.append(token)
    return out


def quote(value):
    return '"' + value.replace("\\", "\\\\").replace('"', '\\"') + '"'


class FakeGmail:
    def __init__(self, address, password, port=0, user_labels=("Family", "Receipts")):
        self.address, self.password = address, password
        self.user_labels = list(user_labels)
        self.messages = []
        self.lock = threading.Lock()
        self.logins = 0
        self.commands = []                     # every command line received, for tests that count them
        self.sessions = []
        self.version = 0                       # moves with each new message, for sessions waiting in IDLE
        self.muted = set()                     # sessions that hear commands but never answer (a dropped line)
        self.delay = 0.0                       # seconds before each answer, for trying the app at Gmail's pace
        self.hang_up_in_idle = False           # sessions in IDLE announce new mail, then close the connection
        fake = self

        class Handler(socketserver.StreamRequestHandler):
            def handle(self):
                Session(fake, self.rfile, self.wfile, self.connection).run()

        socketserver.ThreadingTCPServer.allow_reuse_address = True    # restarting it right away works
        self.server = socketserver.ThreadingTCPServer(("127.0.0.1", port), Handler)
        self.server.daemon_threads = True
        self.port = self.server.server_address[1]

    def add(self, raw, thread=None, labels=("\\Inbox",), flags=(), arrived=None):
        with self.lock:
            uid = len(self.messages) + 1
            message = Message(uid, raw, thread or 9_000_000_000 + uid, labels, flags, arrived)
            self.messages.append(message)
            self.version += 1
            return message

    def start(self):
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        return self

    def drop_lines(self):
        """The open connections go quiet, as when a router forgets them: commands get no answer."""
        with self.lock:
            self.muted.update(id(s) for s in self.sessions)

    def stop(self):
        self.server.shutdown()
        self.server.server_close()


class Session:
    def __init__(self, fake, rfile, wfile, connection):
        self.fake, self.rfile, self.wfile, self.connection = fake, rfile, wfile, connection
        self.selected, self.readonly, self.authed = None, True, False
        with fake.lock:
            fake.sessions.append(self)

    def send(self, data):
        self.wfile.write(data if isinstance(data, bytes) else data.encode())

    def run(self):
        self.send("* OK Gimap ready for requests\r\n")
        while True:
            line = self.rfile.readline()
            if not line:
                return
            text = line.decode("utf-8", "replace").rstrip("\r\n")
            # A literal argument ({n}): ask for it, then read it and put it in the line as a string.
            literal = re.search(r"\{(\d+)\+?\}$", text)
            body = None
            if literal:
                self.send("+ go ahead\r\n")
                body = self.rfile.read(int(literal.group(1)))
                rest = self.rfile.readline().decode().rstrip("\r\n")
                text = text[: literal.start()] + "\x00LITERAL\x00" + rest
            if id(self) in self.fake.muted:
                continue
            self.fake.commands.append(text)
            if self.fake.delay:
                time.sleep(self.fake.delay)
            tag, _, rest = text.partition(" ")
            command, _, args = rest.partition(" ")
            try:
                if self.dispatch(tag, command.upper(), args, body) is False:
                    return
            except Exception as e:             # a bad command shouldn't stop the fake
                self.send(f"{tag} BAD {e.__class__.__name__}: {e}\r\n")

    def dispatch(self, tag, command, args, body):
        fake = self.fake
        if command == "CAPABILITY":
            self.send("* CAPABILITY IMAP4rev1 UNSELECT IDLE NAMESPACE QUOTA ID XLIST CHILDREN X-GM-EXT-1 UIDPLUS "
                      "COMPRESS=DEFLATE ENABLE MOVE CONDSTORE ESEARCH UTF8=ACCEPT LIST-EXTENDED LIST-STATUS "
                      "LITERAL- SPECIAL-USE APPENDLIMIT=35651584\r\n")
            return self.send(f"{tag} OK Thats all she wrote!\r\n")
        if command == "LOGIN":
            user, password = tokens(args)[:2]
            if user != fake.address or password != fake.password:
                return self.send(f"{tag} NO [AUTHENTICATIONFAILED] Invalid credentials (Failure)\r\n")
            self.authed = True
            fake.logins += 1
            return self.send(f"{tag} OK {user} authenticated (Success)\r\n")
        if command == "LOGOUT":
            self.send("* BYE LOGOUT Requested\r\n")
            self.send(f"{tag} OK 73 good day (Success)\r\n")
            return False
        if command == "NOOP":
            return self.send(f"{tag} OK Success\r\n")
        if not self.authed:
            return self.send(f"{tag} BAD not signed in\r\n")
        if command == "LIST":
            rows = [("\\HasNoChildren", "INBOX"), ("\\HasChildren \\Noselect", "[Gmail]"),
                    ("\\All \\HasNoChildren", ALL), ("\\HasNoChildren \\Trash", TRASH),
                    ("\\HasNoChildren \\Junk", SPAM), ("\\HasNoChildren \\Sent", SENT)]
            rows += [("\\HasNoChildren", label) for label in fake.user_labels]
            for flags, name in rows:
                self.send(f'* LIST ({flags}) "/" {quote(name)}\r\n')
            return self.send(f"{tag} OK Success\r\n")
        if command in ("SELECT", "EXAMINE"):
            folder = tokens(args)[0]
            known = {"INBOX", ALL, TRASH, SPAM, SENT, *fake.user_labels}
            if folder not in known:
                return self.send(f"{tag} NO [NONEXISTENT] Unknown Mailbox: {folder} (Failure)\r\n")
            self.selected, self.readonly = folder, command == "EXAMINE"
            with fake.lock:
                count = sum(1 for m in fake.messages if m.in_folder(folder))
            self.send(f"* FLAGS (\\Answered \\Flagged \\Draft \\Deleted \\Seen)\r\n* {count} EXISTS\r\n"
                      f"* 0 RECENT\r\n* OK [UIDVALIDITY 11] UIDs valid.\r\n")
            return self.send(f"{tag} OK [{'READ-ONLY' if self.readonly else 'READ-WRITE'}] {folder} selected.\r\n")
        if command == "IDLE":
            # Until DONE: "* n EXISTS" whenever a message is added, as Gmail does for the selected folder.
            self.send("+ idling\r\n")
            seen = fake.version
            while not select.select([self.connection], [], [], 0.05)[0]:
                if fake.version != seen:
                    seen = fake.version
                    with fake.lock:
                        count = sum(1 for m in fake.messages if m.in_folder(self.selected))
                    self.send(f"* {count} EXISTS\r\n")
                    if fake.hang_up_in_idle:
                        self.wfile.flush()
                        self.connection.shutdown(socket.SHUT_RDWR)
                        return False
            if not self.rfile.readline():
                return False
            return self.send(f"{tag} OK IDLE terminated (Success)\r\n")
        if command in ("CLOSE", "UNSELECT"):
            self.selected = None
            return self.send(f"{tag} OK Returned to authenticated state.\r\n")
        if command == "UID":
            sub, _, rest = args.partition(" ")
            return self.uid(tag, sub.upper(), rest)
        return self.send(f"{tag} BAD Unknown command {command}\r\n")

    def visible(self):
        with self.fake.lock:
            return [m for m in self.fake.messages if m.in_folder(self.selected)]

    def pick(self, numbers):
        wanted = set()
        for part in numbers.split(","):
            low, _, high = part.partition(":")
            top = max((m.uid for m in self.fake.messages), default=0)
            low_n = top if low == "*" else int(low)
            high_n = (top if high == "*" else int(high)) if high else low_n
            wanted.update(range(min(low_n, high_n), max(low_n, high_n) + 1))
        return [m for m in self.visible() if m.uid in wanted]

    def uid(self, tag, sub, rest):
        if self.selected is None:
            return self.send(f"{tag} BAD No mailbox selected\r\n")
        if sub == "SEARCH":
            found = self.visible()
            args = tokens(rest)
            i = 0
            while i < len(args):
                key = str(args[i]).upper()
                if key == "CHARSET":
                    i += 2
                    continue
                if key == "ALL":
                    pass
                elif key == "UNSEEN":
                    found = [m for m in found if "\\Seen" not in m.flags]
                elif key in ("X-GM-RAW", "TEXT"):
                    words = str(args[i + 1]).lower().split()
                    found = [m for m in found if all(w in m.raw.decode("utf-8", "replace").lower() for w in words)]
                    i += 1
                elif key == "X-GM-THRID":
                    found = [m for m in found if str(m.thread) == str(args[i + 1])]
                    i += 1
                elif key == "X-GM-MSGID":
                    found = [m for m in found if str(m.msgid) == str(args[i + 1])]
                    i += 1
                elif key == "UID":
                    found = [m for m in found if m in self.pick(str(args[i + 1]))]
                    i += 1
                else:
                    return self.send(f"{tag} BAD Could not parse command\r\n")
                i += 1
            self.send("* SEARCH" + "".join(f" {m.uid}" for m in found) + "\r\n")
            return self.send(f"{tag} OK SEARCH completed (Success)\r\n")
        numbers, _, rest = rest.partition(" ")
        chosen = self.pick(numbers)
        if sub == "FETCH":
            return self.fetch(tag, chosen, rest)
        if sub == "STORE":
            if self.readonly:
                return self.send(f"{tag} NO STORE attempt on READ-ONLY folder (Failure)\r\n")
            what, values = tokens(rest)[0].upper(), tokens(rest)[1]
            with self.fake.lock:
                for m in chosen:
                    target = m.labels if "X-GM-LABELS" in what else m.flags
                    for value in values:
                        (target.add if what.startswith("+") else target.discard)(value)
            return self.send(f"{tag} OK Success\r\n")
        if sub == "MOVE":
            target = tokens(rest)[0]
            if self.readonly:
                return self.send(f"{tag} NO MOVE attempt on READ-ONLY folder (Failure)\r\n")
            with self.fake.lock:
                for m in chosen:
                    if target == TRASH:
                        m.place = "trash"
                    elif target == SPAM:
                        m.place = "spam"
                    elif target == "INBOX":
                        m.labels.add("\\Inbox")
                    m.labels.discard("\\Inbox") if target in (TRASH, SPAM) else None
            for m in chosen:
                self.send(f"* {m.uid} EXPUNGE\r\n")
            return self.send(f"{tag} OK [COPYUID 11 1 1] (Success)\r\n")
        return self.send(f"{tag} BAD Unknown UID command {sub}\r\n")

    def fetch(self, tag, chosen, rest):
        wanted = [str(t).upper() for t in tokens(rest)[0]]
        for n, m in enumerate(chosen, 1):
            parts = [f"* {n} FETCH ("]
            items = []
            literals = []
            for w in wanted:
                if w == "UID":
                    items.append(f"UID {m.uid}")
                elif w == "FLAGS":
                    items.append(f"FLAGS ({' '.join(sorted(m.flags))})")
                elif w == "INTERNALDATE":
                    when = time.strftime("%d-%b-%Y %H:%M:%S +0000", time.gmtime(m.arrived))
                    items.append(f'INTERNALDATE "{when}"')
                elif w == "X-GM-THRID":
                    items.append(f"X-GM-THRID {m.thread}")
                elif w == "X-GM-MSGID":
                    items.append(f"X-GM-MSGID {m.msgid}")
                elif w == "X-GM-LABELS":
                    items.append("X-GM-LABELS (" + " ".join(l if l.startswith("\\") else quote(l)
                                                             for l in sorted(m.labels)) + ")")
                elif w == "BODYSTRUCTURE":
                    items.append("BODYSTRUCTURE " + bodystructure(message_from_bytes(m.raw, policy=policy.compat32)))
                elif w.startswith("BODY.PEEK["):
                    section = w[len("BODY.PEEK["):w.index("]")]
                    partial = re.search(r"<(\d+)\.(\d+)>", w)
                    data = {"HEADER": m.header(), "TEXT": m.text(), "": m.raw}[section]
                    name = f"BODY[{section}]"
                    if partial:
                        start, length = int(partial.group(1)), int(partial.group(2))
                        data = data[start:start + length]
                        name += f"<{start}>"
                    literals.append((name, data))
            line = parts[0] + " ".join(items)
            self.send(line)
            for name, data in literals:
                self.send(f" {name} {{{len(data)}}}\r\n".encode() + data)
            self.send(")\r\n")
        self.send(f"{tag} OK Success\r\n")


def bodystructure(part):
    """A message's BODYSTRUCTURE (RFC 3501), with the parts Gmail fills in and NIL for the rest."""
    def string(value):
        return "NIL" if value is None else quote(str(value))

    def pairs(values):
        return "(" + " ".join(f"{string(k.upper())} {string(v)}" for k, v in values) + ")" if values else "NIL"

    if part.is_multipart():
        children = "".join(bodystructure(p) for p in part.get_payload())
        boundary = [("boundary", part.get_boundary())] if part.get_boundary() else []
        return f"({children} {string(part.get_content_subtype().upper())} {pairs(boundary)} NIL NIL)"
    kind, subtype = part.get_content_maintype(), part.get_content_subtype()
    params = [(k, v) for k, v in part.get_params(header="content-type")[1:]]
    body = part.get_payload(decode=False) or ""
    fields = [string(kind.upper()), string(subtype.upper()), pairs(params), string(part.get("Content-ID")), "NIL",
              string((part.get("Content-Transfer-Encoding") or "7BIT").upper()), str(len(body))]
    if kind == "text":
        fields.append(str(body.count("\n") + 1))
    disposition = part.get_content_disposition()
    filename = part.get_filename()
    fields += ["NIL", f"({string(disposition.upper())} {pairs([('filename', filename)] if filename else [])})"
               if disposition else "NIL", "NIL"]
    return "(" + " ".join(fields) + ")"


def sample_message(sender, to, subject, body, day, message_id, in_reply_to=None):
    headers = [f"From: {sender}", f"To: {to}", f"Subject: {subject}", f"Message-ID: <{message_id}>",
               f"Date: {format_datetime(day)}", "MIME-Version: 1.0", "Content-Type: text/plain; charset=utf-8"]
    if in_reply_to:
        headers += [f"In-Reply-To: <{in_reply_to}>", f"References: <{in_reply_to}>"]
    return ("\r\n".join(headers) + "\r\n\r\n" + body + "\r\n").encode()


def message_with_attachments(sender, to, subject, body, day, message_id):
    """As Gmail's web page sends one: text and HTML alternatives (the HTML with its logo inline), then a PDF and a
    photo."""
    from email.message import EmailMessage
    msg = EmailMessage()
    msg["From"], msg["To"], msg["Subject"], msg["Message-ID"] = sender, to, subject, f"<{message_id}>"
    msg["Date"] = format_datetime(day)
    msg.set_content(body)
    msg.add_alternative(f"<div dir=\"ltr\">{body}<img src=\"cid:logo\"></div>", subtype="html")
    msg.get_payload()[1].add_related(b"GIF89a", maintype="image", subtype="gif", cid="<logo>", disposition="inline", filename="logo.gif")
    msg.add_attachment(b"%PDF-1.4\n%fake\n", maintype="application", subtype="pdf", filename="tickets.pdf")
    msg.add_attachment(bytes.fromhex("ffd8ffe000104a46494600010100000100010000ffd9"), maintype="image",
                       subtype="jpeg", filename="IMG_1234.jpg")
    return msg.as_bytes(policy=policy.SMTP)


def invitation(sender, to, title, start, minutes, uid):
    """As Google sends a calendar invitation: text, and the event as text/calendar (method REQUEST) and invite.ics."""
    from email.message import EmailMessage
    when = lambda t: t.strftime("%Y%m%dT%H%M%SZ")
    end = start + __import__("datetime").timedelta(minutes=minutes)
    address = re.search(r"<(.+)>", sender).group(1)
    ics = "\r\n".join([
        "BEGIN:VCALENDAR", "PRODID:-//Google Inc//Google Calendar 70.9054//EN", "VERSION:2.0", "METHOD:REQUEST",
        "BEGIN:VEVENT", f"DTSTART:{when(start)}", f"DTEND:{when(end)}", f"DTSTAMP:{when(start)}",
        f"ORGANIZER;CN={sender.split(' <')[0]}:mailto:{address}", f"UID:{uid}",
        f"ATTENDEE;PARTSTAT=NEEDS-ACTION;RSVP=TRUE;CN={to}:mailto:{to}",
        f"ATTENDEE;PARTSTAT=ACCEPTED;CN={sender.split(' <')[0]}:mailto:{address}",
        "SEQUENCE:0", "STATUS:CONFIRMED", f"SUMMARY:{title}", "LOCATION:Cafe Luna", "END:VEVENT", "END:VCALENDAR", ""])
    msg = EmailMessage()
    msg["From"], msg["To"], msg["Subject"] = sender, to, f"Invitation: {title}"
    msg["Message-ID"], msg["Date"] = f"<mail-{uid}>", format_datetime(start - __import__("datetime").timedelta(days=3))
    msg.set_content(f"You have been invited to {title}.")
    msg.add_alternative(ics, subtype="calendar", params={"method": "REQUEST"})
    msg.add_attachment(ics.encode(), maintype="application", subtype="ics", filename="invite.ics")
    return msg.as_bytes(policy=policy.SMTP)


def main():
    from datetime import datetime, timedelta, timezone
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--port", type=int, default=31993)
    parser.add_argument("--address", default="alex@example.com")
    parser.add_argument("--password", default="app-password")
    parser.add_argument("--delay", type=float, default=0.0, help="seconds before each answer, as over the internet")
    args = parser.parse_args()
    fake = FakeGmail(args.address, args.password, args.port)
    fake.delay = args.delay
    now = datetime.now(timezone.utc)
    lunch = 7_000_000_000_000_001
    fake.add(sample_message("Grandma <grandma@example.org>", args.address, "Sunday lunch",
                            "Are you all coming on Sunday? I'm making the lemon cake.", now - timedelta(hours=30),
                            "live-lunch-1@example.org"), thread=lunch)
    fake.add(sample_message(f"Alex <{args.address}>", "Grandma <grandma@example.org>", "Re: Sunday lunch",
                            "Yes, all four of us.", now - timedelta(hours=20), "live-lunch-2@example.com",
                            "live-lunch-1@example.org"), thread=lunch, labels=("\\Sent",), flags=("\\Seen",))
    fake.add(sample_message("Grandma <grandma@example.org>", args.address, "Re: Sunday lunch",
                            "Lovely. Bring the good weather.", now - timedelta(hours=3), "live-lunch-3@example.org",
                            "live-lunch-2@example.com"), thread=lunch, labels=("\\Inbox", "Family"))
    fake.add(sample_message("Bank <alerts@bank.example>", args.address, "Your statement is ready",
                            "Your December statement is ready to view.", now - timedelta(hours=5),
                            "live-bank-1@bank.example"), labels=("\\Inbox", "Receipts"), flags=("\\Seen",))
    fake.add(sample_message("Coach <coach@club.example>", args.address, "Practice moved to 5pm",
                            "See you on the field at 5.", now - timedelta(minutes=40), "live-coach-1@club.example"))
    fake.add(message_with_attachments("Sam <sam@example.net>", args.address, "Tickets for Saturday",
                                      "Here are the tickets, and a picture of the seats.", now - timedelta(hours=1),
                                      "live-tickets-1@example.net"), labels=("\\Inbox",))
    fake.add(invitation("Sam Lee <sam@example.net>", args.address, "Lunch to plan the trip",
                        (now + timedelta(days=5)).replace(hour=18, minute=0, second=0, microsecond=0), 60,
                        f"trip-lunch@{args.address.split('@')[1]}"), labels=("\\Inbox",))
    fake.add(sample_message("Old News <news@old.example>", args.address, "Last month's newsletter",
                            "Already archived.", now - timedelta(days=30), "live-old-1@old.example"), labels=())
    fake.start()

    def deliver(*_):
        """kill -USR1 <pid>: a new message arrives, for trying push by hand."""
        fake.add(sample_message("Neighbour <hello@street.example>", args.address, "Your parcel is here",
                                "Left it on our porch.", datetime.now(timezone.utc), f"live-{time.time()}@street.example"))
    signal.signal(signal.SIGUSR1, deliver)
    print(f"fake Gmail on 127.0.0.1:{fake.port} for {args.address} (kill -USR1 delivers new mail)", flush=True)
    threading.Event().wait()


if __name__ == "__main__":
    main()
