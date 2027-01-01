# Gallery

A collection of working dashboards, each built as one ordinary HTML page from the checked-in example. These are not screenshots of a separate product: every preview opens the same page that was captured by this build. The source links point to the exact commit: [view the source commit](https://github.com/legout/featherBI/commit/@SHA@).

Six examples use **frozen public-data snapshots** from openly licensed UCI datasets. Two deliberately remain synthetic, because public reports and support queues would otherwise imply real budgets or expose customer-like information. Each dashboard says which case it is in its header and Data & method tab. No source data is downloaded at gallery-build time: the small, derived snapshots are checked in, reproducible and attributed. JavaScript libraries still use the network as described below.

The dashboards load their JavaScript libraries from jsDelivr and run in the browser, so a network connection is still required. The non-offline pages are about 1 MB each. To rebuild one with the same config and data, see [Examples](examples.md).

## Public data flagships

<div class="gallery">

<section class="gallery-item gallery-item--feature">
<h3>Market desk</h3>
<p><span class="gallery-badge gallery-badge--public">Public data</span> <span class="gallery-badge">30 stocks · weekly 2011</span> <span class="gallery-badge">Linked tabs</span></p>
<a class="gallery-preview" href="gallery/demo/market-desk/" aria-label="Preview dashboard: Market desk"><img src="gallery/img/market-desk.png" alt="Screenshot of the Market desk example dashboard" width="1280" height="800"></a>
<p>An equal-weight Dow Jones market index with candles and volume, breadth, return-versus-volatility and a constituent table. Filter one ticker or brush a historical period; the overview, breadth and evidence stay linked.</p>
<p><a class="md-button" href="gallery/demo/market-desk/">Open the dashboard: Market desk</a></p>
<p><a href="https://github.com/legout/featherBI/blob/@SHA@/examples/stock-ohlcv/dashboard-market-desk-gallery.yaml">Market desk config</a> · <a href="https://github.com/legout/featherBI/blob/@SHA@/examples/stock-ohlcv/README.md">Market desk README</a> · <a href="https://github.com/legout/featherBI/blob/@SHA@/examples/stock-ohlcv/make-gallery.sql">Market desk make-gallery.sql</a></p>
</section>

<section class="gallery-item">
<h3>Classic BI</h3>
<p><span class="gallery-badge gallery-badge--public">Public data</span> <span class="gallery-badge">541,909 source lines</span></p>
<a class="gallery-preview" href="gallery/demo/classic-bi/" aria-label="Preview dashboard: Classic BI"><img src="gallery/img/classic-bi.png" alt="Screenshot of the Classic BI example dashboard" width="1280" height="800"></a>
<p>A real online retailer's revenue, returns, product mix and country groups over 13 months. Click a country, drag across months and read the Returns tab: the monthly charts share one zoom window, and the README walks through German returns in the peak quarter with the figures to expect.</p>
<p><a class="md-button" href="gallery/demo/classic-bi/">Open the dashboard: Classic BI</a></p>
<p><a href="https://github.com/legout/featherBI/blob/@SHA@/examples/sales-ecommerce/dashboard-gallery.yaml">Classic BI config</a> · <a href="https://github.com/legout/featherBI/blob/@SHA@/examples/sales-ecommerce/README.md">Classic BI README</a> · <a href="https://github.com/legout/featherBI/blob/@SHA@/examples/sales-ecommerce/make-gallery.sql">Classic BI make-gallery.sql</a></p>
</section>

<section class="gallery-item">
<h3>Timetable board</h3>
<p><span class="gallery-badge gallery-badge--public">Public data</span> <span class="gallery-badge">12 stations · 4 years</span></p>
<a class="gallery-preview" href="gallery/demo/timetable-board/" aria-label="Preview dashboard: Timetable board"><img src="gallery/img/timetable-board.png" alt="Screenshot of the Timetable board example dashboard" width="1280" height="800"></a>
<p>Beijing's air pollution, temperature, wind and rainfall across twelve stations. Compare distributions, inspect extremes and keep the visible uncertainty with the measurements.</p>
<p><a class="md-button" href="gallery/demo/timetable-board/">Open the dashboard: Timetable board</a></p>
<p><a href="https://github.com/legout/featherBI/blob/@SHA@/examples/weather/dashboard-timetable-gallery.yaml">Timetable board config</a> · <a href="https://github.com/legout/featherBI/blob/@SHA@/examples/weather/README.md">Timetable board README</a> · <a href="https://github.com/legout/featherBI/blob/@SHA@/examples/weather/make-gallery.sql">Timetable board make-gallery.sql</a></p>
</section>

<section class="gallery-item">
<h3>Visible grid</h3>
<p><span class="gallery-badge gallery-badge--public">Public data</span> <span class="gallery-badge">2.07M readings</span></p>
<a class="gallery-preview" href="gallery/demo/visible-grid/" aria-label="Preview dashboard: Visible grid"><img src="gallery/img/visible-grid.png" alt="Screenshot of the Visible grid example dashboard" width="1280" height="800"></a>
<p>One household's electricity use from 2006–2010, compressed into hourly measurements. Daily consumption and daily peak demand share one zoom window; select days, hours of the day or weekends, and a table lists the hours behind the peak. A calendar, a weekday-by-hour heatmap and sub-metering show routines hidden by the annual total. The README states what the hourly values mean and which hours are missing.</p>
<p><a class="md-button" href="gallery/demo/visible-grid/">Open the dashboard: Visible grid</a></p>
<p><a href="https://github.com/legout/featherBI/blob/@SHA@/examples/energy-smart-meter/dashboard-visible-grid-gallery.yaml">Visible grid config</a> · <a href="https://github.com/legout/featherBI/blob/@SHA@/examples/energy-smart-meter/README.md">Visible grid README</a> · <a href="https://github.com/legout/featherBI/blob/@SHA@/examples/energy-smart-meter/make-gallery.sql">Visible grid make-gallery.sql</a></p>
</section>

</div>

## Designed for a specific job

<div class="gallery">

<section class="gallery-item">
<h3>Report</h3>
<p><span class="gallery-badge gallery-badge--synthetic">Synthetic</span> <span class="gallery-badge">Plan vs actual</span></p>
<a class="gallery-preview" href="gallery/demo/report/" aria-label="Preview dashboard: Report"><img src="gallery/img/report.png" alt="Screenshot of the Report example dashboard" width="1280" height="800"></a>
<p>A readable finance brief with an executive summary, variance drivers, detail rows and explicit assumptions. It is deliberately synthetic because real planning records are sensitive.</p>
<p><a class="md-button" href="gallery/demo/report/">Open the dashboard: Report</a></p>
<p><a href="https://github.com/legout/featherBI/blob/@SHA@/examples/accounting-plan-actual/dashboard-report-gallery.yaml">Report config</a> · <a href="https://github.com/legout/featherBI/blob/@SHA@/examples/accounting-plan-actual/README.md">Report README</a> · <a href="https://github.com/legout/featherBI/blob/@SHA@/examples/accounting-plan-actual/make.sql">Report make.sql</a></p>
</section>

<section class="gallery-item">
<h3>Explorer</h3>
<p><span class="gallery-badge gallery-badge--synthetic">Synthetic</span> <span class="gallery-badge">800 tickets</span> <span class="gallery-badge">SQL Query</span></p>
<a class="gallery-preview" href="gallery/demo/explorer/" aria-label="Preview dashboard: Explorer"><img src="gallery/img/explorer.png" alt="Screenshot of the Explorer example dashboard" width="1280" height="800"></a>
<p>A service queue to investigate from its table: column summaries, filter pills, a row viewer and SQL Query find the open tickets that missed an illustrative response target. The data is generated, so no real customer text or identity enters the public example.</p>
<p><a class="md-button" href="gallery/demo/explorer/">Open the dashboard: Explorer</a></p>
<p><a href="https://github.com/legout/featherBI/blob/@SHA@/examples/support-tickets/dashboard-explorer-gallery.yaml">Explorer config</a> · <a href="https://github.com/legout/featherBI/blob/@SHA@/examples/support-tickets/README.md">Explorer README</a> · <a href="https://github.com/legout/featherBI/blob/@SHA@/examples/support-tickets/make.sql">Explorer make.sql</a></p>
</section>

</div>

## Interaction labs

<div class="gallery">

<section class="gallery-item">
<h3>Vega-Lite</h3>
<p><span class="gallery-badge gallery-badge--public">Public data</span> <span class="gallery-badge">Linked marks</span></p>
<a class="gallery-preview" href="gallery/demo/vega-lite/" aria-label="Preview dashboard: Vega-Lite"><img src="gallery/img/vega-lite.png" alt="Screenshot of the Vega-Lite example dashboard" width="1280" height="800"></a>
<p>The same public retail story expressed as linked Vega-Lite marks: brush a month range, choose a country and compare revenue, volume and product mix without leaving the page.</p>
<p><a class="md-button" href="gallery/demo/vega-lite/">Open the dashboard: Vega-Lite</a></p>
<p><a href="https://github.com/legout/featherBI/blob/@SHA@/examples/vega-lite/dashboard-gallery.yaml">Vega-Lite config</a> · <a href="https://github.com/legout/featherBI/blob/@SHA@/examples/vega-lite/README.md">Vega-Lite README</a> · <a href="https://github.com/legout/featherBI/blob/@SHA@/examples/vega-lite/make-gallery.sql">Vega-Lite make-gallery.sql</a></p>
</section>

<section class="gallery-item">
<h3>Vega-Lite selection</h3>
<p><span class="gallery-badge gallery-badge--public">Public data</span> <span class="gallery-badge">Range + point selection</span></p>
<a class="gallery-preview" href="gallery/demo/selection/" aria-label="Preview dashboard: Vega-Lite selection"><img src="gallery/img/selection.png" alt="Screenshot of the Vega-Lite selection example dashboard" width="1280" height="800"></a>
<p>Brush the Dow Jones period and point-select a constituent. The index, return ranking, risk view and row-level table share one real selection.</p>
<p><a class="md-button" href="gallery/demo/selection/">Open the dashboard: Vega-Lite selection</a></p>
<p><a href="https://github.com/legout/featherBI/blob/@SHA@/examples/selection/vega-gallery.yaml">Vega-Lite selection config</a> · <a href="https://github.com/legout/featherBI/blob/@SHA@/examples/selection/README.md">Vega-Lite selection README</a> · <a href="https://github.com/legout/featherBI/blob/@SHA@/examples/selection/make-gallery.sql">Vega-Lite selection make-gallery.sql</a></p>
</section>

</div>
