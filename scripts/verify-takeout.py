#!/usr/bin/env python3
"""
Verify a Google Photos -> Immich migration against an INDEPENDENT inventory.

Lesson from the Akita article: his copy tool reported success while silently skipping
~900 GB. Don't trust the importer; count the source yourself and diff it.

Usage:
  python3 -I scripts/verify-takeout.py <Takeout folder or zip>... [--env /etc/obento/.env]
                                       [--key-file FILE] [--out missing.txt]

What it does:
  1. Reads the Takeout: extracted folders, or the zips themselves (only their table of contents is read,
     so a multi-hundred-GB export takes seconds). Collects unique media files by filename + size; Takeout
     lists a photo again in every album it's in. Files without an extension (often Live Photo clips) count
     when their first bytes show a photo or video.
  2. Pulls every asset's original filename from the Immich API (key from --key-file, IMMICH_API_KEY in the
     environment, or the --env file; never printed).
  3. Prints totals per year and writes missing.txt listing files Immich doesn't have.
Do NOT cancel Google One until missing.txt is empty (or every entry is explained) AND one
full off-site backup has completed. scripts/migration-report.py uses the same inventory for the
family's verification report.
"""
import argparse, json, os, re, sys, urllib.request, zipfile
from collections import Counter

MEDIA = {".jpg", ".jpeg", ".png", ".heic", ".heif", ".gif", ".webp", ".tif", ".tiff", ".bmp",
         ".dng", ".cr2", ".nef", ".arw", ".raf", ".orf", ".rw2",
         ".mp4", ".mov", ".m4v", ".3gp", ".avi", ".mkv", ".mts", ".m2ts", ".webm", ".mpg"}
YEAR = re.compile(r"Photos from (\d{4})")


class Item:
    """One media file in the Takeout. path is how to find it (a folder path, or zip:member); rel is its
    path inside the Takeout, which exception patterns match."""
    __slots__ = ("path", "rel", "name", "size", "year", "no_ext")

    def __init__(self, path, rel, size, no_ext=False):
        self.path, self.rel, self.size, self.no_ext = path, rel, size, no_ext
        self.name = rel.rsplit("/", 1)[-1]
        m = YEAR.search(rel)
        self.year = m.group(1) if m else None


def load_env(path):
    env = {}
    with open(path) as f:
        for line in f:
            line = line.strip()
            if line and not line.startswith("#") and "=" in line:
                k, v = line.split("=", 1)
                env[k.strip()] = v.strip().strip('"').strip("'")
    return env


def looks_like_media(head):
    """A file without an extension: a photo or video by its first bytes (Live Photo clips are QuickTime)."""
    return head[4:8] == b"ftyp" or head.startswith(b"\xff\xd8\xff") or head.startswith(b"\x89PNG")


def _is_media(name, read_head):
    ext = os.path.splitext(name)[1].lower()
    if ext in MEDIA:
        return True, False
    if ext or name.startswith("."):
        return False, False
    try:
        return looks_like_media(read_head()), True
    except (OSError, zipfile.BadZipFile, RuntimeError, ValueError):
        return False, False


def _scan_folder(root):
    for d, _, files in os.walk(root):
        for fn in files:
            p = os.path.join(d, fn)

            def head(p=p):
                with open(p, "rb") as f:
                    return f.read(16)
            media, no_ext = _is_media(fn, head)
            if not media:
                continue
            try:
                size = os.path.getsize(p)
            except OSError:
                continue
            yield Item(p, os.path.relpath(p, root).replace(os.sep, "/"), size, no_ext)


def _scan_zip(path):
    """Only the zip's central directory is read; an extensionless member's first bytes are decompressed."""
    with zipfile.ZipFile(path) as z:
        for info in z.infolist():
            if info.is_dir():
                continue
            name = info.filename.rsplit("/", 1)[-1]

            def head(info=info):
                with z.open(info) as f:
                    return f.read(16)
            media, no_ext = _is_media(name, head)
            if media:
                yield Item(f"{path}:{info.filename}", info.filename, info.file_size, no_ext)


def scan(sources):
    """Every media entry in the given folders and zips, duplicates included."""
    for src in sources:
        if os.path.isdir(src):
            yield from _scan_folder(src)
        elif zipfile.is_zipfile(src):
            yield from _scan_zip(src)
        else:
            raise SystemExit(f"{src}: neither a folder nor a zip file")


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
    """Counter of lowercased original filenames of every asset the key's account owns."""
    names, page = Counter(), 1
    while page:
        body = json.dumps({"page": page, "size": 1000, "withDeleted": False}).encode()
        req = urllib.request.Request(f"{url.rstrip('/')}/api/search/metadata", data=body,
                                     headers={"x-api-key": key, "Content-Type": "application/json",
                                              "Accept": "application/json"})
        with urllib.request.urlopen(req, timeout=60) as r:
            data = json.load(r)
        assets = data.get("assets", {})
        for a in assets.get("items", []):
            names[(a.get("originalFileName") or "").lower()] += 1
        nxt = assets.get("nextPage")
        page = int(nxt) if nxt else 0
        if progress:
            print(f"\r  fetched {sum(names.values())} assets from Immich", end="", flush=True, file=sys.stderr)
    if progress:
        print(file=sys.stderr)
    return names


def missing_items(seen, names):
    """The Takeout items Immich has no asset for (matched by filename, each asset used once)."""
    remaining = Counter(names)
    missing = []
    for item in sorted(seen.values(), key=lambda i: i.path):
        fn = item.name.lower()
        if remaining[fn] > 0:
            remaining[fn] -= 1
        else:
            missing.append(item)
    return missing


def main():
    ap = argparse.ArgumentParser(description="Compare a Google Photos Takeout with Immich.")
    ap.add_argument("takeout", nargs="+", help="extracted Takeout folder(s) or Takeout zip(s)")
    ap.add_argument("--env", default="/etc/obento/.env")
    ap.add_argument("--key-file", help="file holding the Immich API key (instead of IMMICH_API_KEY)")
    ap.add_argument("--out", default="missing.txt")
    a = ap.parse_args()
    env = load_env(a.env) if os.path.exists(a.env) else {}
    url = os.environ.get("IMMICH_URL") or env.get("IMMICH_URL", "http://localhost:2283")
    if a.key_file:
        with open(a.key_file) as f:
            key = f.read().strip()
    else:
        key = os.environ.get("IMMICH_API_KEY") or env.get("IMMICH_API_KEY")
    if not key:
        sys.exit("Set IMMICH_API_KEY in your .env (Immich > Account Settings > API Keys), or use --key-file.")

    print(f"Scanning Takeout: {', '.join(a.takeout)} ...")
    seen, per_year, total_bytes, listed = takeout_inventory(a.takeout)
    no_ext = sum(1 for i in seen.values() if i.no_ext)
    print(f"  {len(seen)} unique media files, {total_bytes/1e9:.1f} GB ({listed - len(seen)} album copies merged"
          f"{f', {no_ext} without a file extension' if no_ext else ''})")
    print("Querying Immich ...")
    names = immich_assets(url, key)
    missing = missing_items(seen, names)

    print("\nTakeout files per year:")
    for y in sorted(per_year):
        print(f"  {y}: {per_year[y]}")
    print(f"\nTakeout unique media : {len(seen)}")
    print(f"Immich assets        : {sum(names.values())}")
    print(f"Missing from Immich  : {len(missing)}")
    with open(a.out, "w") as f:
        f.write("\n".join(i.path for i in missing))
    print(f"Wrote {a.out}")
    if missing:
        print("Re-run immich-go for these, or inspect them (corrupt? unsupported format?).")
        sys.exit(2)
    print("All Takeout media accounted for. Next: confirm one full B2 backup, then cancel Google One.")


if __name__ == "__main__":
    main()
