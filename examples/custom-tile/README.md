# Custom tile

The smallest custom tile: a list of the channels with their revenue, where a click on a channel filters the dashboard.
It shows the three parts of a custom tile: the `type: custom` entry, its named query and the module's `mount` and `update`.

    duckdb < make.sql
    uv run --locked --project ../.. featherbi build dashboard.yaml

- `dashboard.yaml`: a KPI beside the custom tile. `queries.byChannel` has the `{{filters:orders}}` placeholder, so the
  list follows the channel filter like a built-in tile would.
- `tiles/ranking.mjs`: the tile. `update` receives `results.byChannel` as `{columns, rows}` and builds one button per row.
  A button calls `api.dim("channel", …)`, which is the same validated action the page's own filter control uses; a second
  click clears the filter. `filters.dims.channel` tells the tile which channel is selected.

## What to look at

Click **Web**: the KPI drops from 65,000 to 15,000 and the address bar reads `#channel=Web`. Click it again: both return.
The list is sorted by revenue, largest first: App and Store at 175 each, Web and Marketplace at 150.

A custom tile is trusted code with the page's privileges, not a sandbox. Use the built-in tiles unless you need
something they cannot show; `references/config.md` in the skill has the full interface.
