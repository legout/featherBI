"""Themes (spec 0003): a built-in theme or the author's theme file becomes one <style> block that overrides the DaisyUI
tokens of the prebuilt CSS, plus an embedded font and logo. Everything is checked before any source is read."""

import base64
import math
import os
import re
import sys
from importlib.resources import files
from pathlib import Path
from typing import NoReturn

from .filters import DATA_KEYS

BUILT_IN = Path(str(files("featherbi").joinpath("themes")))
NAMES = ["primary", "secondary", "accent", "neutral", "info", "success", "warning", "error"]
TOKENS = ["base-100", "base-200", "base-300", "base-content", *[t for n in NAMES for t in (n, f"{n}-content")]]
KEYS = ["name", "light", "dark", "palette", "radius", "font", "logo", "shadow", "charts"]
LEGEND_POSITIONS = ["left", "center", "right"]
# ECharts' built-in legend markers (an `image://` or `path://` icon is left to a tile's `option`).
LEGEND_ICONS = ["circle", "rect", "roundRect", "triangle", "diamond", "pin", "arrow", "none"]
# The schemes ride on the two themes of the prebuilt CSS (winter, night), so a token the file leaves out keeps its default.
SELECTOR = {"light": ":root,[data-theme=winter]", "dark": ":root:has(input.theme-controller[value=night]:checked),[data-theme=night]"}
HEX = re.compile(r"#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})", re.IGNORECASE)
NUMBER = r"[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?"
OKLCH = re.compile(
    rf"oklch\(\s*({NUMBER}%?|none)\s+({NUMBER}%?|none)\s+({NUMBER}(?:deg|grad|rad|turn)?|none)\s*(?:/\s*({NUMBER}%?|none)\s*)?\)",
    re.IGNORECASE | re.ASCII,
)
TURN = {"deg": 360, "grad": 400, "rad": 2 * math.pi, "turn": 1}


# The file's type is its extension; the content is not checked (ADR 0008: one trusted author).
FONT_TYPES = {".woff2": "font/woff2", ".woff": "font/woff", ".ttf": "font/ttf", ".otf": "font/otf"}
LOGO_TYPES = {".svg": "image/svg+xml", ".png": "image/png"}
KB = 1024
CONTRAST_PAIRS = [("base-content", "base-100"), ("primary-content", "primary")]


def clamp(v):
    return min(1, max(0, v))


def parse_colour(colour):
    """A hex or oklch() colour -> (sRGB channels 0..1 as the browser paints them, alpha), or None when it is neither."""
    if not isinstance(colour, str):
        return None
    if HEX.fullmatch(colour):
        h = "".join(c + c for c in colour[1:]) if len(colour) < 6 else colour[1:]

        def ch(i):
            return int(h[i : i + 2], 16) / 255

        return [ch(0), ch(2), ch(4)], ch(6) if len(h) == 8 else 1
    m = OKLCH.fullmatch(colour.strip())
    if not m:
        return None

    # `none` counts as 0, except for alpha; a percentage is of `whole`.
    def amount(text, whole):
        if text is None:
            return 1
        if text.lower() == "none":
            return 0
        return float(text[:-1]) / 100 * whole if text.endswith("%") else float(text)

    lum, chroma = clamp(amount(m[1], 1)), max(0, amount(m[2], 0.4))
    unit = re.search(r"[a-z]+$", m[3], re.IGNORECASE)
    hue = 0 if m[3].lower() == "none" else float(m[3][: unit.start()] if unit else m[3]) / TURN[unit[0].lower() if unit else "deg"] * 2 * math.pi
    # OKLCH -> OKLab -> linear sRGB (Björn Ottosson's matrices), clipped to the sRGB gamut, then gamma-encoded.
    a, b = chroma * math.cos(hue), chroma * math.sin(hue)
    x, y, z = ((lum + 0.3963377774 * a + 0.2158037573 * b) ** 3, (lum - 0.1055613458 * a - 0.0638541728 * b) ** 3, (lum - 0.0894841775 * a - 1.291485548 * b) ** 3)
    linear = [4.0767416621 * x - 3.3077115913 * y + 0.2309699292 * z, -1.2684380046 * x + 2.6097574011 * y - 0.3413193965 * z, -0.0041960863 * x - 0.7034186147 * y + 1.707614701 * z]
    return [12.92 * v if v <= 0.0031308 else 1.055 * v ** (1 / 2.4) - 0.055 for v in map(clamp, linear)], clamp(amount(m[4], 1))


def over(top, under):
    rgb, alpha = top
    return [c * alpha + u * (1 - alpha) for c, u in zip(rgb, under, strict=True)]


def luminance(rgb):
    return sum((c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4) * w for c, w in zip(rgb, [0.2126, 0.7152, 0.0722], strict=True))


def contrast(a, b):
    la, lb = luminance(a), luminance(b)
    return (max(la, lb) + 0.05) / (min(la, lb) + 0.05)


def is_map(v):
    return isinstance(v, dict)


def read(file, location):
    """The checked content of one theme file. `file` is how the config names it, for the error messages."""
    from .config import parse

    def fail(key, problem) -> NoReturn:
        raise ValueError(f"theme {file}: {key}: {problem}")

    try:
        t = parse(Path(location).read_text(encoding="utf-8"))
    except FileNotFoundError:
        if str(location).startswith(str(BUILT_IN)):
            names = ", ".join(sorted(p.stem for p in BUILT_IN.iterdir()))
            fail("theme", f"unknown built-in theme; the built-in themes are: {names}")
        fail("theme", f"file not found ({location})")
    except Exception as e:  # noqa: BLE001 - any parse error names the file
        fail("theme", f"not valid YAML: {e}")
    if not is_map(t):
        fail("theme", "the theme file must be a YAML mapping")
    for key in t:
        if key not in KEYS:
            fail(key, f"unknown key; the keys are: {', '.join(KEYS)}")

    def colour(value, key):
        if not parse_colour(value):
            fail(key, 'must be a hex or oklch() colour in quotes, like "#0b5fff" or "oklch(57% 0.25 258)"')

    schemes = [s for s in ["light", "dark"] if s in t]
    if not schemes:
        fail("light", "give at least one of `light` and `dark`")
    for scheme in schemes:
        if not is_map(t[scheme]):
            fail(scheme, "must be a mapping of colour tokens")
        for token, value in t[scheme].items():
            if token not in TOKENS:
                fail(f"{scheme}.{token}", f"unknown colour token; the tokens are: {', '.join(TOKENS)}")
            colour(value, f"{scheme}.{token}")
    # `palette` is one list for both schemes, or a list per scheme (`{light: [...], dark: [...]}`).
    palettes = {}
    if "palette" in t:
        p = t["palette"]
        if is_map(p):
            if not p:
                fail("palette", "give at least one of `light` and `dark`")
            for scheme in p:
                if scheme not in ["light", "dark"]:
                    fail(f"palette.{scheme}", "unknown key; the keys are: light, dark")
            keyed = {scheme: (p[scheme], f"palette.{scheme}") for scheme in p}
        else:
            keyed = {scheme: (p, "palette") for scheme in ["light", "dark"]}
        for scheme, (entries, key) in keyed.items():
            if not isinstance(entries, list) or not entries:
                fail(key, "must be a list of colours, or `light` and `dark` lists" if key == "palette" else "must be a list of colours")
            for i, value in enumerate(entries):
                colour(value, f"{key}[{i}]")
            palettes[scheme] = (entries, key)
    # These two are written into the page's CSS as they are.
    if "radius" in t and not re.fullmatch(r"0|\d*\.?\d+(px|rem|em)", js_str(t["radius"])):
        fail("radius", "must be a length in px, rem or em, like 0.5rem")

    # An embedded file: there, small enough to carry in every page, and of a type the page can show.
    def embed(value, key, types, max_kb):
        if not isinstance(value, str):
            fail(key, "must be a file path")
        at = Path(os.path.normpath(Path(location).parent / value))
        kind = types.get(at.suffix.lower())
        if not kind:
            fail(key, f"{value} is not one of: {', '.join(types)}")
        if not at.exists():
            fail(key, f"file not found ({at})")
        if not at.is_file():
            fail(key, f"{value} is not a file")
        size = at.stat().st_size
        # The size is checked before the file is read.
        if size > max_kb * KB:
            fail(key, f"{value} is {math.ceil(size / KB)} KB; the limit is {max_kb} KB")
        return f"data:{kind};base64,{base64.b64encode(at.read_bytes()).decode()}"

    if "shadow" in t and not isinstance(t["shadow"], bool):
        fail("shadow", "must be true or false")
    charts = t.get("charts", {})
    if not is_map(charts):
        fail("charts", "must be a mapping with `legend`, `zoom` and/or `option`")
    for key in charts:
        if key not in ["legend", "zoom", "option"]:
            fail(f"charts.{key}", "unknown key; the keys are: legend, zoom, option")
    if "zoom" in charts and not isinstance(charts["zoom"], bool):
        fail("charts.zoom", "must be true or false")
    legend = charts.get("legend", {})
    if not is_map(legend):
        fail("charts.legend", "must be a mapping with `position` and/or `icon`")
    for key, allowed in legend.items():
        options = {"position": LEGEND_POSITIONS, "icon": LEGEND_ICONS}.get(key)
        if options is None:
            fail(f"charts.legend.{key}", "unknown key; the keys are: position, icon")
        if allowed not in options:
            fail(f"charts.legend.{key}", f"must be one of: {', '.join(options)}")

    # Spec 0003 r6: ECharts theme parts per scheme. Data and series come from tiles, series colours from `palette`.
    option = charts.get("option", {})
    if not is_map(option):
        fail("charts.option", "must be a mapping with `light` and/or `dark`")

    def look_only(value, at):
        for key, inner in value.items() if is_map(value) else []:
            if key in DATA_KEYS or key == "series":
                fail(f"{at}.{key}", "sets data or series; a theme sets only their look")
            look_only(inner, f"{at}.{key}")
        for i, inner in enumerate(value if isinstance(value, list) else []):
            look_only(inner, f"{at}[{i}]")

    for scheme, part in option.items():
        if scheme not in ["light", "dark"]:
            fail(f"charts.option.{scheme}", "unknown scheme; the keys are: light, dark")
        if not is_map(part):
            fail(f"charts.option.{scheme}", "must be a mapping of ECharts theme parts, like `tooltip: {backgroundColor: ...}`")
        if "color" in part:
            fail(f"charts.option.{scheme}.color", "series colours are the theme's `palette`")
        look_only(part, f"charts.option.{scheme}")

    font = None
    if "font" in t:
        f = t["font"]
        if not is_map(f):
            fail("font", "must be a mapping with `family` and, optionally, `file`")
        for key in f:
            if key not in ["family", "file"]:
                fail(f"font.{key}", "unknown key; the keys are: family, file")
        family = f.get("family")
        if not isinstance(family, str) or not family.strip() or re.search(r"[;{}<>\\]", family):
            fail("font.family", 'must be a CSS font family list, like "Acme Sans, system-ui, sans-serif"')
        font = {"family": family, "file": None if "file" not in f else embed(f["file"], "font.file", FONT_TYPES, 500)}
    return {**t, "schemes": schemes, "palettes": palettes, "font": font, "logo": None if "logo" not in t else embed(t["logo"], "logo", LOGO_TYPES, 200)}


def js_str(v):
    """String(v) as JS writes a YAML scalar."""
    if isinstance(v, bool):
        return "true" if v else "false"
    if isinstance(v, float) and v.is_integer():
        return str(int(v))
    return str(v)


def load_theme(value, config_dir):
    """`value` is the config's `theme`: a built-in name or a theme file relative to the config file.
    -> None without a theme, else {css, logo, schemes, palette}."""
    if value is None:
        return None
    built_in = re.fullmatch(r"[a-z0-9-]+", value)
    t = read(value, BUILT_IN / f"{value}.yaml" if built_in else Path(os.path.normpath(Path(config_dir) / value)))
    fallback = read("default", BUILT_IN / "default.yaml")
    # Contrast of each pair as the page paints it: tokens the file leaves out come from the default theme, and a
    # translucent colour is composited over what lies under it. A palette colour is a chart mark on the tile (base-100),
    # a graphic: 3:1 (spec 0011 §5); text needs 4.5:1 (spec 0003).
    for scheme in t["schemes"]:

        def token(name, scheme=scheme):
            return parse_colour(t[scheme].get(name, fallback[scheme].get(name)))

        page = over(token("base-100"), over(token("base-200"), [0, 0, 0] if scheme == "dark" else [1, 1, 1]))
        for text, surface in CONTRAST_PAIRS:
            under = page if surface == "base-100" else over(token(surface), page)
            ratio = contrast(over(token(text), under), under)
            if ratio < 4.5:
                print(f"featherbi: warning: theme {value}: {text} on {surface} ({scheme}) has a contrast of {ratio:.2f}:1, below 4.5:1", file=sys.stderr)
        entries, key = t["palettes"].get(scheme, ([], "palette"))
        for i, entry in enumerate(entries):
            ratio = contrast(over(parse_colour(entry), page), page)
            if ratio < 3:
                print(f"featherbi: warning: theme {value}: {key}[{i}] ({entry}) on base-100 ({scheme}) has a contrast of {ratio:.2f}:1, below 3:1", file=sys.stderr)
    radius = [] if "radius" not in t else [f"--radius-{part}:{js_str(t['radius'])}" for part in ["box", "field", "selector"]]
    # Every token of a scheme is written: the light rule also matches in dark, so a token only light sets would leak there.
    rules = [f"{SELECTOR[s]}{{{';'.join([*(f'--color-{k}:{c}' for k, c in {**fallback[s], **t[s]}.items()), *radius])}}}" for s in t["schemes"]]
    if t["font"]:
        # The embedded file carries the first family of the list.
        if t["font"]["file"]:
            first = re.sub(r"^[\"']|[\"']$", "", t["font"]["family"].split(",")[0].strip())
            rules.append(f'@font-face{{font-family:"{first}";src:url({t["font"]["file"]})}}')
        rules.append(f"html{{font-family:{t['font']['family']}}}")
    # One scheme: nothing to switch to, so the toggle goes.
    if len(t["schemes"]) == 1:
        rules.append("label:has(#theme){display:none}")
    if t["logo"]:
        rules.append(".fb-logo{height:2rem;width:auto;margin-inline-end:.75rem}")
    # Flat surfaces: the default shell's soft shadow (`shadow-sm`) goes; overlays keep their `shadow-md`.
    if t.get("shadow") is False:
        rules.append(".shadow-sm{box-shadow:none}")
    # The page gets {light, dark}: each scheme's list, or null where the chart colours are derived from the theme.
    palette = {scheme: t["palettes"][scheme][0] if scheme in t["palettes"] else None for scheme in ["light", "dark"]} if t["palettes"] else None
    return {"css": "\n".join(rules), "logo": t["logo"], "schemes": t["schemes"], "palette": palette, "charts": t.get("charts", {})}
