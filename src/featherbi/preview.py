"""`featherbi serve`: watch the project folder, rebuild on a change and let the served page reload.

The preview is a development tool. The page it serves is the ordinary build plus one small script that polls the server for
the build number and reloads when it changes; an exported dashboard carries none of it.
"""
import contextlib
import copy
import http.server
import io
import json
import os
import socket
import sys
import threading
import time
import urllib.parse
import urllib.request
from pathlib import Path
from typing import cast

from ruamel.yaml import YAML

# The served page also learns what Keep as tile needs: that a preview is there, and which file it keeps tiles in.
RELOAD = "<script>window.__fbPreview=%s;setInterval(async()=>{try{if((await (await fetch('/__featherbi/build')).json()).n!==%d)location.reload()}catch{}},1000)</script>"


def free_port(default):
    for port in range(default, default + 50):
        with socket.socket() as s:
            try:
                s.bind(("127.0.0.1", port))
                return port
            except OSError:
                pass
    raise ValueError(f"no free port from {default} on; pass --port")


def build_number(port):
    """The build number a `serve` on `port` has reached, or None when none answers."""
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/__featherbi/build", timeout=1) as r:
            return json.load(r)["n"]
    except (OSError, ValueError, KeyError):
        return None


def notify(config, port):
    """Tell a running `serve` for `config` on `port` to reload the page it has, without building again."""
    if build_number(port) is None:
        return False
    request = urllib.request.Request(f"http://127.0.0.1:{port}/__featherbi/notify", data=json.dumps(str(config.resolve())).encode(), headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(request, timeout=5) as r:
            return r.status == 204
    except OSError:
        return False


class Preview:
    """Builds `config` into `dist/<name>.html` next to it and serves that page on 127.0.0.1. `main` is the CLI's main():
    it takes argv, prints the result or the error and returns 0 or 1."""

    def __init__(self, main, config, port, debounce, shell=None):
        self.main, self.config, self.debounce = main, config.resolve(), debounce
        # A custom shell (`serve --shell`), resolved against the cwd as `build --shell` does; it may live outside the folder.
        self.shell = None if shell is None else Path(os.path.abspath(shell))
        self.with_shell = [] if self.shell is None else ["--shell", str(self.shell)]
        self.out = None  # dist/<name>.html of the last good build; the name comes from the config
        self.number, self.html = 0, None  # the page of the last good build; None until the first one
        self.port = port or free_port(8790)
        self.reload = threading.Event()  # set by --notify: serve the page again without building
        self.lock = threading.Lock()

    def run(self):
        server = Server(("127.0.0.1", self.port), Handler)
        server.preview = self
        threading.Thread(target=self.watch, daemon=True).start()
        print(f"featherbi: serving {self.config} at http://127.0.0.1:{server.server_address[1]}/ (Ctrl+C stops; dist/ stays)", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
        finally:
            server.server_close()

    def watch(self):
        seen = None  # the first round builds what is there, like every later change
        while True:
            if self.reload.is_set():  # --notify: serve the newest file in dist/ without building
                self.reload.clear()
                seen = self.stamp()  # the file was built from the current inputs; they need no build of their own
                self.serve_built()
                print(f"featherbi: reloaded {self.out} (build {self.number})", flush=True)
            stamp = self.stamp()
            if stamp == seen:
                time.sleep(0.1)
                continue
            if seen is not None:
                time.sleep(self.debounce)  # changes inside the debounce are one build
            started, out = time.monotonic(), io.StringIO()
            print(f"featherbi: {self.config.name} changed, building" if self.number else f"featherbi: building {self.config}", flush=True)
            status = self.build_quietly(out)
            seconds = time.monotonic() - started
            print(out.getvalue().rstrip(), flush=True)
            if status:
                print("featherbi: the last build failed; the page shows the previous build", flush=True)
            else:
                self.serve_built()
            print(f"featherbi: build {self.number} took {seconds:.2f} s" + ("  (slow: above 2 s; reusing the data snapshot would pay off here)" if seconds > 2 else ""), flush=True)
            seen = self.stamp()  # after the build: a file written while it ran is a change, not the state it was built from

    def build_quietly(self, out):
        """-> 0, or 1 after the error is in `out`. Whatever goes wrong, the watcher lives on: a preview that stops
        watching after one bad file would look alive and do nothing."""
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(out):
            try:
                return self.main(["build", str(self.config), *self.with_shell])
            except Exception as e:  # the CLI reports the errors it knows; anything else ends up here
                print(f"featherbi: {self.config.name}: {e.__class__.__name__}: {e}", file=sys.stderr)
                return 1

    def keep_tile(self, tile, tab=None):
        """Append `tile` to the config file (Keep as tile, spec 0012 §2) -> None, or the build's message when the result does
        not build. The file is read and written by ruamel.yaml's round trip, which keeps comments and quoting; a candidate
        beside it is built first and replaces the author's file only when that build succeeds."""
        yaml = YAML()
        yaml.preserve_quotes = True
        yaml.width = 4096  # a long SQL string stays on one line, as the author wrote it
        text = self.config.read_text(encoding="utf-8")
        data = yaml.load(text)
        # The indentation the author uses: that of the first item of the tile list.
        lines = text.splitlines()
        key = "sections:" if data.get("layout") == "tabs" else "tiles:"
        at = next((i for i, line in enumerate(lines) if line.startswith(key)), None)
        item = next((l for l in lines[at + 1:] if l.lstrip().startswith("- ")), "  - ") if at is not None else "  - "
        indent = len(item) - len(item.lstrip())
        yaml.indent(mapping=max(indent, 2), sequence=indent + 2, offset=indent)
        if data.get("layout") == "tabs":
            sections = data.get("sections")
            # an integer only: bool is an int in Python, and a string is not coerced
            if type(tab) is not int or not isinstance(sections, list) or not 1 <= tab <= len(sections):
                return f"Keep as tile needs a Dashboard tab number from 1 to {len(sections) if isinstance(sections, list) else 0} for this `layout: tabs` dashboard"
            target = sections[tab - 1]
            if not isinstance(target.get("tiles"), list):
                return f"Dashboard tab {tab} has no `tiles` list to keep a tile in"
            if any(o is not target and o.get("tiles") is target["tiles"] for o in sections if hasattr(o, "get")):
                # A YAML alias shares one list between tabs: this tab gets its own copy, so only it changes. The shared
                # list keeps its anchor and comment; the copy has neither.
                shared = target["tiles"]
                own = copy.deepcopy(shared)
                if shared.anchor.value:
                    shared.yaml_set_anchor(shared.anchor.value, always_dump=True)
                own._yaml_anchor = None
                own.ca.comment = None
                # Drop the shared list's comment tokens; keep only the note the author put on this tab's own `tiles` key.
                note = (target.ca.items.pop("tiles", None) or [None])[0]
                if note:
                    target.ca.items["tiles"] = [None, None, note, None]
                own.fa.set_block_style()
                target["tiles"] = own
            target["tiles"].append(tile)
        elif tab is not None:
            return "this dashboard is not tabbed now, so it has no Dashboard tab to keep a tile in; reload the page"
        elif "tiles" not in data:
            return "this dashboard keeps its tiles in `sections`; Keep as tile needs a flat `tiles` list or `layout: tabs`"
        else:
            data["tiles"].append(tile)
        candidate = self.config.with_name(f".candidate-{self.config.name}")
        try:
            with candidate.open("w", encoding="utf-8") as f:
                yaml.dump(data, f)
            out = io.StringIO()
            with contextlib.redirect_stdout(out), contextlib.redirect_stderr(out):
                status = self.main(["build", str(candidate), "--out", str(candidate.with_suffix(".html")), *self.with_shell])
            if status:
                return out.getvalue().strip().splitlines()[-1] if out.getvalue().strip() else "the build failed"
            os.replace(candidate, self.config)  # the watcher sees the change and rebuilds the page
            return None
        finally:
            candidate.unlink(missing_ok=True)
            candidate.with_suffix(".html").unlink(missing_ok=True)

    def serve_built(self):
        """The file the last build wrote (the one newest in dist/), with the reload script, as the served page."""
        dist = self.config.parent / "dist"
        newest = max(dist.glob("*.html"), key=lambda f: f.stat().st_mtime_ns)
        with self.lock:
            self.number += 1
            self.out = newest
            self.html = newest.read_text(encoding="utf-8").replace("</body>", RELOAD % (json.dumps({"config": str(self.config)}).replace("<", "\\u003c"), self.number) + "</body>")

    def stamp(self):
        """What a build reads: path, size and modification time of every file under the config's folder, plus a `--shell` file. `dist`, hidden
        folders and the server's own log (when its output is redirected into the folder) are left out."""
        found = []
        for dirpath, dirnames, filenames in os.walk(self.config.parent):
            dirnames[:] = [d for d in dirnames if d not in ("dist", "node_modules", "__pycache__") and not d.startswith(".")]
            for name in filenames:
                if name.startswith("."):
                    continue
                try:
                    stat = os.stat(Path(dirpath, name))
                    found.append((str(Path(dirpath, name).relative_to(self.config.parent)), stat.st_size, stat.st_mtime_ns // 1_000_000))
                except OSError:
                    pass
        if self.shell is None:
            return sorted(found)
        try:  # the shell file is an input too, wherever it lies; a missing one is a state of its own
            stat = os.stat(self.shell)
            shell = (str(self.shell), stat.st_size, stat.st_mtime_ns // 1_000_000)
        except OSError:
            shell = (str(self.shell), -1, -1)
        return [*sorted(found), shell]


class Server(http.server.ThreadingHTTPServer):
    daemon_threads = True
    preview: Preview  # set by Preview.run() before the server starts


class Handler(http.server.BaseHTTPRequestHandler):
    @property
    def preview(self) -> Preview:
        return cast(Server, self.server).preview

    def log_message(self, format, *args):
        pass

    def do_GET(self):
        path = urllib.parse.urlsplit(self.path).path
        if path == "/__featherbi/build":
            with self.preview.lock:
                return self.json({"n": self.preview.number})
        with self.preview.lock:
            html = self.preview.html
        if path not in ("/", "/index.html"):
            return self.json({"error": "the preview serves the dashboard only"}, 404)
        if html is None:
            return self.json({"error": "no build yet; see the terminal"}, 503)
        data = html.encode()
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def do_POST(self):
        route = urllib.parse.urlsplit(self.path).path
        if route == "/__featherbi/tile":
            return self.keep()
        if route != "/__featherbi/notify":
            return self.json({"error": "the preview serves the dashboard only"}, 404)
        try:
            config = Path(json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)))).resolve()
        except (ValueError, OSError, AttributeError):
            return self.json({"error": "expected the config path as a JSON string"}, 400)
        if config != self.preview.config:
            return self.json({"error": f"this preview serves {self.preview.config}"}, 409)
        self.preview.reload.set()
        self.send_response(204)
        self.end_headers()

    def keep(self):
        """Keep as tile: the page of this preview only (its own Origin), for this preview's config only."""
        origin = self.headers.get("Origin")
        if origin and origin != f"http://127.0.0.1:{self.preview.port}":
            return self.json({"error": "only the page this preview serves may keep a tile"}, 403)
        try:
            body = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)))
            config, tile = Path(body["config"]).resolve(), body["tile"]
            assert isinstance(tile, dict)
        except (ValueError, OSError, KeyError, TypeError, AssertionError):
            return self.json({"error": "expected {config, tile}"}, 400)
        if config != self.preview.config:
            return self.json({"error": f"this preview serves {self.preview.config}"}, 409)
        with self.preview.lock:
            problem = self.preview.keep_tile(tile, body.get("tab"))
        if problem:
            return self.json({"error": problem}, 422)
        self.json({"kept": True})

    def json(self, body, status=200):
        data = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)
