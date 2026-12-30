"""__TITLE__'s server: Python's own http.server and SQLite. Mini starts it, and only this app can reach it."""
import argparse
import json
import os
import re
import sqlite3
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlsplit

ROUTES = []


class Problem(Exception):
    """A mistake to tell the person about, in plain words."""


def route(method, pattern):
    def add(fn):
        ROUTES.append((method, re.compile(pattern + r"\Z"), fn))
        return fn
    return add


def connect(folder):
    path = os.path.join(folder, "data.db")
    new = not os.path.exists(path)
    db = sqlite3.connect(path, timeout=10)
    db.row_factory = sqlite3.Row
    if new:  # it works only before the first table: what is deleted gives its room back, for when the app's space is full
        db.execute("PRAGMA auto_vacuum=FULL")
    db.execute("PRAGMA journal_mode=WAL")
    db.execute("CREATE TABLE IF NOT EXISTS items (id INTEGER PRIMARY KEY, name TEXT NOT NULL)")
    return db


@route("GET", "/items")
def list_items(db, query, body):
    words = (f"%{query.get('q', '')}%",)
    rows = db.execute("SELECT id, name FROM items WHERE name LIKE ? ORDER BY id DESC LIMIT 200", words)
    # A list that is cut says so: `total` is how many there are.
    return {"items": [dict(r) for r in rows], "total": db.execute("SELECT count(*) FROM items WHERE name LIKE ?", words).fetchone()[0]}


@route("POST", "/items")
def add_item(db, query, body):
    name = str(body.get("name", "")).strip()
    if not name:
        raise Problem("Give the item a name.")
    return {"id": db.execute("INSERT INTO items (name) VALUES (?)", (name,)).lastrowid}


def handle(folder, method, target, body):
    """One request: (status, answer). Tests call this without a network."""
    url = urlsplit(target)
    query = {k: v[-1] for k, v in parse_qs(url.query).items()}
    for m, pattern, fn in ROUTES:
        found = pattern.match(url.path)
        if m == method and found:
            db = connect(folder)
            try:
                with db:
                    return 200, fn(db, query, body, *found.groups())
            except Problem as e:
                return 400, {"error": str(e)}
            except sqlite3.OperationalError as e:
                if "is full" not in str(e):
                    raise
                return 507, {"error": "There is no room left on this computer, so this was not saved."}
            finally:
                db.close()
    return 404, {"error": "There is no such page."}


def serve(port, folder):
    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def answer(self):
            try:
                raw = self.rfile.read(int(self.headers.get("Content-Length") or 0))
                status, out = handle(folder, self.command, self.path, json.loads(raw or b"{}"))
            except Exception as e:  # the program's own mistake: say it, and keep the server up
                self.log_error("%s: %s", type(e).__name__, e)
                status, out = 500, {"error": "Something went wrong in the app's server."}
            data = json.dumps(out).encode()
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        do_GET = do_POST = do_PUT = do_DELETE = answer

        def log_request(self, *a):
            pass

    ThreadingHTTPServer(("127.0.0.1", port), Handler).serve_forever()


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--port", type=int, required=True)
    p.add_argument("--data", required=True)
    a = p.parse_args()
    serve(a.port, a.data)
