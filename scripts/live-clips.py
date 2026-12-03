#!/usr/bin/env python3
"""
Photos and videos in an export that have no file extension, which importers skip. Google Takeout exports the
moving part of many iPhone Live Photos this way ("IMG_1234" next to "IMG_1234.HEIC").

  python3 -I scripts/live-clips.py stage SOURCE STAGING
      Finds them in SOURCE (folders and Takeout .zip files), reads their first bytes to see what they are, and
      puts a copy named with the right extension ("IMG_1234.MOV") in STAGING, keeping the folder layout. On the
      same file system the copy is a hard link (no extra space); out of a zip it's extracted. Nothing in SOURCE
      changes. Safe to re-run: what's staged already is kept. Copies go to STAGING/files (upload that folder);
      the list is STAGING/manifest.tsv.

  python3 -I scripts/live-clips.py link STAGING --key-file FILE [--url URL] [--apply]
      After the staged clips are uploaded: Immich links a clip to its still by itself when both carry Apple's
      Live Photo id, and hides the clip. For clips it didn't link, this links a clip to the one photo with the
      same name ("IMG_1234.*") taken within 3 seconds of it, and only then. Without --apply it only reports.
      Clips Immich hasn't read yet are counted as waiting: run it again later.
"""
import argparse, collections, datetime, importlib.util, os, shutil, sys, urllib.error

_spec = importlib.util.spec_from_file_location(
    "takeout_media", os.path.join(os.path.dirname(os.path.abspath(__file__)), "takeout_media.py"))
tm = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(tm)

MARKER = ".obento-staging"   # marks a staging folder as ours, so 'migrate photos --finish' may remove it
MANIFEST = "manifest.tsv"
FILES = "files"              # the staged copies, under STAGING/files: that's the folder to upload
WINDOW = datetime.timedelta(seconds=3)


def stage(source, staging):
    os.makedirs(staging, exist_ok=True)
    open(os.path.join(staging, MARKER), "a").close()
    rows, seen, counts = [], set(), collections.Counter()
    for e in tm.entries(source):
        if not tm.needs_sniff(e.name):
            continue
        kind = tm.sniff(e.head())
        if not kind:
            continue
        ext, what = kind
        key = (e.name.lower(), e.size)
        if key in seen:              # Takeout repeats a file in every album that holds it
            counts["repeat"] += 1
            continue
        seen.add(key)
        dest = os.path.join(staging, FILES, os.path.dirname(e.rel), tm.staged_name(e.name, ext))
        rows.append((what, ext, e.path, os.path.relpath(dest, staging)))
        counts[what] += 1
        if os.path.exists(dest) and os.path.getsize(dest) == e.size:
            counts["already staged"] += 1
            continue
        os.makedirs(os.path.dirname(dest), exist_ok=True)
        counts[place(e, dest)] += 1
    tmp = os.path.join(staging, MANIFEST + ".tmp")
    with open(tmp, "w") as f:
        f.write("kind\text\tsource\tstaged\n")
        for r in rows:
            f.write("\t".join(r) + "\n")
    os.replace(tmp, os.path.join(staging, MANIFEST))
    print(f"Files without a usable extension: {counts['video']} videos, {counts['image']} photos"
          f" ({counts['repeat']} repeats skipped)")
    print(f"  staged now: {counts['linked']} hard links, {counts['copied']} copies, {counts['extracted']} from zips;"
          f" {counts['already staged']} were staged before")
    print(f"  in {staging} (list: {MANIFEST})")
    return 0


def place(e, dest):
    """Put the file at dest: a hard link if possible, else a copy. Written to a temp name first."""
    tmp = dest + ".part"
    if os.path.exists(tmp):
        os.remove(tmp)
    if e.zip_path:
        with e.open() as src, open(tmp, "wb") as out:
            shutil.copyfileobj(src, out, 1 << 20)
        if e.mtime:   # keep the zip's date, for when a clip carries no date of its own
            os.utime(tmp, (e.mtime, e.mtime))
        how = "extracted"
    else:
        try:
            os.link(e.path, tmp)
            how = "linked"
        except OSError:
            shutil.copy2(e.path, tmp)
            how = "copied"
    os.replace(tmp, dest)
    return how


def when(a):
    s = a.get("fileCreatedAt") or a.get("localDateTime")
    if not s:
        return None
    try:
        return datetime.datetime.fromisoformat(s.replace("Z", "+00:00"))
    except ValueError:
        return None


def stem(name):
    return os.path.splitext(name)[0].lower()


def link(staging, url, key, apply):
    with open(os.path.join(staging, MANIFEST)) as f:
        clips = [line.rstrip("\n").split("\t") for line in f][1:]
    names = {os.path.basename(r[3]).lower() for r in clips if r[0] == "video"}
    print(f"{len(names)} staged clips; reading this account's photos from Immich ...")
    assets = tm.search_assets(url, key)
    videos, stills = collections.defaultdict(list), collections.defaultdict(list)
    linked_videos = set()
    for a in assets:
        n = (a.get("originalFileName") or "").lower()
        if a.get("type") == "VIDEO":
            videos[n].append(a)
        elif a.get("type") == "IMAGE":
            stills[stem(n)].append(a)
            if a.get("livePhotoVideoId"):
                linked_videos.add(a["livePhotoVideoId"])
    counts, problems, used = collections.Counter(), [], set()
    for n in sorted(names):
        vids = videos.get(n, [])
        if not vids:
            counts["not in Immich"] += 1
            problems.append(("not in Immich", n))
            continue
        for v in vids:
            if v["id"] in linked_videos:
                counts["already linked"] += 1
                continue
            t = when(v)
            if t is None:
                counts["waiting for Immich to read it"] += 1
                continue
            cands = [s for s in stills.get(stem(n), [])
                     if not s.get("livePhotoVideoId") and s["id"] not in used
                     and when(s) is not None and abs(when(s) - t) <= WINDOW]
            if len(cands) != 1:
                why = "no photo with that name and time" if not cands else "more than one matching photo"
                counts[why] += 1
                problems.append((why, n))
                continue
            used.add(cands[0]["id"])
            if not apply:
                counts["would link"] += 1
                continue
            try:
                tm.immich(url, key, "PUT", f"/assets/{cands[0]['id']}", {"livePhotoVideoId": v["id"]})
                counts["linked now"] += 1
            except urllib.error.HTTPError as err:
                counts["Immich refused"] += 1
                problems.append((f"Immich refused ({err.code})", n))
    print("Live Photo clips:")
    for k, c in sorted(counts.items()):
        print(f"  {k}: {c}")
    if problems:
        out = os.path.join(staging, "unlinked.tsv")
        with open(out, "w") as f:
            f.write("".join(f"{why}\t{n}\n" for why, n in problems))
        print(f"  left as separate videos (they're kept; list in {out})")
    return 0


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    s = sub.add_parser("stage")
    s.add_argument("source")
    s.add_argument("staging")
    l = sub.add_parser("link")
    l.add_argument("staging")
    l.add_argument("--key-file", required=True)
    l.add_argument("--url", default="http://localhost:2283")
    l.add_argument("--apply", action="store_true")
    a = ap.parse_args()
    if a.cmd == "stage":
        return stage(a.source, a.staging)
    with open(a.key_file) as f:
        key = f.read().strip()
    return link(a.staging, a.url, key, a.apply)


if __name__ == "__main__":
    sys.exit(main())
