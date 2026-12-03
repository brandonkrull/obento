#!/usr/bin/env python3
"""
Verify a Google Photos (or iCloud, or any folder) -> Immich migration against an INDEPENDENT inventory.

Lesson from the Akita article: his copy tool reported success while silently skipping
~900 GB. Don't trust the importer; count the source yourself and diff it.

Usage:
  python3 -I scripts/verify-takeout.py <Takeout folder or zip>... [--env /etc/obento/.env]
                                       [--key-file FILE] [--url URL] [--out missing.txt]

What it does:
  1. Reads the source: extracted folders, the Takeout zips themselves (only their table of contents is read,
     so a multi-hundred-GB export takes seconds; a folder's zips are read too), an iCloud download folder, or
     any folder of photos. Collects unique media files by filename + size; Takeout lists a photo again in
     every album it's in. Files without a usable extension count when their first bytes show a photo or
     video: Takeout exports many Live Photo clips that way, and 'obento migrate photos' uploads them as
     "<name>.MOV", so either name counts as found.
  2. Pulls every asset's original filename from the Immich API, hidden ones included (a Live Photo's clip is
     hidden once it's paired with its photo). Immich shows a key only its own account's photos, so use the
     key of the person whose photos these are: --key-file, IMMICH_API_KEY in the environment, or the --env
     file; never printed.
  3. Prints totals per year and writes missing.txt listing files Immich doesn't have.
Do NOT cancel Google One until missing.txt is empty (or every entry is explained) AND one
full off-site backup has completed. scripts/migration-report.py uses the same inventory for the
family's verification report.
"""
import argparse, importlib.util, os, re, sys, zipfile
from collections import Counter

_spec = importlib.util.spec_from_file_location(
    "takeout_media", os.path.join(os.path.dirname(os.path.abspath(__file__)), "takeout_media.py"))
tm = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(tm)

MEDIA = tm.MEDIA
# "Photos from 2019" in Takeout, ".../2019/06/14" in an iCloud download
YEAR = re.compile(r"(?:Photos from |(?:^|/))((?:19|20)\d{2})(?:/|$)")


class Item:
    """One media file in the source. path is how to find it (a folder path, or zip:member); rel is its path
    inside the Takeout ('/'-separated; the member name for a zip), which exception patterns match. names are
    the lowercased filenames Immich may hold it under; no_ext marks a file recognised by its first bytes."""
    __slots__ = ("path", "rel", "name", "size", "year", "no_ext", "names")

    def __init__(self, path, rel, size, no_ext=False, names=None):
        self.path, self.rel, self.size, self.no_ext = path, rel, size, no_ext
        self.name = rel.rsplit("/", 1)[-1]
        self.names = names or [self.name.lower()]
        m = YEAR.search(rel.rsplit("/", 1)[0] if "/" in rel else "")
        self.year = m.group(1) if m else None


def load_env(path):
    env = {}
    if not os.path.isfile(path):
        return env
    with open(path) as f:
        for line in f:
            line = line.strip()
            if line and not line.startswith("#") and "=" in line:
                k, v = line.split("=", 1)
                env[k.strip()] = v.strip().strip('"').strip("'")
    return env


def _item(e):
    """An Item for a media entry from takeout_media.entries(), or None if it isn't a photo or video."""
    rel = e.member if e.zip_path else e.rel.replace(os.sep, "/")
    if os.path.splitext(e.name)[1].lower() in MEDIA:
        return Item(e.path, rel, e.size)
    if not tm.needs_sniff(e.name):
        return None
    kind = tm.sniff(e.head())
    if not kind:
        return None
    # 'obento migrate photos' uploads it as name + extension; another importer may have kept the name.
    return Item(e.path, rel, e.size, True, [tm.staged_name(e.name, kind[0]).lower(), e.name.lower()])


def scan(sources):
    """Every media entry in the given folders and zips, duplicates included."""
    for src in sources:
        if not (os.path.isdir(src) or zipfile.is_zipfile(src)):
            raise SystemExit(f"{src}: neither a folder nor a zip file")
        for e in tm.entries(src):
            item = _item(e)
            if item:
                yield item


def takeout_inventory(sources):
    """Unique media by (lowercased name, size), preferring the 'Photos from YYYY' copy.
    Returns (seen, per_year, total_bytes, listed), listed being the entries before duplicates were merged."""
    if isinstance(sources, str):
        sources = [sources]
    seen, per_year, total_bytes, listed = {}, Counter(), 0, 0
    for item in scan(sources):
        listed += 1
        key = (item.name.lower(), item.size)
        if key in seen:
            if item.year and not seen[key].year:
                seen[key] = item
            continue
        seen[key] = item
        total_bytes += item.size
    for item in seen.values():
        per_year[item.year or "albums-only"] += 1
    return seen, per_year, total_bytes, listed


def immich_assets(url, key, progress=True):
    """Counter of lowercased original filenames of every asset the key's account owns, hidden ones included."""
    return Counter((a.get("originalFileName") or "").lower() for a in tm.search_assets(url, key, progress))


def missing_items(seen, names):
    """The items Immich has no asset for (matched by any of their names, each asset used once)."""
    remaining = Counter(names)
    missing = []
    for item in sorted(seen.values(), key=lambda i: i.path):
        for n in item.names:
            if remaining[n] > 0:
                remaining[n] -= 1
                break
        else:
            missing.append(item)
    return missing


def main():
    ap = argparse.ArgumentParser(description="Compare a Google Photos Takeout (or any photo folder) with Immich.")
    ap.add_argument("takeout", nargs="+", help="extracted Takeout folder(s), Takeout zip(s), or photo folders")
    ap.add_argument("--env", default="/etc/obento/.env")
    ap.add_argument("--key-file", help="file holding the person's Immich API key (instead of IMMICH_API_KEY)")
    ap.add_argument("--url", help="Immich address (default: IMMICH_URL, else from --env, else http://localhost:2283)")
    ap.add_argument("--out", default="missing.txt")
    a = ap.parse_args()
    env = load_env(a.env)
    url = a.url or os.environ.get("IMMICH_URL") or env.get("IMMICH_URL") or "http://localhost:2283"
    if a.key_file:
        with open(a.key_file) as f:
            key = f.read().strip()
    else:
        key = os.environ.get("IMMICH_API_KEY") or env.get("IMMICH_API_KEY")
    if not key:
        sys.exit("Set IMMICH_API_KEY in your .env (Immich > Account Settings > API Keys), or use --key-file.")

    print(f"Scanning: {', '.join(a.takeout)} ...")
    seen, per_year, total_bytes, listed = takeout_inventory(a.takeout)
    sniffed = Counter(os.path.splitext(i.names[0])[1].upper() for i in seen.values() if i.no_ext)
    print(f"  {len(seen)} unique media files, {total_bytes/1e9:.1f} GB ({listed - len(seen)} album copies merged)")
    if sniffed:
        print("  of which without a usable extension (counted as <name>.<real type>): " +
              ", ".join(f"{n} {ext[1:]}" for ext, n in sorted(sniffed.items())))
    print("Querying Immich ...")
    names = immich_assets(url, key)
    missing = missing_items(seen, names)

    print("\nFiles per year:")
    for y in sorted(per_year):
        print(f"  {y}: {per_year[y]}")
    print(f"\nSource unique media  : {len(seen)}")
    print(f"Immich assets        : {sum(names.values())}")
    print(f"Missing from Immich  : {len(missing)}")
    with open(a.out, "w") as f:
        f.write("\n".join(i.path for i in missing))
    print(f"Wrote {a.out}")
    if missing:
        print("Run 'obento migrate photos' again for these, or inspect them (corrupt? unsupported format?).")
        sys.exit(2)
    print("All media accounted for. Next: confirm one full B2 backup, then cancel Google One.")


if __name__ == "__main__":
    main()
