#!/usr/bin/env python3
"""The family's verification report: what was in Google, what is kept at home, and why anything isn't.

    obento report migration <settings.toml> [--out report.html]
    python3 -I /opt/obento/scripts/migration-report.py <settings.toml> [--out report.html]

The settings file (migration-report.example.toml) says, per person, where each export and each home copy is:
  photos  Takeout zips or folders -> Immich (API key from a file or an environment variable, never printed),
          or verify-takeout.py's missing.txt
  files   a Google Drive listing (rclone remote, saved 'rclone lsjson -R' output, or the checked copy folder)
          -> OpenCloud (rclone remote or saved listing)
  mail    Gmail Takeout .mbox (or the zip holding it) -> the mail archive's Maildir folder
and lists the household's decisions ([[exception]]): what was left out on purpose, what is still to do.

Writes a printable HTML report with a signature line, a text file listing every item that isn't kept (with
its reason), and a short summary on stdout. Exits 0 when everything is kept or explained, 2 when something
is unexplained or still to do, 1 on a settings error. Reads only: nothing is changed anywhere.

Scale: Takeout zips are read through their table of contents; mbox files and Maildir folders are streamed
header by header, so tens of thousands of files and multi-hundred-GB exports are fine.
"""
import argparse
import datetime
import fnmatch
import glob
import html
import importlib.util
import json
import os
import re
import subprocess
import sys
import tomllib
import unicodedata
import urllib.error
import zipfile
from collections import Counter
from pathlib import Path

HERE = Path(__file__).resolve().parent
SERVICES = ("photos", "files", "mail")
LABELS = {"photos": "Photos", "files": "Files", "mail": "Mail"}
COPY_N = re.compile(r" \(copy \d+\)(?=\.[^./]*$|$)")
SHOW = 100     # unexplained items shown in the printed report; all are in the items file
EXAMPLES = 5   # examples shown per explained group


def _load(name: str, path: Path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


# The same inventory as verify-takeout.py, and the same message identity and spam/trash rule as the import.
takeout = _load("verify_takeout", HERE / "verify-takeout.py")
mailimport = _load("mail_import", HERE.parent / "modules" / "mail" / "mail-import.py")


class SettingsError(Exception):
    pass


# ---------------------------------------------------------------------------------------------- results

class Group:
    """Items that aren't kept, for one reason."""

    def __init__(self, reason: str, pending: bool):
        self.reason, self.pending, self.count, self.items = reason, pending, 0, []

    def add(self, label: str | None, n: int = 1) -> None:
        self.count += n
        if label is not None:
            self.items.append(label)


class Result:
    """One row of the report: one service of one person (one account for mail). Invariant:
    found = kept + explained + pending + unexplained."""

    def __init__(self, person: str, service: str, account: str):
        self.person, self.service, self.account = person, service, account
        self.found = self.kept = 0
        self.groups: dict[tuple[str, bool], Group] = {}
        self.unexplained: list[str] = []
        self.notes: list[str] = []
        self.sources: list[str] = []
        self.error: str | None = None

    def group(self, reason: str, pending: bool) -> Group:
        return self.groups.setdefault((reason, pending), Group(reason, pending))

    @property
    def explained(self) -> int:
        return sum(g.count for g in self.groups.values() if not g.pending)

    @property
    def pending(self) -> int:
        return sum(g.count for g in self.groups.values() if g.pending)

    @property
    def title(self) -> str:
        label = LABELS[self.service]
        return f"{label} ({self.account})" if self.account else label

    def check(self) -> None:
        total = self.kept + self.explained + self.pending + len(self.unexplained)
        assert total == self.found, f"{self.person} {self.title}: {total} != {self.found}"

    def sentence(self) -> str:
        if self.error:
            return f"{self.title}: not checked. {self.error}"
        if self.found == 0:
            return f"{self.title}: nothing found in the export."
        if self.kept == self.found:
            return f"{self.title}: all {self.found:,} kept."
        parts = [f"{self.title}: {self.kept:,} of {self.found:,} kept."]
        if self.explained:
            parts.append(f"{self.explained:,} explained below.")
        if self.pending:
            parts.append(f"{self.pending:,} still to do.")
        if self.unexplained:
            parts.append(f"{len(self.unexplained):,} not found at home yet.")
        return " ".join(parts)

    @property
    def settled(self) -> bool:
        return not self.error and not self.pending and not self.unexplained


# ------------------------------------------------------------------------------------------- exceptions

class Exceptions:
    """The household's decisions from [[exception]]: each explains (or marks as still to do) the items it
    matches, adds items no listing shows (count), or is a note."""

    def __init__(self, entries: list[dict]):
        self.entries = []
        for n, e in enumerate(entries, 1):
            if e.get("service") not in SERVICES:
                raise SettingsError(f"[[exception]] {n}: service must be one of {', '.join(SERVICES)}")
            if not e.get("reason"):
                raise SettingsError(f"[[exception]] {n}: give a reason")
            if e.get("status", "explained") not in ("explained", "pending"):
                raise SettingsError(f"[[exception]] {n}: status is 'explained' or 'pending'")
            for k in ("match", "labels"):
                if isinstance(e.get(k), str):
                    e[k] = [e[k]]
            self.entries.append(e)

    def applying(self, result: Result) -> list[dict]:
        return [e for e in self.entries
                if e["service"] == result.service
                and e.get("person", result.person).lower() == result.person.lower()
                and e.get("account", result.account).lower() == (result.account or "").lower()]

    @staticmethod
    def _matches(e: dict, rel: str, no_ext: bool, labels: set[str]) -> bool:
        if not (e.get("match") or e.get("no_extension") or e.get("labels")):
            return False
        if e.get("no_extension") and not no_ext:
            return False
        if e.get("labels") and not ({x.lower() for x in e["labels"]} & labels):
            return False
        if e.get("match"):
            return any(fnmatch.fnmatchcase(rel.lower(), p.lower()) for p in e["match"])
        return True

    def settle(self, result: Result, missing: list[tuple[str, str, bool, set[str]]]) -> None:
        """missing: (label shown, path matched against, has no extension, Gmail labels) per item not kept."""
        rules = self.applying(result)
        for label, rel, no_ext, labels in missing:
            rule = next((e for e in rules if self._matches(e, rel, no_ext, labels)), None)
            if rule is None:
                result.unexplained.append(label)
            else:
                result.group(rule["reason"], rule.get("status") == "pending").add(label)
        for e in rules:
            if e.get("count") is not None and not (e.get("match") or e.get("no_extension") or e.get("labels")):
                result.found += int(e["count"])
                result.group(e["reason"], e.get("status") == "pending").add(None, int(e["count"]))
            elif not (e.get("match") or e.get("no_extension") or e.get("labels")):
                result.notes.append(e["reason"])


# ----------------------------------------------------------------------------------------------- photos

def read_secret(cfg: dict, file_key: str, env_key: str, env_file: dict) -> str | None:
    if cfg.get(file_key):
        try:
            return Path(os.path.expanduser(cfg[file_key])).read_text().strip()
        except OSError as e:
            raise SettingsError(f"can't read {cfg[file_key]}: {e.strerror}")
    name = cfg.get(env_key)
    if name:
        return os.environ.get(name) or env_file.get(name)
    return None


def expand(patterns, what: str) -> list[str]:
    if isinstance(patterns, str):
        patterns = [patterns]
    paths = []
    for p in patterns or []:
        found = sorted(glob.glob(os.path.expanduser(p)))
        if not found:
            raise SettingsError(f"{what}: nothing at {p}")
        paths.extend(found)
    return paths


def plural(n: int, one: str, many: str) -> str:
    return f"{n:,} {one if n == 1 else many}"


def shown(item) -> str:
    """A Takeout item as the report shows it: 'takeout-001.zip: Takeout/Google Photos/...'."""
    if item.path.endswith(":" + item.rel):
        return f"{os.path.basename(item.path[:-len(item.rel) - 1])}: {item.rel}"
    return item.rel


def check_photos(result: Result, cfg: dict, settings: dict, rules: Exceptions) -> None:
    sources = expand(cfg.get("takeout"), "photos takeout")
    if not sources:
        raise SettingsError("photos: set takeout = [the Takeout zips or folders]")
    result.sources.append("Google Takeout: " + ", ".join(os.path.basename(s.rstrip("/")) for s in sources))
    seen, _per_year, total_bytes, listed = takeout.takeout_inventory(sources)
    result.found = len(seen)
    if listed > len(seen):
        result.notes.append(f"The export listed {plural(listed - len(seen), 'photo or video', 'photos and videos')}"
                            " a second time (once per album); each is counted once.")
    edited = sum(1 for i in seen.values() if re.search(r"-edited(\(\d+\))?\.[^.]+$", i.name, re.I))
    if edited:
        result.notes.append(f"Of these, {plural(edited, 'is an edited version', 'are edited versions')} Google "
                            "kept next to the original; each is counted on its own.")
    result.notes.append(f"Size of the export's photos and videos: {total_bytes / 1e9:,.1f} GB.")

    if cfg.get("missing_file"):
        path = os.path.expanduser(cfg["missing_file"])
        lines = [x for x in Path(path).read_text().splitlines() if x.strip()]
        result.sources.append(f"At home: Immich, as checked by verify-takeout.py ({os.path.basename(path)})")
        by_path = {i.path: i for i in seen.values()}
        missing = [(shown(by_path[x]), by_path[x].rel, by_path[x].no_ext, set()) if x in by_path
                   else (x, x, not os.path.splitext(x)[1], set()) for x in lines]
    else:
        env_file = settings["env"]
        key = read_secret(cfg, "immich_key_file", "immich_key_env", env_file)
        if not key:
            raise SettingsError("photos: set immich_key_file or immich_key_env (or missing_file)")
        url = cfg.get("immich_url") or os.environ.get("IMMICH_URL") or env_file.get("IMMICH_URL") \
            or "http://localhost:2283"
        try:
            names = takeout.immich_assets(url, key, progress=sys.stderr.isatty())
        except urllib.error.HTTPError as e:
            raise SettingsError(f"Immich answered {e.code} {e.reason} (check the API key)")
        except (urllib.error.URLError, OSError) as e:
            raise SettingsError(f"couldn't reach Immich at {url}: {getattr(e, 'reason', e)}")
        held = sum(names.values())
        result.sources.append(f"At home: Immich ({held:,} photos and videos in this account)")
        missing = [(shown(i), i.rel, i.no_ext, set()) for i in takeout.missing_items(seen, names)]
    result.kept = result.found - len(missing)
    rules.settle(result, missing)


# ------------------------------------------------------------------------------------------------ files

def nfc(path: str) -> str:
    return unicodedata.normalize("NFC", path).strip("/")


def listing(source: str, rclone: str) -> tuple[Counter, dict[str, int], str]:
    """Files in a listing: (count per path, size per path (-1 unknown), where it came from). The source is
    an rclone remote ('gdrive:' or 'opencloud:Google Drive'), saved 'rclone lsjson -R' output (.json), or a
    folder."""
    expanded = os.path.expanduser(source)
    if os.path.isdir(expanded):
        counts, sizes = Counter(), {}
        for d, _, files in os.walk(expanded):
            for fn in files:
                p = os.path.join(d, fn)
                rel = nfc(os.path.relpath(p, expanded).replace(os.sep, "/"))
                counts[rel] += 1
                try:
                    sizes[rel] = os.path.getsize(p)
                except OSError:
                    sizes[rel] = -1
        return counts, sizes, f"the folder {source}"
    if expanded.endswith(".json") and os.path.isfile(expanded):
        with open(expanded) as f:
            entries = json.load(f)
        origin = f"a saved listing ({os.path.basename(expanded)})"
    elif ":" in source:
        cmd = [rclone, "lsjson", "-R", "--files-only", "--no-mimetype", "--no-modtime", source]
        try:
            run = subprocess.run(cmd, capture_output=True, text=True, check=False)
        except FileNotFoundError:
            raise SettingsError(f"files: rclone not found ({rclone})")
        if run.returncode != 0:
            last = (run.stderr.strip().splitlines() or ["no output"])[-1]
            raise SettingsError(f"files: 'rclone lsjson {source}' failed: {last}")
        entries = json.loads(run.stdout or "[]")
        origin = f"rclone listing of {source}"
    else:
        raise SettingsError(f"files: {source} is not a folder, a .json listing or an rclone remote")
    counts, sizes = Counter(), {}
    for e in entries:
        if e.get("IsDir"):
            continue
        rel = nfc(e["Path"])
        counts[rel] += 1
        sizes[rel] = int(e.get("Size", -1))
    return counts, sizes, origin


def check_files(result: Result, cfg: dict, settings: dict, rules: Exceptions) -> None:
    if not cfg.get("google") or not cfg.get("home"):
        raise SettingsError("files: set google = (Drive listing) and home = (OpenCloud listing)")
    rclone = settings["rclone"]
    g_counts, g_sizes, g_origin = listing(cfg["google"], rclone)
    h_counts, h_sizes, h_origin = listing(cfg["home"], rclone)
    result.sources += [f"Google: {g_origin}", f"At home: {h_origin}"]
    result.found = sum(g_counts.values())

    # Google lets one folder hold several different files with the same name; a copy made with rclone
    # keeps the extra ones as "name (copy N).ext".
    copies = Counter(COPY_N.sub("", p) for p in h_counts if COPY_N.search(p))
    missing, kept = [], 0
    for path, n in sorted(g_counts.items()):
        here = h_counts.get(path, 0)
        if here and n == 1 and g_sizes[path] >= 0 and h_sizes.get(path, -1) >= 0 \
                and g_sizes[path] != h_sizes[path]:
            missing.append((f"{path} (different size at home)", path, False, set()))
            continue
        have = min(n, here + copies.get(path, 0)) if here else 0
        kept += have
        missing += [(path, path, False, set())] * (n - have)
    result.kept = kept
    same_name = sum(1 for n in g_counts.values() if n > 1)
    renamed = sum(1 for p in h_counts if COPY_N.search(p))
    if same_name:
        result.notes.append(f"In Google, {plural(same_name, 'name', 'names')} each held several different "
                            "files; the extra versions are kept at home as \"name (copy N)\".")
    elif renamed:
        result.notes.append(f"{plural(renamed, 'file is', 'files are')} kept at home as \"name (copy N)\": "
                            "Google held several different files under the same name.")
    rules.settle(result, missing)


# ------------------------------------------------------------------------------------------------- mail

def _headers(lines: list[bytes]):
    return mailimport.HEADERS.parsebytes(b"".join(lines))


def mbox_messages(path: str):
    """Header block of every message in an mbox (a file, or the .mbox inside a Takeout zip), streamed.
    A line starting with 'From ' starts a message, as for Python's mailbox module (which the import uses)."""
    if zipfile.is_zipfile(path):
        with zipfile.ZipFile(path) as z:
            members = [m for m in z.namelist() if m.lower().endswith(".mbox")]
            for m in members:
                with z.open(m) as f:
                    yield from _split_mbox(f)
        return
    with open(path, "rb") as f:
        yield from _split_mbox(f)


def _split_mbox(f):
    header, in_header, started = [], False, False
    for line in f:
        if line.startswith(b"From "):
            if started:
                yield _headers(header)
            header, in_header, started = [], True, True
        elif in_header:
            if line in (b"\n", b"\r\n"):
                in_header = False
            else:
                header.append(line)
    if started:
        yield _headers(header)


def maildir_identities(folder: str) -> tuple[set, int]:
    """Identities of the messages in a Maildir folder and the folders under it (cur and new)."""
    ids, count = set(), 0
    for d, dirs, files in os.walk(folder):
        if os.path.basename(d) not in ("cur", "new"):
            continue
        dirs.clear()
        for fn in files:
            try:
                with open(os.path.join(d, fn), "rb") as f:
                    lines = []
                    for line in f:
                        if line in (b"\n", b"\r\n"):
                            break
                        lines.append(line)
            except OSError:
                continue
            ids.add(mailimport.identity(_headers(lines)))
            count += 1
    return ids, count


def describe(headers) -> str:
    when = (headers.get("Date") or "no date").strip()
    sender = (headers.get("From") or "").strip()
    subject = " ".join((headers.get("Subject") or "(no subject)").split())
    return f"{when} | {sender[:60]} | {subject[:80]}"


def check_mail(result: Result, cfg: dict, settings: dict, rules: Exceptions) -> None:
    sources = expand(cfg.get("takeout"), "mail takeout")
    if not sources or not cfg.get("archive"):
        raise SettingsError("mail: set takeout = (the .mbox or its zip) and archive = (the Maildir folder)")
    archive = os.path.expanduser(cfg["archive"])
    if not os.path.isdir(archive):
        raise SettingsError(f"mail: no folder {archive}")
    if not os.access(archive, os.R_OK | os.X_OK):
        raise SettingsError(f"mail: can't read {archive} (run as its owner or with sudo)")
    home, held = maildir_identities(archive)
    result.sources += ["Google Takeout: " + ", ".join(os.path.basename(s) for s in sources),
                       f"At home: the mail archive ({held:,} messages in {archive})"]
    seen, missing = set(), []
    for path in sources:
        for headers in mbox_messages(path):
            result.found += 1
            if mailimport.labels(headers) & mailimport.SKIP_LABELS:
                result.group("In Gmail's Spam or Trash: left out on purpose.", False).add(None)
                continue
            ident = mailimport.identity(headers)
            if ident in seen:
                result.group("The same message more than once in the export (same Message-ID): kept once.",
                             False).add(None)
                continue
            seen.add(ident)
            if ident in home:
                result.kept += 1
            else:
                missing.append((describe(headers), (headers.get("Message-ID") or "").strip(), False,
                                mailimport.labels(headers)))
    rules.settle(result, missing)


# ----------------------------------------------------------------------------------------------- report

CHECKS = {"photos": check_photos, "files": check_files, "mail": check_mail}


def load_settings(path: str) -> dict:
    try:
        with open(path, "rb") as f:
            raw = tomllib.load(f)
    except OSError as e:
        raise SettingsError(f"can't read {path}: {e.strerror}")
    except tomllib.TOMLDecodeError as e:
        raise SettingsError(f"{path}: {e}")
    people = raw.get("person") or []
    if not people or any(not p.get("name") for p in people):
        raise SettingsError(f"{path}: add a [[person]] with a name for each family member")
    env_path = os.path.expanduser(raw.get("env_file", "/etc/obento/.env"))
    env = takeout.load_env(env_path) if os.access(env_path, os.R_OK) else {}
    return {"household": raw.get("household", "Your family"), "people": people, "env": env,
            "rclone": raw.get("rclone", "rclone"), "prepared_by": raw.get("prepared_by", ""),
            "exceptions": Exceptions(raw.get("exception") or [])}


def run_checks(settings: dict) -> list[Result]:
    results = []
    for person in settings["people"]:
        for service in SERVICES:
            sections = person.get(service) or []
            if isinstance(sections, dict):
                sections = [sections]
            for cfg in sections:
                result = Result(person["name"], service, cfg.get("account", ""))
                print(f"Checking {person['name']}: {result.title} ...", file=sys.stderr)
                try:
                    CHECKS[service](result, cfg, settings, settings["exceptions"])
                    result.check()
                except (SettingsError, OSError, ValueError, zipfile.BadZipFile) as e:
                    fresh = Result(result.person, service, result.account)
                    fresh.error = str(e)
                    result = fresh
                results.append(result)
    return results


CSS = """
:root { --paper: #faf7f2; --ink: #1f1d1a; --muted: #6b655c; --line: #ddd5c8; --accent: #2f3a6b; }
* { box-sizing: border-box; }
body { margin: 0; background: var(--paper); color: var(--ink);
       font: 15px/1.55 -apple-system, "Helvetica Neue", Arial, sans-serif; }
main { max-width: 46rem; margin: 0 auto; padding: 2.5rem 1rem 4rem; }
h1, h2, h3 { font-family: Georgia, "Times New Roman", serif; font-weight: normal; line-height: 1.25; }
h1 { font-size: 1.9rem; margin: 0 0 .25rem; }
h2 { font-size: 1.35rem; margin: 2.5rem 0 .75rem; padding-bottom: .3rem; border-bottom: 1px solid var(--line); }
h3 { font-size: 1.1rem; margin: 1.75rem 0 .4rem; }
.meta, .muted, .sources { color: var(--muted); }
.sources { font-size: .85rem; margin: .25rem 0 .5rem; }
.summary { list-style: none; padding: 0; }
.summary li { padding: .45rem 0; border-bottom: 1px solid var(--line); }
.state { font-weight: 600; color: var(--accent); }
.todo { font-weight: 600; color: #8a2b1f; }
ul.items { font-size: .85rem; font-family: ui-monospace, Menlo, monospace; word-break: break-all; }
.sign { margin-top: 3rem; page-break-inside: avoid; }
.sign p.line { margin: 2.2rem 0 0; border-top: 1px solid var(--ink); padding-top: .3rem; width: 70%; }
@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) {
  --paper: #1b1a18; --ink: #eeeae3; --muted: #a59e92; --line: #3a3732; --accent: #9fb0ff; } }
@media print { :root { --paper: #fff; --ink: #000; --muted: #444; }
  main { max-width: none; padding: 0; } h2 { page-break-after: avoid; } }
"""


def render_html(settings: dict, results: list[Result], items_file: str, when: datetime.date) -> str:
    e = html.escape
    ready = all(r.settled for r in results)
    out = ["<!doctype html><html lang='en'><head><meta charset='utf-8'>",
           "<meta name='viewport' content='width=device-width, initial-scale=1'>",
           f"<title>Verification report</title><style>{CSS}</style></head><body><main>",
           "<h1>Verification report</h1>",
           f"<p class='meta'>{e(settings['household'])} &middot; {when:%B} {when.day}, {when.year}"
           + (f" &middot; prepared by {e(settings['prepared_by'])}" if settings["prepared_by"] else "")
           + "</p>",
           "<p>This page compares what was in your Google account with what is now kept at home, person by "
           "person. Every item is either kept, or listed below with the reason it isn't. Nothing is removed "
           "from Google until you have read and signed it.</p>"]
    if ready:
        out.append("<p class='state'>Everything is kept at home or explained. Ready to sign.</p>")
    else:
        out.append("<p class='todo'>Not ready to sign yet: some items are still to do or not found at home. "
                   "They are listed below.</p>")

    for person in settings["people"]:
        name = person["name"]
        rows = [r for r in results if r.person == name]
        out.append(f"<h2>{e(name)}</h2>")
        if not rows:
            out.append("<p class='muted'>Nothing to check for this person.</p>")
            continue
        out.append("<ul class='summary'>" + "".join(
            f"<li{'' if r.settled else ' class=todo'}>{e(r.sentence())}</li>" for r in rows) + "</ul>")
        for r in rows:
            if r.error:
                continue
            out.append(f"<h3>{e(r.title)}</h3>")
            out.append("<div class='sources'>" + "<br>".join(e(s) for s in r.sources) + "</div>")
            for note in r.notes:
                out.append(f"<p>{e(note)}</p>")
            for g in sorted(r.groups.values(), key=lambda g: (g.pending, -g.count)):
                label = "Still to do" if g.pending else "Explained"
                out.append(f"<p><strong>{label}: {g.count:,}.</strong> {e(g.reason)}</p>")
                if g.items:
                    shown = g.items[:EXAMPLES]
                    more = g.count - len(shown)
                    out.append("<ul class='items'>" + "".join(f"<li>{e(x)}</li>" for x in shown)
                               + (f"<li>and {more:,} more</li>" if more > 0 else "") + "</ul>")
            if r.unexplained:
                out.append(f"<p class='todo'>Not found at home yet: {len(r.unexplained):,}.</p>")
                shown = r.unexplained[:SHOW]
                more = len(r.unexplained) - len(shown)
                out.append("<ul class='items'>" + "".join(f"<li>{e(x)}</li>" for x in shown)
                           + (f"<li>and {more:,} more</li>" if more > 0 else "") + "</ul>")
    out.append(f"<p class='muted'>Every item that isn't kept is listed with its reason in "
               f"{e(os.path.basename(items_file))}.</p>")
    out.append("<section class='sign'><h2>Signatures</h2><p>"
               "We have gone through these numbers together. With this page signed, the photos, files and "
               "mail counted as kept may be removed from Google.</p>")
    for person in settings["people"]:
        out.append(f"<p class='line'>{e(person['name'])} &middot; signature and date</p>")
    out.append("<p class='line'>Checked by &middot; signature and date</p></section></main></body></html>")
    return "\n".join(out)


def write_items(path: str, results: list[Result]) -> None:
    with open(path, "w") as f:
        for r in results:
            f.write(f"# {r.person}: {r.sentence()}\n")
            for g in r.groups.values():
                state = "still to do" if g.pending else "explained"
                for x in g.items:
                    f.write(f"{state}\t{g.reason}\t{x}\n")
                if g.count > len(g.items):
                    f.write(f"{state}\t{g.reason}\t({g.count - len(g.items):,} not listed individually)\n")
            for x in r.unexplained:
                f.write(f"not found\t\t{x}\n")


def main() -> int:
    ap = argparse.ArgumentParser(description="Write the family's verification report (photos, files, mail).")
    ap.add_argument("settings", help="settings file (see migration-report.example.toml)")
    ap.add_argument("--out", help="HTML report to write (default migration-report-<date>.html here)")
    a = ap.parse_args()
    when = datetime.date.today()
    out = a.out or f"migration-report-{when.isoformat()}.html"
    items = re.sub(r"\.html?$", "", out) + "-items.txt"
    try:
        settings = load_settings(a.settings)
    except SettingsError as err:
        print(f"migration-report: {err}", file=sys.stderr)
        return 1
    results = run_checks(settings)
    write_items(items, results)
    with open(out, "w") as f:
        f.write(render_html(settings, results, items, when))
    for person in settings["people"]:
        print(person["name"])
        for r in results:
            if r.person == person["name"]:
                print(f"  {r.sentence()}")
    print(f"\nWrote {out} (print it for the family to sign) and {items}.")
    if all(r.settled for r in results):
        print("Everything is kept or explained.")
        return 0
    print("Not ready to sign: some items are still to do, not found at home, or not checked.")
    return 2


if __name__ == "__main__":
    sys.exit(main())
