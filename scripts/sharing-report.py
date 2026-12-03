#!/usr/bin/env python3
"""List what a Google Drive shares out and what is shared with it, for the family to mark keep/move/drop.

    obento report sharing <remote:> [--person NAME] [--out-dir DIR] [--rclone PATH]
    python3 -I /opt/obento/scripts/sharing-report.py gdrive: --person Alex

Before anything is deleted from Google, the family decides what happens to each shared item: links other
people use stop working when the file goes. This reads Drive through rclone (read-only; the drive.readonly
sign-in of RUNBOOK step 8 is enough) and writes, in --out-dir:

  sharing-<person>-<date>-shared-out.csv       files and folders the account shares, with whom, and how
  sharing-<person>-<date>-shared-with-me.csv   items others share with the account ("Shared with me")
  sharing-<person>-<date>.md                   both lists, printable, with a Decision column

Needs rclone 1.66 or newer (Drive permissions arrived in 1.65, folder metadata in 1.66). Ubuntu 24.04's
rclone is 1.60, which can't read them: see RUNBOOK "Sharing audit" for a newer copy that leaves the system's
alone. Google Photos has no such API: docs/SHARING-CHECKLIST.md is the guided checklist for it.

--shared-out-json / --shared-with-me-json read saved output of the two rclone commands below instead of
running them:
  rclone lsjson -R -M --drive-metadata-permissions read <remote:>
  rclone lsjson -M --drive-shared-with-me <remote:>
"""
import argparse
import csv
import datetime
import json
import os
import re
import subprocess
import sys

NEEDS = (1, 66)
ROLES = {"reader": "can view", "commenter": "can comment", "writer": "can edit",
         "fileOrganizer": "can organize", "organizer": "can manage", "owner": "owner"}
HEADER_OUT = ["Decision (keep / move / drop)", "Name", "Kind", "Folder", "Shared with", "Items inside"]
HEADER_IN = ["Decision (keep / move / drop)", "Name", "Kind", "Owner", "Size"]


def rclone_version(rclone: str) -> tuple[int, int]:
    try:
        out = subprocess.run([rclone, "version"], capture_output=True, text=True, check=False).stdout
    except FileNotFoundError:
        sys.exit(f"sharing-report: rclone not found ({rclone})")
    m = re.search(r"rclone v(\d+)\.(\d+)", out)
    return (int(m.group(1)), int(m.group(2))) if m else (0, 0)


def lsjson(rclone: str, args: list[str]) -> list[dict]:
    run = subprocess.run([rclone, "lsjson", *args], capture_output=True, text=True, check=False)
    if run.returncode != 0:
        last = (run.stderr.strip().splitlines() or ["no output"])[-1]
        sys.exit(f"sharing-report: 'rclone lsjson {' '.join(args)}' failed: {last}")
    return json.loads(run.stdout or "[]")


def load(path: str) -> list[dict]:
    with open(path) as f:
        return json.load(f)


def permissions(entry: dict) -> list[dict]:
    raw = (entry.get("Metadata") or {}).get("permissions")
    if not raw:
        return []
    perms = json.loads(raw) if isinstance(raw, str) else raw
    return perms if isinstance(perms, list) else [perms]


def who(p: dict) -> tuple[str, str]:
    """(who it's shared with, what they can do) for one Drive permission."""
    role = ROLES.get(p.get("role", ""), p.get("role", "?"))
    kind = p.get("type")
    if kind == "anyone":
        place = "anyone on the web (findable)" if p.get("allowFileDiscovery") else "anyone with the link"
        return place, role
    if kind == "domain":
        return f"anyone at {p.get('domain', '?')}", role
    if p.get("deleted"):
        return "a deleted account", role
    name = p.get("emailAddress") or p.get("displayName") or p.get("id", "?")
    return (f"group {name}" if kind == "group" else name), role


def signature(perms: list[dict]) -> frozenset:
    return frozenset(who(p) for p in perms if p.get("role") != "owner")


def shared_out(entries: list[dict]) -> list[list[str]]:
    """Items with sharing of their own. An item shared exactly like a folder above it is covered by that
    folder's row (Drive repeats a folder's sharing on everything inside it)."""
    sig = {e["Path"]: signature(permissions(e)) for e in entries}
    dirs = {e["Path"] for e in entries if e.get("IsDir")}
    rows, inside = [], {}
    for e in sorted(entries, key=lambda e: e["Path"]):
        s = sig[e["Path"]]
        parts = e["Path"].split("/")
        ancestors = ["/".join(parts[:i]) for i in range(len(parts) - 1, 0, -1)]
        covered = next((a for a in ancestors if a in dirs and sig.get(a) and s <= sig[a]), None)
        if covered:
            inside[covered] = inside.get(covered, 0) + 1
            continue
        if not s:
            continue
        shared = "; ".join(f"{w} ({r})" for w, r in sorted(s))
        rows.append(["", parts[-1], "folder" if e.get("IsDir") else "file", "/".join(parts[:-1]) or "(top)",
                     shared, e["Path"]])
    for row in rows:
        row[5] = str(inside.get(row[5], "")) if row[2] == "folder" else ""
    return rows


def shared_with_me(entries: list[dict]) -> list[list[str]]:
    rows = []
    for e in sorted(entries, key=lambda e: e["Path"].lower()):
        owner = (e.get("Metadata") or {}).get("owner", "")
        size = "" if e.get("IsDir") or int(e.get("Size", -1)) < 0 else f"{int(e['Size']) / 1e6:,.1f} MB"
        rows.append(["", e["Path"], "folder" if e.get("IsDir") else "file", owner, size])
    return rows


def md_table(header: list[str], rows: list[list[str]]) -> str:
    def cell(x: str) -> str:
        return x.replace("|", "\\|").replace("\n", " ")
    lines = ["| " + " | ".join(header) + " |", "|" + "---|" * len(header)]
    lines += ["| " + " | ".join(cell(x) for x in row) + " |" for row in rows]
    return "\n".join(lines)


def markdown(person: str, remote: str, out_rows, in_rows, when: datetime.date) -> str:
    return f"""# Sharing in Google Drive: {person}

{when:%B} {when.day}, {when.year} · read from `{remote}`

Before anything leaves Google, decide what happens to each shared item. When a file is removed from Google,
every link to it stops working, for everyone. Write one word in the first column:

- **keep**: leave it in Google as it is (it stays shared; nothing changes for the people using it).
- **move**: bring it home and share it from there instead. We'll let the people concerned know the new link.
- **drop**: nobody needs it any more; it may go.

## What you share with others ({len(out_rows)})

Folders count once: everything inside a shared folder is shared the same way.

{md_table(HEADER_OUT, out_rows) if out_rows else "Nothing in this Drive is shared."}

## Shared with you ({len(in_rows)})

These belong to other people. **keep** means leave it where it is, **move** means save your own copy at
home, **drop** means you don't need it.

{md_table(HEADER_IN, in_rows) if in_rows else "Nothing is shared with you."}

## Google Photos

Google offers no way to list Photos sharing automatically. Go through the checklist in SHARING-CHECKLIST.md
together, with the same keep / move / drop decisions.
"""


def write_csv(path: str, header: list[str], rows: list[list[str]]) -> None:
    with open(path, "w", newline="") as f:
        w = csv.writer(f)
        w.writerow(header)
        w.writerows(rows)


def main() -> int:
    ap = argparse.ArgumentParser(description="List Drive sharing for the family's keep/move/drop decisions.")
    ap.add_argument("remote", help="the rclone remote for this person's Drive, e.g. gdrive: or gdrive-alex:")
    ap.add_argument("--person", help="name used in the report and file names (default: the remote's name)")
    ap.add_argument("--out-dir", default=".", help="where to write the lists (default: here)")
    ap.add_argument("--rclone", default="rclone", help="rclone to use (1.66 or newer)")
    ap.add_argument("--shared-out-json", help="saved 'rclone lsjson -R -M --drive-metadata-permissions read'")
    ap.add_argument("--shared-with-me-json", help="saved 'rclone lsjson -M --drive-shared-with-me'")
    a = ap.parse_args()
    if ":" not in a.remote:
        sys.exit(f"sharing-report: {a.remote} is not an rclone remote (for example gdrive: or gdrive-alex:)")
    person = a.person or a.remote.split(":", 1)[0] or "drive"
    when = datetime.date.today()

    if not (a.shared_out_json and a.shared_with_me_json):
        version = rclone_version(a.rclone)
        if version < NEEDS:
            sys.exit(f"sharing-report: {a.rclone} is version {version[0]}.{version[1]}; reading Drive sharing "
                     f"needs {NEEDS[0]}.{NEEDS[1]} or newer (RUNBOOK 'Sharing audit' shows how to get it).")
    print(f"Reading what {a.remote} shares (a large Drive takes several minutes) ...", file=sys.stderr)
    out_entries = load(a.shared_out_json) if a.shared_out_json else \
        lsjson(a.rclone, ["-R", "-M", "--drive-metadata-permissions", "read", "--no-mimetype", a.remote])
    print("Reading what is shared with it ...", file=sys.stderr)
    in_entries = load(a.shared_with_me_json) if a.shared_with_me_json else \
        lsjson(a.rclone, ["-M", "--drive-shared-with-me", "--no-mimetype", a.remote])

    if out_entries and not any("Metadata" in e for e in out_entries):
        sys.exit("sharing-report: the listing has no metadata (was it made with -M and "
                 "--drive-metadata-permissions read?)")
    out_rows, in_rows = shared_out(out_entries), shared_with_me(in_entries)
    os.makedirs(a.out_dir, exist_ok=True)
    stem = os.path.join(a.out_dir, f"sharing-{re.sub(r'[^A-Za-z0-9_-]+', '-', person)}-{when.isoformat()}")
    write_csv(f"{stem}-shared-out.csv", HEADER_OUT, out_rows)
    write_csv(f"{stem}-shared-with-me.csv", HEADER_IN, in_rows)
    with open(f"{stem}.md", "w") as f:
        f.write(markdown(person, a.remote, out_rows, in_rows, when))
    print(f"{person}: {len(out_rows)} shared items, {len(in_rows)} shared with them.")
    print(f"Wrote {stem}.md and the two .csv files (open the .csv in a spreadsheet to fill in decisions).")
    return 0


if __name__ == "__main__":
    sys.exit(main())
