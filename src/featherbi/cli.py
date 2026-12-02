"""featherBI: `build <dashboard.yaml>` turns a dashboard config into one HTML file; `profile` describes sources."""

import argparse
import json
import os
import sys
from importlib.metadata import version
from pathlib import Path

import duckdb

from .config import load_config
from .render import PACKAGE, render
from .sources import profile, snapshot
from .validate import validate


def build(file, out):
    config = load_config(file)
    # Source paths and the default output are relative to the config file, not to the caller's cwd.
    # Lexical, like Node's path.resolve: a symlinked config keeps the directory it was supplied from.
    folder = Path(os.path.abspath(file)).parent
    target = Path(out).resolve() if out else folder / "dist" / f"{config['name']}.html"
    snapshots = snapshot(config["sources"], folder)
    model, period = validate(config, snapshots)
    mb = sum(len(b) for b in snapshots.values()) / 2**20
    if mb > 25:
        print(f"featherbi: warning: the embedded Parquet is {mb:.1f} MB, above 25 MB, which makes the page slow to open and share. Aggregate in the source SQL.", file=sys.stderr)
    html = render(config, snapshots, model, period, PACKAGE.joinpath("assets/shell.js").read_bytes())
    # Written only now, after every step that can fail has passed.
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(html, encoding="utf-8")
    print(f"{target} ({len(html.encode()) / 2**20:.1f} MB)")


def main(argv=None):
    parser = argparse.ArgumentParser(prog="featherbi", description="Build portable dashboards from DuckDB sources and a YAML config.")
    parser.add_argument("--version", action="version", version=f"featherbi {version('featherbi')}")
    commands = parser.add_subparsers(dest="command", required=True)
    p = commands.add_parser("profile", help="describe sources (DuckDB table expressions or files) as JSON")
    p.add_argument("sources", nargs="+")
    b = commands.add_parser("build", help="build a dashboard config into one HTML file")
    b.add_argument("config")
    b.add_argument("--out", help="output file (default: dist/<name>.html next to the config)")
    args = parser.parse_args(argv)
    try:
        if args.command == "profile":
            print(json.dumps(profile(args.sources, Path.cwd()), indent=2, ensure_ascii=False))
        else:
            build(args.config, args.out)
    except (ValueError, OSError, duckdb.Error) as e:
        print(f"featherbi: {e}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
