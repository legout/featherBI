"""`featherbi serve`: watch the project folder, rebuild on a change and let the served page reload.

The preview is a development tool. The page it serves is the ordinary build plus one small script that polls the server for
the build number and reloads when it changes; an exported dashboard carries none of it.
"""
import contextlib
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

RELOAD = "<script>setInterval(async()=>{try{if((await (await fetch('/__featherbi/build')).json()).n!==%d)location.reload()}catch{}},1000)</script>"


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

    def __init__(self, main, config, port, debounce):
        self.main, self.config, self.debounce = main, config.resolve(), debounce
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
                return self.main(["build", str(self.config)])
            except Exception as e:  # the CLI reports the errors it knows; anything else ends up here
                print(f"featherbi: {self.config.name}: {e.__class__.__name__}: {e}", file=sys.stderr)
                return 1

    def serve_built(self):
        """The file the last build wrote (the one newest in dist/), with the reload script, as the served page."""
        dist = self.config.parent / "dist"
        newest = max(dist.glob("*.html"), key=lambda f: f.stat().st_mtime_ns)
        with self.lock:
            self.number += 1
            self.out = newest
            self.html = newest.read_text(encoding="utf-8").replace("</body>", RELOAD % self.number + "</body>")

    def stamp(self):
        """What a build reads: path, size and modification time of every file under the config's folder. `dist`, hidden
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
        return sorted(found)


class Server(http.server.ThreadingHTTPServer):
    daemon_threads = True


class Handler(http.server.BaseHTTPRequestHandler):
    @property
    def preview(self):
        return self.server.preview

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
        if urllib.parse.urlsplit(self.path).path != "/__featherbi/notify":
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

    def json(self, body, status=200):
        data = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)
