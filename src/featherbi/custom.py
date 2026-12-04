"""Custom tile inputs (spec 0009, Dependencies): each tile's entry module graph, styles and declared assets, resolved inside
the config tree after symlink resolution and checked before snapshot, upload or output. No author code runs here."""

import json
import os
import re
import stat

import tree_sitter
import tree_sitter_javascript

from .assets import data_url
from .config import tiles_of

IMAGES = {"png": "image/png", "jpg": "image/jpeg", "jpeg": "image/jpeg", "gif": "image/gif", "webp": "image/webp", "avif": "image/avif", "svg": "image/svg+xml"}
# Static import discovery only (ADR 0005 amendment): the parser is not a browser-ESM validity check.
PARSER = tree_sitter.Parser(tree_sitter.Language(tree_sitter_javascript.language()))
REMOTE = re.compile(r"[A-Za-z][A-Za-z0-9+.-]*:|//")
BUNDLE = "bundle the library into a local module beforehand, or declare the file as a local asset"


def preorder(node):
    stack = [node]
    while stack:
        n = stack.pop()
        yield n
        stack.extend(reversed(n.children))


def specifier_reason(spec):
    """None for an accepted specifier, else why it is rejected."""
    if re.match(r"(?i)data:|blob:", spec):
        return f"{spec.split(',')[0]} specifiers are not supported; {BUNDLE}"
    if REMOTE.match(spec):
        return f"remote modules are not fetched; {BUNDLE}"
    if spec.startswith("/"):
        return "absolute specifiers are not supported; use a ./ or ../ path"
    if not spec.startswith(("./", "../")):
        return f"bare specifiers are not supported; {BUNDLE}"
    if re.search(r"(?i)\.(json|css|wasm)$", spec):
        return "JSON, CSS and WASM module imports are not supported"
    if not spec.endswith((".js", ".mjs")):
        return "a specifier must end in .js or .mjs"
    return None


def edges(source):
    """-> [(specifier, start, end)]: each accepted declaration's specifier and the UTF-8 byte range of its quoted literal,
    in source order. Raises ValueError for the first unsupported form; a rejected file yields no edges at all."""
    # ECMAScript ends a hashbang at CR, U+2028 or U+2029 too; the pinned grammar only at LF and would hide the next line.
    # Only the parser's copy gets an LF, padded to the terminator's byte length, so every byte offset stays the original's.
    bang = re.match(rb"(?:\xef\xbb\xbf)?#!.*?(\r\n|\n|\r|\xe2\x80[\xa8\xa9])", source, re.S)
    scanned = source
    if bang and bang[1] != b"\r\n" and bang[1] != b"\n":
        scanned = source[:bang.start(1)] + b" " * (len(bang[1]) - 1) + b"\n" + source[bang.end(1):]
    root = PARSER.parse(scanned).root_node

    def raw(node):
        return source[node.start_byte:node.end_byte].decode("utf-8", "replace")

    def at(node):
        line, col = node.start_point
        return f"bytes [{node.start_byte}, {node.end_byte}) (line {line + 1}, column {col + 1})"

    if root.has_error:
        bad = next(n for n in preorder(root) if n.is_error or n.is_missing)
        statement = bad.parent
        while statement is not None and statement.type not in ("import_statement", "export_statement"):
            statement = statement.parent
        source_node = statement.child_by_field_name("source") if statement is not None else None
        where = f"import {raw(source_node)}: " if source_node else ""
        what = f"missing {bad.type}" if bad.is_missing else "parse error"
        raise ValueError(f"{where}{what} at {at(bad)}; the file is rejected whole")
    found = []
    for node in preorder(root):
        kind = node.type
        if kind.startswith("jsx_"):
            raise ValueError(f"JSX is not supported, at {at(node)}")
        source_node = node.child_by_field_name("source") if kind in ("import_statement", "export_statement") else None
        if source_node:
            spec = raw(source_node)[1:-1]
            if node.parent is None or node.parent.type != "program":
                raise ValueError(f"import {spec}: a static import or re-export must be at module top level, at {at(node)}")
            allowed = {"import", "import_clause", "from", "string", "comment", ";"} if kind == "import_statement" else {"export", "*", "export_clause", "namespace_export", "from", "string", "comment", ";"}
            for child in node.children:
                if child.type == "import_attribute":
                    raise ValueError(f"import {spec}: import attributes (with {{…}}) are not supported")
                if child.type not in allowed:
                    raise ValueError(f"import {spec}: unsupported import form, at {at(child)}")
                if child.type == "import_clause" and len([c for c in child.children if c.type not in (",", "comment")]) != 1:
                    raise ValueError(f"import {spec}: a default binding combined with named or namespace bindings is not supported; import them separately")
            if any(c.type == "escape_sequence" for c in source_node.children):
                raise ValueError(f"import {spec}: escape sequences and line continuations are not supported in a specifier")
            reason = specifier_reason(spec)
            if reason:
                raise ValueError(f"import {spec}: {reason}")
            found.append((spec, source_node.start_byte, source_node.end_byte))
        elif kind == "call_expression" and node.children[0].type == "import":
            raise ValueError(f"import{raw(node.children[-1])}: dynamic import() is not supported, at {at(node)}")
        elif kind == "meta_property" and node.children[0].type == "import":
            raise ValueError(f"import.meta is not supported, at {at(node)}")
        elif kind == "import" and node.parent is not None and node.parent.type not in ("import_statement", "import", "call_expression", "meta_property"):
            raise ValueError(f"unsupported use of import, at {at(node)}")
    return found


class Tile:
    """One custom tile's checked inputs; every message names the tile."""

    def __init__(self, tile, root, folder, anchor):
        self.name = tile.get("id", tile.get("title", "custom"))
        self.root = root
        self.anchor = anchor
        self.folder = folder

    def fail(self, message):
        return ValueError(f'tile "{self.name}": {message}')

    def rel(self, path):
        return path.relative_to(self.root).as_posix()

    def local(self, path, what, *, declared=None):
        """`path` -> its resolved regular file inside the config tree. `declared`: the raw config value, checked first."""
        if declared is not None:
            if not isinstance(declared, str) or not declared:
                raise self.fail(f"{what} must be a non-empty relative path")
            if REMOTE.match(declared):
                raise self.fail(f"{what} {declared} is remote; nothing remote is fetched for a custom tile; {BUNDLE}")
        try:
            resolved = path.resolve()
        except (OSError, RuntimeError) as e:
            raise self.fail(f"{what} {path} cannot be resolved ({e})") from None
        if declared is not None and declared.startswith("/"):
            raise self.fail(f"{what} {resolved} must be a relative path")
        if not resolved.is_relative_to(self.root):
            raise self.fail(f"{what} resolves to {resolved}, outside the config directory {self.root}")
        if not resolved.exists():
            raise self.fail(f"{what}: {resolved} does not exist")
        if not resolved.is_file():
            raise self.fail(f"{what}: {resolved} is not a regular file")
        return resolved

    def read(self, path, what):
        """The bytes of `path` (a resolved path from local()), opened one component at a time from the retained config
        directory handle without following any link: a parent, file or the directory itself swapped after the check fails
        the build or yields that tree's own bytes, never bytes from outside."""
        names = path.relative_to(self.root).parts
        fd = self.anchor
        try:
            for i, name in enumerate(names):
                last = i == len(names) - 1
                flags = os.O_RDONLY | os.O_NOFOLLOW | (os.O_NONBLOCK if last else os.O_DIRECTORY)
                child = os.open(name, flags, dir_fd=fd)
                if fd != self.anchor:
                    os.close(fd)
                fd = child
            if not stat.S_ISREG(os.fstat(fd).st_mode):
                raise self.fail(f"{what}: {path} is not a regular file")
            with os.fdopen(fd, "rb") as file:
                fd = None
                return file.read()
        except OSError as e:
            raise self.fail(f"{what}: {path} cannot be read ({e.strerror or e}); it changed during the build or is not a regular file inside the config directory") from None
        finally:
            if fd is not None and fd != self.anchor:
                os.close(fd)

    def graph(self, entry, modules):
        """Adds every module reachable from `entry` to `modules` ({path: (bytes, [(start, end, path)])}), once each."""
        def visit(path, chain):
            if path in chain:
                cycle = [*chain[chain.index(path):], path]
                raise self.fail(f"import cycle: {' → '.join(map(self.rel, cycle))}")
            if path in modules:
                return
            data = self.read(path, self.rel(path))
            try:
                found = edges(data)
            except ValueError as e:
                raise self.fail(f"{self.rel(path)}: {e}") from None
            deps = [(start, end, self.local(path.parent / spec, f"{self.rel(path)} imports {spec}")) for spec, start, end in found]
            modules[path] = (data, deps)
            for _, _, dep in deps:
                visit(dep, [*chain, path])

        visit(entry, [])

    def image(self, path, what):
        ext = path.suffix[1:].lower()
        if ext not in IMAGES:
            raise self.fail(f"{what} is not an image ({' '.join(IMAGES)}); fonts, audio, video, WASM and workers are not supported")
        return data_url(IMAGES[ext], self.read(path, what))

    def stylesheet(self, path):
        """The stylesheet's text with every local url() an embedded image; @import and remote or unresolvable references fail."""
        label = self.rel(path)
        try:
            text = self.read(path, label).decode("utf-8")
        except UnicodeDecodeError:
            raise self.fail(f"{label} is not UTF-8 text") from None

        def ref(value):
            if value.startswith(("data:", "#")):
                return None  # passes through unchanged
            what = f"{label}: url({value})"
            if not value or "\\" in value or "?" in value or "#" in value:
                raise self.fail(f"{what}: give a plain relative image path")
            if REMOTE.match(value):
                raise self.fail(f"{what} is remote; nothing remote is fetched for a custom tile; {BUNDLE}")
            if value.startswith("/"):
                raise self.fail(f"{what} is absolute; use a ./ or ../ path")
            return self.image(self.local(path.parent / value, what), what)

        out, i, parens = [], 0, []
        while i < len(text):
            if text.startswith("/*", i):
                end = text.find("*/", i + 2)
                end = len(text) if end < 0 else end + 2
                out.append(text[i:end])
                i = end
                continue
            if text[i] in "\"'":
                end = string_end(text, i)
                url = ref(text[i + 1:end - 1]) if parens and parens[-1] else None  # an image-set() candidate may be a plain string
                out.append(json.dumps(url) if url else text[i:end])
                i = end
                continue
            # A whole identifier, at-keyword or hash at a time, compared by its CSS value: escapes spell names as browsers read them.
            m = WORD.match(text, i)
            if m:
                name, j = css_unescape(m[2]).lower(), m.end()
                if m[1] == "@" and name == "import":
                    raise self.fail(f"{label}: @import is not supported; list the stylesheet in `styles`")
                if m[1] or text[j:j + 1] != "(":
                    out.append(m[0])
                    i = j
                    continue
                if name == "url":
                    j = len(text) - len(text[j + 1:].lstrip(" \t\n\r\f"))
                    if j < len(text) and text[j] in "\"'":
                        end = string_end(text, j)
                        value, j = text[j + 1:end - 1], end
                    else:
                        end = text.find(")", j)
                        end = len(text) if end < 0 else end
                        value, j = text[j:end].rstrip(), end
                    close = re.compile(r"\s*\)").match(text, j)
                    if not close:
                        raise self.fail(f"{label}: unterminated url( at character {i}")
                    url = ref(value)
                    out.append(f"url({json.dumps(url)})" if url else text[i:close.end()])
                    i = close.end()
                    continue
                if name == "src":
                    raise self.fail(f"{label}: src() is not supported; use url() with a relative image path")
                # Strings in type() and other functions are not candidates; a var() fallback takes its place's role.
                parens.append(name in ("image-set", "-webkit-image-set") or (name == "var" and bool(parens) and parens[-1]))
                out.append(text[i:j + 1])
                i = j + 1
                continue
            if text[i] == "(":
                parens.append(False)
            elif text[i] == ")" and parens:
                parens.pop()
            out.append(text[i])
            i += 1
        return "".join(out)


ESCAPE = r"\\(?:[0-9a-fA-F]{1,6}(?:\r\n|[ \t\n\r\f])?|[^\n\r\f0-9a-fA-F])"
WORD = re.compile(rf"([@#]?)((?:[\w-]|[^\x00-\x7f]|{ESCAPE})+)")


def css_unescape(name):
    def code(m):
        if m[1] is None:
            return m[2]
        n = int(m[1], 16)
        return chr(n) if 0 < n <= 0x10FFFF and not 0xD800 <= n <= 0xDFFF else "\ufffd"
    return re.sub(r"\\(?:([0-9a-fA-F]{1,6})(?:\r\n|[ \t\n\r\f])?|(.))", code, name, flags=re.S)


def string_end(text, i):
    j = i + 1
    while j < len(text) and text[j] != text[i]:
        j += 2 if text[j] == "\\" else 1
    return min(j + 1, len(text))


def custom_inputs(config, folder, anchor):
    """-> {"modules": {path: (bytes, [(start, end, path)])}, "tiles": {tile position: {entry, styles, assets}}}: every
    custom tile's checked local inputs, read before snapshot, upload or output. Paths never reach the page. `anchor`: an
    open handle of `folder`, the directory the config was read from; every file is read through it."""
    root = folder.resolve()
    modules, tiles = {}, {}
    try:
        declared = tiles_of(config)
    except (KeyError, TypeError):
        declared = None  # Malformed tile structure still reaches validate() for its established diagnostic.
    if not isinstance(declared, list):
        return {"modules": modules, "tiles": tiles}
    for position, tile in enumerate(declared):
        if not isinstance(tile, dict) or tile.get("type") != "custom" or not isinstance(tile.get("entry"), str) or not tile["entry"]:
            continue
        if anchor is None or os.open not in os.supports_dir_fd:
            raise ValueError(f"{folder}: this platform cannot open files relative to a directory, so custom tile files cannot be read safely")
        here, held = os.stat(root), os.fstat(anchor)
        if (here.st_dev, here.st_ino) != (held.st_dev, held.st_ino):
            raise ValueError(f"{folder}: the config directory was replaced during the build; nothing was written")
        t = Tile(tile, root, folder, anchor)
        entry = t.local(folder / tile["entry"], "entry", declared=tile["entry"])
        t.graph(entry, modules)
        styles = tile.get("styles", [])
        if not isinstance(styles, list):
            raise t.fail("`styles` must be a list of relative stylesheet paths")
        sheets = [t.stylesheet(t.local(folder / str(s), f"styles {s}", declared=s)) for s in styles]
        assets = tile.get("assets", {})
        if not isinstance(assets, dict):
            raise t.fail("`assets` must map names to relative image paths")
        images = {}
        for name, file in assets.items():
            if not isinstance(name, str) or not re.fullmatch(r"[a-z][a-z0-9_-]{0,63}", name):
                raise t.fail(f'asset "{name}": the name must match ^[a-z][a-z0-9_-]{{0,63}}$')
            what = f'asset "{name}" ({file}) of {tile["entry"]}'
            images[name] = t.image(t.local(folder / str(file), what, declared=file), what)
        tiles[position] = {"entry": entry, "styles": sheets, "assets": images}
    return {"modules": modules, "tiles": tiles}


def page_modules(modules):
    """-> {path: import map key}, {key: data: URL}: each module once (a diamond is one instance), its specifiers rewritten
    to the keys at their byte ranges. Keys and URL fragments carry no path."""
    keys = {path: f"featherbi-tile/{i}.mjs" for i, path in enumerate(modules)}
    urls = {}
    for path, (data, deps) in modules.items():
        for start, end, dep in sorted(deps, reverse=True):
            data = data[:start] + json.dumps(keys[dep]).encode() + data[end:]
        # The URL is the browser's module identity: the fragment keeps equal bytes at different paths distinct.
        urls[keys[path]] = f"{data_url('text/javascript', data)}#{keys[path]}"
    return keys, urls
