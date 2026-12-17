# Gallery

Eight working dashboards, one for each built-in design plus two Vega-Lite examples. Each screenshot is taken from the page behind the **Open the dashboard** link, and each page is built from the checked-in `make.sql` and config of its example by the same build that published this page: [view the source commit](https://github.com/legout/featherBI/commit/@SHA@).

The data is synthetic and deterministic (no clock, no random, no network). Nothing here is real: no users, orders or readings. The dashboards open as ordinary pages, load their libraries from the jsDelivr CDN and run in your browser, so they need a network connection; the files are about 1 MB each, where the `--offline` form of the same page is about 50 MB. To rebuild one yourself, see [Examples](examples.md).


<div class="gallery">

<section class="gallery-item">
<h2>Classic BI</h2>
<a class="gallery-preview" href="gallery/demo/classic-bi/" aria-label="Preview dashboard: Classic BI"><img src="gallery/img/classic-bi.png" alt="Screenshot of the Classic BI example dashboard" width="1280" height="800"></a>
<p>KPIs, a daily revenue trend, ranked categories and channel share over 1,000 orders. Filter by channel or category. Design <code>classic-bi</code>, default theme.</p>
<p><a class="md-button" href="gallery/demo/classic-bi/">Open the dashboard: Classic BI</a></p>
<p><a href="https://github.com/legout/featherBI/blob/@SHA@/examples/sales-ecommerce/dashboard.yaml">Classic BI config</a> · <a href="https://github.com/legout/featherBI/blob/@SHA@/examples/sales-ecommerce/README.md">Classic BI README</a> · <a href="https://github.com/legout/featherBI/blob/@SHA@/examples/sales-ecommerce/make.sql">Classic BI make.sql</a></p>
</section>

<section class="gallery-item">
<h2>Market desk</h2>
<a class="gallery-preview" href="gallery/demo/market-desk/" aria-label="Preview dashboard: Market desk"><img src="gallery/img/market-desk.png" alt="Screenshot of the Market desk example dashboard" width="1280" height="800"></a>
<p>AAA daily candles and a compact summary table for two tickers. Design <code>market-desk</code>, default theme.</p>
<p><a class="md-button" href="gallery/demo/market-desk/">Open the dashboard: Market desk</a></p>
<p><a href="https://github.com/legout/featherBI/blob/@SHA@/examples/stock-ohlcv/dashboard-market-desk.yaml">Market desk config</a> · <a href="https://github.com/legout/featherBI/blob/@SHA@/examples/stock-ohlcv/README.md">Market desk README</a> · <a href="https://github.com/legout/featherBI/blob/@SHA@/examples/stock-ohlcv/make.sql">Market desk make.sql</a></p>
</section>

<section class="gallery-item">
<h2>Timetable board</h2>
<a class="gallery-preview" href="gallery/demo/timetable-board/" aria-label="Preview dashboard: Timetable board"><img src="gallery/img/timetable-board.png" alt="Screenshot of the Timetable board example dashboard" width="1280" height="800"></a>
<p>Readings from three weather stations, one tab for each view. Design <code>timetable-board</code>, default theme.</p>
<p><a class="md-button" href="gallery/demo/timetable-board/">Open the dashboard: Timetable board</a></p>
<p><a href="https://github.com/legout/featherBI/blob/@SHA@/examples/weather/dashboard-timetable.yaml">Timetable board config</a> · <a href="https://github.com/legout/featherBI/blob/@SHA@/examples/weather/README.md">Timetable board README</a> · <a href="https://github.com/legout/featherBI/blob/@SHA@/examples/weather/make.sql">Timetable board make.sql</a></p>
</section>

<section class="gallery-item">
<h2>Visible grid</h2>
<a class="gallery-preview" href="gallery/demo/visible-grid/" aria-label="Preview dashboard: Visible grid"><img src="gallery/img/visible-grid.png" alt="Screenshot of the Visible grid example dashboard" width="1280" height="800"></a>
<p>Large KPI cells over a flush grid of charts. Design <code>visible-grid</code>, default theme.</p>
<p><a class="md-button" href="gallery/demo/visible-grid/">Open the dashboard: Visible grid</a></p>
<p><a href="https://github.com/legout/featherBI/blob/@SHA@/examples/sales-ecommerce/dashboard-visible-grid.yaml">Visible grid config</a> · <a href="https://github.com/legout/featherBI/blob/@SHA@/examples/sales-ecommerce/README.md">Visible grid README</a> · <a href="https://github.com/legout/featherBI/blob/@SHA@/examples/sales-ecommerce/make.sql">Visible grid make.sql</a></p>
</section>

<section class="gallery-item">
<h2>Report</h2>
<a class="gallery-preview" href="gallery/demo/report/" aria-label="Preview dashboard: Report"><img src="gallery/img/report.png" alt="Screenshot of the Report example dashboard" width="1280" height="800"></a>
<p>A plan-versus-actual variance document in one reading column that prints cleanly. Design <code>report</code>, corporate theme.</p>
<p><a class="md-button" href="gallery/demo/report/">Open the dashboard: Report</a></p>
<p><a href="https://github.com/legout/featherBI/blob/@SHA@/examples/accounting-plan-actual/dashboard-report.yaml">Report config</a> · <a href="https://github.com/legout/featherBI/blob/@SHA@/examples/accounting-plan-actual/README.md">Report README</a> · <a href="https://github.com/legout/featherBI/blob/@SHA@/examples/accounting-plan-actual/make.sql">Report make.sql</a></p>
</section>

<section class="gallery-item">
<h2>Explorer</h2>
<a class="gallery-preview" href="gallery/demo/explorer/" aria-label="Preview dashboard: Explorer"><img src="gallery/img/explorer.png" alt="Screenshot of the Explorer example dashboard" width="1280" height="800"></a>
<p>A table for looking up tickets, with the Query panel beside it. Design <code>explorer</code>, high-contrast theme.</p>
<p><a class="md-button" href="gallery/demo/explorer/">Open the dashboard: Explorer</a></p>
<p><a href="https://github.com/legout/featherBI/blob/@SHA@/examples/support-tickets/dashboard-explorer.yaml">Explorer config</a> · <a href="https://github.com/legout/featherBI/blob/@SHA@/examples/support-tickets/README.md">Explorer README</a> · <a href="https://github.com/legout/featherBI/blob/@SHA@/examples/support-tickets/make.sql">Explorer make.sql</a></p>
</section>

<section class="gallery-item">
<h2>Vega-Lite</h2>
<a class="gallery-preview" href="gallery/demo/vega-lite/" aria-label="Preview dashboard: Vega-Lite"><img src="gallery/img/vega-lite.png" alt="Screenshot of the Vega-Lite example dashboard" width="1280" height="800"></a>
<p>A bar and a layered line drawn by Vega-Lite over the tile's rows. Click a bar to filter. Design <code>classic-bi</code>, default theme.</p>
<p><a class="md-button" href="gallery/demo/vega-lite/">Open the dashboard: Vega-Lite</a></p>
<p><a href="https://github.com/legout/featherBI/blob/@SHA@/examples/vega-lite/dashboard.yaml">Vega-Lite config</a> · <a href="https://github.com/legout/featherBI/blob/@SHA@/examples/vega-lite/README.md">Vega-Lite README</a> · <a href="https://github.com/legout/featherBI/blob/@SHA@/examples/vega-lite/make.sql">Vega-Lite make.sql</a></p>
</section>

<section class="gallery-item">
<h2>Vega-Lite selection</h2>
<a class="gallery-preview" href="gallery/demo/selection/" aria-label="Preview dashboard: Vega-Lite selection"><img src="gallery/img/selection.png" alt="Screenshot of the Vega-Lite selection example dashboard" width="1280" height="800"></a>
<p>Brush a span of days or click a bar in a Vega-Lite chart and the page's filters follow. Design <code>classic-bi</code>, default theme.</p>
<p><a class="md-button" href="gallery/demo/selection/">Open the dashboard: Vega-Lite selection</a></p>
<p><a href="https://github.com/legout/featherBI/blob/@SHA@/examples/selection/vega.yaml">Vega-Lite selection config</a> · <a href="https://github.com/legout/featherBI/blob/@SHA@/examples/selection/README.md">Vega-Lite selection README</a> · <a href="https://github.com/legout/featherBI/blob/@SHA@/examples/selection/make.sql">Vega-Lite selection make.sql</a></p>
</section>

</div>
