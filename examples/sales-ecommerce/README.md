# Sales and e-commerce

1 000 orders over 30 days: `orders.parquet` (`order_id`, `order_date`, `channel`, `category`, `revenue`,
`units`, `returned`). Playbook: `skill/featherbi/references/domains/sales-ecommerce.md`.

    duckdb < make.sql
    uv run --locked --project ../.. featherbi build dashboard.yaml

Row `i` (0 … 999): `order_date = 2025-03-01 + (i mod 30)` days; `channel` by i mod 4 (Web, App, Marketplace,
Store); `category` by i mod 5 (Books, Toys, Garden, Sports, Home); `revenue = 20 + 10 · (i mod 10)`
(20 … 110); `units = 1 + i mod 3`; `returned = 1` when i mod 20 = 0.

## Figures (worked on paper from the rule, not read from a query)

| Tile | Shown | Derivation |
|---|---|---|
| Orders | `1,000` | rows 0 … 999 |
| Revenue | `65,000` | 100 cycles of ten rows, each 20 + 30 + … + 110 = 650 |
| Average order value | `65` | 65 000 / 1 000 (mean of 20 … 110) |
| Return rate % | `5` | i mod 20 = 0 gives 50 returns of 1 000 |

Pareto check: category c = i mod 5 collects revenues 20 + 10c and 70 + 10c per ten rows, so 100 · (90 + 20c):
Books 9 000, Toys 11 000, Garden 13 000, Sports 15 000, Home 17 000 (sum 65 000); `Home` leads.

## A second config in this folder

`dashboard-minimal.yaml` is the smallest useful dashboard on this data: one bar chart of revenue by month, 16 lines. It is the example to start `featherbi serve` with when trying the preview: `featherbi serve dashboard-minimal.yaml`.

## Coverage variant: `dashboard-visible-grid.yaml`

`design: visible-grid` (hairline 12-column grid, large KPI cells) with a `stacked-bar` of revenue by channel split by category (a total split into five parts) and a `treemap` of the 20 category-channel pairs beside a table of the same rows.

    uv run --locked --project ../.. featherbi build dashboard-visible-grid.yaml

- Orders: `1,000` (as above)
- Revenue: `65,000` (as above)
- Treemap table, Books Web: `1,000` (channel = i mod 4 and category = i mod 5 meet when i mod 20 = 0: 50 orders at revenue 20)

The table has 20 rows (i mod 20 is unique per pair), each 50 orders.

## Gallery snapshot: `dashboard-gallery.yaml`

    duckdb < make-gallery.sql
    uv run --locked --project ../.. featherbi build dashboard-gallery.yaml

The gallery keeps the small test fixture and also builds
`gallery_retail.parquet` from `data/retail_monthly.csv.gz`. The source is
Chen, D. (2015), *Online Retail*, UCI Machine Learning Repository,
[doi:10.24432/C5BW33](https://doi.org/10.24432/C5BW33), CC BY 4.0.
All 541,909 original invoice lines were aggregated into 1,477 month × country
× product rows. The eight largest country groups and 30 highest-revenue
product groups remain named; every other value is retained in an explicit
Other bucket. Customer IDs are not included in the snapshot.

The page has five tabs: Business overview, Products, Countries, Returns and
Data & method. Country and product marks select (`select:`), the monthly
lines set the date range by a drag, and the monthly lines share one zoom
window (`zoom: {sync: months}`). The product charts name only the thirty named
products; the treemap and the tables keep the **Other products** bucket.

The two product rankings (*Top named products by net revenue* and *Return
value by named product*) show the eight largest, each name above its bar.
A long name is cut with `...` so the bars keep the full width on a narrow
screen. The table under each ranking (*Product detail*, *Returns by
product*) lists every product, but on a narrow screen its cells cut a long
name too, and the pointer tooltip of a bar can run past the edge. To read a
full name with its amount at any width, use **Inspect row** at the start of
the table row (Enter on the focused button): the row viewer shows every
field unshortened, for example row 4 of *Product detail* reads `product`
WHITE HANGING HEART T-LIGHT HOLDER, `net_revenue` 99668.47. Escape closes
the viewer and returns the focus to the button.

A click on a bar selects that product. The bars are thin, so a row of the
table is the larger target: click it, or focus it and press Enter, for the
same selection. From the **Inspect row** button, Shift+Tab moves to the row
and Enter selects it.

### A journey: German returns in the peak quarter

1. Open the page. Business overview shows Net revenue £9,747,747.93 and
   Return rate 8.62 % (return value 918,936.61 of gross sales 10,666,684.54).
2. Countries: click the **Germany** bar (or tick Germany in the `country`
   filter, or press Enter on its row in *Country summary*). Business overview
   now shows £221,698.21 and 3.13 %, with the chip `country: Germany`.
3. Business overview: with **Select range** on, drag across September to
   November 2011 on *Monthly net revenue*. Without a drag, set From 2011-09-01
   and To 2011-11-30 in the filter panel. Net revenue is £74,378.93, Units
   sold 42,350 and Return rate 4.34 %.
4. Returns: Return value is £3,375.73. The first bar of *Return value by named
   product* is REGENCY CAKESTAND 3 TIER (the label reads `REGENCY CAKESTAND
   3 ...`) with 198.90. In *Returns by product* it is row 2, under Other
   products: **Inspect row 2** shows `product` REGENCY CAKESTAND 3 TIER and
   `return_value` 198.90. Escape, Shift+Tab, Enter selects the row: Return
   value is now £198.90, with the chip `product: REGENCY CAKESTAND 3 TIER`
   (a narrow screen counts it in the folded **Filters (3)** panel). Before
   step 5, remove only the **product** chip (on a narrow screen, open
   **Filters (3)** first) and keep Germany and the date range: Return value
   is £3,375.73 again.
5. Business overview: **Edit selection** on the monthly chart opens a form
   with `date minimum` and `date maximum`; change the minimum to 2011-06-01
   and Apply: £122,205.26. **Zoom**, then **Zoom in**, narrows both monthly
   charts to March–September 2011 and changes no figure: zoom is a view, not
   a filter.

Steps 1 to 4 work with the published 0.10.1 package, except **Inspect row**.
**Edit selection**, the **Zoom** button and the table tools on this page
(**Inspect row** among them) are on `main` and not in a release yet; build
from a checkout as above to use them.

Every figure above was added up from `data/retail_monthly.csv.gz` with a
separate script (Python `csv` and `Decimal`), not read from the page. The
gallery checks are net revenue `9,747,747.93`,
units `5,660,981`, returned units `484,531`, and Germany net revenue
`221,698.21`. Snapshot SHA-256:
`6d28cee4317557ecd5e26b55b942193fe994fcd4973495397233ba3e49c34575`.
