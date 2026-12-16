"""featherBI: `build <dashboard.yaml>` turns a dashboard config into one HTML file (or a --split folder); `profile` describes sources."""

import argparse
import contextlib
import json
import os
import re
import sys
from importlib.metadata import version
from pathlib import Path

import duckdb

from .config import load_config
from .connections import catalog, selected
from .custom import custom_inputs
from .remote import remote
from .render import PACKAGE, render
from .sources import live_source, opened, profile, snapshot
from .validate import validate

USAGE = "featherbi build <dashboard.yaml> [--out <path>] [--offline | --split | --remote s3://<bucket>/<prefix> [--expires <n>h|<n>d]] [--shell <file>] [--notify [--port <n>]] | serve <dashboard.yaml> [--shell <file>] [--port <n>] [--debounce <s>] | profile [--connection NAME] <table expression, file, OneLake item path, Azure or GCS storage path>… | connections {list,scopes,test NAME}"


def earlier_build(out):
    """A split folder may be new or empty, or hold only what an earlier featherBI split build wrote there (its index.html
    lists those files). Anything else is left as it is and the build stops before the first write. -> the files to replace."""
    if not out.exists():
        return []
    if not out.is_dir():
        raise ValueError(f"--split: {out} is a file; --out must name the folder to write")
    present = sorted(p.name for p in out.iterdir())
    m = re.search(r"<meta name=\"featherbi-split\" content='([^']*)'>", (out / "index.html").read_text(encoding="utf-8", errors="replace")) if "index.html" in present else None
    try:
        meta = json.loads(m[1]) if m else []  # the files the earlier build wrote there (older builds: {"<file>": sha-256})
    except json.JSONDecodeError:
        raise ValueError(f"--split: {out}/index.html has a damaged featherbi-split list; nothing was written. Build into another folder, or remove it yourself") from None
    ours = ["index.html", *meta] if m else []
    foreign = [f for f in present if f not in ours]
    if foreign:
        raise ValueError(f"--split: {out} holds files a featherBI build did not write ({', '.join(foreign)}); nothing was written. Build into another folder, or remove them yourself")
    return [out / f for f in present]


# The selected shell, `--shell <file>` or the installed default: its bytes, once its first line declares contract v7.
# The file is read, never imported or run; anything else stops the build before any output is written or uploaded.
DECLARATION = "export const manifest = { shell: 7 };"


def read_shell(file):
    at = os.path.abspath(file)
    try:
        data = Path(at).read_bytes()
    except OSError as e:
        raise ValueError(f"shell {at}: the file cannot be read ({e.strerror or e}); a shell is an ES module whose first line is `{DECLARATION}`") from None
    first = re.sub(r"\r$", "", data.decode("utf-8", "replace").removeprefix("\ufeff").split("\n")[0])
    other = re.fullmatch(r"export const manifest = \{ shell: (\d+) \};", first)
    if first != DECLARATION:
        said = f"it declares shell contract v{other[1]}, which this featherBI does not support; " if other else ""
        raise ValueError(f"shell {at}: {said}the first line must be exactly `{DECLARATION}` (shell contract v7, references/shell.md)")
    return data


def build(args):
    if args.offline and args.split:
        raise ValueError("--offline and --split cannot be combined")
    if args.remote is not None and (args.offline or args.split):
        raise ValueError("--remote cannot be combined with --offline or --split")
    if args.expires is not None and args.remote is None:
        raise ValueError("--expires needs --remote")
    if args.remote is not None and not re.match(r"s3://[^/]+", args.remote):
        raise ValueError("--remote must be an s3://<bucket>/<prefix> URL")
    duration = re.fullmatch(r"(\d+)([hd])", "7d" if args.expires is None else args.expires)
    expires = duration and int(duration[1]) * (3600 if duration[2] == "h" else 86400)
    # 7 days is the SigV4 maximum.
    if not expires or expires < 3600 or expires > 7 * 86400:
        raise ValueError(f"--expires must be <n>h or <n>d, from 1h to 7d, not {args.expires}")
    shell = read_shell(args.shell) if args.shell is not None else read_shell(str(PACKAGE.joinpath("assets/shell.js")))
    config, theme = load_config(args.config)
    mode = "offline" if args.offline else "split" if args.split else "default"
    # Source paths and the default output are relative to the config file, not to the caller's cwd.
    # Lexical, like Node's path.resolve: a symlinked config keeps the directory it was supplied from.
    folder = Path(os.path.abspath(args.config)).parent
    target = config["name"] if mode == "split" else f"{config['name']}.html"
    out = Path(os.path.abspath(args.out)) if args.out else folder / "dist" / target
    replace = earlier_build(out) if mode == "split" else []
    custom = custom_inputs(config, folder)  # before snapshot, upload or output, in every mode
    live = {name: live_source(name, source["live"]) for name, source in config["sources"].items() if "live" in source}
    if live and args.remote is not None:
        raise ValueError(f'source "{next(iter(live))}": `live` cannot be combined with --remote')
    snapshots, opens = snapshot(config["sources"], folder, selected(config.get("connections", [])))
    model, period = validate(config, snapshots, live)
    # start: empty (spec 0015 §1): the tiles were checked against the sample, and the page embeds only the contract.
    for name, o in opens.items():
        if o["empty"] is not None:
            snapshots[name] = o["empty"]
    mb = sum(len(b) for b in snapshots.values()) / 2**20
    remote_data = None
    if args.remote is not None:
        # Nothing is written before every table is uploaded and its presigned URL passed the CORS preflight.
        print(f"featherbi: remote data: {mb:.1f} MB, downloaded by every viewer on open", file=sys.stderr)
        if mb > 200:
            print("featherbi: warning: the remote data is above 200 MB; every viewer downloads this on open; aggregate in source SQL.", file=sys.stderr)
        if os.environ.get("AWS_SESSION_TOKEN"):
            print("featherbi: warning: links stop working when the session token expires, possibly before --expires", file=sys.stderr)
        remote_data = remote(snapshots, args.remote, expires, os.environ)
    elif mode != "split" and mb > 25:
        print(f"featherbi: warning: the embedded Parquet is {mb:.1f} MB, above 25 MB, which makes the page slow to open and share. Build with --split, or aggregate in the source SQL.", file=sys.stderr)
    html = render(config, theme, snapshots, model, period, shell, mode, remote_data, custom=custom, opens=opens, live=live)
    for f in replace:  # only now, after every step that can fail has passed
        f.unlink()
    if mode == "split":
        out.mkdir(parents=True, exist_ok=True)
        (out / "index.html").write_text(html, encoding="utf-8")
        for name, data in snapshots.items():
            (out / f"{name}.parquet").write_bytes(data)
        print(f"{out / 'index.html'} (serve this folder, e.g. with python3 -m http.server; it does not open from file://)")
    else:
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(html, encoding="utf-8")
        print(f"{out} ({len(html.encode()) / 2**20:.1f} MB)")
    if args.notify:
        from .preview import notify
        print("featherbi: the preview reloaded" if notify(Path(os.path.abspath(args.config)), args.port) else "featherbi: no preview is running for this config; built only")


def main(argv=None):
    parser = argparse.ArgumentParser(prog="featherbi", description="Build portable dashboards from DuckDB sources and a YAML config.", usage=USAGE)
    parser.add_argument("--version", action="version", version=f"featherbi {version('featherbi')}")
    commands = parser.add_subparsers(dest="command", required=True)
    p = commands.add_parser("profile", help="describe sources (DuckDB table expressions, files, OneLake item paths or Azure storage paths) as JSON")
    p.add_argument("--connection", action="append", default=[])
    p.add_argument("sources", nargs="+")
    c = commands.add_parser("connections", help="inspect native S3, OneLake, Azure and GCS connections")
    actions = c.add_subparsers(dest="action", required=True)
    actions.add_parser("list")
    actions.add_parser("scopes")
    actions.add_parser("test", help="check secret resolution locally, not storage permissions").add_argument("name")
    b = commands.add_parser("build", help="build a dashboard config into one HTML file or a --split folder")
    b.add_argument("config")
    b.add_argument("--out", help="output file or --split folder (default: dist/<name>.html or dist/<name> next to the config)")
    b.add_argument("--offline", action="store_true", help="inline every library, so the page opens with the network blocked")
    b.add_argument("--split", action="store_true", help="write a folder: index.html plus one Parquet file per source")
    b.add_argument("--remote", metavar="s3://<bucket>/<prefix>", help="upload the snapshots and embed presigned links")
    b.add_argument("--expires", metavar="<n>h|<n>d", help="lifetime of the --remote links, 1h to 7d (default 7d)")
    b.add_argument("--shell", metavar="<file>", help="a shell module (contract v7) in place of the installed default")
    b.add_argument("--notify", action="store_true", help="also tell a running `featherbi serve` for this config to reload its page")
    b.add_argument("--port", type=int, default=8790, help="the port of the `serve` to notify (default: 8790)")
    s = commands.add_parser("serve", help="watch the project folder, rebuild on a change and serve the page on 127.0.0.1")
    s.add_argument("config")
    s.add_argument("--shell", metavar="<file>", help="build every preview with this shell module (contract v7); a change to it rebuilds")
    s.add_argument("--port", type=int, help="to serve on (default: 8790, or the next free one)")
    s.add_argument("--debounce", type=float, default=0.3, help="seconds to wait for further changes before one build (default: 0.3)")
    args = parser.parse_args(argv)
    if args.command == "serve":
        from .preview import Preview
        with contextlib.suppress(KeyboardInterrupt):
            Preview(main, Path(args.config), args.port, args.debounce, args.shell).run()
        return 0
    try:
        if args.command == "profile":
            print(json.dumps(profile(args.sources, Path.cwd(), selected(args.connection)), indent=2, ensure_ascii=False, allow_nan=False))
        elif args.command == "connections":
            if args.action == "test":
                with opened("", Path.cwd(), selected([args.name])):
                    print(f"{args.name}: temporary secret created; storage permissions not tested")
            else:
                for name, spec in catalog().items():
                    print(name, *(spec["scope"] if args.action == "scopes" else []))
        else:
            build(args)
    except (ValueError, OSError, duckdb.Error) as e:
        print(f"featherbi: {e}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
