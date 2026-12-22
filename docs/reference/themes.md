# Themes

`theme:` changes the visual design of a dashboard. Choose a built-in theme by name or point to a theme file. The theme is embedded in every build mode. Without `theme`, featherBI uses `default`.

```yaml
theme: corporate            # built in
theme: ./brand/theme.yaml   # custom file, relative to dashboard.yaml
```

## Built-in themes

| Name | Look |
|---|---|
| `default` | DaisyUI winter (light) and night (dark). This is the same look as omitting `theme`. |
| `corporate` | Sober blue and grey with square corners. |
| `minimal` | Black and white with one orange accent; charts use the accent and greys. |
| `high-contrast` | WCAG AAA: text reaches at least 7:1 on its surface; body text reaches 21:1. |

See which example uses each theme in the [Examples](../examples.md#themes) page.

## Custom theme file

Copy this template, keep what you need and remove the rest. Only one of `light` and `dark` is required.

```yaml
name: Acme                      # used in error messages only
light:
  primary: "#0b5fff"            # buttons, links, the first chart series
  primary-content: "#ffffff"    # text on primary
  base-100: "#ffffff"           # tiles and header
  base-200: "#f4f6fa"           # page background
  base-content: "#1a1a1a"       # text
dark:
  primary: "#6ea0ff"
  primary-content: "#111418"
  base-100: "#111418"
  base-200: "#0b0d10"
  base-content: "#e8eaed"
palette: ["#0b5fff", "#e05c00", "#00a37a"]  # chart series, both schemes
# Or one list per scheme:
# palette:
#   light: ["#0b5fff", "#e05c00"]
#   dark: ["#6ea0ff", "#ff9a3d"]
radius: 0.5rem                  # tile and control corners: px, rem, em or 0
font:
  family: "Acme Sans, system-ui, sans-serif"
  file: ./AcmeSans.woff2        # optional, embedded: woff2, woff, ttf or otf, up to 500 KB
logo: ./logo.svg                # SVG or PNG, embedded, up to 200 KB
shadow: false                   # optional; false gives flat cards and KPI tiles
charts:                         # optional defaults for every chart tile
  legend: { position: right, icon: circle }   # left | center | right; circle, rect, roundRect, triangle, diamond, pin, arrow, none
  zoom: false                   # the default `zoom` for each chart tile
  option:
    dark:
      tooltip: { backgroundColor: "#2d2d45" }
      line: { symbol: emptyCircle, symbolSize: 4 }
```

### Colours

Colours are quoted hex values or `oklch()` values. Supported tokens are:

- `base-100`, `base-200`, `base-300`, `base-content`
- `primary`, `secondary`, `accent`, `neutral`
- `info`, `success`, `warning`, `error`
- each of the latter tokens with a `-content` suffix for text on that colour

A token omitted from a scheme takes the corresponding value from the `default` theme. With both `light` and `dark`, the page has a scheme toggle and starts from the viewer's system preference. With one scheme, the toggle is hidden.

### Chart palette

Without `palette`, chart colours are derived from the theme colours.

A single palette list is used in both schemes, so every colour must work on both surfaces. When a brand has different light and dark data colours, provide a mapping:

```yaml
palette:
  light: ["#0b5fff", "#e05c00", "#00a37a"]
  dark: ["#6ea0ff", "#ff9a3d", "#52d7b7"]
```

A scheme omitted from the mapping keeps the derived chart colours for that scheme.

### Radius, shadows, fonts and logos

- `radius` changes tile and control corners. Use `0` for square corners.
- `shadow: false` removes shadows from cards, the header and KPI tiles. Floating menu shadows remain.
- `font.family` is a CSS font-family list. Add `font.file` only when its licence permits web embedding and redistribution.
- `logo` is embedded in the HTML. Use a logo only with the owner's permission.
- File paths inside a theme are relative to the theme file.

### Chart defaults

`charts.legend` and `charts.zoom` are page defaults. A tile's own `option.legend` or `zoom` still wins.

`charts.option` can define ECharts theme parts per `light` and/or `dark` scheme. Component keys such as `tooltip`, `legend`, `categoryAxis`, `valueAxis` and `textStyle` are allowed, as are series types such as `line`, `bar`, `pie` and `scatter`.

The option is merged over the page's base chart theme, then preset and tile options win. Lists and scalar values replace; mappings merge by key. It styles ECharts and Query charts, but not Vega-Lite or custom tiles.

It cannot set `series`, `data` keys or `color`; use `palette` for series colours. A forbidden key stops the build.

## Contrast checks

The build warns when:

- `base-content` on `base-100` is below 4.5:1;
- `primary-content` on `primary` is below 4.5:1;
- a `palette` colour is below 3:1 against `base-100` in the relevant scheme.

For example:

```yaml
name: Faded
light: { base-100: "#ffffff" }
dark: { base-100: "#111111" }
palette: ["#ffe08a"]
```

produces a warning like:

```text
featherbi: warning: theme ./faded.yaml: palette[0] (#ffe08a) on base-100 (light) has a contrast of 1.29:1, below 3:1
```

`charts.option` colours are not contrast-checked. Check tooltip text and its background yourself.

## Worked custom-theme workflow

1. **Primary colour.** Copy the brand's main colour to `primary`.
2. **Text on primary.** Pick white or near-black; whichever reaches 4.5:1.
3. **Surfaces.** Set the paper-like `base-100`, page background `base-200` and main text `base-content`.
4. **Dark scheme.** Use a true dark surface and a lighter tint of the brand colour instead of reusing the light values.
5. **Data palette.** Order secondary colours by brand priority. Check every colour against the relevant `base-100`.
6. **Corners, font and logo.** Apply the brand's shape and typography rules, and verify embedding licences.
7. **Build and fix warnings.** Pass the resulting warnings or fixes to the dashboard owner.

A complete fictitious example is available in [`examples/acme-theme`](https://github.com/legout/featherBI/tree/main/examples/acme-theme).
