# Custom tile with several files, a stylesheet and an image

The same list as `custom-tile`, spread over four files, to show what the build embeds: the entry module, a second module
it imports, a stylesheet and a declared image. All of them end up inside the built page.

    duckdb < make.sql
    uv run --locked --project ../.. featherbi build dashboard.yaml

- `tiles/mix.mjs` imports `./format.mjs`: only static, relative imports at the top level are followed, and they are
  resolved against the importing file.
- `styles: [./tiles/mix.css]`: applied after the page's own CSS. Styles are global, so the selectors carry a `.mix` prefix.
- `assets: { marker: ./img/marker.svg }`: `api.asset("marker")` returns the image as an embedded `data:` URL.

## What to look at

The list shows `App €175.00`, `Store €175.00`, `Web €150.00`, `Marketplace €150.00`, each with a green dot. The euro
formatting comes from `format.mjs`, the row layout from `mix.css`, the dot from `marker.svg`.

Open the built file somewhere else, away from this folder: the page still works. Nothing is loaded from `tiles/` at
runtime; the only network requests are the dashboard's own libraries. What is not read: remote imports (bundle a library
into the entry graph instead), `@import` in a stylesheet, and fonts.
