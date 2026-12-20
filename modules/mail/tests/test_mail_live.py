"""Tests for mail-live (modules/mail/mail-live.py) against a fake Gmail (fake_gmail.py) and, when the local test
archive is running (modules/mail/web/dev/up.sh), Dovecot itself.

  python3 -I -m unittest discover -s modules/mail/tests
"""
import base64
import importlib.util
import imaplib
import os
import socket
import sys
import tempfile
import threading
import time
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from fake_gmail import ALL, TRASH, FakeGmail, message_with_attachments, sample_message  # noqa: E402

CONFIG = tempfile.mkdtemp()
fake = FakeGmail("alex@example.com", "app-password").start()
os.environ.update({"MAIL_LIVE_CONFIG": CONFIG, "MAIL_LIVE_PLAIN": "1", "MAIL_LIVE_GMAIL": f"127.0.0.1:{fake.port}",
                   "MAIL_LIVE_ARCHIVE": "127.0.0.1:31143"})
spec = importlib.util.spec_from_file_location("mail_live", HERE.parent / "mail-live.py")
live = importlib.util.module_from_spec(spec)
spec.loader.exec_module(live)


def archive_running():
    try:
        socket.create_connection(("127.0.0.1", 31143), timeout=1).close()
        return True
    except OSError:
        return False


def write_accounts(*lines):
    Path(CONFIG, "accounts").write_text("".join("\t".join(line) + "\n" for line in lines))
    Path(CONFIG, "keep-secret").write_text("keep-password\n")


NOW = datetime.now(timezone.utc)
LUNCH = 7_000_000_000_000_001


def fill():
    with fake.lock:
        fake.messages.clear()
    fake.add(sample_message("Grandma <grandma@example.org>", "alex@example.com", "Sunday lunch", "Lemon cake?",
                            NOW - timedelta(hours=30), "t-lunch-1@example.org"), thread=LUNCH)
    fake.add(sample_message("Alex <alex@example.com>", "grandma@example.org", "Re: Sunday lunch", "Yes!",
                            NOW - timedelta(hours=20), "t-lunch-2@example.com", "t-lunch-1@example.org"),
             thread=LUNCH, labels=("\\Sent",), flags=("\\Seen",))
    fake.add(sample_message("Coach <coach@club.example>", "alex@example.com", "Practice moved", "5pm today",
                            NOW - timedelta(hours=1), "t-coach-1@club.example"))
    fake.add(sample_message("Old <old@example.net>", "alex@example.com", "Archived already", "old",
                            NOW - timedelta(days=9), "t-old-1@example.net"), labels=())


def structure(line):
    return live.tokenize(line)[0]


class Pieces(unittest.TestCase):
    def test_attachments_are_told_from_pictures_in_the_message(self):
        text = b'("TEXT" "PLAIN" ("CHARSET" "utf-8") NIL NIL "7BIT" 4 2 NIL NIL NIL)'
        pdf = b'("APPLICATION" "PDF" ("NAME" "a.pdf") "<f_1>" NIL "BASE64" 9 NIL ("ATTACHMENT" ("FILENAME" "a.pdf")) NIL)'
        logo = b'("IMAGE" "PNG" ("NAME" "logo.png") "<logo>" NIL "BASE64" 9 NIL ("INLINE" ("FILENAME" "logo.png")) NIL)'
        photo = b'("IMAGE" "JPEG" ("NAME" "IMG_1.jpg") "<p1>" NIL "BASE64" 9 NIL ("INLINE" ("FILENAME" "IMG_1.jpg")) NIL)'
        self.assertFalse(live.has_attachments(structure(text)))
        self.assertTrue(live.has_attachments(structure(b"(" + text + pdf + b' "MIXED" ("BOUNDARY" "x") NIL NIL)')))
        related = b"(" + text + logo + b' "RELATED" ("BOUNDARY" "y") NIL NIL)'
        self.assertFalse(live.has_attachments(structure(related)))
        # A photo shown inline in a mixed message (Apple Mail) is still a file someone attached.
        self.assertTrue(live.has_attachments(structure(b"(" + text + photo + b' "MIXED" ("BOUNDARY" "z") NIL NIL)')))
        forwarded = b'("MESSAGE" "RFC822" NIL NIL NIL "7BIT" 9 (NIL "Hi" NIL NIL NIL NIL NIL NIL NIL NIL) ' + text + b" 3 NIL NIL NIL NIL)"
        self.assertTrue(live.has_attachments(structure(b"(" + text + forwarded + b' "MIXED" ("BOUNDARY" "w") NIL NIL)')))
        self.assertFalse(live.has_attachments(None))


    def test_mutf7_round_trip(self):
        for name in ("Family", "Entwürfe", "A&B", "日本語"):
            self.assertEqual(live.mutf7_decode(live.mutf7_encode(name)), name)
        self.assertEqual(live.mutf7_encode("Entwürfe"), "Entw&APw-rfe")

    def test_snippet_skips_quotes_and_markup(self):
        header = b"Content-Type: text/html; charset=utf-8\r\n"
        self.assertEqual(live.snippet(header, b"<p>Hello <b>there</b></p><style>p{}</style>"), "Hello there")
        plain = b"Content-Type: text/plain\r\nContent-Transfer-Encoding: base64\r\n"
        self.assertEqual(live.snippet(plain, base64.b64encode(b"Hi Alex,\n> old\nsee you")[:-2]), "Hi Alex, see yo")

    def test_fetch_items_with_literals(self):
        data = [(b'1 (UID 5 FLAGS (\\Seen) BODY[HEADER] {14}', b"Subject: Hi\r\n\r\n"),
                (b" BODY[TEXT]<0> {5}", b"Hello"), b' X-GM-LABELS (\\Inbox "My label"))', b"2 (UID 6 FLAGS ())"]
        found = live.fetch_items(data)
        self.assertEqual(len(found), 2)
        self.assertEqual(found[0]["UID"], b"5")
        self.assertEqual(live.item(found[0], "BODY[HEADER]"), b"Subject: Hi\r\n\r\n")
        self.assertEqual(live.item(found[0], "BODY[TEXT]"), b"Hello")
        self.assertEqual(live.as_list(found[0]["X-GM-LABELS"]), ["\\Inbox", "My label"])
        self.assertEqual(found[1]["UID"], b"6")


def forget_summaries():
    """The fake reuses UIDs when it's refilled, which Gmail never does within a UIDVALIDITY."""
    for r in list(live._remotes.values()):
        r.summaries_seen.clear()
        r.labels_seen = (0.0, None)


class Gmail(unittest.TestCase):
    def setUp(self):
        fill()
        forget_summaries()
        write_accounts(("alex", "Gmail", "alex@example.com", "gmail", "app-password"),
                       ("sam", "Gmail", "sam@example.com", "gmail", "other"))

    def test_an_inbox_fetches_each_message_once(self):
        live.merged_inbox("alex", "Gmail", "", 1)
        fake.commands.clear()
        live.remote(live.account_of("alex", "Gmail")).act([str(LUNCH)], "read", "", None)
        inbox = live.merged_inbox("alex", "Gmail", "", 1)
        self.assertFalse(any("BODY.PEEK" in c for c in fake.commands))
        self.assertEqual(inbox["unread"], 1)          # what changed (read) is still asked every time
        self.assertEqual(inbox["threads"][1]["latest"]["preview"], "Lemon cake?")

    def test_connections_are_opened_ahead_and_parked(self):
        live.warm_once()
        inbox = live.remote(live.account_of("alex", "Gmail"), "inbox")
        reading = live.remote(live.account_of("alex", "Gmail"), "mail")
        self.assertEqual(inbox.selected[0], "INBOX")
        self.assertEqual(reading.selected[0], ALL)
        refused = live.remote(live.account_of("sam", "Gmail"), "inbox")
        self.assertIsNone(refused.conn)
        self.assertIsNotNone(refused.failed)
        fake.commands.clear()
        live.warm_once()                               # open ones are left be, refused ones aren't retried yet
        self.assertFalse(any(" LOGIN " in c for c in fake.commands))
        write_accounts(("alex", "Gmail", "alex@example.com", "gmail", "app-password"))
        live.warm_once()
        self.assertNotIn(("sam", "Gmail", "inbox"), live._remotes)

    def test_new_mail_is_pushed_and_asks_for_a_sync(self):
        signal = tempfile.mkdtemp()
        live.SIGNAL = signal
        watcher = live.Watcher(live.account_of("alex", "Gmail"))
        threading.Thread(target=watcher.run, daemon=True).start()
        try:
            since = live.wait_for_change("alex", -1)
            time.sleep(0.5)                                # the watcher is in IDLE by now
            fake.add(sample_message("Coach <coach@club.example>", "alex@example.com", "Rain", "Cancelled",
                                    NOW, "t-rain@club.example"))
            started = time.monotonic()
            self.assertNotEqual(live.wait_for_change("alex", since), since)
            self.assertLess(time.monotonic() - started, 5)
            self.assertEqual(os.listdir(signal), ["alex-Gmail"])
        finally:
            watcher.stopped = True
            live.SIGNAL = ""

    def test_a_connection_closed_during_idle_ends_the_watch(self):
        # Before the fix, a closed connection stayed readable with nothing to read, and the watcher collected
        # empty lines forever: 26 GB on tamago until the kernel killed it (2026-12-18).
        watcher = live.Watcher(live.account_of("alex", "Gmail"))
        ended = []

        def watch():
            try:
                watcher.watch()
            except Exception as e:
                ended.append(e)
        thread = threading.Thread(target=watch, daemon=True)
        since = live.wait_for_change("alex", -1)
        thread.start()
        try:
            time.sleep(0.5)                                # the watcher is in IDLE by now
            fake.hang_up_in_idle = True
            fake.add(sample_message("Coach <coach@club.example>", "alex@example.com", "Rain", "Cancelled",
                                    NOW, "t-rain@club.example"))
            thread.join(3)
        finally:
            fake.hang_up_in_idle = False
            watcher.stopped = True
        self.assertFalse(thread.is_alive())
        self.assertIsInstance(ended[0], imaplib.IMAP4.abort)
        self.assertNotEqual(live.wait_for_change("alex", since), since)    # the mail it heard of still counts

    def test_nothing_new_means_the_wait_ends_unchanged(self):
        wait, live.CHANGES_WAIT = live.CHANGES_WAIT, 0.2
        try:
            now = live.wait_for_change("sam", -1)
            self.assertEqual(live.wait_for_change("sam", now), now)
        finally:
            live.CHANGES_WAIT = wait

    def test_a_dropped_idle_connection_is_replaced_quickly(self):
        r = live.remote(live.account_of("alex", "Gmail"), "inbox")
        live.merged_inbox("alex", "Gmail", "", 1)
        fake.drop_lines()
        r.used -= live.IDLE_CHECK + 1
        check_timeout, live.CHECK_TIMEOUT = live.CHECK_TIMEOUT, 1
        try:
            started = time.monotonic()
            inbox = live.merged_inbox("alex", "Gmail", "", 1)
        finally:
            live.CHECK_TIMEOUT = check_timeout
        self.assertLess(time.monotonic() - started, 5)
        self.assertEqual(inbox["problems"], [])
        self.assertEqual(len(inbox["threads"]), 2)

    def test_inbox_groups_conversations_newest_first(self):
        inbox = live.merged_inbox("alex", "*", "", 1)
        self.assertEqual([t["latest"]["subject"] for t in inbox["threads"]], ["Practice moved", "Sunday lunch"])
        self.assertEqual(inbox["total"], 2)
        self.assertEqual(inbox["unread"], 2)
        self.assertEqual(inbox["threads"][1]["thread"], str(LUNCH))
        self.assertEqual(inbox["threads"][0]["latest"]["preview"], "5pm today")
        self.assertEqual(inbox["problems"], [])

    def test_the_inbox_says_which_conversations_have_attachments(self):
        fake.add(message_with_attachments("Sam <sam@example.net>", "alex@example.com", "Tickets", "Here you go",
                                          NOW - timedelta(minutes=5), "t-tickets-1@example.net"), labels=("\\Inbox",))
        inbox = live.merged_inbox("alex", "Gmail", "", 1)
        self.assertEqual([(t["latest"]["subject"], t["attachments"]) for t in inbox["threads"]],
                         [("Tickets", True), ("Practice moved", False), ("Sunday lunch", False)])

    def test_search_uses_gmail_search(self):
        inbox = live.merged_inbox("alex", "Gmail", "lemon", 1)
        self.assertEqual([t["latest"]["subject"] for t in inbox["threads"]], ["Sunday lunch"])

    def test_thread_has_every_message_including_sent(self):
        thread, total = live.remote(live.account_of("alex", "Gmail")).thread(str(LUNCH))
        self.assertEqual(total, 2)
        self.assertIn(b"Yes!", base64.b64decode(thread[1]["raw"]))
        self.assertFalse(thread[0]["seen"])          # reading over IMAP doesn't mark it read (BODY.PEEK)

    def test_archive_read_star_label(self):
        account = live.account_of("alex", "Gmail")
        r = live.remote(account)
        never = lambda *_: self.fail("archiving must not touch the archive")
        r.act([str(LUNCH)], "read", "", never)
        r.act([str(LUNCH)], "star", "", never)
        r.act([str(LUNCH)], "label", "Familie & Freunde", never)
        r.act([str(LUNCH)], "archive", "", never)
        first, second = fake.messages[0], fake.messages[1]
        self.assertIn("\\Seen", first.flags)
        self.assertNotIn("\\Flagged", first.flags)
        self.assertIn("\\Flagged", second.flags)       # the newest message of the conversation gets the star
        self.assertIn("Familie &- Freunde", first.labels)
        self.assertNotIn("\\Inbox", first.labels)
        self.assertEqual([t["latest"]["subject"] for t in live.merged_inbox("alex", "*", "", 1)["threads"]],
                         ["Practice moved"])
        r.act([str(LUNCH)], "inbox", "", never)
        self.assertIn("\\Inbox", first.labels)

    def test_trash_keeps_a_copy_first(self):
        kept = []
        live.remote(live.account_of("alex", "Gmail")).act([str(fake.messages[2].thread)], "trash", "",
                                                           lambda account, raws: kept.extend(raws))
        self.assertEqual(len(kept), 1)
        self.assertIn(b"Practice moved", base64.b64decode(kept[0]["raw"]))
        self.assertEqual(fake.messages[2].place, "trash")

    def test_trash_stops_when_the_copy_fails(self):
        def fail(*_):
            raise live.Unreachable("archive down")
        with self.assertRaises(live.Unreachable):
            live.remote(live.account_of("alex", "Gmail")).act([str(fake.messages[2].thread)], "trash", "", fail)
        self.assertEqual(fake.messages[2].place, "all")

    def test_labels_are_the_users_own(self):
        self.assertEqual(live.remote(live.account_of("alex", "Gmail")).labels(), ["Family", "Receipts"])

    def test_people_see_only_their_accounts(self):
        with self.assertRaises(live.Refused):
            live.account_of("alex", "Nope")
        self.assertEqual([a.folder for a in live.accounts_of("sam")], ["Gmail"])

    def test_wrong_app_password_is_reported_per_account(self):
        write_accounts(("alex", "Gmail", "alex@example.com", "gmail", "wrong"))
        inbox = live.merged_inbox("alex", "*", "", 1)
        self.assertEqual(inbox["threads"], [])
        self.assertIn("app password", inbox["problems"][0]["problem"])

    def test_bad_ids_and_actions_are_refused(self):
        with self.assertRaises(live.Refused):
            live.answer("alex", "POST", "/act", {}, {"account": "Gmail", "action": "explode", "ids": ["1"]})
        with self.assertRaises(live.Refused):
            live.answer("alex", "POST", "/act", {}, {"account": "Gmail", "action": "archive", "ids": ["1 OR 2"]})


class OtherServer(unittest.TestCase):
    """An account on another IMAP server (imap=host:port in mail-accounts): no conversations, labels or archive
    label; trash and spam are folders."""

    def setUp(self):
        fill()
        forget_summaries()
        write_accounts(("alex", "Work", "alex@example.com", f"127.0.0.1:{fake.port}", "app-password"))

    def test_each_message_is_its_own_conversation(self):
        inbox = live.merged_inbox("alex", "Work", "", 1)
        self.assertEqual([t["count"] for t in inbox["threads"]], [1, 1])
        self.assertEqual(inbox["threads"][0]["thread"], str(fake.messages[2].uid))

    def test_trash_moves_to_its_trash_folder_after_keeping_a_copy(self):
        kept = []
        live.remote(live.account_of("alex", "Work")).act([str(fake.messages[2].uid)], "trash", "",
                                                          lambda account, raws: kept.extend(raws))
        self.assertEqual(len(kept), 1)
        self.assertEqual(fake.messages[2].place, "trash")

    def test_without_an_archive_folder_archiving_is_refused(self):
        with self.assertRaises(live.Refused) as refused:
            live.remote(live.account_of("alex", "Work")).act([str(fake.messages[2].uid)], "archive", "", None)
        self.assertIn("no Archive folder", str(refused.exception))
        self.assertIn("\\Inbox", fake.messages[2].labels)

    def test_labels_are_gmails_only(self):
        with self.assertRaises(live.Refused):
            live.remote(live.account_of("alex", "Work")).act([str(fake.messages[2].uid)], "label", "Family", None)


@unittest.skipUnless(archive_running(), "the local test archive isn't running (modules/mail/web/dev/up.sh)")
class WithArchive(unittest.TestCase):
    """mail-live against the local Dovecot: who may ask, and the archive's copy before a delete."""

    def setUp(self):
        fill()
        forget_summaries()
        write_accounts(("alex", "Gmail", "alex@example.com", "gmail", "app-password"))

    def test_people_are_checked_with_the_archive(self):
        self.assertTrue(live.check_person("alex", "alex-password"))
        self.assertFalse(live.check_person("alex", "wrong"))
        self.assertFalse(live.check_person("alex*sync", "sync-password"))

    def test_the_keep_login_can_add_but_not_delete(self):
        conn = imaplib.IMAP4("127.0.0.1", 31143)
        conn.login("alex*keep", "keep-password")
        conn.select("Gmail")
        typ, _ = conn.uid("STORE", "1:*", "+FLAGS", "(\\Deleted)")
        flags_ok = typ == "OK"
        typ, data = conn.uid("FETCH", "1", "(FLAGS)")
        conn.logout()
        # Dovecot ignores a flag the login has no right to (t): nothing is marked for deletion.
        self.assertTrue(flags_ok)
        self.assertNotIn(b"\\Deleted", data[0])

    def copies(self, message_id):
        """How many recent messages in alex's Gmail folder have exactly this Message-ID."""
        conn = imaplib.IMAP4("127.0.0.1", 31143)
        conn.login("alex", "alex-password")
        conn.select("Gmail", readonly=True)
        # By date, not Dovecot's search index, which may not have the newest message yet.
        typ, data = conn.uid("SEARCH", "SINCE", live.imap_date(NOW.timestamp() - 3 * 86400))
        found = 0
        uids = live.search_uids(data)
        if uids:
            typ, data = conn.uid("FETCH", ",".join(uids), "(UID BODY.PEEK[HEADER])")
            for f in live.fetch_items(data):
                header = live.item(f, "BODY[HEADER]") or b""
                found += message_id in header.decode()
        conn.logout()
        return found

    def trash(self, unique):
        message = fake.add(sample_message("Coach <coach@club.example>", "alex@example.com", "Brand new", "just now",
                                          NOW, unique))
        live.remote(live.account_of("alex", "Gmail")).act([str(message.thread)], "trash", "", live.keep_in_archive)
        self.assertEqual(message.place, "trash")
        return message

    def test_a_message_the_sync_hasnt_copied_is_kept_before_it_goes(self):
        unique = f"t-new-{datetime.now().timestamp()}@club.example"
        message = self.trash(unique)
        self.assertEqual(self.copies(f"<{unique}>"), 1)
        # Deleting it again (Gmail's trash emptied and the same message seen again) doesn't copy it twice.
        message.place = "all"
        live.remote(live.account_of("alex", "Gmail")).act([str(message.thread)], "trash", "", live.keep_in_archive)
        self.assertEqual(self.copies(f"<{unique}>"), 1)

    def test_a_near_match_in_the_archive_is_not_taken_for_the_message(self):
        # Dovecot's search finds Message-IDs that share words with the one asked for; only an exact one counts.
        stamp = datetime.now().timestamp()
        self.trash(f"t-near-{stamp}@club.example")
        self.trash(f"t-near-{stamp}-2@club.example")
        self.assertEqual(self.copies(f"<t-near-{stamp}-2@club.example>"), 1)

if __name__ == "__main__":
    unittest.main()
