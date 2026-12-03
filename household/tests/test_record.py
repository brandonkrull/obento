"""Tests for the household record (household/record.py), on the made-up Rivera family.

  python3 -I -m unittest discover -s household/tests          (Python 3.11+)
  UPDATE_GOLDEN=1 python3 -I -m unittest discover -s household/tests    after a deliberate page change

The saved pages in golden/ are what each page renders to (without the embedded fonts); a change to one shows up
in review. Secrets here are markers, never real values.
"""
import datetime
import html
import os
import re
import sys
import threading
import tomllib
import unittest
import urllib.error
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
import household  # noqa: E402
import record  # noqa: E402

TODAY = datetime.date(2026, 12, 3)
GOLDEN = HERE / "golden"
MARKERS = {"AWS_ACCESS_KEY_ID": "MARKERKEYID0001", "AWS_SECRET_ACCESS_KEY": "MARKERAPPKEY0002",
           "RESTIC_PASSWORD": "MARKERPASSWORD0003"}
PAGE = re.compile(r'<section class="page[^"]*" data-page="(\d+)">.*?</section>', re.S)


def example(**changes):
    with open(household.EXAMPLE_INTAKE, "rb") as f:
        intake = tomllib.load(f)
    for dotted, value in changes.items():
        section, key = dotted.split("__")
        intake.setdefault(section, {})[key] = value
    env = household.intake_settings(intake) | MARKERS
    return intake, env


def render(intake, env, **kw):
    addr, mods = household.addresses(intake, env)
    kw.setdefault("embed_fonts", False)
    return record.render(intake, env, addr, mods, household.PROMISES, TODAY, **kw)


def pages(page_html):
    return {int(m.group(1)): m.group(0) for m in PAGE.finditer(page_html)}


def visible(fragment):
    return html.unescape(re.sub(r"<[^>]+>", " ", fragment))


class RecordTest(unittest.TestCase):
    def test_no_secret_without_the_backup_key(self):
        page_html, stamp = render(*example())
        for marker in MARKERS.values():
            self.assertNotIn(marker, page_html)
        self.assertFalse(stamp["backup_key_printed"])

    def test_secrets_only_on_the_sealed_page(self):
        page_html, stamp = render(*example(), with_secrets=True)
        for n, section in pages(page_html).items():
            for marker in MARKERS.values():
                (self.assertIn if n == record.SECRET_PAGE else self.assertNotIn)(marker, section, f"page {n}")
        outside = PAGE.sub("", page_html)
        for marker in MARKERS.values():
            self.assertNotIn(marker, outside)
        self.assertTrue(stamp["backup_key_printed"])

    def test_twelve_numbered_pages(self):
        found = pages(render(*example())[0])
        self.assertEqual(sorted(found), list(record.PAGES))
        for n, section in found.items():
            if n > 1:
                self.assertIn(f"Page {n} of 12", section)

    def test_nothing_unfilled_reaches_paper(self):
        for computer in record.RECOVERY_COMPUTERS:
            for n, section in pages(render(*example(succession__recover_on=computer))[0]).items():
                words = visible(section)
                if n == 9:  # the steps themselves: a shell block in braces, PowerShell's $env: and $HOME
                    words = re.sub(r"\{ read|; \}|& \{|snapshots \}|\$env:|\$HOME", "", words)
                for leak in ("None", "$", "{", "}"):
                    self.assertNotIn(leak, words, f"page {n} ({computer})")

    def test_recovery_steps_for_the_familys_computer(self):
        mac = pages(render(*example())[0])[9]
        self.assertIn("brew install restic", mac)
        self.assertIn("a Mac with internet", mac)
        self.assertNotIn("winget", mac)
        windows = pages(render(*example(succession__recover_on="windows"))[0])[9]
        self.assertIn("winget install --exact --id restic.restic", windows)
        self.assertIn("a Windows PC with internet", windows)
        self.assertIn("--target $HOME\\Restore", windows)
        self.assertNotIn("brew", windows)

    def test_recovery_computer_follows_the_adults_devices(self):
        intake, _ = example(succession__recover_on="")
        self.assertEqual(record.recovery_computer(intake), "mac")
        for p in intake["people"]:
            p["devices"] = ["iphone", "windows"]
        self.assertEqual(record.recovery_computer(intake), "windows")
        intake["people"][0]["devices"].append("mac")
        self.assertEqual(record.recovery_computer(intake), "mac")
        with self.assertRaises(ValueError):
            record.recovery_computer(example(succession__recover_on="linux")[0])

    def test_every_field_is_shown(self):
        intake, env = example()
        addr, mods = household.addresses(intake, env)
        fields = record.build_fields(intake, env, addr, mods, TODAY)
        used = {name for _, names in record.page_placeholders(record.template_text()).values() for name in names}
        self.assertEqual(set(fields) - used, record.FRAGMENT_FIELDS)

    def test_a_misspelled_placeholder_stops_the_render(self):
        original = record.template_text
        record.template_text = lambda: original().replace("$runs_it", "$runs_itt")
        try:
            with self.assertRaises(KeyError):
                render(*example())
        finally:
            record.template_text = original

    def test_values_are_escaped(self):
        page_html, _ = render(*example(household__name="The O'Brien & <Sons> household"))
        self.assertIn("The O&#x27;Brien &amp; &lt;Sons&gt; household", page_html)
        self.assertNotIn("<Sons>", page_html)

    def test_missing_values_print_as_blanks_and_are_named(self):
        intake, env = example(household__helper="", network__domain_renews="")
        addr, mods = household.addresses(intake, env)
        gaps = record.missing(record.build_fields(intake, env, addr, mods, TODAY), mods)
        self.assertIn("Helper", gaps)
        self.assertIn("Domain renewal date", gaps)
        sheet = pages(render(intake, env)[0])[4]
        self.assertIn("renews on " + record.BLANK, sheet)

    def test_check_names_the_pages_that_changed(self):
        _, before = render(*example())
        _, same = render(*example())
        self.assertEqual(record.compare(before, same), [])
        _, after = render(*example(network__domain_renews="2028-11-30"))
        self.assertEqual(record.compare(before, after), ["Page 4: Emergency sheet", "Page 6: Accounts and renewals"])
        _, windows = render(*example(succession__recover_on="windows"))
        self.assertEqual(record.compare(before, windows), ["Page 9: Getting the photos back"])
        old = dict(before, template=before["template"] - 1)
        self.assertIn("reprint all", record.compare(old, after)[0])

    def test_fingerprints_ignore_secrets_and_the_date(self):
        intake, env = example()
        _, plain = render(intake, env)
        _, keyed = render(intake, env | {"RESTIC_PASSWORD": "another"}, with_secrets=True)
        addr, mods = household.addresses(intake, env)
        _, later = record.render(intake, env, addr, mods, household.PROMISES, TODAY + datetime.timedelta(days=40),
                                 embed_fonts=False)
        self.assertEqual(plain["pages"], keyed["pages"])
        self.assertEqual(plain["pages"], later["pages"])

    def test_fonts_are_embedded(self):
        page_html, _ = render(*example(), embed_fonts=True)
        self.assertIn("font-family: 'Fraunces'", page_html)
        self.assertNotIn("fonts.googleapis.com", page_html)

    def test_pages_match_the_saved_copies(self):
        found = pages(render(*example())[0])
        GOLDEN.mkdir(exist_ok=True)
        for n, section in found.items():
            path = GOLDEN / f"page-{n:02d}.html"
            if os.environ.get("UPDATE_GOLDEN"):
                path.write_text(section + "\n")
            self.assertEqual(path.read_text(), section + "\n", f"page {n} changed; see the test's docstring")


class ServeTest(unittest.TestCase):
    def test_served_once_from_memory(self):
        results = {}

        def fetch(url):
            with urllib.request.urlopen(url) as r:
                results["first"] = r.read().decode()
            for name, address in (("again", url), ("other", url.rsplit("/", 1)[0] + "/elsewhere")):
                try:
                    urllib.request.urlopen(address)
                except urllib.error.HTTPError as e:
                    results[name] = e.code
                    e.close()
            results["url"] = url

        def wait(served: threading.Event):
            results["served"] = served.is_set()

        record.serve("<p>the record</p>", fetch, wait)
        self.assertEqual(results["first"], "<p>the record</p>")
        self.assertEqual((results["again"], results["other"]), (410, 404))
        self.assertTrue(results["served"])
        self.assertRegex(results["url"], r"^http://127\.0\.0\.1:\d+/[A-Za-z0-9_-]{32}$")
        with self.assertRaises(OSError):
            urllib.request.urlopen(results["url"], timeout=2)


if __name__ == "__main__":
    unittest.main()
