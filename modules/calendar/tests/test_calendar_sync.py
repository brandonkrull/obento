"""Tests for calendar-sync.py: which Google calendars it finds (and which are read-only), the names their copies
get, and what it says when Google refuses. The syncing itself is vdirsyncer's (tried against Radicale standing in
for Google: RUNBOOK "Calendars").

  python3 -m unittest discover -s modules/calendar/tests
"""
import importlib.util
import os
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

spec = importlib.util.spec_from_file_location("calendar_sync", Path(__file__).resolve().parent.parent / "calendar-sync.py")
sync = importlib.util.module_from_spec(spec)
spec.loader.exec_module(sync)

ADDRESS = "alex@gmail.com"

# As Google's old address answers PROPFIND Depth 1 on <address>/user/: the main calendar, a shared one that can
# be changed, holidays (read only) and a tasks list.
LISTING = """<?xml version="1.0" encoding="UTF-8"?>
<D:multistatus xmlns:D="DAV:" xmlns:C="urn:ietf:params:xml:ns:caldav" xmlns:A="http://apple.com/ns/ical/">
 <D:response><D:href>/calendar/dav/alex%40gmail.com/user/</D:href>
  <D:propstat><D:prop><D:resourcetype><D:collection/></D:resourcetype></D:prop></D:propstat></D:response>
 <D:response><D:href>/calendar/dav/alex%40gmail.com/events/</D:href>
  <D:propstat><D:prop><D:resourcetype><D:collection/><C:calendar/></D:resourcetype><D:displayname>Alex Krull</D:displayname>
  <A:calendar-color>#9fe1e7</A:calendar-color>
  <D:current-user-privilege-set><D:privilege><D:read/></D:privilege><D:privilege><D:write/></D:privilege></D:current-user-privilege-set>
  </D:prop></D:propstat></D:response>
 <D:response><D:href>/calendar/dav/family123%40group.calendar.google.com/events/</D:href>
  <D:propstat><D:prop><D:resourcetype><D:collection/><C:calendar/></D:resourcetype><D:displayname>Krull family</D:displayname>
  <D:current-user-privilege-set><D:privilege><D:all/></D:privilege></D:current-user-privilege-set></D:prop></D:propstat></D:response>
 <D:response><D:href>/calendar/dav/en.usa%23holiday%40group.v.calendar.google.com/events/</D:href>
  <D:propstat><D:prop><D:resourcetype><D:collection/><C:calendar/></D:resourcetype><D:displayname>Holidays in United States</D:displayname>
  <D:current-user-privilege-set><D:privilege><D:read/></D:privilege></D:current-user-privilege-set></D:prop></D:propstat></D:response>
 <D:response><D:href>/calendar/dav/tasks%40group.calendar.google.com/events/</D:href>
  <D:propstat><D:prop><D:resourcetype><D:collection/><C:calendar/></D:resourcetype><D:displayname>Tasks</D:displayname>
  <C:supported-calendar-component-set><C:comp name="VTODO"/></C:supported-calendar-component-set></D:prop></D:propstat></D:response>
</D:multistatus>"""


# As it answers PROPFIND Depth 0 on a calendar shared with the account, by its Calendar ID: another person's main
# calendar, shared read-only.
SHARED = """<?xml version="1.0" encoding="UTF-8"?>
<D:multistatus xmlns:D="DAV:" xmlns:C="urn:ietf:params:xml:ns:caldav">
 <D:response><D:href>/calendar/dav/sam%40gmail.com/events/</D:href>
  <D:propstat><D:prop><D:resourcetype><D:collection/><C:calendar/></D:resourcetype><D:displayname>Family</D:displayname>
  <D:current-user-privilege-set><D:privilege><D:read/></D:privilege></D:current-user-privilege-set></D:prop></D:propstat></D:response>
</D:multistatus>"""


class Google(BaseHTTPRequestHandler):
    answer = (207, LISTING)
    shared = {"/calendar/dav/sam@gmail.com/events/": (207, SHARED)}

    def do_PROPFIND(self):
        self.rfile.read(int(self.headers.get("Content-Length") or 0))
        status, body = Google.answer if self.path.endswith("/user/") else Google.shared.get(self.path, (404, ""))
        data = body.encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/xml")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, *_):
        pass


class Calendars(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), Google)
        threading.Thread(target=cls.server.serve_forever, daemon=True).start()
        sync.GOOGLE_URL = f"http://127.0.0.1:{cls.server.server_address[1]}/calendar/dav/{{address}}/user/"

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()

    def setUp(self):
        Google.answer = (207, LISTING)

    def test_finds_the_event_calendars_and_which_are_read_only(self):
        found = sync.calendars(ADDRESS, "app-password")
        self.assertEqual([(ident, name, colour, writable) for _, ident, name, colour, writable in found], [
            ("alex@gmail.com", "Alex Krull", "#9fe1e7", True),
            ("en.usa#holiday@group.v.calendar.google.com", "Holidays in United States", "", False),
            ("family123@group.calendar.google.com", "Krull family", "", True),
        ])
        self.assertTrue(found[0][0].endswith("/calendar/dav/alex%40gmail.com/events/"))

    def test_copies_get_stable_names(self):
        self.assertEqual(sync.home_name("Gmail", ADDRESS, ADDRESS), "google-gmail-main")
        other = sync.home_name("Work Gmail", "family123@group.calendar.google.com", ADDRESS)
        self.assertRegex(other, r"^google-work-gmail-[0-9a-f]{10}$")
        self.assertEqual(other, sync.home_name("Work Gmail", "family123@group.calendar.google.com", ADDRESS))

    def test_a_refused_password_says_what_to_do(self):
        Google.answer = (401, "")
        with self.assertRaises(sync.Refused) as raised:
            sync.calendars(ADDRESS, "old-password")
        self.assertIn("new app password", str(raised.exception))
        self.assertIn("old calendar address", str(raised.exception))

    def test_with_nothing_listed_it_syncs_the_main_calendar(self):
        Google.answer = (207, '<?xml version="1.0"?><D:multistatus xmlns:D="DAV:"></D:multistatus>')
        (url, ident, _, _, writable), = sync.calendars(ADDRESS, "app-password")
        self.assertTrue(url.endswith("/calendar/dav/alex@gmail.com/events/"), url)
        self.assertEqual((ident, writable), (ADDRESS, True))

    def test_adds_the_calendars_shared_with_it_by_calendar_id(self):
        found = sync.calendars(ADDRESS, "app-password", ["sam@gmail.com", "family123@group.calendar.google.com"])
        sam = next(c for c in found if c[1] == "sam@gmail.com")
        self.assertEqual((sam[2], sam[4]), ("Family", False))
        self.assertTrue(sam[0].endswith("/calendar/dav/sam%40gmail.com/events/"), sam[0])  # as Google gave it
        self.assertEqual(len(found), 4)  # the one already listed isn't added twice
        with self.assertRaises(sync.Refused) as raised:
            sync.calendars(ADDRESS, "app-password", ["nobody@gmail.com"])
        self.assertIn("check its Calendar ID", str(raised.exception))

    def test_reads_which_calendars_are_shared_with_which_account(self):
        os.environ["CALENDAR_GOOGLE_SHARED"] = "alex/Gmail=sam@gmail.com,x@group.calendar.google.com sam/Gmail=y"
        try:
            self.assertEqual(sync.shared_calendars("alex", "Gmail"), ["sam@gmail.com", "x@group.calendar.google.com"])
            self.assertEqual(sync.shared_calendars("alex", "Work"), [])
        finally:
            del os.environ["CALENDAR_GOOGLE_SHARED"]


if __name__ == "__main__":
    unittest.main()
