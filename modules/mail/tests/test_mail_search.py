"""Tests for reading attachments in mail-search.py (Chat's mail tools): numbering as the mail app does, text of
its own, and scans and photos read by a stand-in vision model, once.

PDFs need Poppler; run them in the image: docker build -t obento-mail-search:test -f search.Dockerfile . &&
docker run --rm -v "$PWD":/m -w /m/tests obento-mail-search:test python -m unittest test_mail_search
Without Poppler the PDF tests are skipped.
"""
import email
import email.policy
import importlib.util
import json
import os
import shutil
import sys
import tempfile
import threading
import unittest
import zlib
from email.message import EmailMessage
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

HERE = Path(__file__).resolve().parent
CACHE = tempfile.mkdtemp()
os.environ.update(MAIL_SEARCH_CACHE=CACHE, MAIL_WEB_URL="https://mail.example.com", MAIL_SEARCH_OCR_WAIT="5")
spec = importlib.util.spec_from_file_location("mail_search", HERE.parent / "mail-search.py")
search = importlib.util.module_from_spec(spec)
spec.loader.exec_module(search)

POPPLER = shutil.which("pdftotext") is not None


def pdf(pages):
    """A PDF whose pages are either text (str) or a scanned picture (None): an image with no text of its own."""
    objects, kids = [], []

    def add(body):
        objects.append(body)
        return len(objects)

    font = add(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>")
    pixels = zlib.compress(bytes(range(256)) * 64)
    image = add(b"<< /Type /XObject /Subtype /Image /Width 128 /Height 128 /ColorSpace /DeviceGray "
                b"/BitsPerComponent 8 /Filter /FlateDecode /Length %d >>\nstream\n" % len(pixels) + pixels + b"\nendstream")
    parent = len(objects) + 2 * len(pages) + 1
    for page in pages:
        if page is None:
            draw = b"q 400 0 0 400 100 200 cm /Im1 Do Q"
        else:
            draw = b"BT /F1 12 Tf 72 720 Td (" + page.encode() + b") Tj ET"
        stream = add(b"<< /Length %d >>\nstream\n" % len(draw) + draw + b"\nendstream")
        kids.append(add(b"<< /Type /Page /Parent %d 0 R /MediaBox [0 0 612 792] /Contents %d 0 R "
                        b"/Resources << /Font << /F1 %d 0 R >> /XObject << /Im1 %d 0 R >> >> >>"
                        % (parent, stream, font, image)))
    add(b"<< /Type /Pages /Kids [" + b" ".join(b"%d 0 R" % k for k in kids) + b"] /Count %d >>" % len(kids))
    catalog = add(b"<< /Type /Catalog /Pages %d 0 R >>" % parent)
    out, offsets = bytearray(b"%PDF-1.4\n"), []
    for n, body in enumerate(objects, 1):
        offsets.append(len(out))
        out += b"%d 0 obj\n" % n + body + b"\nendobj\n"
    xref = len(out)
    out += b"xref\n0 %d\n0000000000 65535 f \n" % (len(objects) + 1)
    out += b"".join(b"%010d 00000 n \n" % o for o in offsets)
    out += b"trailer\n<< /Size %d /Root %d 0 R >>\nstartxref\n%d\n%%%%EOF\n" % (len(objects) + 1, catalog, xref)
    return bytes(out)


def letter():
    """As a phone or Gmail sends one: text and HTML (with its logo) and then the files."""
    msg = EmailMessage()
    msg["Subject"], msg["From"], msg["To"] = "Sponsor letter", "School <office@school.example>", "alex@example.com"
    msg.set_content("The sponsor letter is attached.")
    msg.add_alternative('<p>The sponsor letter is attached.<img src="cid:logo"></p>', subtype="html")
    msg.get_payload()[1].add_related(b"GIF89a", maintype="image", subtype="gif", cid="<logo>", filename="logo.gif")
    msg.add_attachment(b"name,amount\nSam,40\n", maintype="text", subtype="csv", filename="amounts.csv")
    msg.add_attachment(b"\x89PNG fake photo", maintype="image", subtype="png", filename="receipt.png")
    return email.message_from_bytes(msg.as_bytes(), policy=email.policy.default)


class Vision(BaseHTTPRequestHandler):
    """A stand-in vision model: Ollama's /api/chat, reading every picture as the same words."""
    seen = []

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        Vision.seen.append(body)
        reply = json.dumps({"message": {"role": "assistant", "content": f"Read page {len(Vision.seen)}"}}).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(reply)))
        self.end_headers()
        self.wfile.write(reply)

    def log_message(self, *_):
        pass


class Attachments(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), Vision)
        threading.Thread(target=cls.server.serve_forever, daemon=True).start()
        search.OCR_URL = f"http://127.0.0.1:{cls.server.server_address[1]}"

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()

    def setUp(self):
        Vision.seen.clear()

    def test_attachments_are_numbered_as_the_mail_app_numbers_them(self):
        parts = search.attachment_parts(letter())
        # The logo counts (the mail app's links count it too) but isn't listed.
        self.assertEqual([(n, search.attachment_name(p, n), shown) for n, p, shown in parts],
                         [(0, "logo.gif", False), (1, "amounts.csv", True), (2, "receipt.png", True)])
        text, listed = search.body_text(letter())
        self.assertEqual(text, "The sponsor letter is attached.")
        self.assertEqual([line.split(" (")[0] for line in listed], ["[1] amounts.csv", "[2] receipt.png"])
        self.assertEqual(search.attachment_link("Gmail", "7", 2), "https://mail.example.com/attachment/7/2/Gmail?view=1")

    def test_text_files_are_read_as_they_are(self):
        part = dict((n, p) for n, p, _ in search.attachment_parts(letter()))[1]
        self.assertEqual(search.attachment_text(part), ("name,amount\nSam,40\n", None))

    def test_a_forwarded_email_is_read_as_one(self):
        outer = EmailMessage()
        outer.set_content("See below.")
        inner = EmailMessage()
        inner["Subject"] = "Original"
        inner.set_content("Hello from the original.")
        outer.add_attachment(inner)
        msg = email.message_from_bytes(outer.as_bytes(), policy=email.policy.default)
        (number, part, shown), = search.attachment_parts(msg)
        text, note = search.attachment_text(part)
        self.assertTrue(shown and note is None)
        self.assertIn("Subject: Original", text)
        self.assertIn("Hello from the original.", text)

    def test_a_photo_is_read_by_the_vision_model_once(self):
        part = dict((n, p) for n, p, _ in search.attachment_parts(letter()))[2]
        self.assertEqual(search.attachment_text(part), ("Read page 1", None))
        self.assertEqual(Vision.seen[0]["model"], "llamaindex/ocria-1")
        self.assertTrue(Vision.seen[0]["messages"][0]["content"].startswith("Transcribe this Page in markdown"))
        self.assertEqual(search.attachment_text(part), ("Read page 1", None), "the second time comes from the cache")
        self.assertEqual(len(Vision.seen), 1)

    def test_without_a_vision_model_a_photo_says_so(self):
        url, search.OCR_URL = search.OCR_URL, ""
        try:
            msg = EmailMessage()
            msg.add_attachment(b"\x89PNG another", maintype="image", subtype="png", filename="other.png")
            part = search.attachment_parts(email.message_from_bytes(msg.as_bytes(), policy=email.policy.default))[0][1]
            text, note = search.attachment_text(part)
            self.assertIsNone(text)
            self.assertIn("nothing here reads text in pictures", note)
        finally:
            search.OCR_URL = url

    @unittest.skipUnless(POPPLER, "needs Poppler (run in the image)")
    def test_a_pdf_with_text_is_read_without_the_model(self):
        words = "Sponsorship for the school year runs from August 2025 to the end of December 2026, paid monthly."
        part = self.attached(pdf([words, "Signed for Krull, with thanks from the school office. " * 2]))
        text, note = search.attachment_text(part)
        self.assertIsNone(note)
        self.assertIn("runs from August 2025 to the end of December 2026", text)
        self.assertIn("Signed for Krull", text)
        self.assertEqual(Vision.seen, [])

    @unittest.skipUnless(POPPLER, "needs Poppler (run in the image)")
    def test_a_scanned_pdf_is_read_page_by_page_up_to_a_limit(self):
        part = self.attached(pdf([None] * 7))
        text, note = search.attachment_text(part)
        self.assertIsNone(note, text)
        self.assertEqual(len(Vision.seen), search.OCR_PAGES)
        self.assertIn("[page 1]\nRead page 1", text)
        self.assertIn("[read the first 5 of 7 pages; open the file for the rest]", text)
        self.assertEqual([n for n in os.listdir(CACHE) if not n.endswith(".txt")], [], "the pages' pictures are gone")

    @unittest.skipUnless(POPPLER, "needs Poppler (run in the image)")
    def test_a_slow_scan_says_it_is_still_being_read(self):
        wait, search.OCR_WAIT = search.OCR_WAIT, 0
        try:
            part = self.attached(pdf([None, None, "x"]))
            text, note = search.attachment_text(part)
            self.assertIn("being read now", note)
            key = search.hashlib.sha256(search.part_bytes(part)).hexdigest()
            for _ in range(100):
                if search.cached(key) is not None:
                    break
                search.time.sleep(0.1)
            search.OCR_WAIT = wait
            text, note = search.attachment_text(part)
            self.assertIsNone(note)
            self.assertIn("[page 3]", text)
        finally:
            search.OCR_WAIT = wait

    def attached(self, content):
        msg = EmailMessage()
        msg.set_content("Attached.")
        msg.add_attachment(content, maintype="application", subtype="pdf", filename="letter.pdf")
        return search.attachment_parts(email.message_from_bytes(msg.as_bytes(), policy=email.policy.default))[0][1]


if __name__ == "__main__":
    unittest.main()
