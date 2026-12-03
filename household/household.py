#!/usr/bin/env python3
"""
Household tools: turn a household's intake file into the box's settings, its printed household record and a
device setup page per person. Run it on the operator's computer through household/household (which picks a
Python new enough to read TOML), or as `python3 -I household/household.py`. See docs/HOUSEHOLD-TOOLS.md.

  init    --env FILE|- --out FILE           start an intake from an existing .env (non-secret values only)
  env     --intake FILE --out FILE          write the box's .env: settings from the intake, secrets generated
                                            or taken from the operator's Bitwarden vault; mode 600
  check   --intake FILE --env FILE|-        compare an existing .env with what the intake implies (key names
                                            only; values are never shown)
  record  --intake FILE --env FILE|-        the household record (emergency sheet, sealed backup key, promises,
                                            how to reach us), opened for printing and deleted afterwards
  devices --intake FILE [--env FILE|-]      a setup page per person, with QR codes, opened for printing

No value from a .env or the vault is ever printed to the terminal. `--env -` reads the .env from stdin, so
`ssh <server> cat obento/.env | household/household record ...` never puts it on the operator's disk.
"""
import sys

if sys.version_info < (3, 11):
    sys.exit("household.py needs Python 3.11 or newer to read the intake (TOML). "
             "Use household/household, which finds one, or install it: brew install python / apt install python3.")

import argparse
import base64
import datetime
import html
import json
import os
import re
import secrets
import shutil
import subprocess
import tempfile
import tomllib
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
ENV_EXAMPLE = REPO / ".env.example"
MODULES_DIR = REPO / "modules"

# Settings that are secrets: they come from [secrets] in the intake (generated or from the vault), never from
# [env], and their values are never shown.
SECRET_KEYS = {
    "NTFY_TOPIC", "NTFY_TOKEN", "IMMICH_DB_PASSWORD", "IMMICH_API_KEY", "OPENCLOUD_ADMIN_PASSWORD",
    "DESEC_TOKEN", "USENET_PASSWORD", "NZB_INDEXER_API_KEY", "OPENSUBTITLES_PASSWORD", "RESTIC_PASSWORD",
    "AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY",
}
# What a new box gets when the intake says nothing: generated, then kept in the operator's vault.
DEFAULT_SECRETS = {
    "NTFY_TOPIC": "generate", "IMMICH_DB_PASSWORD": "generate", "OPENCLOUD_ADMIN_PASSWORD": "generate",
    "RESTIC_PASSWORD": "generate",
}
# Settings that must not be empty, always and per module.
REQUIRED = {
    None: ["NTFY_URL", "NTFY_TOPIC", "IMMICH_DB_PASSWORD", "RESTIC_REPOSITORY", "RESTIC_PASSWORD",
           "AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY", "TZ"],
    "domain": ["APPS_DOMAIN", "DESEC_TOKEN"],
    "opencloud": ["OPENCLOUD_ADMIN_PASSWORD"],
    "downloads": ["USENET_HOST", "USENET_USERNAME", "USENET_PASSWORD", "NZB_INDEXER_API_KEY"],
    "pi": ["PI_URL", "PI_MODEL"],
}
# Example values in .env.example that must never reach a real box.
PLACEHOLDER = re.compile(r"change-me|your-b2|your-bucket")
# Settings .env.example only describes in a comment, and the setting MODULES replaced (scripts/modules.sh).
EXTRA_KEY = re.compile(r"^(HOST_[A-Z0-9_]+|COMPOSE_PROFILES)$")
# Generated secrets may be copied from paper, so they leave out look-alike characters (0/O, 1/l/I).
PAPER_SAFE = "abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789"
TOPIC_SAFE = "abcdefghijkmnopqrstuvwxyz23456789"

PROMISES = [
    ("You own it.", "The hardware is yours outright and lives in your home. If you stop paying, it keeps working."),
    ("We never hold your passwords.", "You run the Google export yourself with us beside you. Your password "
     "vault is encrypted with a master password only you know, so even we can't read it."),
    ("We come in only when invited.", "Our remote access stays off until you open a support request. Every "
     "session is logged, and you can see the log."),
    ("You can always get your backup back without us.", "Copies are encrypted before they leave the house. "
     "You get your own key to them, sealed in your household record, and the offsite copy can't be deleted "
     "from the server, by ransomware or by us."),
    ("Three copies, two places, tested.", "Your files live on mirrored drives at home and in an encrypted "
     "offsite copy. We test a restore every quarter and send you the result."),
    ("Nothing to sell.", "No ads, no data sales, no AI training on your photos. Our only business is the care "
     "plan."),
    ("Leave whenever you like.", "Your files stay in open, standard formats. If you leave, we hand over "
     "everything needed to run it without us."),
    ("If we go away, nothing does.", "Your backup, network and web address are in your name, not ours. Your "
     "server keeps running without us, and a named partner can take over your care."),
]


class Refusal(Exception):
    """A problem the operator has to fix; the message says what, never a secret value."""


# ---------- reading .env files, the intake and the modules ----------

def parse_env_text(text):
    """KEY=VALUE lines of a .env, in order, with surrounding quotes removed."""
    values = {}
    for line in text.splitlines():
        m = re.match(r"^\s*([A-Za-z_][A-Za-z0-9_]*)=(.*)$", line)
        if not m:
            continue
        value = m.group(2).strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in "'\"":
            value = value[1:-1]
        values[m.group(1)] = value
    return values


def read_env(path):
    if path == "-":
        if sys.stdin.isatty():
            raise Refusal("--env - reads the .env from stdin, for example: ssh <server> cat obento/.env | ...")
        return parse_env_text(sys.stdin.read())
    try:
        return parse_env_text(Path(path).read_text())
    except OSError as e:
        raise Refusal(f"Can't read {path}: {e.strerror}")


def example_keys():
    return list(parse_env_text(ENV_EXAMPLE.read_text()))


def read_intake(path):
    try:
        with open(path, "rb") as f:
            intake = tomllib.load(f)
    except OSError as e:
        raise Refusal(f"Can't read {path}: {e.strerror}")
    except tomllib.TOMLDecodeError as e:
        raise Refusal(f"{path} isn't valid TOML: {e}")
    warn_if_tracked(Path(path), "The intake")
    return intake


def module_conf(name):
    conf = MODULES_DIR / name / "module.conf"
    if not conf.is_file():
        return None
    return parse_env_text(conf.read_text())


def section(intake, name):
    value = intake.get(name, {})
    if not isinstance(value, dict):
        raise Refusal(f"[{name}] in the intake should be a table.")
    return value


def people(intake):
    found = intake.get("people", [])
    if not isinstance(found, list) or not all(isinstance(p, dict) for p in found):
        raise Refusal("People go in [[people]] tables in the intake.")
    for p in found:
        if p.get("role") not in ("adult", "child"):
            raise Refusal(f"Person {p.get('name', '?')!r}: role must be \"adult\" or \"child\".")
        if not re.fullmatch(r"[a-z0-9-]+", str(p.get("username", ""))):
            raise Refusal(f"Person {p.get('name', '?')!r}: username must be a-z, 0-9 or -.")
    return found


# ---------- where files may go ----------

def git_work_tree(path):
    """The git work tree containing path (or its parent if it doesn't exist yet), or None."""
    p = Path(path).expanduser().resolve()
    for d in [p, *p.parents]:
        if (d / ".git").exists():
            return d
    return None


def git_ignored(path):
    tree = git_work_tree(path)
    if tree is None or not shutil.which("git"):
        return False
    r = subprocess.run(["git", "-C", str(tree), "check-ignore", "-q", str(Path(path).resolve())],
                       capture_output=True)
    return r.returncode == 0


def warn_if_tracked(path, what):
    if git_work_tree(path) and not git_ignored(path):
        print(f"Note: {what} ({path}) is inside a git work tree and not ignored. Household details belong in "
              "the operator's records, never in a repository.", file=sys.stderr)


def refuse_in_work_tree(path, what):
    tree = git_work_tree(path)
    if tree:
        raise Refusal(f"Won't write {what} inside a git work tree ({tree}). Choose a folder outside any "
                      "repository, or leave out --out to print it from a temporary file.")


def write_private(path, text, force=False):
    """Write text to path with mode 600, never silently replacing a file."""
    path = Path(path).expanduser()
    if path.exists() and not force:
        raise Refusal(f"{path} already exists. Pass --force to replace it.")
    tmp = path.with_name(f".{path.name}.{os.getpid()}.tmp")
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    try:
        with os.fdopen(fd, "w") as f:
            f.write(text)
        os.replace(tmp, path)
    finally:
        if tmp.exists():
            tmp.unlink()


def shred(path):
    """Overwrite a file we wrote ourselves, then remove it."""
    try:
        size = path.stat().st_size
        with open(path, "r+b") as f:
            f.write(b"\0" * size)
            f.flush()
            os.fsync(f.fileno())
    finally:
        path.unlink(missing_ok=True)


# ---------- the operator's vault (Bitwarden CLI) ----------

class Vault:
    """Reads and stores secrets with the Bitwarden CLI. Values pass through pipes only, never argv or output."""

    def __init__(self):
        if not shutil.which("bw"):
            raise Refusal("The Bitwarden CLI (bw) isn't installed: brew install bitwarden-cli, or use --no-vault.")
        status = json.loads(self._run(["status"]) or "{}").get("status")
        if status == "unauthenticated":
            raise Refusal("Sign in to the operator vault first: bw login")
        if status != "unlocked":
            raise Refusal('Unlock the operator vault first: export BW_SESSION="$(bw unlock --raw)"')
        self._run(["sync"])

    @staticmethod
    def _run(args, stdin=None):
        r = subprocess.run(["bw", "--nointeraction", *args], input=stdin, capture_output=True, text=True)
        if r.returncode != 0:
            # bw's errors name the problem ("Not found.", "More than one result was found."), not values.
            raise Refusal(f"bw {' '.join(args[:2])} failed: {r.stderr.strip()}")
        return r.stdout

    def find(self, name):
        r = subprocess.run(["bw", "--nointeraction", "list", "items", "--search", name],
                           capture_output=True, text=True)
        if r.returncode != 0:
            raise Refusal(f"bw list items failed: {r.stderr.strip()}")
        matches = [i for i in json.loads(r.stdout or "[]") if i.get("name") == name]
        if len(matches) > 1:
            raise Refusal(f"More than one vault item is called {name!r}; rename or remove the extra one.")
        return matches[0] if matches else None

    def get(self, name, field="password"):
        item = self.find(name)
        if item is None:
            raise Refusal(f"No vault item called {name!r}.")
        login = item.get("login") or {}
        if field in ("password", "username"):
            value = login.get(field)
        elif field == "notes":
            value = item.get("notes")
        else:
            value = next((f.get("value") for f in item.get("fields") or [] if f.get("name") == field), None)
        if not value:
            raise Refusal(f"Vault item {name!r} has no {field}.")
        return value

    def create(self, name, username, password, notes):
        item = json.loads(self._run(["get", "template", "item"]))
        login = json.loads(self._run(["get", "template", "item.login"]))
        login.update({"username": username, "password": password, "uris": [], "totp": None})
        item.update({"type": 1, "name": name, "notes": notes, "login": login, "fields": [], "folderId": None})
        encoded = base64.b64encode(json.dumps(item).encode()).decode()
        self._run(["create", "item"], stdin=encoded)


def generate(key):
    if key == "NTFY_TOPIC":
        return "".join(secrets.choice(TOPIC_SAFE) for _ in range(28))
    return "".join(secrets.choice(PAPER_SAFE) for _ in range(32))


# ---------- what the intake implies ----------

def wanted_modules(intake):
    mods = section(intake, "setup").get("modules", ["opencloud", "ups"])
    if isinstance(mods, str):
        mods = [m for m in re.split(r"[,\s]+", mods) if m]
    for m in mods:
        if module_conf(m) is None:
            raise Refusal(f"Unknown module {m!r} in [setup] modules (see modules/README.md).")
    for m in mods:
        for need in (module_conf(m).get("NEEDS") or "").split():
            if need not in mods:
                raise Refusal(f"Module {m} needs module {need}: add it to [setup] modules.")
    return mods


def intake_settings(intake):
    """The non-secret .env settings the intake decides."""
    hh, net, backup, alerts = (section(intake, n) for n in ("household", "network", "backup", "alerts"))
    if hh.get("tier", "home") not in ("home", "private"):
        raise Refusal('[household] tier must be "home" or "private".')
    mods = wanted_modules(intake)
    out = {"MODULES": ",".join(mods)}
    if "timezone" in hh:
        out["TZ"] = hh["timezone"]
    if "ntfy_url" in alerts:
        out["NTFY_URL"] = alerts["ntfy_url"]
    if "email" in alerts:
        out["NTFY_EMAIL"] = alerts["email"]
    if net.get("domain"):
        out["APPS_DOMAIN"] = net["domain"]
    elif "domain" in mods:
        raise Refusal("Module domain needs [network] domain in the intake.")
    if backup.get("bucket"):
        endpoint = backup.get("endpoint", "s3.us-west-004.backblazeb2.com")
        out["RESTIC_REPOSITORY"] = f"s3:https://{endpoint}/{backup['bucket']}/{backup.get('path', 'nas')}"
    for key, value in section(intake, "env").items():
        if key in SECRET_KEYS:
            raise Refusal(f"{key} is a secret: put it under [secrets], not [env].")
        out[key] = value if isinstance(value, str) else str(value).lower() if isinstance(value, bool) else str(value)
    return out


def secret_sources(intake):
    sources = dict(DEFAULT_SECRETS)
    sec = section(intake, "secrets")
    prefix = sec.get("vault_prefix") or f"obento {section(intake, 'household').get('server', 'household')}"
    for key, source in sec.items():
        if key == "vault_prefix":
            continue
        if key not in SECRET_KEYS:
            raise Refusal(f"[secrets] {key} isn't one of the secret settings ({', '.join(sorted(SECRET_KEYS))}).")
        sources[key] = source
    return prefix, sources


def check_keys(keys, known):
    unknown = [k for k in keys if k not in known and not EXTRA_KEY.match(k)]
    if unknown:
        raise Refusal(f"Unknown settings (not in .env.example): {', '.join(unknown)}")


def required_keys(mods):
    keys = list(REQUIRED[None])
    for m in mods:
        keys += REQUIRED.get(m, [])
    return keys


def quote(key, value):
    if re.fullmatch(r"[A-Za-z0-9_./:@,+=-]*", value):
        return value
    if "'" in value or "\n" in value:
        raise Refusal(f"The value for {key} contains a quote or line break, which .env can't hold safely.")
    return f"'{value}'"


# ---------- env ----------

def cmd_env(args):
    out = Path(args.out).expanduser()
    if git_work_tree(out) and not git_ignored(out):
        raise Refusal(f"Won't write secrets to {out}: it's inside a git work tree and not ignored.")
    intake = read_intake(args.intake)
    known = example_keys()
    settings = intake_settings(intake)
    check_keys(settings, known)
    mods = settings["MODULES"].split(",")
    prefix, sources = secret_sources(intake)

    vault = None if args.no_vault else Vault()
    values, report = {}, {"generated": [], "generated, saved to the vault": [], "from the vault": [], "empty": []}
    for key, source in sources.items():
        if source == "empty":
            values[key] = ""
            report["empty"].append(key)
        elif source == "generate":
            name = f"{prefix} {key}"
            existing = vault.find(name) if vault else None
            if existing:
                values[key] = vault.get(name)
                report["from the vault"].append(key)
            else:
                values[key] = generate(key)
                if vault:
                    vault.create(name, key, values[key], f"Generated by household.py for {prefix}.")
                    report["generated, saved to the vault"].append(key)
                else:
                    report["generated"].append(key)
        elif isinstance(source, dict) and "vault" in source:
            if not vault:
                raise Refusal(f"{key} comes from the vault, but --no-vault was given.")
            values[key] = vault.get(source["vault"], source.get("field", "password"))
            report["from the vault"].append(key)
        elif isinstance(source, str) and source.startswith("vault:"):
            if not vault:
                raise Refusal(f"{key} comes from the vault, but --no-vault was given.")
            values[key] = vault.get(source[len("vault:"):])
            report["from the vault"].append(key)
        else:
            raise Refusal(f'[secrets] {key}: use "generate", "empty", "vault:<item name>" or '
                          '{ vault = "<item name>", field = "<password|username|notes|custom field>" }.')

    lines, seen = [], set()
    for line in ENV_EXAMPLE.read_text().splitlines():
        m = re.match(r"^([A-Za-z_][A-Za-z0-9_]*)=(.*)$", line)
        if not m:
            lines.append(line)
            continue
        key = m.group(1)
        seen.add(key)
        if key in values:
            value = values[key]
        elif key in settings:
            value = settings[key]
        elif key in SECRET_KEYS:
            value = ""
        else:
            value = parse_env_text(line)[key]
        if PLACEHOLDER.search(value):
            raise Refusal(f"{key} would keep the example value from .env.example; set it in the intake.")
        lines.append(f"{key}={quote(key, value)}")
    extra = [k for k in settings if k not in seen]
    if extra:
        lines += ["", "# --- This household ---"] + [f"{k}={quote(k, settings[k])}" for k in extra]
    text = "\n".join(lines) + "\n"

    filled = parse_env_text(text)
    empty = [k for k in required_keys(mods) if not filled.get(k)]
    if empty:
        raise Refusal(f"These settings would be empty but the modules need them: {', '.join(empty)}")
    if filled.get("NTFY_EMAIL") and "ntfy.sh" in filled.get("NTFY_URL", "") and not filled.get("NTFY_TOKEN"):
        print("Note: NTFY_EMAIL on ntfy.sh needs NTFY_TOKEN (see .env.example).", file=sys.stderr)

    write_private(out, text, force=args.force)
    print(f"Wrote {out} (mode 600) with {len(filled)} settings; values are not shown.")
    for what, keys in report.items():
        if keys:
            print(f"  {what}: {', '.join(keys)}")
    if report["generated"]:
        print("  These exist only in that file: save them in the operator vault before the file leaves this "
              "computer.")
    return 0


# ---------- check ----------

def cmd_check(args):
    intake = read_intake(args.intake)
    env = read_env(args.env)
    known = example_keys()
    settings = intake_settings(intake)
    check_keys(settings, known)
    _, sources = secret_sources(intake)
    implied = set(known) | set(settings)
    problems = 0

    def report(title, items):
        nonlocal problems
        if items:
            problems += len(items)
            print(f"{title}:")
            for item in items:
                print(f"  {item}")

    report("In .env.example but missing from the .env", sorted(implied - set(env)))
    report("In the .env but unknown (not in .env.example or the intake)",
           sorted(k for k in env if k not in implied and not EXTRA_KEY.match(k)))
    mods_env = [m for m in env.get("MODULES", "").split(",") if m] if "MODULES" in env else None
    mods_intake = settings["MODULES"].split(",")
    if mods_env is not None and sorted(mods_env) != sorted(mods_intake):
        report("Modules differ", [f"intake has: {', '.join(sorted(mods_intake))}",
                                  f".env has:   {', '.join(sorted(mods_env))}"])
    report("Set by the intake, but the .env has another value (values not shown)",
           sorted(k for k, v in settings.items() if k != "MODULES" and k in env and env[k] != v))
    report("Needed by the modules on, but empty",
           [k for k in required_keys(mods_env if mods_env is not None else mods_intake) if not env.get(k)])
    report("Secrets the intake takes from the vault, but empty in the .env",
           sorted(k for k, s in sources.items() if s != "empty" and k in env and not env[k]))
    report("Still an example value from .env.example", sorted(k for k, v in env.items() if PLACEHOLDER.search(v)))
    if problems == 0:
        print(f"The .env matches the intake: {len(env)} settings, modules {', '.join(mods_intake)}.")
        return 0
    return 1


# ---------- init ----------

def toml_str(value: str) -> str:
    """A TOML basic string. json.dumps alone writes characters outside the BMP (an emoji) as surrogate pairs,
    which TOML rejects, so non-ASCII stays as it is."""
    return json.dumps(value, ensure_ascii=False)


def cmd_init(args):
    env = read_env(args.env)
    mods = [m for m in env.get("MODULES", "opencloud,ups").split(",") if m]
    m = re.match(r"^s3:https://([^/]+)/([^/]+)/(.+)$", env.get("RESTIC_REPOSITORY", ""))
    endpoint, bucket, path = m.groups() if m else ("s3.us-west-004.backblazeb2.com", "", "nas")
    example = (Path(__file__).parent / "intake.example.toml").read_text()
    carried = ("POOL_WARN_PCT", "IMMICH_UPLOAD_LOCATION", "IMMICH_DB_LOCATION", "VAULTWARDEN_DATA",
               "OPENCLOUD_DATA", "MEDIA_LOCATION", "MAIL_LOCATION", "OPENCLOUD_APP_TOKENS", "SUBTITLE_LANGUAGES",
               "PORTAL_TITLE", "PORTAL_LOGO")
    extras = {k: v for k, v in env.items()
              if v and (k in carried or (EXTRA_KEY.match(k) and k != "COMPOSE_PROFILES"))}
    env_table = "\n".join(f"{k} = {toml_str(v) if isinstance(v, str) else json.dumps(v)}" for k, v in extras.items())
    replacements = {
        "domain": env.get("APPS_DOMAIN", ""), "timezone": env.get("TZ", "America/Los_Angeles"),
        "ntfy_url": env.get("NTFY_URL", "https://ntfy.sh"), "endpoint": endpoint, "bucket": bucket,
        "path": path, "name": env.get("PORTAL_TITLE") or "Your household",
    }
    text = example
    # The replacements go in through a function, so re.sub takes them as they are: a value's backslashes (and
    # toml_str's escapes) would otherwise be read as re escapes.
    for key, value in replacements.items():
        text = re.sub(rf'(?m)^{key} = ".*?"', lambda _m, k=key, v=value: f"{k} = {toml_str(v)}", text, count=1)
    text = re.sub(r'(?m)^modules = \[.*\]', lambda _m: f"modules = {json.dumps(mods)}", text, count=1)
    text = re.sub(r"(?ms)^\[env\]\n.*?(?=^\[|\Z)", lambda _m: f"[env]\n{env_table}\n\n", text, count=1)
    # The box's secrets already exist: keep them where they are.
    text = re.sub(r"(?ms)^\[secrets\]\n.*?(?=^\[|\Z)",
                  "[secrets]\n# Started from an existing .env: its secrets stay where they are. Fill this in only "
                  "to write a new .env.\n\n", text, count=1)
    if env.get("NTFY_EMAIL"):
        # An email address isn't copied, so the intake never shows it by accident; the operator types it in.
        text = re.sub(r'(?m)^email = ".*?"', 'email = ""   # the .env emails alerts too: put that address here',
                      text, count=1)
    header = ("# Started from an existing .env by `household init`: the domain, time zone, ntfy server, backup\n"
              "# bucket, modules and [env] came from it (no secrets). Every other value is the made-up example:\n"
              "# replace it.\n")
    out = Path(args.out).expanduser()
    if git_work_tree(out) and not git_ignored(out):
        raise Refusal(f"Won't write the intake to {out}: it's inside a git work tree and not ignored.")
    write_private(out, header + text, force=args.force)
    print(f"Wrote {out}. Fill in the household, people, care and network sections.")
    return 0


# ---------- shared HTML ----------

STYLE = """
:root { --paper:#faf6ee; --ink:#1d1a17; --muted:#6b635a; --rule:#d9d0c1; --accent:#9b2d20; }
* { box-sizing:border-box; }
body { margin:0; background:var(--paper); color:var(--ink);
  font:11pt/1.45 "Avenir Next","Helvetica Neue",Helvetica,Arial,sans-serif; }
main { max-width:7.5in; margin:0 auto; padding:0.4in 16px; }
h1,h2,h3 { font-family:"Iowan Old Style","Palatino Linotype",Palatino,Georgia,serif; font-weight:600;
  margin:0 0 .4em; }
h1 { font-size:24pt; } h2 { font-size:16pt; margin-top:1.2em; } h3 { font-size:12.5pt; margin-top:1em; }
.eyebrow { color:var(--accent); letter-spacing:.12em; text-transform:uppercase; font-size:8.5pt; }
.muted { color:var(--muted); }
.page { page-break-after:always; break-after:page; padding-bottom:.3in; }
.page:last-child { page-break-after:auto; break-after:auto; }
.box { border:1px solid var(--rule); border-radius:6px; padding:12px 14px; margin:10px 0; background:#fff8; }
table { border-collapse:collapse; width:100%; }
td,th { text-align:left; vertical-align:top; padding:5px 8px 5px 0; border-bottom:1px solid var(--rule); }
th { width:38%; font-weight:500; color:var(--muted); }
.blank { display:inline-block; min-width:60%; border-bottom:1px solid var(--ink); height:1.1em; }
.value { overflow-wrap:anywhere; }
code, .secret { font-family:"SF Mono",Menlo,Consolas,monospace; font-size:10pt; word-break:break-all; }
.secret { font-size:12pt; letter-spacing:.06em; }
.seal { border:2px dashed var(--accent); border-radius:8px; padding:14px 16px; }
ol.promises { padding-left:1.4em; } ol.promises li { margin:.5em 0; }
.grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(2.1in,1fr)); gap:12px; }
.app { border:1px solid var(--rule); border-radius:8px; padding:12px; break-inside:avoid; background:#fff8; }
.qrs { display:flex; gap:14px; flex-wrap:wrap; }
.qr { text-align:center; font-size:8.5pt; color:var(--muted); }
.qr svg { width:1.15in; height:1.15in; display:block; margin:0 auto 4px; }
.steps { margin:.4em 0 0; padding-left:1.2em; }
@media print { body { background:#fff; } main { padding:0; } .noprint { display:none; } }
@page { margin:0.55in; }
"""


def esc(value):
    return html.escape(str(value or ""))


def page(title, body):
    return (f"<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\">"
            f"<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">"
            f"<meta name=\"robots\" content=\"noindex\"><title>{esc(title)}</title><style>{STYLE}</style>"
            f"</head><body><main>{body}</main></body></html>\n")


def row(label, value, blank=False):
    shown = f'<span class="value">{esc(value)}</span>' if value and not blank else '<span class="blank"></span>'
    return f"<tr><th>{esc(label)}</th><td>{shown}</td></tr>"


def deliver(args, text, what):
    """Write the page to stdout, a file outside any work tree, or a temporary file removed after printing."""
    if args.out == "-":
        sys.stdout.write(text)
        return 0
    if args.out:
        out = Path(args.out).expanduser()
        refuse_in_work_tree(out, what)
        write_private(out, text, force=args.force)
        print(f"Wrote {out} (mode 600). Delete it once it's printed.", file=sys.stderr)
        return 0
    tmpdir = Path(tempfile.mkdtemp(prefix="obento-"))
    out = tmpdir / f"{what.replace(' ', '-')}.html"
    try:
        write_private(out, text)
        opener = "open" if sys.platform == "darwin" else "xdg-open"
        if not args.no_open and shutil.which(opener):
            subprocess.run([opener, str(out)], check=False)
            print(f"Opened the {what} in the browser. Print it, close the tab, then come back here.",
                  file=sys.stderr)
        else:
            print(f"Open {out} in a browser and print it.", file=sys.stderr)
        try:
            with open("/dev/tty") as tty:
                print("Press Return when it's printed, to delete the file... ", end="", file=sys.stderr, flush=True)
                tty.readline()
        except OSError:
            print("No terminal to wait on: deleting the file now.", file=sys.stderr)
    finally:
        if out.exists():
            shred(out)
        shutil.rmtree(tmpdir, ignore_errors=True)
        print(f"Deleted the {what} file.", file=sys.stderr)
    return 0


# ---------- addresses ----------

def addresses(intake, env):
    """The household's app addresses: {key: (address, host for mail apps or None)}."""
    hh, net = section(intake, "household"), section(intake, "network")
    mods = [m for m in env.get("MODULES", "").split(",") if m] if env.get("MODULES") else wanted_modules(intake)
    domain = env.get("APPS_DOMAIN") or net.get("domain", "")
    server = hh.get("server", "")
    tailnet = net.get("tailnet", "<tailnet>.ts.net")
    out = {}
    if domain and "domain" in mods:
        for m in ["core", *mods]:
            for entry in (module_conf(m) or {}).get("HOSTS", "").split():
                key = entry.split(":")[0]
                if key == "@":
                    out["portal"] = f"https://{domain}"
                    continue
                name = env.get(f"HOST_{key.upper().replace('-', '_')}", key)
                out[key] = f"https://{name}.{domain}"
    else:
        base = f"{server}.{tailnet}"
        out.update({"photos": f"https://{base}", "passwords": f"https://{base}:8443",
                    "media": f"https://{base}:8920", "adblock": f"http://{server}:3000",
                    "drives": f"http://{server}:8080"})
        if "opencloud" in mods:
            out["files"] = f"https://{base}:9200"
    return out, mods


# ---------- record ----------

def cmd_record(args):
    intake = read_intake(args.intake)
    env = read_env(args.env)
    hh, net, backup, care = (section(intake, n) for n in ("household", "network", "backup", "care"))
    addr, _ = addresses(intake, env)
    today = datetime.date.today().isoformat()
    sealed = args.with_backup_key
    web = env.get("APPS_DOMAIN") or ", ".join(v for k, v in addr.items() if k in ("photos", "files"))
    admins = net.get("tailscale_admins", [])

    sheet = f"""
<section class="page">
  <div class="eyebrow">Household record</div>
  <h1>{esc(hh.get('name', 'Your household'))}</h1>
  <p class="muted">Filled in on {today}. Keep it like a passport: one copy at home, one somewhere else
  (with a relative, or in a safe deposit box). Don't scan it or save a copy on a computer.</p>
  <h2>Home server emergency sheet</h2>
  <table>
    {row('Runs it', hh.get('runs_it'))}
    {row('Helper (name, phone)', hh.get('helper'))}
    {row('The server', f"{hh.get('server', '')}, {hh.get('location', '')}".strip(', '))}
    {row('Web addresses', web)}
    {row('Passwords', f"Bitwarden organization {hh.get('bitwarden_organization', '')}, collection “Home server”"
         if hh.get('bitwarden_organization') else '', )}
  </table>
  <h3>Off-site backup (Backblaze B2, read with restic; see docs/HANDOVER.md part 4A)</h3>
  <table>
    {row('Repository', env.get('RESTIC_REPOSITORY'))}
    <tr><th>Key ID, application key, backup password</th><td>In the sealed envelope (next page).</td></tr>
    {row('Backblaze account (email)', backup.get('backblaze_account'))}
    <tr><th>Backblaze password</th><td>In Bitwarden</td></tr>
  </table>
  <h3>Accounts that keep it running (sign-ins are in Bitwarden)</h3>
  <table>
    {row('Tailscale signs in with', net.get('tailscale_login'))}
    {row('Tailscale admins', ', '.join(admins))}
    {row('Domain registrar', net.get('registrar'))}
    {row('Domain renews on', net.get('domain_renews'))}
    {row('deSEC account', net.get('desec_account'))}
    {row("The setup's code", hh.get('code'))}
  </table>
  <p class="muted">Update this sheet whenever one of these changes (a new Backblaze key, a new domain).</p>
</section>"""

    key_rows = "".join([
        row("Repository", env.get("RESTIC_REPOSITORY")),
        row("Key ID", env.get("AWS_ACCESS_KEY_ID"), blank=not sealed),
        row("Application key", env.get("AWS_SECRET_ACCESS_KEY"), blank=not sealed),
        row("Backup password", env.get("RESTIC_PASSWORD"), blank=not sealed),
    ]).replace('class="value"', 'class="value secret"')
    seal = f"""
<section class="page">
  <div class="eyebrow">Sealed backup key</div>
  <h1>Your key to the off-site backup</h1>
  <p>With these four values, anyone can read every photo, file and message in the backup, with or without the
  server and with or without us. Fold this page, seal it in an envelope, and sign across the seal. Open it only
  when you need the backup (docs/HANDOVER.md part 4A explains how) and seal a fresh copy afterwards.</p>
  <div class="seal">
    <table>{key_rows}</table>
  </div>
  <p class="muted">{'Printed from the server’s settings.' if sealed else
  'Write the three blank values in by hand from Bitwarden, then seal it.'}</p>
</section>"""

    promises = "".join(f"<li><strong>{esc(t)}</strong> {esc(d)}</li>" for t, d in PROMISES)
    promise_page = f"""
<section class="page">
  <div class="eyebrow">Obento</div>
  <h1>The Obento Promises</h1>
  <ol class="promises">{promises}</ol>
</section>"""

    reach_rows = "".join(row(label, care.get(key)) for label, key in [
        ("Who looks after it", "by"), ("Your contact", "contact"), ("Phone", "phone"), ("Email", "email"),
        ("When to call", "hours"), ("If we can't be reached", "partner")])
    reach = f"""
<section class="page">
  <div class="eyebrow">How to reach us</div>
  <h1>When you need a hand</h1>
  <table>{reach_rows}</table>
  <h3>Before you call</h3>
  <ul>
    <li>Websites won't load at home? The server is also your ad blocker. In the router app, set DNS to
    <strong>Automatic</strong> until it's back.</li>
    <li>An alert on your phone says what happened. Read it to us, or forward it.</li>
    <li>We come in only when you invite us: opening a support request is the invitation.</li>
  </ul>
</section>"""
    return deliver(args, page(f"{hh.get('name', 'Household')} record", sheet + seal + promise_page + reach),
                   "household record")


# ---------- devices ----------

APPS = {
    # key: (title, what it's for, iPhone App Store link, Mac install, address key, how to sign in)
    "tailscale": ("Tailscale", "Connects this device to your home server, at home and away.",
                  "https://apps.apple.com/app/tailscale/id1470499037", "brew install --cask tailscale-app",
                  None, "Sign in with your Tailscale account and allow the VPN. Keep “Use Tailscale DNS” on."),
    "immich": ("Immich", "Backs up your photos and videos to the home server.",
               "https://apps.apple.com/app/immich/id1613945652", "No Mac app: use the browser",
               "photos", "Enter the address, sign in, allow access to All Photos, then turn on backup."),
    "opencloud": ("OpenCloud", "Your files, synced across your devices.",
                  "https://apps.apple.com/app/opencloud-your-data-anywhere/id6743121005",
                  "brew install --cask opencloud", "files", "Enter the address and sign in on the page it opens."),
    "bitwarden": ("Bitwarden", "Your passwords, filled in for you.",
                  "https://apps.apple.com/app/bitwarden-password-manager/id1137397744",
                  "brew install --cask bitwarden (and the browser extension)", "passwords",
                  "Before logging in, choose Self-hosted and enter the address. Then turn on AutoFill."),
    "jellyfin": ("Jellyfin", "Films and TV from the home server.",
                 "https://apps.apple.com/app/jellyfin-mobile/id1480192618",
                 "brew install --cask jellyfin-media-player", "media", "Add a server with the address and sign in."),
    "mail": ("Mail archive", "Every email you've kept, searchable, even after it's deleted in Gmail.",
             None, "Mail (built in)", "mail",
             "Add an Other / IMAP account: incoming and outgoing server below, your archive name as user name."),
    "ntfy": ("ntfy", "Alerts from the server (drives, backups, power cuts).",
             "https://apps.apple.com/app/ntfy/id1625396347", "ntfy in the browser", None,
             "Subscribe to the topic in Bitwarden (collection “Home server”). Allow notifications."),
}
DEVICE_NAMES = {"iphone": "iPhone", "ipad": "iPad"}
ADULT_APPS = ["tailscale", "immich", "opencloud", "bitwarden", "jellyfin", "mail", "ntfy"]
CHILD_APPS = ["tailscale", "immich", "jellyfin"]


def qr_svg(text):
    if not shutil.which("qrencode"):
        raise Refusal("QR codes need qrencode (made offline, so addresses never go to a web service): "
                      "brew install qrencode / sudo apt install qrencode. Or pass --no-qr.")
    r = subprocess.run(["qrencode", "-t", "SVG", "-l", "M", "-m", "2", "-o", "-", text],
                       capture_output=True, text=True, check=True)
    return re.sub(r"<\?xml.*?\?>|<!--.*?-->", "", r.stdout, flags=re.S).strip()


def qr_block(label, text, use_qr):
    code = qr_svg(text) if use_qr else ""
    return f'<div class="qr">{code}{esc(label)}</div>'


def person_apps(person, mods, addr):
    apps = person.get("apps") or (ADULT_APPS if person["role"] == "adult" else CHILD_APPS)
    keep = []
    for a in apps:
        if a not in APPS:
            raise Refusal(f"Person {person.get('name')!r}: unknown app {a!r} (choose from {', '.join(APPS)}).")
        if a == "opencloud" and "opencloud" not in mods or a == "mail" and "mail" not in mods:
            continue
        if a == "ntfy" and not person.get("alerts", person["role"] == "adult"):
            continue
        if APPS[a][4] and APPS[a][4] not in addr:
            continue
        keep.append(a)
    return keep


def login_for(app, person):
    login = person.get("login") or person.get("email", "")
    user = person["username"]
    return {"immich": login, "bitwarden": login, "opencloud": user, "jellyfin": user,
            "mail": person.get("archive_name", user), "tailscale": person.get("tailscale", "")}.get(app, "")


def phone_card(app, person, addr, use_qr):
    title, what, store, _, addr_key, how = APPS[app]
    address = addr.get(addr_key, "") if addr_key else ""
    host = address.split("//")[-1] if app == "mail" else address
    qrs = ""
    if store:
        qrs += qr_block("1. Get the app", store, use_qr)
    if host and app != "mail":
        qrs += qr_block("2. Server address", host, use_qr)
    lines = [f"<p>{esc(what)}</p>", f'<div class="qrs">{qrs}</div>' if qrs else ""]
    if host:
        lines.append(f'<p>{"Server" if app == "mail" else "Address"}: <code>{esc(host)}</code></p>')
    if login_for(app, person):
        lines.append(f"<p>Sign in as: <code>{esc(login_for(app, person))}</code></p>")
    lines.append(f'<p class="muted">{esc(how)}</p>')
    return f'<div class="app"><h3>{esc(title)}</h3>{"".join(lines)}</div>'


def mac_card(app, person, addr):
    title, what, _, install, addr_key, how = APPS[app]
    address = addr.get(addr_key, "") if addr_key else ""
    host = address.split("//")[-1] if app == "mail" else address
    lines = [f"<p>{esc(what)}</p>", f"<p>Install: <code>{esc(install)}</code></p>"]
    if host:
        link = f'<a href="{esc(address)}">{esc(host)}</a>' if app not in ("mail",) else esc(host)
        lines.append(f"<p>{'Server' if app == 'mail' else 'Address'}: <code>{link}</code></p>")
    if login_for(app, person):
        lines.append(f"<p>Sign in as: <code>{esc(login_for(app, person))}</code></p>")
    lines.append(f'<p class="muted">{esc(how)}</p>')
    return f'<div class="app"><h3>{esc(title)}</h3>{"".join(lines)}</div>'


def cmd_devices(args):
    intake = read_intake(args.intake)
    env = read_env(args.env) if args.env else {}
    hh = section(intake, "household")
    addr, mods = addresses(intake, env)
    everyone = people(intake)
    chosen = [p for p in everyone if not args.person or p["username"] in args.person]
    if not everyone:
        raise Refusal("The intake has no [[people]].")
    if not chosen:
        raise Refusal(f"No one with that username (--person); the intake has: "
                      f"{', '.join(p['username'] for p in everyone)}.")
    pages = []
    for p in chosen:
        apps = person_apps(p, mods, addr)
        devices = [d.lower() for d in p.get("devices", ["iphone"])]
        body = [f'<div class="eyebrow">{esc(hh.get("name", ""))} · setting up your devices</div>',
                f"<h1>{esc(p.get('name', p['username']))}</h1>",
                "<p>Install each app, then sign in with the details below. Your passwords aren't on this page: "
                "you choose them, or we set them up with you. Start with Tailscale: the others need it.</p>"]
        phones = [d for d in devices if d in ("iphone", "ipad")]
        if phones:
            body.append(f"<h2>{' and '.join(DEVICE_NAMES[d] for d in dict.fromkeys(phones))}</h2>")
            body.append('<p class="muted">Point the camera at a code: the first opens the App Store, the second '
                        "is the address to enter in the app.</p>")
            body.append('<div class="grid">' + "".join(phone_card(a, p, addr, not args.no_qr) for a in apps) + "</div>")
        if "mac" in devices:
            body.append("<h2>Mac</h2>")
            body.append('<div class="grid">' + "".join(mac_card(a, p, addr) for a in apps) + "</div>")
        other = [d for d in devices if d not in ("iphone", "ipad", "mac")]
        if other:
            body.append(f'<p class="muted">Not covered on this page: {esc(", ".join(other))}. '
                        "Your installer sets these up with you.</p>")
        pages.append(f'<section class="page">{"".join(body)}</section>')
    return deliver(args, page(f"{hh.get('name', 'Household')} device setup", "".join(pages)), "device setup")


# ---------- main ----------

def main():
    ap = argparse.ArgumentParser(prog="household", description=__doc__.split("\n\n")[0],
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)

    p = sub.add_parser("init", help="start an intake from an existing .env")
    p.add_argument("--env", required=True, help=".env to read, or - for stdin")
    p.add_argument("--out", required=True, help="where to write the intake (outside any repository)")
    p.add_argument("--force", action="store_true", help="replace an existing file")
    p.set_defaults(func=cmd_init)

    p = sub.add_parser("env", help="write the box's .env from the intake (mode 600)")
    p.add_argument("--intake", required=True)
    p.add_argument("--out", required=True, help="where to write the .env (outside any repository)")
    p.add_argument("--force", action="store_true", help="replace an existing file")
    p.add_argument("--no-vault", action="store_true",
                   help="don't use the Bitwarden CLI: generated secrets end up only in the file")
    p.set_defaults(func=cmd_env)

    p = sub.add_parser("check", help="compare an existing .env with the intake (key names only)")
    p.add_argument("--intake", required=True)
    p.add_argument("--env", required=True, help=".env to check, or - for stdin")
    p.set_defaults(func=cmd_check)

    for name, func, helptext in [("record", cmd_record, "the printed household record"),
                                 ("devices", cmd_devices, "a device setup page per person")]:
        p = sub.add_parser(name, help=helptext)
        p.add_argument("--intake", required=True)
        p.add_argument("--env", required=(name == "record"), help=".env to read, or - for stdin")
        p.add_argument("--out", help="- for stdout, or a file outside any repository; "
                                     "default: a temporary file, deleted after printing")
        p.add_argument("--force", action="store_true", help="replace an existing --out file")
        p.add_argument("--no-open", action="store_true", help="don't open the browser; print the file's path")
        if name == "record":
            p.add_argument("--with-backup-key", action="store_true",
                           help="print the backup key ID, application key and password on the sealed page "
                                "(otherwise they're left blank to write in by hand)")
        else:
            p.add_argument("--person", action="append", help="only this username (repeatable)")
            p.add_argument("--no-qr", action="store_true", help="leave out the QR codes")
        p.set_defaults(func=func)

    args = ap.parse_args()
    try:
        return args.func(args)
    except Refusal as e:
        print(f"household: {e}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())
