#!/usr/bin/env python3
"""Import a Gmail Takeout .mbox into the mail archive (module mail; RUNBOOK "Mail archive").

    sudo python3 -I /opt/obento/modules/mail/mail-import.py <person> <folder> <file.mbox>

Copies every message into <person>'s <folder> through Dovecot (127.0.0.1:1143, as the sync login), with its
original date, and leaves out what Gmail labelled Spam or Trash. Messages already in the folder (same
Message-ID, or same date, sender and subject without one) are skipped, so it is safe to run again after an interruption, and the 30-minute sync later
recognises these messages instead of downloading them again. Gmail's labels stay in each message's
X-Gmail-Labels header. Prints progress; nothing is deleted or changed in the .mbox.
"""
import datetime
import email.parser
import email.policy
import email.utils
import imaplib
import mailbox
import re
import sys
import time
from pathlib import Path

SECRET = Path("/etc/obento/mail-sync.secret")
HOST, PORT = "127.0.0.1", 1143
SKIP_LABELS = {"spam", "trash"}
HEADERS = email.parser.BytesHeaderParser(policy=email.policy.compat32)


def connect(person: str) -> imaplib.IMAP4:
    imap = imaplib.IMAP4(HOST, PORT)
    imap.login(f"{person}*sync", SECRET.read_text().strip())
    return imap


def quoted(folder: str) -> str:
    return '"' + folder.replace("\\", "\\\\").replace('"', '\\"') + '"'


def identity(headers) -> str:
    """What makes a message the same one: its Message-ID, or for the rare message without one, its date,
    sender and subject."""
    ident = (headers.get("Message-ID") or "").strip()
    if ident:
        return ident
    return "\0".join((headers.get(h) or "").strip() for h in ("Date", "From", "Subject"))


def existing(imap: imaplib.IMAP4, folder: str) -> set:
    """The identities of the messages already in the folder."""
    typ, _ = imap.select(quoted(folder), readonly=True)
    if typ != "OK":
        sys.exit(f"No folder '{folder}': run 'sudo obento setup mail' first.")
    typ, data = imap.uid("FETCH", "1:*", "(BODY.PEEK[HEADER.FIELDS (MESSAGE-ID DATE FROM SUBJECT)])")
    ids = {identity(HEADERS.parsebytes(item[1])) for item in data or [] if isinstance(item, tuple)}
    imap.close()
    return ids


def labels(headers) -> set:
    raw = headers.get("X-Gmail-Labels") or ""
    return {label.strip().lower() for label in raw.split(",")}


def arrival(msg: mailbox.mboxMessage, headers) -> str | None:
    """When Gmail received it: the mbox 'From ' line, else the Date header."""
    match = re.search(r"(\w{3} \w{3} +\d+ \d\d:\d\d:\d\d [+-]\d{4} \d{4})$", msg.get_from() or "")
    if match:
        try:
            when = datetime.datetime.strptime(" ".join(match.group(1).split()), "%a %b %d %H:%M:%S %z %Y")
            return imaplib.Time2Internaldate(when.timestamp())
        except (ValueError, OverflowError):
            pass
    try:
        parsed = email.utils.parsedate_to_datetime(headers.get("Date") or "")
        return imaplib.Time2Internaldate(parsed.timestamp())
    except (TypeError, ValueError, OverflowError):
        return None


def main() -> None:
    if len(sys.argv) != 4:
        sys.exit(__doc__)
    person, folder, path = sys.argv[1], sys.argv[2], Path(sys.argv[3])
    if not path.is_file():
        sys.exit(f"No file {path}")

    imap = connect(person)
    seen = existing(imap, folder)
    print(f"{len(seen)} messages already in {person}/{folder}. Reading {path} (a large file takes a few minutes)...")
    box = mailbox.mbox(path, create=False)
    keys = box.keys()
    total = len(keys)
    added = skipped = left_out = failed = 0
    started = time.time()

    for n, key in enumerate(keys, 1):
        msg = box.get_message(key)
        raw = box.get_bytes(key)
        headers = HEADERS.parsebytes(raw)
        ident = identity(headers)
        if labels(headers) & SKIP_LABELS:
            left_out += 1
        elif ident in seen:
            skipped += 1
        else:
            flags = "" if "unread" in labels(headers) else r"(\Seen)"
            try:
                typ, data = imap.append(quoted(folder), flags or None, arrival(msg, headers), raw)
            except imaplib.IMAP4.abort:
                imap = connect(person)
                typ, data = imap.append(quoted(folder), flags or None, arrival(msg, headers), raw)
            if typ == "OK":
                added += 1
                seen.add(ident)
            else:
                failed += 1
                print(f"  message {n} ({headers.get('Message-ID') or 'no Message-ID'}) refused: {data}", file=sys.stderr)
        if n % 1000 == 0 or n == total:
            rate = n / max(time.time() - started, 1)
            print(f"  {n}/{total}  added {added}, already there {skipped}, spam/trash left out {left_out}, "
                  f"failed {failed}  ({rate:.0f}/s)", flush=True)

    imap.logout()
    print(f"Done: {added} added, {skipped} already there, {left_out} spam/trash left out, {failed} failed.")
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
