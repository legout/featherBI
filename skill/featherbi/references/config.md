# Config reference: `dashboard.yaml`

One YAML mapping. The build checks it against the JSON schema shipped in the CLI (`featherbi/schema/dashboard.schema.json`) and runs every tile SQL before it writes anything.

```yaml
title: Sales overview          # required
name: sales-overview           # optional; kebab-case file name, default: the title
engine: duckdb-wasm           # optional: duckdb-wasm (default) or haybarn
sources:
  sales:   { read: "read_parquet('data/sales.parquet')" }
  targets: { read: "read_xlsx('data/targets.xlsx')" }
dims:
  region:  { col: region }
  channel: { col: channel }
date: { col: order_date, default: last_12_months }
tiles:
  - { type: kpi, title: Revenue, format: currency,
      sql: "SELECT SUM(revenue) AS value FROM sales WHERE {{filters:sales}}" }
```

## Keys

| Key | Meaning |
|---|---|
| `title` | Required. Page title. |
| `name` | Output file name; letters and digits, kebab-cased. Defaults to `title`. |
| `engine` | `duckdb-wasm` (default; upstream, DuckDB 2.0.1) or `haybarn` (Haybarn-Wasm 2.0.1-rc3). Both work with `--offline`. |
| `connections` | Optional list of local connection names for snapshot reads, e.g. `[reports, internal]`: S3, OneLake, Azure Blob and ADLS Gen2 or Google Cloud Storage entries of `~/.config/featherbi/connections.yaml`. See *Private connections for authoring*, *OneLake files and Delta tables* *Azure Blob Storage and ADLS Gen2* and *Google Cloud Storage* in `sources.md`. Not passed to the browser. |
| `sources` | Required. Name → `read` (a DuckDB table expression), `attach` + `table`/`sql`, `live` (see *Live sources* in `sources.md`), or `connection` + `file`/`table` for a OneLake item (*OneLake files and Delta tables* in `sources.md`). A local `read` can also be marked `open` (see *Open data* below). The name must be a plain identifier (`[A-Za-z_][A-Za-z0-9_]*`) and becomes the table name in tile SQL. Lakehouse tables (Delta, Iceberg, DuckLake) and remote sources: `sources.md`. |
| `dims` | Filterable dimensions: `name: { col, cols? }`. `cols` overrides the column per table (`cols: { targets: region_code }`). A table without the column is not filtered by that dimension. `date` and `tab` are reserved (the URL hash uses them); do not name a dimension `date` or `tab`. |
| `date` | `{ col, cols?, default }`. `default`: `last_12_months` (the 12 months ending at the latest date in the data), `all`, or `{ from: 2025-01-01, to: 2025-03-31 }`. A table without a date column is not date-filtered. With `date` the header shows a line under the title: `Data as of <last date> · Period <first date> – <last date>`, the first and last date of all dated tables in the snapshot (an open-ended `infinity` date is left out), fixed at build time and written in `locale`. |
| `ranges` | Optional. Named numeric range filters: `name: { col, cols? }`, shaped like `dims` (`ranges: { temperature: { col: temp_c } }`; `cols` gives the column per table and may stand alone). The page shows a minimum and a maximum number input per range, with the snapshot's smallest and largest value as their bounds. The column must be a scalar number type (an integer type, `FLOAT`, `DOUBLE` or `DECIMAL`; not a list of numbers) in every source that has it and be in at least one; a range may not share its name with a dimension, nor be named `date` or `tab`. Each of these stops the build with an error naming the range. |
| `params` | Optional. Named page inputs that are not filters (spec 0018): `name: { type: number, default, min?, max?, step?, label? }` or `name: { type: choice, options: [...], default, label? }`. `{{param:<name>}}` in any tile SQL puts the current value in as a bound value. See **Parameters** below. |
| `design` | Optional. The page layout: `classic-bi` (default: header, a section rail on the left when the config has `sections`, the tiles in the middle, the filters in a panel on the right; on a narrow screen the panel is a `Filters` disclosure above the tiles), `market-desk` (a warm market page in a serif face: filters in a rail on the left, the active filters and the data status in a context rail on the right (on a screen too narrow for both rails and two columns of tiles, in a row under the header), tiles as ink-ruled blocks, compact tables), `timetable-board` (a top bar with the header and the filters in one row, the section rail on the left, KPIs as rows with the figure on the right, one red accent) `visible-grid` (the 12-column grid drawn as hairlines: filters in a column on the left, large KPI cells, tiles flush in their grid spans, the title on one filled plane) or `report` (a page that reads like a document: every tile in one column in config order, text tiles as body text at reading size, charts and tables without a card, a run of KPIs as one line of figures, the filters in one line under the header, `layout: stack` sections as chapters with a contents list at the left on a wide screen; it prints without its controls and with the active filters as text; `header.status` is `line` unless the config sets it) or `explorer` (for looking up rows: the first `table` tile of each group is the main surface, full width and as tall as the window allows (at least 28rem), with compact rows; KPIs stand in a compact row above it and the other tiles below; the filters are a panel on the left and their chips stand above the tiles; with `query` unset or `dock` the Query pane is open on load beside the table on a desktop-width window). On a narrow screen every design stacks the tiles in config order under a `Filters` disclosure. Any other name stops the build. `market-desk`, `timetable-board` and `visible-grid` bring their own colours, corners and font, `classic-bi`, `report` and `explorer` use the default theme's; a `theme` replaces them and keeps the layout. `--shell <file>` wins over `design`. |
| `theme` | Optional. The look: a built-in theme (`default`, `corporate`, `minimal`, `high-contrast`) or a theme file relative to the config file, e.g. `./brand/theme.yaml`. See `themes.md`. |
| `locale` | Optional. A BCP 47 tag such as `de-DE`: every number and date the page formats uses it (KPI values and Δ %, chart tooltips and value-axis labels, pivot cells, table cells, the table date column, the header line). Default `en-US`. The build rejects a tag its `Intl` does not support. Its language also picks the page's own words (spec 0018 §5): `de-*` pages speak German, any other language English; author text is never translated. See **Page language** below. |
| `labels` | Optional. Overrides single page texts by key: `labels: { reset: "Alles zurücksetzen" }`. A text with `{n}`, `{name}` and the like must keep exactly those slots. An unknown key or a changed slot stops the build naming the key. Keys below. |
| `subtitle` | Optional. One line of plain text under the title, at most 200 characters. |
| `panels` | Optional. `{sections, filters}`, each `open` (default: a collapse button on a desktop width), `closed` (starts collapsed to a strip) or `fixed` (no button). A collapsed filter panel names the number of active filters on its expand button. Collapse is not in the link and not saved. Below `lg` nothing changes. Parts a design does not draw as a side column (the `timetable-board` filter bar, the `market-desk` and `visible-grid` section strips) are ignored. |
| `header` | Optional. `{title, status}`. `title`: `medium`, `large` (default) or `x-large`, the size of the page title. `status`: `row` (default: the data status as label–value pairs, *Data as of*, *Period*, *Source*, under the subtitle), `line` (one line with middle dots, as before 0.7) or `none`. Any other value stops the build naming the key. |
| `source_label` | Optional. Plain text, at most 200 characters, shown in the header line as `Source <label>`. It does not hide a `live` URL or an openable source’s `read` expression. Ordinary snapshot source locations and SQL stay out of the page. |
| `show_sql` | Optional, `true` or `false` (default). On the page or on a tile (the tile's wins): each tile shows a **SQL** entry by its title with the statement it last ran and Copy (spec 0018 §4). See **Shown SQL** below. |
| `query` | Optional placement of the **Query** panel (SQL over the snapshot tables, opened sources and live views: CodeMirror editor with completion, `Ctrl+Enter` to run, table or chart result, Download menu; a statement with `{{filters:<table>}}` runs under the page's filters, as they were when it ran). The result table is the page's own interactive table (see *Tables* below) with `summaries: charts`, search, filter pills, the column menu, the row viewer and every row paged; nothing is capped at 1 000 rows, and the chart draws the first 1 001. A **Schema** list in the panel (open from a desktop width, collapsed below it) names every table with its columns and DuckDB types, without a snapshot table's internal `__row`: a table or column name inserts its quoted identifier at the cursor and focuses the editor, the chevron shows or hides a table's columns, and **Preview** fills `SELECT * FROM "<table>" LIMIT 100` and runs it. Omitted or `dock`: a closable side pane beside the dashboard on a desktop-width window, a full-width view with a **Back** action when narrow; neither is modal. The docked pane has **Maximize** (full width, the dashboard hidden; Escape or **Restore** docks it again; reopening starts docked), and while it is docked an open filter panel collapses and comes back on **Close**, unless the viewer collapsed or expanded it by hand. `tab`: a dedicated Query view in the same page (not a dashboard section and not in the `tab=` hash); the **Dashboard** switch returns to the last active section. `false`: no launcher, host or Query assets, also in an `--offline` file. Any other value fails the build naming `query` and the accepted values. The editor and last successful table or chart survive opening, closing and switching views. Custom shells keep their own presentation; `page.query` stays a boolean and placement is only an additive hint. **Keep as tile** works only on a page opened through the local `featherbi serve`, never on a static file, static server or BB gallery. It appends the last successful run as a `table` tile, or as a free `echarts` tile when the chart is shown, titled `Query 1`, `Query 2`. With a top-level `tiles:` list it appends there; with `layout: tabs` it appends to the Dashboard tab that is active when the button is pressed (in `query: tab`, the last active one, including one restored from a link), and the reload keeps that tab and the filters. Stacked `sections` have no active tab, so no automatic destination. A missing or invalid tabbed destination is rejected, not redirected. The candidate must build before the file is replaced; a failure shows the error in Query, keeps the last result and leaves the file unchanged. Comments and indentation stay. |
| `tiles` | The tiles, at least one; a config has either `tiles` or `sections`. Optional `id` (letters, digits, `_`, `-`) names the tile in error messages. |
| `sections` | In place of `tiles`: a list of `{ title, tiles }`. `title` is required and unique; every section has at least one tile; tile ids are unique across all sections. Filters, chips, Reset, clicks and the URL hash work across all sections. Errors name the section and the tile: `section "<title>", tile "<id or number>": …`. |
| `layout` | Only with `sections`. `stack` (default): each section is a titled group in config order, its KPIs in their own row at its top; the section rail jumps to a section. `tabs`: one tab per section in the section rail, the first open on load. Tiles in a closed tab do not query; opening a tab queries them for the current filters. The open tab is in the URL hash as `tab=<n>` (1-based) when it is not the first. |

## Page language

`locale` picks the language of the page's own words as well as its number and date formats: `de-DE`, `de-AT`, `de-CH` and any other `de-*` give German texts, every other language English with that locale's formats (`fr-FR`: English texts, French numbers). Without `locale` the page is English as before. Author text (titles, dimension and parameter names, notes, Markdown, option values) is never translated.

`labels:` replaces single texts by key, after the language's table. A text with slots in braces keeps exactly those slots; `{n}` is a count, `{name}` a name, and so on. The page shows `tileFailed` and `tileQueryFailed` followed by the first line of the engine's message; that line has no slot, and it never carries a source's address or anything that looks like a credential (shown as `…`). The whole error is in the browser console.

| Key | English | German |
|---|---|---|
| `openData` | Open data | Daten öffnen |
| `openDataFor` | Open data: {label} | Daten öffnen: {label} |
| `opening` | Opening… | Wird geöffnet… |
| `query` | Query | Abfrage |
| `darkTheme` | Dark theme | Dunkles Design |
| `dataStatus` | Data status | Datenstand |
| `filters` | Filters | Filter |
| `filtersCount` | Filters ({n}) | Filter ({n}) |
| `context` | Context | Kontext |
| `activeFilters` | Active filters | Aktive Filter |
| `data` | Data | Daten |
| `none` | None | Keine |
| `dates` | Dates {from} – {to} | Zeitraum {from} – {to} |
| `collapseFilters` | Collapse filters | Filter einklappen |
| `expandFilters` | Expand filters | Filter ausklappen |
| `expandFiltersActive` | Expand filters, {n} active | Filter ausklappen, {n} aktiv |
| `collapseSections` | Collapse sections | Abschnitte einklappen |
| `expandSections` | Expand sections | Abschnitte ausklappen |
| `expandSectionsActive` | Expand sections, {n} active | Abschnitte ausklappen, {n} aktiv |
| `collapseTile` | Collapse {title} | {title} einklappen |
| `expandTile` | Expand {title} | {title} ausklappen |
| `keyFigures` | Key figures | Kennzahlen |
| `chartsAndNotes` | Charts and notes | Diagramme und Notizen |
| `mainTable` | Main table | Haupttabelle |
| `sections` | Sections | Abschnitte |
| `sql` | SQL | SQL |
| `notRunYet` | Not run yet. | Noch nicht ausgeführt. |
| `copy` | Copy | Kopieren |
| `copyLabel` | Copy {label} | {label} kopieren |
| `copySql` | Copy SQL | SQL kopieren |
| `copied` | Copied | Kopiert |
| `copyFailed` | Copy failed: select the text | Kopieren fehlgeschlagen: Text markieren |
| `maximize` | Maximize | Maximieren |
| `restore` | Restore | Wiederherstellen |
| `dashboard` | Dashboard | Dashboard |
| `close` | Close | Schließen |
| `back` | Back | Zurück |
| `noMatches` | No matching values | Keine passenden Werte |
| `search` | Search | Suchen |
| `searchIn` | Search {name} | {name} durchsuchen |
| `selectAll` | Select all | Alle auswählen |
| `clear` | Clear | Leeren |
| `all` | All | Alle |
| `selected` | {n} selected | {n} ausgewählt |
| `emptyValue` | (empty) | (leer) |
| `min` | Min | Min |
| `max` | Max | Max |
| `rangeMinimum` | {name} minimum | {name} Minimum |
| `rangeMaximum` | {name} maximum | {name} Maximum |
| `enterNumberOrEmpty` | Enter a number, or leave the field empty. | Geben Sie eine Zahl ein oder lassen Sie das Feld leer. |
| `enterRange` | Enter a value from {min} to {max}. | Geben Sie einen Wert von {min} bis {max} ein. |
| `minAboveMax` | The minimum is above the maximum. Lower the minimum, or raise the maximum. | Das Minimum liegt über dem Maximum. Senken Sie das Minimum oder erhöhen Sie das Maximum. |
| `enterNumber` | Enter a number. | Geben Sie eine Zahl ein. |
| `enterValueBetween` | Enter a value from {min} to {max}{grid}. | Geben Sie einen Wert von {min} bis {max}{grid} ein. |
| `enterValueOnGrid` | Enter a value{grid}. | Geben Sie einen Wert{grid} ein. |
| `anyBound` | any | beliebig |
| `stepGrid` |  in steps of {step} |  in Schritten von {step} |
| `stepGridFrom` |  in steps of {step} from {min} |  in Schritten von {step} ab {min} |
| `from` | From | Von |
| `to` | To | Bis |
| `dateGroup` | date | Datum |
| `reset` | Reset | Zurücksetzen |
| `remove` | Remove {text} | {text} entfernen |
| `parameters` | Parameters | Parameter |
| `notInLink` | Not in the link: {list}. | Nicht im Link: {list}. |
| `unlinkedDim` | {name} ({n} values) | {name} ({n} Werte) |
| `filtersApplied` | Filters applied: {list}. | Filter angewendet: {list}. |
| `filtersReset` | Filters reset. | Filter zurückgesetzt. |
| `loadingData` | Loading data | Daten werden geladen |
| `loadingProgress` | Loading data {loaded} / {total} MB | Daten werden geladen {loaded} / {total} MB |
| `download` | Download | Download |
| `downloadTile` | Download {title} | {title} herunterladen |
| `downloadFailed` | Download of {title} failed: {error} | Herunterladen von {title} fehlgeschlagen: {error} |
| `downloadPngFailed` | PNG download of {title} failed. Try PNG again, or download the rows as CSV, Parquet or Excel. | PNG-Download von {title} fehlgeschlagen. Versuchen Sie PNG erneut oder laden Sie die Zeilen als CSV, Parquet oder Excel herunter. |
| `noData` | No data for the current filters. | Keine Daten für die aktuellen Filter. |
| `chartTooNarrow` | Not enough width for this chart. Use Download to get its data. | Zu wenig Platz für dieses Diagramm. Die Daten gibt es über „Download“. |
| `chartActions` | Chart actions | Diagrammaktionen |
| `selectRange` | Select range | Bereich auswählen |
| `rectangle` | Rectangle | Rechteck |
| `lasso` | Lasso | Lasso |
| `zoomBox` | Zoom box | Zoombereich |
| `resetZoom` | Reset zoom | Zoom zurücksetzen |
| `zoom` | Zoom | Zoom |
| `zoomIn` | Zoom in | Vergrößern |
| `zoomOut` | Zoom out | Verkleinern |
| `undoZoom` | Undo zoom | Zoom rückgängig |
| `moveLeft` | Move left | Nach links |
| `moveRight` | Move right | Nach rechts |
| `moveDown` | Move down | Nach unten |
| `moveUp` | Move up | Nach oben |
| `pan` | Pan | Verschieben |
| `zoomPanOn` | Zoom, Pan on | Zoom, Verschieben an |
| `zoomDays` | {n} days | {n} Tage |
| `zoomAll` | All | Alle |
| `guide` | {title}: Guide | {title}: Hilfslinie |
| `guideNone` | No guide | Keine Hilfslinie |
| `clearSelection` | Clear selection | Auswahl aufheben |
| `editSelection` | Edit selection | Auswahl bearbeiten |
| `cancel` | Cancel | Abbrechen |
| `enterDate` | Enter a date. | Geben Sie ein Datum ein. |
| `rowsFiltered` | {n} rows (filtered) | {n} Zeilen (gefiltert) |
| `rowsFirst` | first 1 000 rows | erste 1 000 Zeilen |
| `tableRange` | {from}–{to} of {n} rows | {from}–{to} von {n} Zeilen |
| `tablePage` | Page {page} / {pages} | Seite {page} / {pages} |
| `tablePrevious` | Previous page | Vorherige Seite |
| `tableNext` | Next page | Nächste Seite |
| `tablePageSize` | Rows per page | Zeilen pro Seite |
| `tableJump` | Page number | Seitenzahl |
| `tableSortOrder` | sort {n} | Sortierung {n} |
| `tableRangeLocal` | {from}–{to} · {n} of {total} rows (filtered) | {from}–{to} · {n} von {total} Zeilen (gefiltert) |
| `tableClearSearch` | Clear search | Suche leeren |
| `tableAddFilter` | + Filter | + Filter |
| `tableFilters` | Table filters | Tabellenfilter |
| `tableNewFilter` | New filter | Neuer Filter |
| `tableColumn` | Column | Spalte |
| `tableOperator` | Operator | Operator |
| `tableValue` | Value | Wert |
| `tableMinimum` | Minimum | Minimum |
| `tableMaximum` | Maximum | Maximum |
| `tableFrom` | From | Von |
| `tableTo` | To | Bis |
| `tableFindValues` | Find values | Werte finden |
| `tableValues` | Values | Werte |
| `tableNoValues` | No values | Keine Werte |
| `tableAdd` | Add | Hinzufügen |
| `tableCancel` | Cancel | Abbrechen |
| `tableClearFilters` | Clear filters | Filter löschen |
| `tableApplyToDashboard` | Apply to dashboard | Als Dashboard-Filter übernehmen |
| `tableApplyPill` | Apply to dashboard: {text} | Als Dashboard-Filter übernehmen: {text} |
| `tableNeedsValue` | Enter a value. | Geben Sie einen Wert ein. |
| `tableNeedsNumber` | Enter a number, for example 150 or 12.5. | Geben Sie eine Zahl ein, zum Beispiel 150 oder 12,5. |
| `tableOpContains` | contains | enthält |
| `tableOpEquals` | equals | ist gleich |
| `tableOpStartsWith` | starts with | beginnt mit |
| `tableOpNotContains` | does not contain | enthält nicht |
| `tableOpIn` | is one of | ist eines von |
| `tableOpBetween` | between | zwischen |
| `tableOpBefore` | before | vor |
| `tableOpAfter` | after | nach |
| `tableOpTrue` | is true | ist wahr |
| `tableOpFalse` | is false | ist falsch |
| `tableOpNull` | is null | ist NULL |
| `tableOpNotNull` | is not null | ist nicht NULL |
| `tableSummaries` | Summaries | Spaltenübersichten |
| `tableSummaryFor` | Summary for {column} | Spaltenübersicht für {column} |
| `tableSummaryChartFor` | Mini-chart for {column} | Minidiagramm für {column} |
| `tableSummaryRange` | {min} – {max} | {min} – {max} |
| `tableSummaryUnique` | {n} unique | {n} eindeutige Werte |
| `tableSummaryTrue` | {n}% true | {n} % wahr |
| `tableSummaryNull` | {n}% null | {n} % NULL |
| `tableSummaryNonNull` | {n}% non-null | {n} % nicht NULL |
| `tableSummaryAvg` | Avg: {value} | Mittelwert: {value} |
| `tableSummaryDistinct` | Distinct: {n} | Eindeutig: {n} |
| `tableSummaryNulls` | Nulls: {n} ({pct}%) | NULL: {n} ({pct} %) |
| `tableSummarySampled` | Sampled ({n} rows) | Stichprobe ({n} Zeilen) |
| `tableSummaryBin` | {min} – {max}: {n} rows | {min} – {max}: {n} Zeilen |
| `tableSummaryEmptyBin` | Bin {bin}: 0 rows | Klasse {bin}: 0 Zeilen |
| `tableSummaryValue` | {value}: {n} rows | {value}: {n} Zeilen |
| `tableSummaryOther` | Other | Sonstige |
| `tableSummaryTrueBar` | True: {n} rows | Wahr: {n} Zeilen |
| `tableSummaryFalseBar` | False: {n} rows | Falsch: {n} Zeilen |
| `tableSummaryTrueShort` | True | Wahr |
| `tableSummaryFalseShort` | False | Falsch |
| `tableSummaryTopShare` | Top value {value}: {pct}% of non-null rows | Häufigster Wert {value}: {pct} % der Nicht-NULL-Zeilen |
| `tableSummaryNonNullBar` | Non-null: {n} rows | Nicht NULL: {n} Zeilen |
| `tableSummaryNullBar` | Null: {n} rows | NULL: {n} Zeilen |
| `tableSummaryNonNullShort` | Non-null | Nicht NULL |
| `tableSummaryNullShort` | Null | NULL |
| `tableSelectRow` | Select row {n} | Zeile {n} auswählen |
| `tableSelectPage` | Select all rows on this page | Alle Zeilen dieser Seite auswählen |
| `tableSelected` | {n} selected | {n} ausgewählt |
| `tableCopyTsv` | Copy selected rows or the focused cell | Ausgewählte Zeilen oder die fokussierte Zelle kopieren |
| `tableCopiedRows` | Copied {n} rows with headers | {n} Zeilen mit Kopfzeile kopiert |
| `tableNothingToCopy` | Select rows or a cell to copy | Zeilen oder eine Zelle zum Kopieren auswählen |
| `downloadSelected` | Download selected | Auswahl herunterladen |
| `tableRowActions` | Row actions | Zeilenaktionen |
| `tableInspectRow` | Inspect row {n} | Zeile {n} ansehen |
| `tableRowViewer` | Row viewer | Zeilenansicht |
| `tableRowOf` | Row {n} of {total} | Zeile {n} von {total} |
| `tablePreviousRow` | Previous row | Vorherige Zeile |
| `tableNextRow` | Next row | Nächste Zeile |
| `tableCopyRowJson` | Copy row as JSON | Zeile als JSON kopieren |
| `tableCopiedRowJson` | Copied the row as JSON | Zeile als JSON kopiert |
| `tableCopiedField` | Copied {label} | {label} kopiert |
| `tableCopiedCell` | Copied the cell's value | Zellwert kopiert |
| `tableColumnMenu` | Options for {column} | Optionen für {column} |
| `tableSortAsc` | Sort ascending | Aufsteigend sortieren |
| `tableSortDesc` | Sort descending | Absteigend sortieren |
| `tableSortClear` | Clear sort | Sortierung aufheben |
| `tableFilterColumn` | Add filter on this column | Filter für diese Spalte hinzufügen |
| `tablePinLeft` | Pin left | Links anheften |
| `tablePinRight` | Pin right | Rechts anheften |
| `tableUnpin` | Unpin | Lösen |
| `tableWrap` | Wrap text | Text umbrechen |
| `tableWider` | Wider | Breiter |
| `tableNarrower` | Narrower | Schmaler |
| `tableAutoFit` | Auto-fit width | Breite automatisch anpassen |
| `tableColumnWidth` | {column}: {px} px wide | {column}: {px} px breit |
| `tableColumnAuto` | {column}: automatic width | {column}: automatische Breite |
| `tableResizeDrag` | Drag to resize | Zum Ändern der Breite ziehen |
| `tableCopyColumn` | Copy column values | Spaltenwerte kopieren |
| `tableCopiedValues` | Copied {n} values of this page | {n} Werte dieser Seite kopiert |
| `tableHideColumn` | Hide column | Spalte ausblenden |
| `tableColumns` | Fields | Felder |
| `tableColumnsHidden` | {n} hidden | {n} ausgeblendet |
| `tableShowAll` | Show all | Alle anzeigen |
| `tableAllHidden` | All columns are hidden. | Alle Spalten sind ausgeblendet. |
| `tableShowAllColumns` | Show all columns | Alle Spalten anzeigen |
| `tableFooterSum` | Sum | Summe |
| `tableFooterAvg` | Average | Mittelwert |
| `tableFooterMin` | Minimum | Minimum |
| `tableFooterMax` | Maximum | Maximum |
| `tableFooterCount` | Count | Anzahl |
| `rows` | {n} rows | {n} Zeilen |
| `tileFailed` | Tile “{name}” could not be computed. Change the filters or reload the page. If that does not help, send this message to the dashboard's author: | Kachel „{name}“ konnte nicht berechnet werden. Ändern Sie die Filter oder laden Sie die Seite neu. Hilft das nicht, senden Sie diese Meldung an die Autorin oder den Autor des Dashboards: |
| `tileQueryFailed` | Tile “{name}”, query “{query}” could not be computed. Change the filters or reload the page. If that does not help, send this message to the dashboard's author: | Kachel „{name}“, Abfrage „{query}“ konnte nicht berechnet werden. Ändern Sie die Filter oder laden Sie die Seite neu. Hilft das nicht, senden Sie diese Meldung an die Autorin oder den Autor des Dashboards: |
| `tileNumber` | tile {n} | Kachel {n} |
| `tableFailed` | Table “{table}” could not be loaded ({status}). Tiles that use it show an error. | Tabelle „{table}“ konnte nicht geladen werden ({status}). Kacheln, die sie verwenden, zeigen einen Fehler. |
| `dataAsOf` | Data as of | Stand |
| `live` | Live | Live |
| `notRead` | Not read | Nicht gelesen |
| `liveNetwork` | {name}: network or CORS error. Check access and reload. | {name}: Netzwerk- oder CORS-Fehler. Zugriff prüfen und neu laden. |
| `liveDenied` | {name}: access denied (403). Check whether the link expired. | {name}: Zugriff verweigert (403). Prüfen, ob der Link abgelaufen ist. |
| `liveMissing` | {name}: table or file not found (404). Check the source path. | {name}: Tabelle oder Datei nicht gefunden (404). Quellpfad prüfen. |
| `liveContract` | {name}: {reason}. Rebuild with the current table. | {name}: {reason}. Dashboard mit der aktuellen Tabelle neu bauen. |
| `liveDelta` | {name}: unsupported Delta feature: {feature}. Use a snapshot instead. | {name}: Delta-Funktion {feature} wird nicht unterstützt. Stattdessen einen Snapshot verwenden. |
| `period` | Period | Zeitraum |
| `source` | Source | Quelle |
| `opened` | Opened | Geöffnet |
| `notOpened` | Open data to see this tile. | Öffnen Sie Daten, um diese Kachel zu sehen. |
| `nFiles` | {n} files | {n} Dateien |
| `openedOne` | Opened 1 file for {label}: {rows} rows. | 1 Datei für {label} geöffnet: {rows} Zeilen. |
| `openedMany` | Opened {n} files for {label}: {rows} rows. | {n} Dateien für {label} geöffnet: {rows} Zeilen. |
| `notAFile` | is not a {accept} file | ist keine {accept}-Datei |
| `columnMissing` | column {name} is missing | Spalte {name} fehlt |
| `columnType` | column {name} is {actual}, expected {type} | Spalte {name} ist {actual}, erwartet {type} |
| `noRows` | no rows | keine Zeilen |
| `expired` | This dashboard's data link has expired. Ask the author to rebuild it. | Der Datenlink dieses Dashboards ist abgelaufen. Bitten Sie die Person, die es erstellt hat, es neu zu erstellen. |
| `availableUntil` | Data available until {date} | Daten verfügbar bis {date} |
| `engineFailed` | The query engine could not be loaded from cdn.jsdelivr.net. Check your network connection, then reload this page. | Die Abfrage-Engine konnte nicht von cdn.jsdelivr.net geladen werden. Prüfen Sie die Netzwerkverbindung und laden Sie die Seite neu. |
| `snapshotFailed` | The snapshot could not be loaded. Check your network connection, then reload this page. (A --split dashboard is served by a web server such as python3 -m http.server; it does not open from file://.) | Die Daten konnten nicht geladen werden. Prüfen Sie die Netzwerkverbindung und laden Sie die Seite neu. (Ein --split-Dashboard wird über einen Webserver wie python3 -m http.server bereitgestellt; es öffnet nicht über file://.) |
| `chartsFailed` | The chart library could not be loaded from cdn.jsdelivr.net. Check your network connection, then reload this page. | Die Diagrammbibliothek konnte nicht von cdn.jsdelivr.net geladen werden. Prüfen Sie die Netzwerkverbindung und laden Sie die Seite neu. |
| `tablesFailed` | The table library could not be loaded from cdn.jsdelivr.net. Check your network connection, then reload this page. | Die Tabellenbibliothek konnte nicht von cdn.jsdelivr.net geladen werden. Prüfen Sie die Netzwerkverbindung und laden Sie die Seite neu. |
| `vegaFailed` | The Vega library could not be loaded from cdn.jsdelivr.net. Check your network connection, then reload this page. | Die Vega-Bibliothek konnte nicht von cdn.jsdelivr.net geladen werden. Prüfen Sie die Netzwerkverbindung und laden Sie die Seite neu. |
| `queryPanelFailed` | The query panel could not be loaded from cdn.jsdelivr.net. Check your network connection, then try again. | Der Abfragebereich konnte nicht von cdn.jsdelivr.net geladen werden. Prüfen Sie die Netzwerkverbindung und versuchen Sie es erneut. |
| `run` | Run | Ausführen |
| `table` | Table | Tabelle |
| `chart` | Chart | Diagramm |
| `keepAsTile` | Keep as tile | Als Kachel behalten |
| `category` | Category | Kategorie |
| `value` | Value | Wert |
| `series` | Series | Reihe |
| `noneOption` | none | keine |
| `sqlStatement` | SQL statement | SQL-Anweisung |
| `runsFiltered` | Runs with the page's filters on {table}. | Läuft mit den Filtern der Seite auf {table}. |
| `runsUnfiltered` | Runs unfiltered; add {{filters:<table>}} to use the page's filters. | Läuft ungefiltert; fügen Sie {{filters:<table>}} ein, um die Filter der Seite zu verwenden. |
| `keepNeedsServe` | Keep as tile needs `featherbi serve`: the page writes into your dashboard file through it. | „Als Kachel behalten“ braucht `featherbi serve`: Die Seite schreibt darüber in Ihre Dashboard-Datei. |
| `keptAs` | Kept as "{title}"; the page reloads. | Als „{title}“ behalten; die Seite lädt neu. |
| `keepFailed` | Keep as tile failed: {error} | Als Kachel behalten fehlgeschlagen: {error} |
| `queryNumber` | Query {n} | Abfrage {n} |
| `shellContract` | featherBI: this page's shell does not meet shell contract v7 ({reason}). | featherBI: Die Shell dieser Seite erfüllt den Shell-Vertrag v7 nicht ({reason}). |
| `schema` | Schema | Schema |
| `schemaColumnsOf` | Columns of {table} | Spalten von {table} |
| `schemaInsert` | Insert {name} into the statement | {name} in die Anweisung einfügen |
| `preview` | Preview | Vorschau |
| `schemaPreviewOf` | Preview {table}: the first 100 rows | Vorschau von {table}: die ersten 100 Zeilen |
| `pivotRowLabels` | Row labels | Zeilenbeschriftungen |

## Open data

A file source can be **openable**: the viewer opens their own export in the built page, and every tile,
filter and the header line follow it. Nothing is uploaded; the page's own engine runs the source's SQL
over the chosen files.

```yaml
sources:
  schichten:
    open:
      sample: data/2026_07_Ofendaten.xlsx   # file(s) the build reads; a glob or a list
      start: sample                         # sample (default): page starts with the sample; empty: no data
      label: Ofendaten (Excel-Export)       # optional, on the button and in the dialog
      combine: "SELECT DISTINCT * FROM {{rows}}"   # optional, SQL over the stacked rows
    read: >-
      (SELECT … FROM read_xlsx({{file}}, sheet='2026', range='A3:AQ5000',
      header=false, all_varchar=true) …)
```

| Key | Meaning |
|---|---|
| `sample` | Required. A path, a glob or a list of them, relative to the config file. One file type: `.csv`, `.tsv`, `.parquet`, `.json`, `.ndjson` or `.xlsx`; local files only (no `s3://`, `https://` …). |
| `start` | `sample` (default): the page starts with the sample's snapshot. `empty`: the page embeds no rows; tiles say **Open data to see this tile.** until the viewer opens a file. |
| `label` | Optional. Plain text on the button and in the dialog (default: the source's name). |
| `combine` | Optional. SQL over the stacked rows of all opened files as `{{rows}}` — dedup, a sort, a derived column. Without it the stacked rows are the table. |

`read` names the file as `{{file}}` and must not use `attach`. The build and the page run `read` **once
per file** (`{{file}}` is the file, quoted) and stack the results with `UNION ALL BY NAME`, then apply
`combine`, where `{{rows}}` is that stack. The build snapshots the result exactly as for any source and
checks every tile against it. Two files that repeat a row count it twice unless `combine` dedups.

**Contract.** The prepared table's column names and DuckDB types (without `__row`) are the source's
contract; the page carries them with the source's `read` and `combine`. An opened file must produce the
contract's columns (extra columns are dropped), types equal or losslessly castable (a `BIGINT` where
`DOUBLE` is expected is accepted; text in a `DATE` column is not) and at least one row. On a mismatch the
page keeps the old data and shows one alert naming the file and the column. An ordinary source's SQL still
never reaches the page: only a source you mark `open` shares its SQL, so do not mark it `open` if the SQL
must stay private.

**What follows the opened data.** The source's tiles, the dimension options and range bounds, the default
date range, the `Data as of` / `Period` header line and the status (`Opened <file>`) are recomputed;
selected filter values that no longer exist drop out. The opened files replace the source's data (they do
not add to the sample), and a reload returns to the start state.

**Limits.** Local files only; `.xlsx`, not `.xls`; files are limited by the viewer's browser memory;
nothing is uploaded. A source that reads `.xlsx` needs the `excel` extension, which `--offline` inlines.
Examples: `examples/open-data` (weekly CSV and Excel variants, with hand-computed figures) and
`fixtures/open`.

## Filters in tile SQL

`{{filters:<table>}}` expands to the active filters that apply to that table (`TRUE` when none). With an alias: `{{filters:sales AS s}}`. A join uses one placeholder per table. `exclude: [dim]` on a tile drops that dimension from its placeholders, so a tile does not filter itself. Each dimension holds a **set** of values (none selected means All): one value expands to `col = $1`, several to `col IN ($1, $2, …)`, always as bound parameters. The viewer picks values in the dimension's filter control (a checkbox list) or by selecting on a chart (*Selection and zoom* below; a plain click): a plain click replaces the set with the clicked value (and clears it when that value is the only selection), Ctrl+click or Cmd+click adds or removes the clicked value. The URL hash carries one `<dim>=<value>` part per selected value (`#region=EU&region=US`). There is no per-dimension switch back to a single value.

A **range filter** (`ranges`) holds a minimum and a maximum, each a number or empty. A set endpoint is inclusive; both empty means no filter. Both set expands to `col BETWEEN $1 AND $2`, a minimum alone to `col >= $1`, a maximum alone to `col <= $1`, always as bound parameters, and it combines with the dimensions and the date range by `AND`. A table without the column is not filtered by that range, and `exclude: [<range name>]` drops it from a tile, as for a dimension. The URL hash carries `<range>=<min>..<max>` with an open endpoint left empty (`#temperature=10..20`, `#temperature=10..`, `#temperature=..20`); a part with an undeclared name, no endpoint, a value that is not a finite number, or a minimum above the maximum is ignored. An integer column keeps every digit, also beyond 2^53 (a `BIGINT` counter): bounds, inputs, chip, link and SQL use the exact value. In the inputs, an edit that is not a number, lies outside the snapshot's bounds or puts the minimum above the maximum is explained and changes nothing; a link may carry a value outside the bounds. Range filters are for number columns only: filter text with a dimension and dates with `date`.

## Parameters

A **parameter** (`params`) is an input the viewer sets that is not a filter: a growth rate, a scenario. Tile SQL reads it with `{{param:<name>}}` wherever a value may stand, also in `compare`, `spark` and a custom tile's `queries`:

```yaml
params:
  growth:   { type: number, label: Growth [%], default: 10, min: 0, max: 50, step: 5 }
  scenario: { type: choice, label: Scenario, options: [base, best], default: base }
tiles:
  - type: kpi
    title: Revenue next year
    format: currency
    sql: "SELECT SUM(revenue) * (1 + {{param:growth}} / 100.0) AS value FROM sales WHERE {{filters:sales}}"
```

- The value is always a **bound parameter** (`$n`, like a filter value), never text in the statement: a choice option such as `x'; DROP TABLE t` is compared as a string. A `number` binds as a number, a `choice` as its option.
- The page shows each parameter in the filter panel under **Parameters**: a number as an input (with a slider when `min` and `max` are both set), a choice as a select. A value outside `min`/`max` or off the `step` grid (`min`, or 0, plus a whole number of steps) is refused at the input, with the reason; the figures stay.
- A change re-runs only the tiles whose SQL names that parameter. A parameter has no chip and is not an active filter; `exclude` does not apply to it.
- The link holds a parameter that differs from its default as `p.<name>=<value>` (`#p.growth=20&region=EU`). Reset returns every parameter to its default together with the filters. An invalid value in a link is ignored.
- Names follow the dimension rule (letters, digits, `_`, up to 64), must differ from every dimension and range filter, and cannot be `date`, `tab` or `zoom`. The build checks `default` against `min`, `max`, `step` and `options`, and every `{{param:…}}` against `params`; each error names the key or the tile.

## Selection and zoom

`select:` is the one key to write. A selection a viewer draws or clicks becomes page filter state that already exists: a **set** on a dimension, a **range** (a `ranges` filter or the `date` range), or one of each per axis for a rectangle. Chips, the URL hash, Reset and every other tile follow it. A tile is never filtered by its own selection targets: it keeps its full data, marks the selected part and dims the rest, so no `exclude` is needed for them.

```yaml
- {type: echarts, preset: bar, select: {x: channel, color: region}, sql: "…"}   # bars set channel, legend entries set region
- {type: echarts, preset: line, select: date, sql: "…"}                         # a drag sets the date range
- {type: echarts, preset: scatter, select: [temperature, precipitation], lasso: station, sql: "…"}
- {type: echarts, select: state, option: {series: [{type: map, map: germany}]}, bind: {name: state, value: revenue}, sql: "…"}
- {type: vega, select: {x: date, color: channel}, spec: {…}, sql: "…"}
```

`select` is a target name (a dimension, a range filter, or `date`), a list `[<x target>, <y target>]`, or a mapping from a role to a target. Roles are `x`, `y`, `color` (the legend) and `name` (a map's region) on `echarts`, and `x`, `y`, `color` on `vega`; a role must exist in the preset's columns, the free tile's `bind` or the spec's encodings. A bare name reads the preset's click column (`x`, else `name`). A range target needs a numeric column, `date` a `DATE` or `TIMESTAMP` column and a `date:` in the config, and a dimension must be in `dims`; the build checks roles, columns and types against the tile's SQL result and names the tile when one does not fit. It does not check that the chart offers a tool for every shape you write; see `presets.md` for which preset supports which gesture. `select` cannot be combined with `click` or `brush` on the same tile.

| Gesture | Sets | Where |
|---|---|---|
| click a mark | the mark's key as the target's set; clicking the only selected key clears it | a chart with a click key (see `presets.md`), a Vega-Lite tile, a map region |
| Ctrl/Cmd-click toggles, Shift-click adds | the set | the same |
| legend entry (the `color` role) | that series value as the target's set; Ctrl/Cmd adds or removes. **Alt-click only hides** the series in that chart, without filtering | a chart with a legend |
| drag (**Select range**) | a span of the chart's own axis: a category span, a date span, or a numeric range, applied on release | every cartesian chart with a span target (`presets.md`) |
| drag (**Rectangle**) | both axes at once: two ranges, two sets, or a set and a range | two targets: `select: [x, y]` on a scatter or heatmap, `select: {x: station, y: precipitation}` on a `line` or `area` (an explicit range on `y`), a free chart with `x` and `y`, a bar with a range on `y`, an `hbar` with `select: {x: amount, y: channel}` (roles are physical: the numeric range on physical `x` binds SQL `y`, the category on physical `y` binds SQL `x`); also a map |
| drag (**Lasso**) | the key set of the marks inside the shape (never the rows under it) | `lasso: <dim>` or `select: {key: <dim>}` on a scatter preset or a free chart with a `scatter` series and `bind` `x` and `y` (the query must return the key **under the dimension's name** as a column, besides the scatter's `x` and `y`: declaring `dims.station` alone does not build `lasso: station`); or a map with `select: <dim>` (it reads its bound `name` with the geometry centroids, no scatter columns) |

A **map** (a free `map` series with a `name` target) selects regions by click (Ctrl/Cmd toggles), Rectangle and Lasso. Rectangle and Lasso pick the regions whose **centroid** (the area-weighted mean of the embedded geometry's outer rings, holes ignored) lies inside the shape; a region without a plotted row selects nothing. Bind `name` to the geometry's own spelling (`maps/README.md`). Roam stays as configured until Rectangle or Lasso is chosen.

**Toolbar.** Every selecting chart has a named group, **Chart actions**, in its tile header with the tools it really supports: **Select range** (or **Rectangle** with two targets), **Rectangle** and **Lasso** on a map, **Lasso**, **Zoom box**, **Reset zoom**, **Clear selection**, **Edit selection** (see *Editing a selection* below) and **Zoom**, which opens the zoom buttons (see *Zoom* below). Each is a button reachable by Tab; the active drag tool has `aria-pressed`. **Clear selection** removes only what the chart's own targets set (also from the keyboard, with focus kept in the group). Escape during a drag drops the shape without selecting. A chart with only click or legend has **Clear selection** alone; a Vega-Lite tile has it next to **Edit selection**, with an interval selection on its x or y role, and **Zoom**, when the page generated its zoom. On touch, a one-finger drag does what the active tool does and a tap is a click; two fingers zoom and pan the view (and drop a selection in progress); there is no long-press. Selection drawing uses Pointer Events; the two-finger pan on an ECharts plot uses ECharts' own touch events at the library boundary, which keeps its native pinch.

**Editing a selection.** **Edit selection**, after **Clear selection** in **Chart actions**, changes a selection that is one contiguous interval on each of the chart's axes (a date span, a numeric range with both ends, neighbouring categories). It opens a named group **Edit selection** over the plot, like the zoom buttons: it moves nothing in the tile, is not printed, one is open at a time, and the focus goes to its first field. It has `{name} minimum` and `{name} maximum` per axis (a date input, a number as text with all its digits, or the axis' ordered category labels), **Apply** and **Cancel**. **Apply** changes all axes in one change, or nothing if no bound differs. A missing, invalid or reversed bound is refused beside its field and nothing changes. **Cancel**, Escape, the button and a press outside close the form without a change; the focus returns to the button. The button works, and the form stays open, only while the chart shows the finished result of the current filters and rows: it starts disabled; a new query for the tile (a filter, a parameter its SQL names, a replaced source file) closes the form and disables the button until the chart has finished painting that result, an update animation included; after a query that failed or returned no rows it stays disabled until a later one paints. While it is disabled the keyboard focus moves to another action of the group and comes back with the button. A form is never carried over to other filters, bounds or categories: any change of the filters from elsewhere, and a Vega-Lite control of the spec's own that changes the plotted categories, closes it, and **Apply** checks the same again, after a table's row click that still waits. A category the filter does not offer (SQL NULL) is shown disabled in the lists and is never a bound, also where Vega-Lite draws NULL and the text `null` in one place: that entry is the text when a row with it is plotted. A span across a NULL selects the offered categories on both sides, which is then a set with a gap and no longer editable. The button is disabled with no selection, a sparse set or a range with an open end, and on a category axis whose values are neither ascending nor descending (`ORDER BY` something else) or that holds a value with no place in the order (a NULL, text that is no date or number) while its target is a date or numeric range; ascending, descending and text axes stay editable. A lasso, a calendar and a map have no such button. A Vega-Lite tile has it only when an x or y role is bound to an interval selection (not for a colour-only point or legend selection), also for DATE days on an ordinal or band axis in ascending or descending order. The form is the only way to adjust a selection: it has no handles, and a drag on the plot does what it did before.

**Key sets and the link.** A lasso or a map selection is a set on its dimension. The hash carries a set of up to **200** values, one `<dim>=<value>` part each. With **201** or more the selection stays applied on the page, but the link does not carry it: no part for that dimension is written and the page shows `Not in the link: <dim> (<n> values).`. Reset clears it.

**Vega-Lite.** `select` maps an encoding of a single or layered spec to the filter a selection sets, both ways: a brush or click sets the filter, and a change elsewhere (inputs, chip, link, Reset) is written back into the chart. A selection `param` of the spec's own (`point` or `interval`) that matches the encoding or field takes precedence and the page adds none; otherwise it adds one. A `select` role the spec has no encoding for, a `select` next to `click`, and concat, facet and repeat specs are build errors. Lasso does not apply.

**Zoom.** Zoom is a view, never a filter. On `echarts` it covers `line`, `area`, `scatter`, the other plain cartesian presets with one y axis (not `pareto`, whose second axis makes it ineligible) and free cartesian tiles (`zoom: false` removes it; a map's roam is its own). The named ECharts controls are **Zoom box**, the slider and **Reset zoom** (also a double-click and the page's Reset), plus Ctrl/Cmd + wheel and a two-finger pinch; an unmodified wheel scrolls the page. A `vega` tile's window is Vega-Lite's own `bind: scales` view, which `zoom: {sync}` can join to a group: when the page generated that binding the tile has **Zoom** with its buttons, among them **Reset zoom** (also a double-click), and Ctrl/Cmd + wheel zooms; with the spec's own scale binding it has none of them and the author's gestures stay as written.

**Zoom buttons.** Every chart whose zoom the page manages has one button **Zoom** at the end of **Chart actions**, with `aria-expanded`; a free chart with its own `dataZoom` has none and keeps its zoom as written. It opens a named group **Zoom** over the plot, which moves nothing in the tile and is not printed: **Zoom in**, **Zoom out**, **Undo zoom**, **Move left**, **Move right**, **Move down** and **Move up**; on a Vega-Lite tile **Reset zoom** stands in it too, after **Undo zoom**. The panel stays open while its buttons are used and one is open at a time; its button, a press outside it and Escape close it (Escape closes only the panel and returns the focus to **Zoom**), and it closes with a collapsed tile, another tab, an empty chart and a chart scrolled out of the window. Opened from the keyboard, the focus goes to its first button that works. Zoom in halves and Zoom out doubles the window around its middle, on both axes; a move goes a quarter of the window along x (left, right) or y (down, up). At the end of the data the window stops and keeps its width. On an axis of days or categories a step is at least one whole entry. A button that would change nothing is disabled, and while a pointer is held down a button does nothing. **Undo zoom** restores the window before the last step for the whole zoom group: a button, a zoom box, a slider drag, a pinch or a pan is one step, and Ctrl/Cmd + wheel is one step as long as its pauses stay under 300 ms and no other input records a step or empties the list in between. The window on the other axis belongs to the chart the step was made on: Undo restores it there and never copies it. Nothing is left to undo after loading (also from a link), after **Reset zoom**, a double-click or the page's Reset, and when a filter changes the data range on the linked axis; when only the other axis' range changes, Undo leaves that axis out. While a button's or the link's window is drawn, a scatter keeps its two axes apart: its y axis does not follow the points inside the x window; once that window ends (Reset zoom, here or on a linked chart), its y axis fits the points inside a gesture's x window again. The link holds its start before its end, also when the rows come newest first. None of these buttons changes a filter, runs a query or touches a selection. The panel ends with **Pan**, a drag tool with `aria-pressed`: choosing it closes the panel, and while it is on the **Zoom** button shows its icon and is named **Zoom, Pan on**. A drag that starts inside the plot then moves the window on every zoomed axis without changing its span, stops at the end of the data and is one Undo step; a scatter's y axis that fits the points inside the x window goes on fitting, during the drag and after Escape; Escape, a second finger or a cancelled pointer bring back the window it began on, a filter change ends it where it is, and one finger pans the plot instead of scrolling the page. Another drag tool replaces Pan; pressed again, Pan gives the drag back to the tool it replaced (on a Vega-Lite tile, to the selections).

```yaml
- {type: echarts, preset: line, id: temperatures, zoom: {sync: days}, sql: "…"}
- {type: echarts, preset: line, id: rainfall,     zoom: {sync: days}, sql: "…"}
```

`zoom: {sync: <group>}` (letters, digits, `_`, `-`) pulls the charts of one group along; a chart joins by its primary axis kind (a date window with dates, a number window with numbers). The window is kept in the URL hash as `zoom=<group>:<start>..<end>` and is never a filter: filters, KPIs, queries and selections are unchanged, and a link restores the view. A chart links **one** primary axis, x when it is a date or a number, otherwise y; a standalone chart links by its tile `id` (`zoom=<id>:<start>..<end>`; without an `id`, `tile-<position>`). The other axis and a map's roam stay local: neither is in the link nor synchronized. A group that holds both a date and a number window keeps one `zoom=<group>:…` part per kind, told apart by their endpoints. Only `zoom=<key>:<start>..<end>` with a literal colon and a declared key is a viewport; any other `zoom` part (an escaped colon, an unknown key, an invalid window) stays an ordinary filter value of a dimension or range that is itself named `zoom`.

**Legacy keys.** `click: <dim>` and `brush: <target>` keep building, silently and with the same meaning; the build normalizes them to `select`. Prefer `select:` in new configs. A tile with `click` or `brush` keeps exactly that behavior (a legacy `click` tile gets no span tool) and cannot also have `select`. `lasso` has no legacy form.

Worked examples: `examples/selection` (`dashboard.yaml`, `vega.yaml`, its README and `vega.md` with the hand-derived figures), and the legacy forms in `examples/weather` and `fixtures/hand/brush.yaml`. Which preset supports which gesture: `presets.md`.

## Tiles

| `type` | Keys | SQL result |
|---|---|---|
| `kpi` | `sql`, `compare`, `spark`, `format`, `note` (plain text under the value, at most 200 characters) | see `presets.md` |
| `echarts` | `preset`, `sql`, `select`, `lasso`, `zoom`, `click`, `brush`, `exclude`, `format`, `option` | the preset's columns, see `presets.md` |
| `echarts` (free) | `option` with `series`, `bind`, `sql`, `select`, `lasso`, `zoom`, `click`, `exclude` — no `preset` | the columns `bind` names; see below |
| `pivot` | `sql`, `click`, `format`, `heatmap` | rows `r, c, v`; optional booleans `r_total, c_total` mark total rows/columns |
| `table` | `source`, `columns`, plus the table keys below | none: the renderer pages the source table (a snapshot or a `live` source); every column must exist in it |
| `table` | `sql`, `exclude`, plus the table keys below | any: the columns are the result's columns, in SQL order |
| `vega` | `spec`, `sql`, `select`, `zoom`, `click`, `exclude`, `size` | any: the rows become the spec's `data.values` |
| `text` | `markdown`, optional `values`, `exclude` | none; each `values` query one row with one column `value`; see below |
| `control` | `controls`, `title`, `size` | none: no query; see below |
| `custom` | `entry`, `queries`, optional `styles`, `assets`, `exclude` | one named `{columns, rows}` result per query; see below |

### Shown SQL

`show_sql: true` on the page (or on one tile; `show_sql: false` on a tile turns it off under a page `true`) gives each tile a **SQL** entry by its title. It opens a panel with the tile's statement as it last ran: the filter placeholders expanded to their predicates and each bound value written in as a literal, for example `SELECT SUM(revenue) AS value FROM sales WHERE "region" = 'EU'`. Copy puts it on the clipboard; Escape or the entry again closes it. A KPI lists its `compare` and `spark` too, a text tile each `values` query, a custom tile each of its `queries`, a table on a `source` the statement its grid pages through; a control tile has none. Only tile SQL is shown, which is already in the page; a source's SQL never is. The statement that runs keeps its values bound.

### Values in text

A text tile can show figures inside its sentences (spec 0018 §3):

```yaml
- type: text
  values:
    rev:  { sql: "SELECT SUM(revenue) AS value FROM sales WHERE {{filters:sales}}", format: currency }
    grow: { sql: "SELECT {{param:growth}} AS value", format: { decimals: 1, unit: "%" } }
  markdown: "Revenue this period: **{{value:rev}}**, planned growth {{value:grow}}."
```

`values` maps a name (letters, digits and `_`, up to 64, not starting with a digit) to `{ sql, format }`. Each query returns one row with one column named `value`, as a KPI's `sql`, and runs under the page's filters and parameters (and the tile's `exclude`); `format` is a KPI's. `{{value:<name>}}` in `markdown` becomes the formatted value as plain text, never Markdown or HTML, also inside `**…**`. Before the first result it shows `…`, a NULL shows `–`, and a failing query shows `–` and the tile's error. A name in `markdown` without a `values` entry, an entry `markdown` does not use, and a query with another result than one `value` column stop the build naming the tile and the name. A text tile without `values` runs no query.

### The control tile

A `control` tile puts some of the page's inputs among the tiles, next to the figures they change (spec 0018 §2):

```yaml
- type: control
  title: Assumptions
  controls: [growth, scenario, region, date]
```

`controls` lists, in order, parameter names, dimension names, range names and `date`. Each appears as the filter panel shows it (a dimension's list, a range's two inputs, From and To, a parameter's input or select). The filter panel keeps every input too, and both show the same state: a change in either place changes both, the chips and the link. The tile runs no query, is never busy and has no Download; it takes `size` and its place in the tile order like any tile, and on a narrow screen its inputs work without opening the filter disclosure. An unknown name, a name listed twice and an empty `controls` stop the build naming the tile.

### The Vega-Lite tile

A `vega` tile draws any [Vega-Lite](https://vega.github.io/vega-lite/) chart over the tile's rows: the page puts the query's
result in as `data.values`, so the spec names no `data` of its own (the build refuses it, naming the tile). The build checks
nothing else in the spec — a spec Vega-Lite rejects names the wrong field in the tile's error in the browser console. The
spec fills the tile's host unless it sets its own `width` or `height`; the page's theme colours are the spec's `config`
unless the spec sets its own. `select: {<role>: <dim>}` names the encoding that draws the mark (`x`, `y` or `color`) and reads that **mapped encoding field**, which need not share the dimension's name. For a click, author a point selection param in the spec (below): it captures clicks on the mark. A bare nominal `select: {x: channel}` with no `param` of your own makes the page add an **interval** (a category brush), not a click. The legacy `click: [<dim>]` reads the row's column of the dimension's name and keeps its existing modifiers (a plain click replaces the selection, Ctrl/Cmd-click toggles, as on a chart tile). Do not rely on the same modifiers or point behaviour for every Vega-Lite spec: they belong to the library's own selection.
Vega, Vega-Lite and vega-embed are loaded only when a dashboard has a `vega` tile, from the CDN or inlined by `--offline`
(about 840 KB); the tile also has the Download menu. There are no presets. `select` links the chart's selections to the filters and `zoom: {sync}` joins its `bind: scales` view to a zoom group (see *Selection and zoom*); `brush` and `lasso` do not apply.

```yaml
- type: vega
  title: Revenue by channel
  sql: "SELECT channel, SUM(revenue) AS revenue FROM orders WHERE {{filters:orders}} GROUP BY 1 ORDER BY 1"
  select: {color: channel}
  spec:
    params:
      - {name: pick, select: {type: point, fields: [channel]}}
    mark: bar
    encoding:
      x: {field: channel, type: nominal}
      y: {field: revenue, type: quantitative}
      color: {field: channel, type: nominal, legend: null}
      opacity: {condition: {param: pick, value: 1}, value: 0.35}
```

The spec's own `pick` point selection on `channel` is what captures a click on Online; the page adds none. It is the worked recipe in `examples/selection/vega.yaml`.

### Custom tiles

A custom tile is a separately authored, **trusted** browser ES module. It is not sandboxed: it can access the dashboard's data and browser APIs, including the network. Authors and recipients must trust the module and everything bundled into it. A successful build or an offline test of one journey is not a safety review or proof that every code path is network-free.

```yaml
- type: custom
  title: Sales by region
  entry: ./tiles/map.mjs
  styles: [./tiles/map.css]      # optional, applied in this order after the app CSS
  assets: { logo: ./img/logo.svg } # optional; api.asset("logo") returns it
  queries:
    byRegion: >-
      SELECT region, SUM(revenue) AS total FROM sales
      WHERE {{filters:sales}} GROUP BY 1
    overall: "SELECT SUM(revenue) AS total FROM sales"
  exclude: [region] # optional; applies to every named query
```

`entry` is relative to the config. Query names match `^[A-Za-z_][A-Za-z0-9_]{0,63}$`. Each query follows the same placeholders, `exclude` and validation as built-in tile SQL. The build records column names and DuckDB types, and rejects duplicate column names and a UNION data type at any nesting depth before output. (The SQL `UNION` set operation is not rejected.)

**Local inputs.** Every input is embedded in the page in every output mode (default, `--offline`, `--split` in `index.html`, `--remote`); data snapshots stay where the mode puts them. Each path — `entry`, every style and asset, every import and CSS `url()` — must be an existing regular file that, after resolving symlinks, lies inside the config's directory tree. The build checks all of them before reading sources, uploading or writing, and on failure names the tile and the input and leaves an existing output unchanged.

- **Imports**: only static, top-level, relative ones, resolved against the importing file: `import "./x.mjs"`, `import a from …`, `import {a as b, c} from …`, `import * as ns from …`, `export {a} from …`, `export * from …`, `export * as ns from …`. The specifier is a plain quoted literal starting `./` or `../` and ending `.js` or `.mjs`. Rejected: bare names (`d3`), remote, `//host`, absolute, `data:` and `blob:` specifiers, `import()`, `import.meta`, import attributes, JSON/CSS/WASM imports, escapes in a specifier, a default binding combined with named or namespace bindings, source-phase and deferred imports, nested declarations, JSX, import cycles, and any file the parser cannot parse cleanly (with its byte range). Nothing remote is fetched: bundle a library into a local module first. A module imported twice runs once. Module bodies are not restricted, and a clean build does not prove the module loads in a browser.
- **Styles**: global to the page, so prefix selectors. A relative `url(…)` image is embedded; `url(data:…)` and `url(#…)` pass through; `@import`, remote URLs and non-image files (fonts) fail the build.
- **Assets**: names match `^[a-z][a-z0-9_-]{0,63}$`; images only (`png jpg jpeg gif webp avif svg`). `api.asset(name)` returns the embedded `data:` URL.

The module declares contract version 1 and mounts synchronously. `update` is required; the other callbacks are optional:

```js
export const manifest = { customTile: 1 };
export function mount(host, api) {
  return {
    update({ results, filters, theme, signal }) {
      const { columns, rows } = results.byRegion;
      // rows are plain objects; columns is [{name, type}], also when rows is [].
      host.textContent = rows.map(row => `${row.region}: ${row.total}`).join("; ");
      // A button's click can call api.dim("region", [rows[0].region]).
    },
    resize({ width, height }) {},
    themeChanged({ dark }) {},
    destroy() {},
  };
}
```

`api` contains `id`, `asset(name)`, `dim`, `toggle`, `date`, `range` and `reportError`. The filter actions have the shell contract's validation and semantics: `dim` replaces a set (`[]` is All), `toggle` changes one value, `date` takes a valid day or null, and `range` takes inclusive finite-number/exact-digit-string/null endpoints. Invalid actions change nothing. Values passed back from a result identify the original option by value; zoned timestamps identify the same instant even when the viewer's printed offset differs. After `destroy`, actions are ignored. `asset(name)` returns only a declared embedded asset; an unknown name is a tile-attributed error and fetches nothing. Use `reportError(error)` to attribute a later asynchronous handler's failure.

`filters` is a detached `{dims, from, to, ranges}` snapshot of active filters only, not option lists, bounds or defaults. A query without a filter placeholder can fetch option-like values itself. Mutating the snapshot does not change dashboard state. `theme` is `{dark}`; theme and resize callbacks never start another query.

Every filter change is a new generation. All named queries must succeed before one `update` delivers their results together. Starting a newer generation or removing/hiding the tile aborts the previous `signal`; asynchronous tile work must check it before painting. The renderer does not await an older `update` before a newer generation. A current lifecycle exception or rejected promise is shown as an error naming the tile; a stale one neither sets nor clears an error. A later successful generation clears the error. Other tiles continue where possible. `destroy` runs at most once when the tile is removed, its tab hides or the page tears down.

Results preserve row cardinality and SQL column order; no nested value is flattened or silently truncated. Delivered forms are:

| SQL value | JavaScript value |
|---|---|
| NULL, BOOLEAN, text | `null`, boolean, string |
| signed BIGINT and narrower | Number inside ±(2^53−1); exact digit strings outside, including ±2^53 |
| UBIGINT, HUGEINT, DECIMAL | exact digit/fixed-scale strings, including small UBIGINT values |
| DATE, TIME, TIMESTAMP | DuckDB text; timestamp fractions retain precision with trailing zeros dropped |
| TIMESTAMP WITH TIME ZONE | the same instant formatted in the viewer machine's zone and offset, never forced to UTC or the builder's zone |
| DOUBLE, REAL | Number, including NaN and infinities |
| LIST, ARRAY | Array in SQL order, recursively converted; NULL, empty and `[NULL]` stay distinct |
| STRUCT | plain object with own fields in declaration order |
| MAP | ordered `[key, value]` pairs, recursively converted without stringifying keys |
| BLOB | RFC 4648 base64 with padding, including nested BLOBs |

A `constructor` column or struct field is an own property: read it with bracket access or `Object.hasOwn`. `unnest` changes row count only when the author's SQL asks for it. Explicit SQL casts, `base64`, `to_json`, list indexing and `struct_extract` remain available; UNION-typed source data must be unpacked explicitly.

Every tile may set `size`: `small`, `medium`, `large` or `wide`. Without it a KPI is `small` and every other tile `medium`. Size says how important a tile is; the design maps it to its grid, and `large` and `wide` take more room than `medium` on a desktop screen (in every built-in design: `small` a quarter or half of the row, `medium` half, `wide` the full row, `large` the full row and a taller chart or table). On a narrow screen tiles stack in config order. Another value stops the build and names the tile.

**A free ECharts tile** (no `preset`) takes an ECharts `option` without data keys (`data`, `dataset`, `encode`, `source`, `links`, `nodes`) and a `bind` from a role to a result column: `x`, `y`, `color`, `size`, `name`, `value`, `lat`, `lon`. The bound columns become each series' data (a `pie` reads `name` and `value`); a cartesian series without axes gets a category axis for text or dates and a value axis otherwise. `click: [<dim>]` filters by the clicked bar's `x` (a pie slice's `name`). A `bind` column the query does not return stops the build naming tile and column. Use a preset when one fits; this tile is for the rest. **Maps:** a `map` series names `map: world`, `europe` or `germany` (Natural Earth geometries the page embeds only when a tile names one; any other name stops the build and lists the three). Bind `name` to the region's name, in the geometry's own spelling (`Bayern`, `Czechia`, `United States of America`; the list is `featherbi/assets/maps/README.md`) and `value` to the number.

```yaml
- type: echarts
  title: Revenue by channel
  sql: "SELECT channel, SUM(revenue) AS revenue FROM orders WHERE {{filters:orders}} GROUP BY 1"
  option: {series: [{type: bar}]}
  bind: {x: channel, y: revenue}
```

`format` (on `kpi`, `echarts`, `pivot`) is `number` (default, at most 2 fraction digits), `currency` (US dollars), `percent` (the value is a ratio: 0.25 → 25 %; the page multiplies by 100, so do not also multiply in SQL — for a value already on 0–100 use `{ decimals: 1, unit: "%" }`), or a mapping with any of these keys:

| Key | Meaning |
|---|---|
| `style` | `number` (default), `currency` or `percent`. |
| `decimals` | 0–6: exactly that many fraction digits. |
| `currency` | A three-letter ISO 4217 code for `style: currency`, e.g. `EUR`. Default `USD`. |
| `unit` | Text appended after a non-breaking space: `{ decimals: 2, unit: m³/t }` → `88.66 m³/t`. |

```yaml
locale: de-DE
tiles:
  - { type: kpi, title: Revenue, format: { style: currency, currency: EUR },   # 2.260,50 €
      sql: "SELECT SUM(revenue) AS value FROM sales WHERE {{filters:sales}}" }
```

### Tables

Without `fields.<column>.format` a table cell is written as follows: a number in the locale, a `DECIMAL(p,s)` column with exactly `s` fraction digits (`1,410.50`), any other number with at most 2. The date column is ISO (`2025-01-05`) without `locale` and the locale's numeric short date with it (`05.01.2025`).

A `table` takes exactly one of `source` and `sql`. With `sql` it shows a tile-SQL result (anomalies, top or bottom rows, data-quality findings); `columns` is not allowed. Either way the viewer's browser pages the rows in DuckDB: there is no row cap, and every sort, search, filter and page is one query over the whole result under the page's filters.

| Key | Meaning |
|---|---|
| `page_size` | Rows per page, an integer from `1` to `200`. Default `25`, and `50` in `design: explorer`. The pager offers 10, 25, 50, 100 and this value, **Previous**, **Next** and a page number. |
| `search` | `false` hides the search field. The search matches any visible column, case-insensitively, and marks the matches. |
| `filters` | `false` hides **+ Filter**. A filter pill has an operator of the column's type: text (`contains`, `equals`, `starts with`, `not contains`, a value list), number and date (`between`, comparisons), boolean, and `is null` / `is not null`. |
| `summaries` | `charts` (alias `true`), `stats` or `false`: under each header a type badge, figures (range, distinct count, null share) and with `charts` a clickable mini chart that sets a filter pill. Default `charts` in `explorer`, `false` elsewhere. **Summaries** toggles them at view time whatever the config says. |
| `fields` | A mapping `<column>: {…}` with `label` (header text), `format` (as on a KPI), `align` (`left`, `center`, `right`; default right for numbers), `bar: true` (a data bar behind the number), `heatmap: true` (a tinted cell; not with `bar`), `wrap`, `freeze` (`left` or `right`), `hidden` (the viewer can show it again) and `link: true` (an `http://` or `https://` value becomes a link; anything else stays text). |
| `footer` | A mapping `<column>: sum \| avg \| min \| max \| count`: one pinned row over every row under the page's and the table's filters, in the column's `format`. |
| `selection` | `none` (default), `single` or `multi`: a checkbox column. With `click: <dim>` the checked rows are that dimension's filter set (add `exclude: [<dim>]` to keep the other rows in view); without it the selection is the table's own, for **Copy** (TSV) and **Download selected**. |
| `click` | A dimension a row click sets. On `source:` it is the dimension's column, which must be in `columns`; on `sql:` the result column named like the dimension or its `col`, else the first column. |

Search and filter pills are **table filters**: they narrow this table and its Download, never the other tiles or the link, and the page's **Reset** clears them. A pill on a column that is a declared dimension, range filter or the `date` offers **Apply to dashboard**, which sets that page filter and removes the pill. Header clicks sort ascending, descending, then not at all; Shift+click adds a column. Each header has a menu (sort, filter, pin, wrap, wider and narrower, copy, hide), the top bar a column list, and each row **Inspect row**, which opens the row viewer with every full value. Download exports every row under the page's and the table's filters in the table's sort.

The build stops, naming the tile and the key, on: a `fields` or `footer` column the table does not have; `bar` with `heatmap`; `bar`, `heatmap`, `sum` or `avg` on a column that is not numeric; an invalid `format`, `align`, `freeze`, `page_size`, `summaries` or `selection`; `click` on a `source:` table whose `columns` lack the dimension's column; `columns` with `sql`.

In `design: report` the printed page keeps a table's current page of rows, its header, its footer and its filter pills as text; the search, the menus, the pager and the row viewer are not printed.

```yaml
- type: table
  title: Revenue by region
  click: region
  sql: SELECT region, SUM(revenue) AS revenue FROM sales WHERE {{filters:sales}} GROUP BY 1 ORDER BY 1
```

Pivot totals come from SQL, for example:

```yaml
- type: pivot
  title: Region × month
  click: region
  sql: >-
    SELECT COALESCE(region, 'Total') AS r,
           COALESCE(strftime(order_date, '%Y-%m'), 'Total') AS c,
           SUM(revenue) AS v,
           GROUPING(region) = 1 AS r_total,
           GROUPING(strftime(order_date, '%Y-%m')) = 1 AS c_total
    FROM sales WHERE {{filters:sales}}
    GROUP BY GROUPING SETS ((region, strftime(order_date, '%Y-%m')), (region), (strftime(order_date, '%Y-%m')), ())
    ORDER BY r_total, r, c_total, c
```

Without the marker columns no totals are shown. A `click` on a pivot sets that dimension to the row's `r`; total rows and columns are not clickable. A click on a column header sorts the rows that are not totals by that column's value: ascending, descending, then the SQL's order again; the corner header sorts by the row label. Total rows stay last and total columns at the right. `heatmap: true` tints each cell that is not a total by its place between the least and the greatest such cell; the formatted value stays readable on it. The tile has the Download menu (CSV, Parquet, Excel) with the pivot's rows as the SQL returns them. A complete working example: `fixtures/hand/dashboard.yaml` and `pivot-table.yaml` in the repository.

## Build command

```sh
featherbi build dashboard.yaml [--out <path>] [--offline | --split]
featherbi profile <file or table expression>…
```

| Mode | Writes | Opens |
|---|---|---|
| default | `dist/<name>.html` next to the config: snapshot and CSS inlined, JS from a pinned CDN | double-click, or any web server; needs network for the CDN |
| `--offline` | one HTML file with everything inlined (engine, libraries); the size is printed | double-click, no network |
| `--split` | a folder `dist/<name>/` with `index.html` and one `<source>.parquet` per source | **only through a web server**, e.g. `python3 -m http.server` inside the folder; not `file://` |

- `--out <path>` sets the file (default and `--offline`) or the folder (`--split`). Relative `--out` resolves from your cwd; the default output and source paths resolve from the config file's folder.
- `--offline` and `--split` cannot be combined.
- `--remote s3://<bucket>/<prefix> [--expires <n>h|<n>d]` stores the data in a bucket (unqualified): `remote.md`.
- `--shell <file>` renders the page chrome with another shell module instead of the default (any mode) and wins over `design`: `shell.md`. Not needed for colours, fonts or a logo (`theme:`).
- A `--split` folder must be new, empty, or hold only an earlier featherBI split build. Otherwise the build stops before writing anything and names the foreign files.
- When the embedded Parquet exceeds 25 MB the build warns. Build with `--split`, or aggregate in the source SQL.
