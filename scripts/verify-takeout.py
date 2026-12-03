#!/usr/bin/env python3
"""
Verify a Google Photos (or iCloud, or any folder) -> Immich migration against an INDEPENDENT inventory.

Lesson from the Akita article: his copy tool reported success while silently skipping
~900 GB. Don't trust the importer; count the source yourself and diff it.

Usage:
  python3 -I scripts/verify-takeout.py /path/to/Takeout [--env /etc/obento/.env] [--key-file FILE]

The source can be the extracted Takeout, the folder holding the Takeout .zip files (read in place), an
iCloud download folder, or any folder of photos.

What it does:
  1. Walks the source, collects unique media files (by filename + size; Takeout duplicates photos across
     "Photos from YYYY" and album folders). Files with no extension are read to see what they are: Takeout
     exports many Live Photo clips that way, and 'obento migrate photos' uploads them as "<name>.MOV".
  2. Pulls every asset's original filename from the Immich API. Immich shows an API key only its own
     account's photos, so use the key of the person whose photos these are (--key-file); IMMICH_API_KEY in
     the .env is the fallback.
  3. Prints totals per year and writes missing.txt listing files Immich doesn't have.
Do NOT cancel Google One until missing.txt is empty (or every entry is explained) AND one
full off-site backup has completed.
"""
import argparse, importlib.util, os, re, sys
from collections import Counter

_spec = importlib.util.spec_from_file_location(
    "takeout_media", os.path.join(os.path.dirname(os.path.abspath(__file__)), "takeout_media.py"))
tm = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(tm)

# "Photos from 2019" in Takeout, ".../2019/06/14" in an iCloud download
YEAR = re.compile(r"(?:Photos from |(?:^|/))((?:19|20)\d{2})(?:/|$)")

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

def takeout_inventory(root):
    """{(name, size): (path, year, names Immich may have it under)}, per-year counts, bytes, sniffed counts."""
    seen, per_year, total_bytes, sniffed = {}, Counter(), 0, Counter()
    for e in tm.entries(root):
        ext = os.path.splitext(e.name)[1].lower()
        names = [e.name.lower()]
        if ext not in tm.MEDIA:
            if not tm.needs_sniff(e.name):
                continue
            kind = tm.sniff(e.head())
            if not kind:
                continue
            # 'obento migrate photos' uploads it as name + extension; another importer may have kept the name.
            names = [tm.staged_name(e.name, kind[0]).lower(), e.name.lower()]
        m = YEAR.search(os.path.dirname(e.rel).replace(os.sep, "/"))
        year = m.group(1) if m else None
        key = (e.name.lower(), e.size)
        if key in seen:
            if year and not seen[key][1]:
                seen[key] = (e.path, year, names)
            continue
        seen[key] = (e.path, year, names)
        total_bytes += e.size
        if len(names) > 1:
            sniffed[os.path.splitext(names[0])[1].upper()] += 1
    for _, y, _n in seen.values():
        per_year[y or "albums-only"] += 1
    return seen, per_year, total_bytes, sniffed

def immich_assets(url, key):
    # Includes hidden assets: a Live Photo's clip is hidden once Immich links it to its still.
    return Counter((a.get("originalFileName") or "").lower() for a in tm.search_assets(url, key))

def read_key(a, env):
    if a.key_file:
        with open(a.key_file) as f:
            return f.read().strip()
    return env.get("IMMICH_API_KEY")

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("takeout")
    ap.add_argument("--env", default="/etc/obento/.env")
    ap.add_argument("--key-file", help="file holding the person's Immich API key (instead of IMMICH_API_KEY)")
    ap.add_argument("--url", help="Immich address (default: IMMICH_URL from --env, else http://localhost:2283)")
    ap.add_argument("--out", default="missing.txt")
    a = ap.parse_args()
    env = load_env(a.env)
    url = a.url or env.get("IMMICH_URL") or "http://localhost:2283"
    key = read_key(a, env)
    if not key:
        sys.exit("Give --key-file, or set IMMICH_API_KEY in your .env (Immich > Account Settings > API Keys).")

    print(f"Scanning {a.takeout} ...")
    seen, per_year, total_bytes, sniffed = takeout_inventory(a.takeout)
    print(f"  {len(seen)} unique media files, {total_bytes/1e9:.1f} GB")
    if sniffed:
        print("  of which without a usable extension (counted as <name>.<real type>): " +
              ", ".join(f"{n} {ext[1:]}" for ext, n in sorted(sniffed.items())))
    print("Querying Immich ...")
    names = immich_assets(url, key)

    remaining = Counter(names)
    missing = []
    for _key, (path, _y, accepted) in sorted(seen.items(), key=lambda kv: kv[1][0]):
        for n in accepted:
            if remaining[n] > 0:
                remaining[n] -= 1
                break
        else:
            missing.append(path)

    print("\nFiles per year:")
    for y in sorted(per_year):
        print(f"  {y}: {per_year[y]}")
    print(f"\nSource unique media  : {len(seen)}")
    print(f"Immich assets        : {sum(names.values())}")
    print(f"Missing from Immich  : {len(missing)}")
    with open(a.out, "w") as f:
        f.write("\n".join(missing))
    print(f"Wrote {a.out}")
    if missing:
        print("Run 'obento migrate photos' again for these, or inspect them (corrupt? unsupported format?).")
        sys.exit(2)
    print("All media accounted for. Next: confirm one full B2 backup, then cancel Google One.")

if __name__ == "__main__":
    main()
