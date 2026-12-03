"""
Shared by verify-takeout.py and live-clips.py: which files in an export are photos and videos, including the ones
with no file extension.

Google Takeout exports the moving part of many iPhone Live Photos as a file with no extension ("IMG_1234"),
which importers skip. sniff() reads a file's first bytes to say what it really is, and staged_name() gives the
name it is uploaded under ("IMG_1234.MOV"), so the verifier and the uploader agree on it.

Exports can be extracted folders or the Takeout .zip files themselves; entries() walks both.
"""
import json, os, sys, time, urllib.error, urllib.request, zipfile

MEDIA = {".jpg", ".jpeg", ".png", ".heic", ".heif", ".gif", ".webp", ".tif", ".tiff", ".bmp",
         ".dng", ".cr2", ".cr3", ".nef", ".arw", ".raf", ".orf", ".rw2",
         ".mp4", ".mov", ".m4v", ".3gp", ".avi", ".mkv", ".mts", ".m2ts", ".webm", ".mpg"}
# Never media: don't bother reading these.
NOT_MEDIA = {".json", ".html", ".htm", ".txt", ".csv", ".xmp", ".zip", ".pdf", ".xml", ".ds_store", ".ini"}

HEIF_BRANDS = {b"heic", b"heix", b"heim", b"heis", b"mif1", b"msf1"}


def sniff(head):
    """(extension, 'video'|'image') for the first 12+ bytes of a file, or None if it isn't media we know."""
    if len(head) >= 12 and head[4:8] == b"ftyp":
        brand = head[8:12]
        if brand == b"qt  ":
            return ".MOV", "video"
        if brand in HEIF_BRANDS:
            return ".HEIC", "image"
        if brand.startswith(b"3gp") or brand.startswith(b"3g2"):
            return ".3GP", "video"
        if brand.startswith(b"M4V"):
            return ".M4V", "video"
        if brand in (b"crx ", b"avif", b"avis"):
            return None
        return ".MP4", "video"   # isom, mp41, mp42, avc1, iso2..6, dash, ...
    if head[:3] == b"\xff\xd8\xff":
        return ".JPG", "image"
    if head[:8] == b"\x89PNG\r\n\x1a\n":
        return ".PNG", "image"
    if head[:4] == b"GIF8":
        return ".GIF", "image"
    return None


def needs_sniff(name):
    """True for files whose extension doesn't say what they are (none, or one we don't know)."""
    ext = os.path.splitext(name)[1].lower()
    return ext not in MEDIA and ext not in NOT_MEDIA and not name.startswith(".")


def staged_name(name, ext):
    """The name an extensionless file is uploaded under: its own name plus the real extension."""
    return name + ext


class Entry:
    """One file in the export, on disk or inside a zip."""
    __slots__ = ("path", "rel", "name", "size", "zip_path", "member", "mtime")

    def __init__(self, path, rel, name, size, zip_path=None, member=None, mtime=None):
        self.path, self.rel, self.name, self.size = path, rel, name, size
        self.zip_path, self.member, self.mtime = zip_path, member, mtime

    def open(self):
        """A binary file object for the content (close it after use)."""
        if self.zip_path:
            return _zip(self.zip_path).open(self.member)
        return open(self.path, "rb")

    def head(self, n=16):
        try:
            with self.open() as f:
                return f.read(n)
        except (OSError, zipfile.BadZipFile, KeyError):
            return b""


_open_zip = {}


def _zip(path):
    """Keep the most recently used zip open: Takeout zips hold tens of thousands of entries."""
    if path not in _open_zip:
        for z in _open_zip.values():
            z.close()
        _open_zip.clear()
        _open_zip[path] = zipfile.ZipFile(path)
    return _open_zip[path]


def entries(root):
    """Every file under root (a folder or a single .zip), looking inside .zip files too.

    path is what to show a person ("takeout-001.zip:Takeout/Google Photos/..."); rel is a path relative to root
    that is unique across zips and folders, for staging copies.
    """
    if os.path.isfile(root):
        yield from _zip_entries(root, os.path.splitext(os.path.basename(root))[0])
        return
    for d, dirs, files in os.walk(root):
        dirs.sort()
        for fn in sorted(files):
            p = os.path.join(d, fn)
            rel = os.path.relpath(p, root)
            if fn.lower().endswith(".zip"):
                yield from _zip_entries(p, os.path.splitext(rel)[0])
                continue
            try:
                size = os.path.getsize(p)
            except OSError:
                continue
            yield Entry(p, rel, fn, size)


def _zip_entries(zpath, prefix):
    try:
        z = zipfile.ZipFile(zpath)
    except (OSError, zipfile.BadZipFile) as e:
        print(f"  can't read {zpath}: {e}", file=sys.stderr)
        return
    with z:
        infos = z.infolist()
    for info in infos:
        if info.is_dir():
            continue
        name = info.filename.rsplit("/", 1)[-1]
        yield Entry(f"{zpath}:{info.filename}", os.path.join(prefix, info.filename), name, info.file_size,
                    zip_path=zpath, member=info.filename, mtime=time.mktime(info.date_time + (0, 0, -1)))


def immich(url, key, method, path, body=None, timeout=60):
    """One Immich API call with the person's key; returns the decoded JSON (or None for an empty answer)."""
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(f"{url.rstrip('/')}/api{path}", data=data, method=method,
                                 headers={"x-api-key": key, "Content-Type": "application/json",
                                          "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        raw = r.read()
    return json.loads(raw) if raw else None


def search_assets(url, key, progress=True):
    """Every asset of the key's account (all pages of /search/metadata), as Immich returns them.

    Immich leaves out hidden assets unless asked, and a Live Photo's clip is hidden once it's linked to its
    still. So this asks twice: the timeline and archive, then the hidden ones (newer Immich: visibility;
    older: isVisible).
    """
    out = _search_pages(url, key, {}, progress, 0)
    try:
        out.extend(_search_pages(url, key, {"visibility": "hidden"}, progress, len(out)))
    except urllib.error.HTTPError as e:
        if e.code != 400:
            raise
        out.extend(_search_pages(url, key, {"isVisible": False}, progress, len(out)))
    if progress:
        print(file=sys.stderr)
    return out


def _search_pages(url, key, base, progress, before):
    items, page = [], 1
    while page:
        data = immich(url, key, "POST", "/search/metadata",
                      dict(base, page=page, size=1000, withDeleted=False)) or {}
        assets = data.get("assets", {})
        items.extend(assets.get("items", []))
        nxt = assets.get("nextPage")
        page = int(nxt) if nxt else 0
        if progress:
            print(f"\r  fetched {before + len(items)} assets from Immich", end="", flush=True, file=sys.stderr)
    return items
