# Themes

`theme:` in `dashboard.yaml` sets the look of the page: a built-in theme by name, or your own theme file. The theme is embedded in the HTML in every build mode. Without `theme` the page uses `default`.

```yaml
theme: corporate            # a built-in theme
theme: ./brand/theme.yaml   # or a theme file, relative to the config file
```

## Built-in themes

| Name | Look |
|---|---|
| `default` | DaisyUI winter (light) and night (dark). The same page as without `theme`. |
| `corporate` | Sober blue and grey, square corners. |
| `minimal` | Black and white with one orange accent; charts in the accent and greys. |
| `high-contrast` | WCAG AAA: text at 7:1 or more on its surface (body text 21:1), light and dark. |

They are theme files shipped in the CLI package (`featherbi/themes/<name>.yaml`, in this repository `src/featherbi/themes/`); read one to see its colours.

## Theme file

Copy this template, keep what you need and delete the rest. Only one of `light` and `dark` is required.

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
palette: ["#0b5fff", "#e05c00", "#00a37a"]   # chart series colours, both schemes
# or one list per scheme:
# palette:
#   light: ["#0b5fff", "#e05c00"]
#   dark: ["#6ea0ff", "#ff9a3d"]
radius: 0.5rem                  # corners of tiles and controls: px, rem or em, or 0
font:
  family: "Acme Sans, system-ui, sans-serif"
  file: ./AcmeSans.woff2        # optional, embedded: woff2, woff, ttf or otf, up to 500 KB
logo: ./logo.svg                # SVG or PNG, embedded, up to 200 KB, shown left of the title
shadow: false                   # optional: flat header, cards and KPI tiles (default: a soft shadow)
charts:                         # optional defaults for every chart tile
  legend: { position: right, icon: circle }   # left | center | right; circle, rect, roundRect, triangle, diamond, pin, arrow, none
  zoom: false                   # the default of each chart tile's `zoom`
  option:                       # optional ECharts theme parts per scheme: tooltip, axes, series style
    dark: { tooltip: { backgroundColor: "#2d2d45" }, line: { symbol: emptyCircle, symbolSize: 4 } }
```

- **Colours** are hex or `oklch()`, in quotes. Tokens: `base-100`, `base-200`, `base-300`, `base-content`, and `primary`, `secondary`, `accent`, `neutral`, `info`, `success`, `warning`, `error`, each with a `-content` colour for text on it.
- A token you leave out takes the `default` theme's value for that scheme.
- With both `light` and `dark` the page has the toggle and starts in the viewer's system setting. With one, the toggle is hidden and the page always shows that scheme.
- Without `palette` the chart colours are derived from the theme's colours. A `palette` list is used unchanged in light and dark, so pick colours that show on both surfaces. When a brand has separate data colours for each scheme, give `palette: {light: [...], dark: [...]}`: each scheme uses its own list and the charts switch with the toggle. A scheme left out of the mapping keeps the derived colours.
- `shadow` and `charts` are defaults for the page: a tile's own `option.legend` and `zoom` (`zoom: true`, `zoom: {sync: …}`) still win. `shadow: false` keeps the shadow of menus, which float over the page.
- `charts.option` gives parts of an [ECharts theme](https://echarts.apache.org/en/theme-builder.html) for `light` and/or `dark`: component keys (`tooltip`, `legend`, `categoryAxis`, `valueAxis`, `textStyle`, …) and series types (`line`, `bar`, `pie`, `scatter`, …). Each is merged over the page's own chart theme in that scheme (mappings key by key, lists and values replace), so give only what changes. A preset's option and a tile's `option` still win. It styles `echarts` tiles and the Query chart, not `vega` or `custom` tiles. It cannot set `series`, data keys or `color` (use `palette`); the build names such a key. Its colours are not contrast-checked: check tooltip text on its background yourself.
- File paths are relative to the theme file.
- A mistake stops the build: `theme <file>: <key>: <problem>`. Fix that key.
- **Contrast warning:** when `base-content` on `base-100` or `primary-content` on `primary` is below 4.5:1, the build warns with the ratio. Darken or lighten one of the two until the warning is gone, and pass any remaining warning on to the user.
- A `palette` entry is a chart mark on the tile, a graphic, so its floor is 3:1 on `base-100` in each scheme the page uses (with a list per scheme, on that scheme's `base-100` only; the warning names `palette.light[i]` or `palette.dark[i]`). This theme builds and prints one warning, for light only (the same yellow is 14.64:1 on `#111111`):

  ```yaml
  name: Faded
  light: { base-100: "#ffffff" }
  dark: { base-100: "#111111" }
  palette: ["#ffe08a"]
  ```

  ```text
  featherbi: warning: theme ./faded.yaml: palette[0] (#ffe08a) on base-100 (light) has a contrast of 1.29:1, below 3:1
  ```

## Worked example: Acme

`examples/acme-theme/` in the repository (`theme.yaml`, `logo.svg`, a font file with its licence, `dashboard.yaml`) is a theme for a fictitious brand. Taking the colours from a brand guide:

1. **Brand colour → `primary`.** The guide's main colour, as hex: Acme Blue `#0b5fff`.
2. **Text on it → `primary-content`.** White or near-black, whichever reaches 4.5:1. White on Acme Blue is 5.13:1.
3. **Surfaces and text.** `base-100` is the paper colour (usually white), `base-200` a slightly darker page background, `base-content` the guide's text colour (`#1a1a1a`).
4. **Dark scheme.** Do not reuse the light colours: take a dark surface (`#111418`), light text (`#e8eaed`), and a lighter tint of the brand colour (`#6ea0ff`), because the original is too dark on a dark surface. Leave `dark` out when the brand has no dark look.
5. **Secondary brand colours → `accent` and `palette`.** List the palette in the order the guide ranks them; the first series gets `palette[0]`. Acme Orange `#ff7a00` is 2.61:1 on white, so it drew `featherbi: warning: theme ./theme.yaml: palette[1] (#ff7a00) on base-100 (light) has a contrast of 2.61:1, below 3:1`; the theme uses `#e05c00` instead: 3.68:1 on white and 5.01:1 on the dark `base-100` (`#111418`).
6. **Corners, font and logo.** `radius` from the guide's shapes (0 for square). `font.family` with fallbacks; add `font.file` only when the licence allows it (below).
7. **Build** and fix any contrast warning.

## Fonts and logos: licence

A font file and a logo are embedded in every page built with the theme, so everyone who gets the HTML gets the files. Embed a font only when its licence allows embedding in web pages (many desktop licences do not); otherwise give `font.family` alone and the viewer's installed fonts are used. Use a logo only with the owner's permission. The user is responsible for both; ask when unsure. The Acme logo was drawn for the example; its font is Inter, whose SIL Open Font License allows embedding and redistribution, and the licence text ships next to the file.
