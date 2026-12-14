#!/usr/bin/env python3
"""
Chat's small model: the one Open WebUI uses for the work around a chat (its title, tags, follow-up questions,
the search and document queries it writes, autocomplete, image prompts) instead of the model being chatted with,
which is the large one more often than not. 'sudo obento setup chat --models' runs both halves (RUNBOOK "Chat"):

  system-model.py pick <ollama url> <wanted> <preferred> <skip>
      on the server: prints the model to use, from those the model server's Ollama has. <wanted> (may be
      empty) must be there; otherwise <preferred> when it's there (the model notes already keeps loaded), else
      the smallest one that can chat and is at least 2 GB, else the smallest. <skip> is the model that reads
      photos and scans, which is never picked.

  system-model.py set <model>
      inside the open-webui container: writes it as Open WebUI's System Model for local and external models
      alike, in its settings table. Open WebUI reads the table for each request, so nothing restarts. It only
      changes the two rows Open WebUI made itself, and stops when they aren't there (a version that stores its
      settings differently).

Standard library only: the second half runs with the container's Python.
"""
import json
import sqlite3
import sys
import time
import urllib.request

ROWS = ("system_model.default", "system_model.external")
DATABASE = "/app/backend/data/webui.db"
LARGE_ENOUGH = 2 * 10**9


def stop(message):
    print(f"system-model: {message}", file=sys.stderr)
    sys.exit(1)


def ask(url, body=None):
    data = json.dumps(body).encode() if body is not None else None
    with urllib.request.urlopen(urllib.request.Request(url, data=data), timeout=20) as response:
        return json.load(response)


def full_name(name):
    last = name.rsplit("/", 1)[-1]
    return name if ":" in last else f"{name}:latest"


def pick(ollama, wanted, preferred, skip):
    try:
        models = {m["name"]: m.get("size", 0) for m in ask(f"{ollama}/api/tags")["models"]}
    except (OSError, ValueError, KeyError) as error:
        stop(f"the model server's Ollama at {ollama} doesn't answer ({error}).")
    if wanted:
        if full_name(wanted) not in models:
            stop(f"the model server has no model named {wanted}. It has: {', '.join(sorted(models))}")
        return full_name(wanted)
    if preferred and full_name(preferred) in models:
        return full_name(preferred)

    def chats(name):
        try:
            return "completion" in ask(f"{ollama}/api/show", {"model": name}).get("capabilities", [])
        except (OSError, ValueError):
            return False

    candidates = sorted((size, name) for name, size in models.items() if name != full_name(skip) and chats(name))
    if not candidates:
        stop("the model server's Ollama has no model that can chat ('obento setup ollama' there downloads them).")
    large_enough = [name for size, name in candidates if size >= LARGE_ENOUGH]
    return large_enough[0] if large_enough else candidates[0][1]


def set_model(model):
    try:
        db = sqlite3.connect(f"file:{DATABASE}?mode=rw", uri=True, timeout=30)  # rw: never creates one
        stored = dict(db.execute("SELECT key, value FROM config WHERE key IN (?, ?)", ROWS))
    except sqlite3.Error as error:
        stop(f"can't read Open WebUI's settings ({error}).")
    if set(stored) != set(ROWS):
        stop("this version of Open WebUI keeps its settings differently. Set it in Chat instead: "
             "Admin Panel, Settings, the System Model (Task Model in older versions).")
    with db:
        db.executemany("UPDATE config SET value = ?, updated_at = ? WHERE key = ?",
                       [(json.dumps(model), int(time.time()), key) for key in ROWS])
    before = sorted({json.loads(value) for value in stored.values()} - {"", model})
    print(f"was: {', '.join(before)}" if before else "was: the model of each chat")


if __name__ == "__main__":
    if sys.argv[1:2] == ["pick"] and len(sys.argv) == 6:
        print(pick(*sys.argv[2:]))
    elif sys.argv[1:2] == ["set"] and len(sys.argv) == 3:
        set_model(sys.argv[2])
    else:
        stop("usage: system-model.py pick <ollama url> <wanted> <preferred> <skip> | set <model>")
