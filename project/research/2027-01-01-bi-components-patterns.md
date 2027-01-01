# Patterns from BI Components: metric context, authoring evals and report outputs

Status: **evidence and options, 2027-01-01.** This note decides nothing. It records what is worth learning from [`unytics/bi-components`](https://github.com/unytics/bi-components) and what featherBI already has, so follow-up work can start from verified seams instead of adopting a second stack. Any change to the dashboard config grammar, Builder CLI, rendering or dependencies needs a spec or ADR and the owner (`AGENTS.md`, [ADR 0008](../adr/0008-mvp-scope-and-threat-model.md)). Implementation needs no spec for work that only changes internal error strings within existing guarantees, but CLI flags, new top-level YAML keys and new runtime dependencies do.

## Sources and pinned versions

- **featherBI:** `origin/main` at `0ae21cfdfe4e0ade2cab424682d6dcb71c812395` (`pyproject.toml` version `0.10.1`, DuckDB pinned `==2.0.1`, `ruamel-yaml`, no runtime Node). Internal links below are relative to this file and resolve to this commit's tree.
- **BI Components:** `unytics/bi-components` `main` at [`4c7b777b88bd818e9a17061c5c89c525e686d4a9`](https://github.com/unytics/bi-components/tree/4c7b777b88bd818e9a17061c5c89c525e686d4a9) (MIT, `package.json` version `1.51.0`). External source links below are permalinks to that commit with verified line anchors; documentation pages are also published at `https://unytics.io/bi-components/`. The README example's CDN tag `@1.25.0` is older than the repo checkout studied here.
- **Local measurements by us (labelled "ours"):** small DuckDB `2.0.1` probes run on 2027-01-01 via `uv run --no-project --with duckdb==2.0.1 python …` (reproducible with the snippets in §2.2 and §4.2). Nothing was built or executed from the BI Components repository itself; all BI Components behavior statements come from its source and docs at the commit above.

---

## 1. Baseline: why learn patterns, not adopt the library

BI Components is a library of HTML Web Components (`<score-card measure="revenue" compare="year">`, `<bar-chart measure="revenue" by="country">`) plus a validator, an engine contract (`contract: 2`) and an optional Python backend (`MeasuresEngine` over native `duckdb`, Cube, dbt Semantic Layer / MetricFlow, FastAPI, Streamlit, MCP). It can also run inside Claude as a Claude artifact or MCP App.

Key architectural facts, verified in source:

- **In-browser engine:** `<source-table>` uses **DuckDB-WASM**, loaded on first use from a hardcoded jsDelivr URL for **`@duckdb/duckdb-wasm@1.32.0`** ([`src/connectors/duckdb_engine.js#L12`](https://github.com/unytics/bi-components/blob/4c7b777b88bd818e9a17061c5c89c525e686d4a9/src/connectors/duckdb_engine.js#L12)). It fetches the data URL over HTTP, registers bytes with `registerFileBuffer` / `registerFileText` and creates a SQL view over `read_csv`, `read_json` or `parquet_scan` (same file, lines 269–362). Host applications can pass their own `AsyncDuckDB` instance instead. For the other query modes it uses no browser DuckDB at all.
- **No single-file offline builder:** Its input is an HTML fragment of tags, not a YAML file compiled with its data. Its own docs state that a page opened from `file://` cannot `fetch` a neighbouring CSV/Parquet file and must be served over HTTP, and its libraries/ECharts/SSF and default DuckDB-WASM come from sibling files or jsDelivr ([`docs/reference/components.md#L1236`](https://github.com/unytics/bi-components/blob/4c7b777b88bd818e9a17061c5c89c525e686d4a9/docs/reference/components.md#L1236), [`src/libraries.js`](https://github.com/unytics/bi-components/blob/4c7b777b88bd818e9a17061c5c89c525e686d4a9/src/libraries.js)).
- **Different threat model:** It treats LLM-written HTML as untrusted and isolates it in a nested `<iframe sandbox="allow-scripts">` with a network-less CSP; the host checks messages against a schema and the server rebuilds queries from names, applying per-viewer `rights` ([security model](https://github.com/unytics/bi-components/blob/4c7b777b88bd818e9a17061c5c89c525e686d4a9/docs/guides/security.md)). featherBI's [ADR 0008](../adr/0008-mvp-scope-and-threat-model.md) is explicitly **one trusted author**; FeatherBI embeds a Snapshot that the recipient can read in full.

Taking its renderer would break [ADR 0001](../adr/0001-dashboard-stack.md) (self-contained single file opened from `file://`, embedded Parquet Snapshot, pinned browser engine handed its pinned Parquet extension, ECharts + SQL-backed tiles). The patterns below are decoupled from its rendering stack and use only what featherBI already runs.

### Vocabulary mapping (follow `CONTEXT.md`)

| BI Components term | What it means there | Closest featherBI term in `CONTEXT.md` | Note for any proposal |
| --- | --- | --- | --- |
| `dimensions` (in `measures.yaml`) | Columns or expressions to group by and filter on | **Dimension (dim)** (`dims:` filter definitions) and source columns | Do **not** add a second `dimensions` top-level concept: `dims:` in `dashboard.yaml` already declares filterable columns (`name: { col, cols? }`), and grouping columns are already in Tile SQL `GROUP BY`. |
| `measures` | Named aggregates or formulas on measures, with label, format, description, synonyms | No top-level equivalent today; closest existing grammar is **Value (in text)** (`values:` on `text` tiles) | Candidate name: `metrics` or `measures` in `dashboard.yaml` (name TBD in a spec; `metrics` avoids confusion with SQL `MEASURE` keywords). |
| `file of measures` (`measures.yaml`) | Separate YAML/JSON sidecar file read by server, browser and validator | Dashboard config (`dashboard.yaml`) or a new top-level key | featherBI's agent already edits `dashboard.yaml` directly, so a separate sidecar file is optional rather than required for prompt visibility. |
| `dictionary` + `prompt_text()` | Machine list for validator + one-line-per-item prompt text | `dashboard.yaml` content (already in the agent's context) and `featherbi profile` JSON | featherBI does not need a prompt printer for the config the model itself just wrote; it needs validation and Skill guidance to use the definitions. |
| `<output-email>`, `<output-xlsx>`, `<output-png>` … | Declarative channel outputs rendered offline from pre-answered queries | No batch equivalent; browser per-tile **Download** and `design: report` printing | FeatherBI already covers viewer-initiated CSV/Parquet/Excel/PNG downloads (§4.1). |
| `eval` suite (`suite.json`, `cases.json`) | Questions + expected structured queries, scored by validator + rendered DuckDB-WASM | Nothing in repo on `origin/main` for model-in-the-loop authoring | featherBI can score **results in native DuckDB** instead of structural queries in a browser (§3). |

---

## 2. Pattern 1 — Named metric definitions and model-actionable validation

### 2.1 What BI Components does (verified)

Sources: [measures file reference](https://github.com/unytics/bi-components/blob/4c7b777b88bd818e9a17061c5c89c525e686d4a9/docs/reference/measures-file.md), [`python/src/bi_components/measures.py`](https://github.com/unytics/bi-components/blob/4c7b777b88bd818e9a17061c5c89c525e686d4a9/python/src/bi_components/measures.py) (`Measures.load` at line 123, `dictionary` at line 315, `prompt_text` at line 348), [validator reference](https://github.com/unytics/bi-components/blob/4c7b777b88bd818e9a17061c5c89c525e686d4a9/docs/reference/validate.md), [`src/validate.js#L1174`](https://github.com/unytics/bi-components/blob/4c7b777b88bd818e9a17061c5c89c525e686d4a9/src/validate.js#L1174), example file [`docs/examples/server/engines/measures.yaml`](https://github.com/unytics/bi-components/blob/4c7b777b88bd818e9a17061c5c89c525e686d4a9/docs/examples/server/engines/measures.yaml).

#### A. The dictionary format

```yaml
contract: 2
table: orders              # or sql: select ... (joins and filters live here)
time_column: date

dimensions:
  - name: country
    label: Country
    synonyms: [nation, market]

measures:
  - name: revenue
    sql: sum(revenue)
    label: Revenue
    format: eur
    description: Revenue of the orders, tax included, before discounts.
    synonyms: [sales, turnover]
  - name: web_revenue
    sql: sum(revenue)
    filter: channel = 'Web'          # aggregate filter -> SUM(...) FILTER (WHERE ...)
    format: eur
  - name: orders
    sql: count(*)
    format: int
  - name: avg_order_value
    sql: "{revenue} / nullif({orders}, 0)"   # references other measures by {name}
    format: eur
```

Properties that carry design lessons:

1. **Non-additive ratios are never summed.** A formula `{revenue} / nullif({orders}, 0)` is expanded in place to `(sum(revenue)) / nullif((count(*)), 0)`, so a grouped average order value divides the group's sums rather than averaging row ratios. A `filter` is allowed only on an aggregate measure, not on a formula (put filters on the referenced aggregates).
2. **Synonyms and descriptions are first-class data, not comments.** `synonyms: [sales, turnover]` both help the model choose the canonical name and feed the validator's typo/synonym suggestions. `description` states business boundaries ("tax included, before discounts").
3. **The file is trusted and validated once.** `Measures.load` refuses a file with **all problems at once**, not just the first. Documented output:

   ```text
   measures.yaml is refused:
   - measure ratio: {margin} is no measure of the file
   - measure a: a cycle, a -> b -> a
   - dimension city: attribute_of names no dimension (shop)
   ```

   Checks named in the docs: unknown keys, duplicate names, reference to no measure, cycles, `filter` on a formula, unknown param type, unknown `format`. Names and synonyms are plain identifiers and share one namespace with `time_column`.
4. **One parsed model, three consumers.** The same object feeds the SQL compiler, `measures.dictionary` (validator dictionary `{ measures, dimensions, attributes, synonyms }`), and `measures.prompt_text()` / JS `measuresText(model)`. The prompt text is compact, one line per item:

   ```text
   Measures:
   - revenue: Revenue, eur. Revenue of the orders, tax included, before discounts. Also: sales, turnover.
   - web_revenue: eur.
   - orders: int.
   - avg_order_value: Average order value, eur.

   Dimensions:
   - country: Country. Also: nation, market.
   ```

   Both `python -m bi_components measures measures.yaml` (prints prompt text) and `--json` (prints machine dictionary) expose it from the CLI.
5. **Format conventions differ from featherBI — do not copy `pct` or `variation` blind:**
   - BI Components `format: pct` treats `30` as 30 %; its `variation: ratio | absolute` controls how a comparison delta is shown (`variation: absolute` shows `30 % → 32 %` as `+2.0 pts` instead of `+6.7 %` relative change).
   - featherBI `format: percent` takes a **ratio** (`0.25` → `25 %`, page multiplies by 100). For a value already on `0–100` in SQL, featherBI's `skill/featherbi/references/config.md` specifies `{ decimals: 1, unit: "%" }` (with default `style: number`), and `SKILL.md`'s Rules section calls out the double-scaling trap when both `percent` format and `* 100` in SQL are used. Keep featherBI's convention; any metric `format` field must use featherBI's existing `format` grammar and validator (`check_format`).

#### B. Validator errors shaped for a model

`validateDashboard(html, options)` is a pure, DOM-free function returning `{ ok, errors, warnings }`. Each item is a structured object with a stable code **and** a self-contained remediation message:

```json
{
  "code": "missing-attribute",
  "line": 12,
  "tag": "bar-chart",
  "attribute": "measure",
  "message": "<bar-chart> needs a \"measure\" attribute. ... As in <bar-chart measure=\"revenue, margin_rate\" by=\"region\" ...></bar-chart>"
}
```

Lessons verified in `docs/reference/validate.md`:

- **`code` + `message` separation:** Code is stable for tests/baselines; `message` is written so the model can act without reading docs.
- **`"As in <…>"` examples inside errors:** Shows a minimal valid tag of the exact failing kind.
- **Synonym first, spelling second in suggestions:** With `synonyms: { turnover: "revenue" }`, an unknown name gets:
  `"turnover" is not a measure the server knows. Did you mean "revenue"? The measures are: revenue, web_revenue, orders, avg_order_value.`
- **Warnings vs errors by caller, not baked into severity alone:** `ok` reflects `errors.length === 0` only. The documented recipe for model-generated dashboards also promotes `unknown-tag` and `unknown-attribute` **warnings** into `problems`, because a browser ignores those silently while an author may have meant a real feature. An optional `figures: true` mode emits a `markdown-figure` warning when model-written commentary contains hand-typed numbers instead of live values.
- **CLI surface:** `bi-components validate` returns exit code `0` clean, `1` validation errors, `2` usage/input error, with options such as `--measures`, `--tables`, `--setup` and JSON output.

### 2.2 What featherBI already has on `origin/main`

- **Closed JSON schema plus custom checks, single error string today.**
  `dashboard.yaml` is validated by the JSON-schema subset in [`validate.py`](../../src/featherbi/validate.py) (`check()` against [`dashboard.schema.json`](../../src/featherbi/schema/dashboard.schema.json)) plus `check_config()` (reserved dim names, ranges, params, labels, `tiles` vs `sections` XOR, locale). Top-level keys are exactly `title`, `name`, `engine`, `design`, `theme`, `locale`, `labels`, `subtitle`, `source_label`, `panels`, `header`, `query`, `show_sql`, `connections`, `sources`, `dims`, `params`, `ranges`, `date`, `layout`, `sections`, `tiles` (`additionalProperties` is closed).
  [`validate.py#L315-L333`](../../src/featherbi/validate.py#L315-L333) rewrites `config.tiles[i]` prefixes to `tile "<id>"` / `section "<title>"` and raises **one** `ValueError("invalid config: <e1>; <e2>; …")` joined with semicolons. [`cli.py#L172`](../../src/featherbi/cli.py#L172) catches it, prints `featherbi: {e}` to stderr and returns exit code `1`. **On failure nothing is written** ([ADR 0008](../adr/0008-mvp-scope-and-threat-model.md), `build()` in [`cli.py`](../../src/featherbi/cli.py)).
- **Tile SQL is already executed in native DuckDB before output, locked and read-only.**
  `validate()` stages every Snapshot Parquet into a temp DuckDB database, opens it `read_only=True` and applies `LOCK` ([`validate.py#L22`](../../src/featherbi/validate.py#L22): `autoload_known_extensions=false`, `autoinstall_known_extensions=false`, `enable_external_access=false`, `lock_configuration=true`).
  `described()` ([`validate.py#L422-L435`](../../src/featherbi/validate.py#L422-L435)) expands Tile SQL with `filters.py` `expand()` in **two filter states** — `noop` (no filters) and `sample` (first option per dimension plus default date range) — and runs each query. This proves both schema/result-contract validity and that non-default filter values bind cleanly.
  **But validation stops at the first failing tile/SQL check:** `described()` and `fail()` raise immediately, so a config with three broken tiles takes three rebuild loops for an agent to discover.
- **Measured gap: DuckDB's own suggestions and caret location are discarded (ours, measured 2027-01-01 on `duckdb==2.0.1`).**
  `run()` in [`validate.py#L415-L420`](../../src/featherbi/validate.py#L415-L420) does `str(e).strip().split("\n")[0]`. Reproduction (`uv run --no-project --with duckdb==2.0.1 python probe.py`):

  ```python
  import duckdb
  con = duckdb.connect()
  con.execute("create table sales (revenue double, region varchar, order_date date)")
  try:
      con.execute("SELECT SUM(revenu) FROM sales")
  except duckdb.Error as e:
      s = str(e).strip()
      print(repr(s))
      print("current validate.py keeps:", s.split("\n")[0])
  ```

  Actual output on DuckDB 2.0.1:

  ```text
  'Binder Error: Referenced column "revenu" not found in FROM clause!\nCandidate bindings: "revenue", "region", "order_date"\n\nLINE 1: SELECT SUM(revenu) FROM sales\n                   ^^^^^^'
  current validate.py keeps: Binder Error: Referenced column "revenu" not found in FROM clause!
  ```

  The dropped lines contain the exact **candidate column names (`Candidate bindings: "revenue", …`) and the caret position in `LINE 1`**. The model must guess between misspelling and wrong table when DuckDB already knew the closest column. (Where a DuckDB multi-line error contains a full SQL statement, care is needed about message length — e.g. keep `Candidate bindings` / `Did you mean` lines and the caret block, and cap total length.)

- **Existing named values: `text` tile `values` (Value (in text), spec 0018 §3).**
  A `text` tile can declare `values: {name: {sql, format}}` referenced as `{{value:name}}` in its `markdown`. [`validate.py#L738-L758`](../../src/featherbi/validate.py#L738-L758) checks:
  - name regex `^[A-Za-z_][A-Za-z0-9_]{0,63}$`,
  - every referenced `{{value:…}}` has an entry and every entry is used,
  - `format` passes `check_format`,
  - `sql` runs through **`described()` (so both `noop` and `sample` filter states are expanded and executed under `LOCK`)** and must return exactly one column named `value`.
  At view time `parameters["values"]` supplies defaults during `validate()` ([`validate.py#L409`](../../src/featherbi/validate.py#L409)); the page runs them for the active filters. This is the closest existing implementation of a named metric inside featherBI — it is just **scoped to one `text` tile** and not shared with KPI/chart tiles.
- **KPI comparison is a separate SQL query, displayed as relative change only.**
  A `kpi` tile's optional `compare` is a full second SQL string required to return `value` ([`validate.py`](../../src/featherbi/validate.py) appends `(tile["compare"], ["value"])` to its checks). The page computes `(row.value - base.value) / Math.abs(base.value)` formatted with `CHANGE` (Δ %) ([`renderer.js#L506-L509`](../../src/featherbi/assets/renderer.js#L506-L509)); a base of `0` shows no delta. That matches BI Components' default `variation: ratio`, and means BI Components' `variation: absolute` ("+2.0 pts") is **not** expressible through KPI `compare` today without a new display option — although an author could return a precomputed absolute change only by changing the tile itself.
- **Typo suggestions:** `git grep -i 'did you mean\|difflib\|levenshtein' origin/main -- src/featherbi/` returns nothing in Builder code. Unknown preset errors read `unknown preset "<x>"`, unknown control names read `` `controls`: "<x>" is no parameter, dimension, range or date of this dashboard ``, and declared filter references fail with plain membership checks (e.g. `check_ranges`, `click`/`dim` checks). Tests assert exact substrings in [`tests/validate.test.mjs`](../../tests/validate.test.mjs).
- **`featherbi profile` already extracts column-domain context for the Skill.**
  `profile` → `_profile` in [`sources.py`](../../src/featherbi/sources.py) (see lines 350–390, `top` at lines 381–383) returns per column: `name`, `type`, `nulls`, `distinct` (flagged `distinct_approx` above 100k rows), `samples` (5 distinct non-null values), `min`/`max` (for numeric/time), `top` (top 10 values + exact counts for `VARCHAR` columns proven to have ≤50 distinct values via a `LIMIT 51` group-by, independent of approximation), and `step` (median interval) for time columns. Above 5 M rows per-column stats use a fixed-seed 1 M-row reservoir sample (`reservoir, 42`) with exact `count`.
  The Skill's step 1 is to run `profile` ([`skill/featherbi/SKILL.md`](../../skill/featherbi/SKILL.md)).
- **Domain playbooks already hold figure recipes and traps — only read in Brainstorming mode.**
  Each file in [`skill/featherbi/references/domains/`](../../skill/featherbi/references/domains/) (template in `_template.md`, e.g. `saas-subscriptions.md`) has `Detection signals`, `Interview questions`, **`Figures` (concrete DuckDB SQL recipes)**, `Tile ideas` and **`Traps`** (e.g. "MRR counts active rows only; including churned ones inflates it", "Annual plans must be divided by 12 before summing"). Per `CONTEXT.md` and `SKILL.md`, Domain playbooks are **read in Brainstorming mode**, and **a specific user request skips Brainstorming mode**. On rebuilds or specific requests, these figure recipes and traps are not read unless the agent opens them explicitly, and they are domain-generic templates rather than definitions confirmed for this project's columns.

### 2.3 Candidate slices (options for the owner, smallest first)

#### Slice 1A — Model-actionable validation diagnostics without changing `dashboard.yaml` grammar

No new YAML keys, no browser code, no `filters.mjs` parity surface. Pure Builder error-path work inside existing ADR 0008 guarantees ("a failed build writes nothing"):

1. **Stop discarding DuckDB's fix hints in `validate.py` `run()`:** Keep line 1 (without the redundant `"Binder Error: "` prefix) and append `Candidate bindings: …` / `Did you mean …` lines plus the `LINE n: …` caret block (trimmed/capped). This costs a few lines in one function.
2. **Collect all tile SQL failures per build instead of raising on the first:**
   In `_check_tiles`, where a per-tile check currently calls `fail(...)` / `described(...)` raising `ValueError`, catch tile-local `ValueError`s, prefix them with the tile name (and section name for `sections`), append to a `tile_errors` list and continue to the next tile. Cap at a fixed bound (e.g. 25 errors, then note `"… and N more"`) so a broken generated config cannot produce unbounded stderr. Raise one `ValueError` with **newline-separated** `tile "…": …` lines (keep the tile names intact so `SKILL.md` step "On error, the message names the tile (`tile "<id or number>": …`)" stays true; multi-line formatting also beats `; `-joined semicolons for models).
   - Schema errors (`check_config`) already collect into a list; switching their join from `'; '` to `'\n'` plus removing raw `config.tiles[0]` paths (already done by `named()`) makes them readable.
   - Non-tile checks (`check_ranges`, filter model `build_model`) stay fail-fast where later tiles cannot be checked without the model anyway.
3. **Lightweight `difflib.get_close_matches` suggestions (stdlib, zero new dependencies)** for unknown `preset`, unknown `click`/`select`/`exclude` dimension names, and unknown `controls` entries — plus optionally emitting the valid presets/dims inline in the message (`…; available presets: area, bar, …`). `validate.py` already loads the `presets` dict right before `_check_tiles` runs.
4. **Structured `--json` diagnostics on `build` (optional, needs CLI/spec approval):** Add an internal `Diagnostic(code, where, message, hint)` shape and a `build --json` mode that prints `{"ok": false, "errors": [{"code": "sql-binder", "tile": "rev", "message": "…"}]}` on stdout with exit code 1, while keeping today's stderr format as the default. BI Components shows the value of stable `code` values when models or scripts branch on error types (`missing-attribute`, `unknown-tag`). Do not add a separate `validate` subcommand unless desired — `build` already validates everything before writing and is what the Skill runs; a `validate` command would duplicate the build path just to skip Parquet encoding (`snapshot()` returns compressed Parquet bytes before `validate()` runs, so a true dry-run command would only pay off if `--json` users need to avoid Parquet compression on large sources — measure before adding).
5. **Tests (per project test hygiene — extend existing tests, do not add parallel files):**
   - Extend [`tests/validate.test.mjs`](../../tests/validate.test.mjs)'s existing `[name, config change, CLI args, expected message]` `cases` table with a column typo case asserting `Candidate bindings` appears, a wrong-preset case asserting the suggestion, and a multi-broken-tiles case asserting both tile ids appear and the build wrote no file.
   - Keep `python-tests/local.test.mjs` conventions (`uv run --locked --project <root> featherbi …` via `spawnSync`) if touching `cli.py` flags.

#### Slice 1B — Named metrics in the Dashboard config (`metrics:`), without a sidecar and without a new query engine

Two different scopes are possible. **They are not equivalent; B1 is much smaller.**

**Option B1 (recommended first if any `metrics:` block is added): named reference SQL checked by the Builder, consumed as authoring context — no runtime substitution syntax.**

Sketch of a top-level `metrics` mapping (names illustrative, spec to decide):

```yaml
metrics:
  net_revenue:
    label: Net revenue
    description: Tax included, after discounts; excludes cancelled orders.
    synonyms: [umsatz_netto, net_sales]
    format: currency
    source: sales
    sql: "SELECT SUM(net_amount) AS value FROM sales WHERE status <> 'cancelled' AND {{filters:sales}}"
  avg_order_value:
    label: Average order value
    format: currency
    description: Net revenue divided by number of non-cancelled orders, computed on group totals.
    sql: >
      SELECT SUM(net_amount) / nullif(count(DISTINCT order_id), 0) AS value
      FROM sales WHERE status <> 'cancelled' AND {{filters:sales}}
```

How it behaves:

- Each `metrics` entry's `sql` is a **reference query returning one `value` column**, checked by `build` with the exact machinery `text` `values` already uses (`described()` → `expand()` → `LOCK`-ed read-only native DuckDB, `noop` + `sample` states, `check_format(spec["format"])`). Where `source` is set (or derived from `{{filters:<source>}}`), the validator checks `{{filters:…}}` targets declared sources.
- **Tiles are not rewritten by a new engine grammar.** Instead, the Skill instructs the agent: when `metrics` is present in `dashboard.yaml` (or when the user confirms definitions during planning), reuse the metric's SQL logic for matching KPI/chart/`text` `values` tiles and keep its `format` and boundary conditions (`status <> 'cancelled'`) consistent.
- **Why no `prompt_text()` CLI is needed here:** BI Components needs `prompt_text()` because its model writes HTML tags elsewhere and never sees `measures.yaml`. In featherBI, **the agent writes `dashboard.yaml` itself** — anything in `metrics` is in front of the model by construction, both on first write and on rebuild.
- **Benefits:** one source of truth in the Dashboard config for "what do we mean by churn / net revenue / active customer" for *this* dataset (which generic Domain playbooks cannot know), machine-checked at build time so stale definitions fail with a named metric error, reusable by `text` tiles' `values` and `kpi` tiles without duplicating an unvalidated SQL string.
- **Limits of B1 (be honest):** If the model copies `SUM(net_amount)` into one tile and forgets it in another tile, `build` cannot prove two independent Tile SQLs implement the same business metric unless it compares query text or results. B1 prevents *invalid SQL and undocumented definitions*, not *divergent copy-paste*. Pattern 2 (§3) can test whether documented `metrics` definitions reduce divergence in practice.
- **Non-goals for B1:** No `dimensions` block alongside `dims`. **No metric-to-metric references like `{revenue}` in v1** — allowing references to other metrics pulls in reference resolution and cycle detection (`measures.py` needs a graph cycle checker for this). If formulas like AOV are needed, write the aggregate expression inline (`SUM(net_amount) / nullif(count(DISTINCT order_id), 0)`), as shown above. Disallowing metric-to-metric references in the schema/docs eliminates the whole cycle-checking problem.

**Option B2: `{{metric:<name>}}` placeholder expansion inside Tile SQL — not recommended as the first step.**

Expanding a named aggregate expression inside arbitrary Tile SQL looks smaller than it is:

- Any expansion of Tile SQL **must happen identically in Python `filters.py` and browser `filters.mjs`** with bound parameters, because the build checks SQL one way and the browser runs it another way. The repo already has an explicit parity test for `{{param:…}}` in [`python-tests/local.test.mjs`](../../python-tests/local.test.mjs); every new placeholder expands that parity contract.
- Aggregate fragments (`SUM(net_amount)`) are ambiguous when a tile's `FROM` joins two sources (`sales` vs `targets` — which `net_amount` is meant? BI Components avoids this by binding one `table:` per measures file and forbidding SQL from pages). Full `SELECT` subqueries must carry their own filters (`{{filters:sales}}`) which can collide with the outer tile's `{{filters:sales}}` and `exclude` semantics.
- It grows the browser bundle and page runtime to solve a problem that B1 solves through Skill guidance and build-checked reference SQL.
- **Decision note:** Choose B2 only if real projects demonstrate copy-paste drift that B1 + Playwright/eval checks cannot hold down.

### 2.4 Why this direction has outside evidence (Medium digest research, 2027-01-01)

The earlier digest review supports small, in-context definitions over heavy external semantic-layer servers, and gives concrete patterns for Pattern 2:

- [Does an AI Agent Need a Semantic Layer? I Ran Claude 450 Times With and Without Cube](https://medium.com/@sjksingh/does-an-ai-agent-need-a-semantic-layer-i-ran-claude-450-times-with-and-without-cube-57e5e03aad20) (Digest 2027-01-01): documented Postgres (`COMMENT ON` + definitions reaching the prompt) scored 100/100 vs 85/100 with Cube and 77/100 undocumented; a 4 KB definitions document alone added +17–23 percentage points in another cited study. **Implication for featherBI:** putting per-project metric boundaries/synonyms in `dashboard.yaml` and keeping them in context is the mechanism that mattered, not a separate MetricFlow/Cube server.
- [Your Text-to-SQL Agent Doesn't Need a Better Model. It Needs Onboarding](https://medium.com/@nazarmamonov/your-text-to-sql-agent-doesnt-need-a-better-model-it-needs-onboarding-9e54909c54ab) (Digest 2026-12-17, full text fetched via Ardia): 75 % → 95 % accuracy from onboarding (business definitions, source selection, known traps); hardest failures are *subtly* wrong but plausible numbers. That is the strongest argument for Pattern 2 scoring **numbers**, not SQL presence.
- [Talk to your data without handing AI the keys](https://medium.com/@cdiogo/talk-to-your-data-without-handing-ai-the-keys-semantic-models-an-agent-and-dashboards-5d18154dd4f5) (Digest 2026-12-27) and [Analytics Agent Architecture](https://medium.com/@jatin_solanki/analytics-agent-architecture-b341eaca5892) (Digest 2026-12-25): put **example questions with known-good SQL** into the model context, keep a small evaluation set (20–50 real questions) from day one, and validate SQL before execution. Both map onto `metrics` + eval cases.
- Note on parameter grammar: BI Components `params` (`type: boolean|string|number` with `where` using `{value}` bound as a query parameter) overlaps with featherBI's existing **Parameter** feature (`params:` of type `number` or `choice`, read via `{{param:<name>}}` bound as a value — spec 0018 §1). Reuse `params:`; do not import BI Components' boolean/where param model.

### 2.5 Questions for the owner before writing a spec

1. Is Pattern 1 limited to diagnostics (Slice 1A), or is a `metrics:` block in `dashboard.yaml` also wanted?
2. If `metrics:` is added, should entries be reference-only SQL checked at build time (B1) with a format rule tying `format: percent` to a ratio (0–1), or do you want explicit reuse in tiles?
3. Should `metrics` definitions also be editable in the browser or stay author-only? (Scope check: ADR 0008 is author-time trust; "Keep as tile" already writes SQL tiles from the Query panel — spec 0012/0014 — so author-time YAML is the natural home.)
4. Do we want `--json` diagnostics on `build` for agents/tools, or are newline-structured stderr messages with stable prefixes enough?

---

## 3. Pattern 2 — Authoring evals scored in native DuckDB, not in a browser

### 3.1 What BI Components and peers do (verified)

Sources: [`docs/guides/evals.md`](https://github.com/unytics/bi-components/blob/4c7b777b88bd818e9a17061c5c89c525e686d4a9/docs/guides/evals.md), [`docs/reference/evals.md`](https://github.com/unytics/bi-components/blob/4c7b777b88bd818e9a17061c5c89c525e686d4a9/docs/reference/evals.md), [`docs/reference/cli.md`](https://github.com/unytics/bi-components/blob/4c7b777b88bd818e9a17061c5c89c525e686d4a9/docs/reference/cli.md), real fixtures [`evals/public/`](https://github.com/unytics/bi-components/tree/4c7b777b88bd818e9a17061c5c89c525e686d4a9/evals/public) and recorded results [`evals/results/`](https://github.com/unytics/bi-components/tree/4c7b777b88bd818e9a17061c5c89c525e686d4a9/evals/results) (`blind-run.md`, `reference-run.md`). (A peer tool `nao` has a comparable `nao test` command; that mention comes from BI Components' comparison docs, we did not inspect `nao` source.)

#### A. Case format

A suite is a folder with three files:

```text
suite.json     model/prompt/data/config: prompt path, measures dictionary JSON, data CSV/Parquet paths, today, data_range, setup, initial state
prompt.md      the system prompt with {{reference}}, {{dictionary}} and {{today}} placeholders
cases.json     a list of cases (or one JSON file per case)
```

`today` is fixed (`"today": "2026-12-01"`) and injected both into the prompt and into the browser's clock, so relative periods like "last month" are reproducible. `data_range` states what data exists so equivalent period ranges count as equal.

A case (verbatim structure from `evals/public/cases.json`):

```json
{
  "id": "en-26",
  "lang": "en",
  "level": "hard",
  "question": "Top 3 categories by revenue in Germany",
  "expect": {
    "queries": [
      { "measures": ["revenue"], "dimensions": ["category"],
        "filters": { "country": "Germany" }, "sort": "revenue desc", "limit": 3 }
    ]
  }
}
```

Design details worth borrowing:

- **Multiple right answers are explicit:** A list value for a field means "one of" (`"time": ["month", "week"]`), and `anyOf` covers alternative formulations. Real case `en-05` ("What share of our revenue comes from the web?") accepts **either** a pre-defined `web_share` measure **or** `revenue` split by `channel` (or equivalent formulation via `anyOf`).
- **`expect` can also check non-query properties:** `expect.outputs` checks declared `<output-*>` tags and `without` exclusions; `expect.markdown` checks that a commentary block uses live value components for listed measures and contains **at most `typedFigures` hand-typed numbers** (`typedFigures: 0`).

#### B. Scoring and what actually failed in practice

For each case the runner runs four steps: model → `validateDashboard` → render in headless Chromium inside `embedDashboard` (DuckDB answers via WASM) → compare the **queries sent** against `expect.queries`. Never compare HTML strings ("two dashboards that ask the engine the same thing are the same answer").

Metrics per case (`docs/reference/evals.md` and `evals/results/blind-run.md`):

- **Valid:** no validator error.
- **Correct / Correctness:** share of expected queries found (0–1); a query matching half the expected fields counts half **if** it asks for the right measures ("a wrong figure in the right shape counts for nothing"); `Correct` requires 1.0.
- **Rendered with no error:** engine answered all queries and components showed no error.
- **Cost:** prompt/answer character counts and a uniform estimated token count (characters ÷ 4).

Recorded upstream `blind-run` result (`evals/results/blind-run.md`; model and exact run setup are in `evals/results/blind-run.json`, not independently re-run by us): **50 cases: 50 valid (100 %), 49 correct (98 %)**, with `hard` cases at **15/16 (94 %)**. The one miss, `en-34` ("Correctness 0.33"), missed the dimension/filter condition:

```text
en-34 | yes | 0.33 | revenue by country where category=Glasses|Sunglasses [dimensions, filters]
```

Lesson: the realistic residual error was **not a syntax error — it passed validation and rendered without error — it was missing business filter/dimension logic**. Checking only "build succeeded and SQL ran" would report 100 %.

#### C. Runner mechanics (decoupled from any LLM provider)

`npx bi-components eval <suite> …` supports:

- **`--command "<shell command>"`:** runs once per case; stdin gets system prompt + `\n---\n` + question (or files via `BIC_EVAL_SYSTEM_FILE`, `BIC_EVAL_QUESTION`, `BIC_EVAL_CASE`, `BIC_EVAL_MODEL` env vars); stdout is the model answer (a fenced ```` ```html ```` block is extracted automatically). Provider example uses Datasette's `llm` CLI without any API key inside BI Components itself.
- **`--hook <file.mjs>`:** an exported async JS function `({ system, question, testCase, model }) => answer`.
- **`--save-answers <dir>` and `--answers <dir>`:** saves each model answer to `<dir>/<case id>.html` and later scores saved answers **without calling a model again** — "a change of the prompt or of the validator is scored again for free."
- **`--baseline <file.json>`:** exact documented contract — an earlier `<model>.json` **of the same answers**; exits 1 when a case that was valid in that baseline is not valid anymore. So it guards **validator/scorer regressions on identical answers**, not stochastic model drift.
- **`--only <text>`, `--engine <url>`, `--json`, `--out <dir>`:** subset runs, remote engine instead of local DuckDB, JSON output, writing `<model>.json` and `<model>.md` report tables.
- **Browser dependency is dev-only and skippable:** rendering needs Playwright and DuckDB-WASM installed via `npm install --no-save playwright @duckdb/duckdb-wasm` (not normal package dependencies); `--no-render` scores only validity and cost ("no browser, no correctness").

The guide also describes closing the loop from usage: log `query` and refusal events (`onEvent` — **events contain names and counts, never row or filter values**) and turn successful questions into cases after replacing personal codes, store names, amounts and e-mail addresses with placeholders.

### 3.2 What featherBI has today and why its scoring can be stronger and cheaper

- **No model-in-the-loop authoring eval exists on `origin/main`.**
  Repo tests check **product** behavior only:
  - `python-tests/*.test.mjs` — Node's built-in `node:test` spawning `uv run --locked --project <root> featherbi …` (run via `npm run test:python`);
  - `tests/*.test.mjs` — Node tests of CLI/config/validation behavior (`validate.test.mjs` has a shared `cases` table; `cli.mjs` helper provides `cliCommand`/`cliArgs`);
  - `tests/*.spec.mjs` — Playwright browser checks on built pages (`outputs.spec.mjs`, `examples-coverage.spec.mjs`, etc.).
  - CI runs detector + Node/Python CLI tests + Chromium Playwright in four shards + Firefox smoke ([`AGENTS.md`](../../AGENTS.md)); `AGENTS.md` says run the full suite on GitHub, not locally, and run focused tests locally.
  - Note on test hygiene: adding a `metrics:` or validator feature should extend `tests/validate.test.mjs` or `python-tests/local.test.mjs` rather than adding a parallel validator test file. The Skill's **authoring quality** tests (LLM cases) are a different layer and belong in their own eval folder, **not** inside the deterministic `npm run test:python` gate.
- **FeatherBI's `build` already computes Tile SQL in native DuckDB against the exact Snapshot.**
  `build()` runs `snapshot()` (producing Parquet bytes per source) and `validate()` stages them into native DuckDB 2.0.1 under `LOCK` and executes each Tile SQL via `filters.py` `expand()`. Upstream DuckDB is also what produces the Parquet snapshots, and the browser engine is a DuckDB-WASM build of the same SQL dialect — so **native DuckDB results at build time are a close ground-truth oracle for what the browser tiles compute**, without Playwright, without DuckDB-WASM and without headless Chromium.
- **Existing parameter/filter expansion parity is tested:** `python-tests/local.test.mjs` already asserts that Python `filters.py` `expand()` and browser `assets/filters.mjs` expand `{{param:…}}` and filters to identical SQL and parameter lists. Reusing `expand()` for eval scoring inherits that guarantee instead of inventing a scorer-only query runner.
- **Deterministic time is partly built in:** `SKILL.md` rules forbid clock functions and `random()` in Tile SQL ("The same config, data and DuckDB give a byte-identical file"), and relative date defaults such as `last_12_months` are derived from the Snapshot's period (`period` in `validate()`, fixed at build time per `CONTEXT.md` Header line). Scoring still benefits from pinning fixture files with fixed data bounds.

### 3.3 How featherBI can score: results at multiple filter states, not HTML or query shape

BI Components compares **structured query fields** (`measures`, `dimensions`, `filters`, `sort`, `limit`) because its dashboards only speak named-measure queries. featherBI's Tile SQL is open DuckDB SQL (`JOIN`, `HAVING`, CTEs, ratios) over Snapshot tables, which is harder to canonicalize into a fixed field dictionary — **and unnecessary**, because featherBI can run both the candidate Tile SQL and the reference SQL on the same Snapshot and compare the numbers.

Scoring dimensions for one case against an expected reference:

1. **`builds` (Valid):** candidate `dashboard.yaml` passes `featherbi build` cleanly (schema + `LOCK`ed native SQL checks + result contracts) and produces an HTML file. Expected refusals (negative cases, e.g. a request for forbidden credentials-in-config or nonexistent metric that must be asked about rather than invented) are scored separately by expectation (`expect: { outcome: "refuse-or-ask" }` vs structured config — decide in design, keep explicit).
2. **`matches` (Numbers correct):** for each expected tile (or expected scalar figure), run the candidate tile's expanded SQL and the reference SQL against the same native DuckDB Snapshot tables and compare results with an explicit comparison policy:
   - Default tolerance policy written down in the suite: exact for integers/counts/strings/booleans; `math.isclose(rel_tol=…, abs_tol=…)` (e.g. `1e-6`) for floats/`DECIMAL`; compare `DECIMAL` via Python `Decimal` where precision matters. Never let `NaN` compare equal unless expected.
   - Row ordering: respect order when the expected tile contract or explicit `ORDER BY` check requires it; compare as multiset of rows otherwise (or compare sorted normalized tuples, with numeric rounding tolerance). Must be fixed per case before running, not tuned per failure afterwards.
   - Result shape: check tile type result contract already covers columns (`value` for KPI, `x,y` etc. for presets — Builder already checks these); for charts/pivots, compare dimension keys plus measures.
3. **`filter_safe` (The `en-34` lesson, adapted to open SQL):** compare candidate vs reference **not only at default filter state (`noop`) but also at one or more non-trivial filter states** (e.g. `region = Germany` or the suite's declared `state`), expanded through `filters.py` `expand()` with bound parameters.
   - Why this matters: a candidate tile that omits `WHERE {{filters:sales}}` returns the right number under `noop` and fails under a real filter selection. Builder already constructs a `sample` filter state in `_check_tiles` (`validate.py`), but `sample` is not exposed for result comparison today and its first-option-per-dim choice may not hit the case's slice — so an eval case can specify its filter states explicitly by name/value.
   - Column-contract bonus check: verify the candidate Tile SQL is still evaluated with its declared `exclude` set (use `filters.py` `expand` with `excluded(tile)` exactly as `validate.py` does, so an intentional `exclude: [dim]` for a cross-filter-unfiltered chart is not marked wrong).
4. **Guard against small-fixture coincidence (limits of dataset equivalence):**
   - Two different SQL queries can agree on a tiny fixture (`WHERE country = 'DE'` vs `WHERE country = 'Germany'` if `DE` never appears). Reference SQL and candidate SQL agreeing on the fixture proves *equivalence on this dataset*, not universal semantic equivalence.
   - Mitigations that are cheap and honest:
     - include multiple rows in fixture groups that should be **excluded** by the business rule (cancelled orders next to completed ones, non-web channels next to web, previous-period rows next to current-period ones — active-counterexample fixtures rather than clean happy-path tables);
     - check more than one filter state;
     - require expected columns/grain (for groupings: row count of distinct group keys matches reference). Still state in the report that matching is empirical over these fixtures.

Also keep an optional **commentary check** for `text` tiles (BI Components' `typedFigures` idea, kept optional): if a case asks for a narrative summary, report how many numeric literals appear in `markdown` outside `{{value:…}}` tokens — as an **informational metric or case-specific check, not a global build warning**, since domain prose legitimately contains numbers like "3 regions".

### 3.4 Minimal harness proposal (no new runtime dependencies, nothing in the wheel)

Python `uv_build` packages `src/featherbi` only. Tooling placed in a top-level `evals/` folder is **not shipped in the wheel** and can use the Python standard library plus `duckdb==2.0.1` and `ruamel-yaml` already in `pyproject.toml`. It never needs LLM SDKs inside featherBI.

Suggested layout (all paths proposals, not created by this note):

```text
evals/
  skill/
    suite.json          # defaults: fixture data dir, today/filter states, tolerance policy, skill prompt source
    cases.json          # 15–30 cases to start (German and English)
    golden/             # optional hand-written reference dashboard.yaml answers, one per case (or extracted from cases)
    answers/            # gitignored (or kept as reference baselines) saved model outputs
    run.py              # standalone scorer + model runner (invoked via `uv run --locked python evals/skill/run.py`)
```

Case schema sketch — combining BI Components' `suite.json`/`anyOf`/command ideas with result comparison:

```json
{
  "id": "de-net-revenue-by-country",
  "lang": "de",
  "level": "medium",
  "question": "Zeig den Netto-Umsatz (nach Rabatt, ohne stornierte Bestellungen) nach Land als Balkendiagramm und als Kennzahl im Vergleich zum Vorjahr.",
  "data": { "sales": "fixtures/sales.parquet" },
  "state": {
    "filter_states": [
      { "label": "default", "dims": {}, "from": null, "to": null },
      { "label": "germany-2026", "dims": { "country": ["DE"] }, "from": "2026-01-01", "to": "2026-12-31" }
    ]
  },
  "expect": {
    "anyOf": [
      {
        "tiles": [
          { "type": "kpi", "sql_file": "ref/net-revenue.sql", "compare_sql_file": "ref/net-revenue-prev-year.sql" },
          { "type": "echarts", "preset": "bar", "sql_file": "ref/net-revenue-by-country.sql" }
        ]
      }
    ]
  }
}
```

`anyOf` alternatives should be bounded (e.g. a list of 1–3 complete expected tile specifications with `label`), **not** BI Components' arbitrary per-field fuzzy match matrix: comparing complete alternative dashboards' results is simpler to write and reason about than partial-credit field matching, and avoids BI Components' complexity where a half-matched query gets 0.5. For dashboards with many valid layouts (a bar or a table is acceptable), `anyOf` lists those 2–3 alternatives explicitly.

Runner contract (kept close to BI Components so users/models transfer):

- Modes:
  - `--command "<cmd>"`: runs `<cmd>` once per case (or per scenario including scripted user follow-ups via an env file or stdin protocol — start single-turn plus an optional `followup` string in the case appended in a second command invocation with prior config on stdin). Pass case metadata via env vars (`FB_EVAL_QUESTION`, `FB_EVAL_CASE`, `FB_EVAL_SYSTEM_FILE` — mirroring `BIC_EVAL_*`) so models without a stdin protocol still plug in. Extract `dashboard.yaml` from a ```` ```yaml ```` fenced block if present, else treat stdout as YAML. **Never run `featherbi build` on network-credentialed sources in an untrusted sandbox:** point `read` expressions at local fixture copies and run in a temp cwd with no `~/.duckdb`/secrets env leakage (Builder itself runs Tile SQL under `LOCK`, and ADR 0008 trusts config Source SQL — so **eval cases must use local synthetic fixtures only, never production credentialed sources or arbitrary model-supplied `read` paths outside the temp dir**!). This is an important safety guard: a model generating `read: "read_csv('/etc/passwd')"` or `read_parquet('https://…')` in an eval writes Source SQL, which `build()` runs in an **unlocked** connection during `snapshot()` before `LOCK` applies to tile checks!
    - *Flag for Builder security review:* in an automated eval harness specifically, candidate Source SQL comes from an LLM responding to arbitrary questions. Even though ADR 0008 assumes a trusted author, an unattended eval loop should stage **pre-snapshot tables directly** (score Tile SQL against the reference Snapshot tables via `validate()`-like staging rather than running model-written `read` expressions with network/file access), or run builds with filesystem/network isolation (e.g. container/no egress + read-only fixture mount). Prefer scoring staged reference Snapshot tables and requiring candidate `sources` to be simple references to fixture files (reject `httpfs`/`read_` URLs in eval configs) — keeps evals hermetic and fast.
  - `--answers <dir>`: re-score saved `dashboard.yaml` files per case id without calling any model.
  - `--save-answers <dir>`: write each model answer next to the scorer report.
  - `--baseline <file.json>`: compare scorer output against an earlier baseline of **the same saved answers** and exit 1 on any regression in build validity or previously passing cases (same semantics as BI Components' `--baseline`, deterministic because answers are identical).
  - `--only <substr>`, `--json <path>`, `--out <dir>`: targeted runs and a compact Markdown summary table (`case`, `builds`, `matches`, `filter_safe`, `note` naming first mismatch per tile). Token/cost columns optional and only if the external `--command` wrapper reports usage — do not estimate tokens with a characters÷4 heuristic unless labelled clearly.
- **Where CI fits without burning tokens:**
  - **Deterministic CI check (can run in normal CI):** golden reference `dashboard.yaml` answers in `evals/skill/golden/` are scored with `--answers evals/skill/golden` against committed expected reference results — **zero LLM calls, fully deterministic**, and catches Builder/`filters.py`/schema changes that silently change valid Tile SQL meaning or break golden dashboard configs. (Gate with a small local runner command, not an extension of `tests/validate.test.mjs` config-rejection cases — or integrate via `python-tests/` if kept Node-driven and fast; keep total added runtime small.)
  - **Opt-in model runs (not PR-gating):** run `evals/skill/run.py --command …` locally or on a schedule when changing `skill/featherbi/SKILL.md`, `references/*` or model choices, compare with baseline for regressions, and inspect missed filters/traps.

**Where the first 20 cases come from — existing repo knowledge, not invented questions:**

- **Domain playbooks' `Traps` and `Figures`** in `skill/featherbi/references/domains/`:
  - `saas-subscriptions.md`: MRR excludes churned/trial rows; annual price divided by 12; active-only filtering vs time range (`date` default `last_12_months` dropping older active customers — a documented playbook trap!);
  - `sales-ecommerce.md` / `accounting-plan-actual.md` / `oee-downtime.md` / `support-tickets.md` traps (read each playbook and lift its exact traps).
- **`SKILL.md` Rules traps:**
  - `format: percent` takes a ratio (0.25 → 25 %), and SQL must not also multiply by 100 (SKILL.md explicitly warns both together show 100× value);
  - `exclude: [dim]` on a tile that should not filter itself on click;
  - `{{param:<name>}}` used in `sql`/`compare` rather than string interpolation of values;
  - date grain on trend lines: playbook template warns "`strftime` for a coarser grain" vs raw date on category axes.
- **Negative/clarification cases** from `references/brainstorm.md` rules ("Never invent data", ask at most 5 interview questions in brainstorming, ambiguous request like "show churn" where playbook says monthly churn needs an end date per subscription). How to score "agent asks instead of inventing" in a non-interactive `--command` run: score either its final `dashboard.yaml` (if it builds one) or its textual refusal/clarification on specified forbidden terms — keep these few and explicit so the harness mostly scores concrete artifacts.

### 3.5 What Pattern 2 is deliberately NOT

- Not a production observability/telemetry pipeline (`onEvent`, `navigator.sendBeacon`, analytics stores) inside FeatherBI's offline HTML pages. FeatherBI pages run on user laptops offline and ADR 0008 / `ci-snapshots.md` treat embedded data as private.
- Not an LLM client in `featherbi` itself (no API keys, no provider SDK dependency in `pyproject.toml`).
- Not a non-deterministic PR-CI gate that blocks merges because a model scored 85 % today vs 90 % yesterday. Model runs inform Skill changes; deterministic golden-config checks gate Builder changes.

---

## 4. Pattern 3 — Report outputs and rendering without headless Chromium

### 4.1 Correction from our chat summary: featherBI already exports tiles in the browser

Before scoping any "export without Chromium" work, check what is already on `origin/main`:

- **Per-tile Download (`type: table`, `echarts`, `vega`, plus Query panel result; spec 0012 §1)** in [`renderer.js#L164-L246`](../../src/featherbi/assets/renderer.js#L164-L246):
  - Formats offered: **CSV, Parquet, Excel** ([`renderer.js#L183`](../../src/featherbi/assets/renderer.js#L183)), plus **PNG** where a chart canvas exists (`L184`), plus **selected rows** in CSV/Parquet/Excel (`selected:csv|parquet|xlsx`, `L197-L201`).
  - Selected rows and local table filters **flow through the same `exportTile` function** ([`renderer.js#L179`](../../src/featherbi/assets/renderer.js#L179) passes `tile.selectedStatement` into `exportTile`; `L212` uses `tile.statement?.() ?? filtered(tile.sql, excluded(tile))`, so page filters and excludes apply).
  - Mechanism: **the browser's DuckDB-WASM engine itself writes the file** with `COPY (${statement}) TO 'featherbi-export.<fmt>' (FORMAT …)` ([`renderer.js#L233`](../../src/featherbi/assets/renderer.js#L233)) and the page saves the resulting bytes as a Blob download.
  - Excel specifics ([`renderer.js#L221-L236`](../../src/featherbi/assets/renderer.js#L221-L236)): loads the pinned `excel` extension via `engine.extension("excel")` (hash-checked, lazy on first Excel download — so `--offline` works too, see `renderer.js` extension cache comment around line 112 and `tests/outputs.*`), reads column types with `LIMIT 0`, casts `BigInt|HugeInt|UBigInt|UHugeInt|Date|Timestamp` to `VARCHAR` so Excel does not round big integers or convert dates into serial numbers, and strips one stray byte the WASM `excel` extension sometimes prepends before the ZIP header (`L236`). Tested in `tests/outputs.test.mjs` and `tests/outputs.spec.mjs`.
- **PNG export (`chartPng`, [`renderer.js#L251-L268`](../../src/featherbi/assets/renderer.js#L251-L268)):** temporarily marks ECharts `toolbox`, `dataZoom`, `tooltip` (and rich-text tooltip DOM) as `ignore` and hides tips/axis pointers, captures `chart.getDataURL({ type: "png", pixelRatio: 2 })`, and restores all visibility flags in `finally`. Captures only the chart, never page chrome or filters toolbar.
- **Static print-oriented design:** `design: report` ("a document: one reading column in config order that prints cleanly" — `CONTEXT.md` Design), plus `show_sql` for traceability.
- **Scheduled CI rebuilds:** [`skill/featherbi/references/ci-snapshots.md`](../../skill/featherbi/references/ci-snapshots.md) already gives protected GitHub Actions / GitLab CI recipes (status: unqualified until provider-verified; local synthetic verification documented). Its governing security rule: **the built HTML embeds every source row — "Treat the built page as the dataset"**, restrict artifact/site to people who may read all embedded rows, read-only storage grants, OIDC/short-lived tokens, never print secrets.

So "add CSV/Excel/PNG export for dashboard tiles" is **done**. Only two gaps remain:

1. **A small, measured CSV safety gap in the existing export (§4.2).**
2. **Optional *unattended/batch* outputs** (a file, email body or chat card produced by a schedule or script *without* a human opening the page and clicking Download). That second item is a new product capability and needs owner approval and a spec if pursued (§4.4).

### 4.2 Measured CSV formula-injection gap and the minimal fix (Pattern 3, slice A)

**Observation (ours, measured 2027-01-01 on `duckdb==2.0.1`):**

```python
import duckdb
con = duckdb.connect()
con.execute('create table t as select \'=1+1\' as a, \'=HYPERLINK("http://x","click")\' as b, \'normal\' as c')
con.execute("COPY t TO '/tmp/f.csv' (FORMAT CSV, HEADER)")
print(open('/tmp/f.csv', 'rb').read())
```

Output bytes:

```text
b'a,b,c\n=1+1,"=HYPERLINK(""http://x"",""click"")",normal\n'
```

DuckDB's CSV `COPY` writes formula-leading strings verbatim (quoting for commas only). FeatherBI's `exportTile` CSV branch adds `, HEADER` with no string-prefix handling ([`renderer.js#L218-L233`](../../src/featherbi/assets/renderer.js#L218-L233)). When a viewer opens that CSV in Excel or LibreOffice Calc, text cells from source data (customer names, ticket subjects, comments) beginning with `=` (and commonly `+`, `-`, `@` per spreadsheet CSV import rules) can be interpreted as formulas — even though ADR 0008 trusts the *config author*, because **source data values come from outside the trust boundary** (CRM exports, support systems, shared CSVs opened by viewers).

- **Why XLSX is less exposed by format, but still verify:** In OOXML `.xlsx`, formulas are `<f>` child elements inside `<c>`, whereas strings are `t="inlineStr"` or shared strings. DuckDB's `excel` extension writes typed cells; we **did not test** its exact `.xlsx` XML output here because the native `excel` extension was not installed in our throwaway probe (`COPY … FORMAT XLSX` raised `Catalog Error: Copy Function with name XLSX does not exist!`). Add a browser test assertion (in `tests/outputs.test.mjs` / `outputs.spec.mjs` where DuckDB-WASM writes the `.xlsx`) that a string cell `=1+1` has no `<f>` element in `xl/worksheets/sheet1.xml` and reads back as text.
- **Smallest fix inside `exportTile`:**
  - Reuse the existing `SELECT * FROM (${statement}) LIMIT 0` column-type query (currently only executed when `format === "xlsx"`, `renderer.js#L224-L227`) for CSV as well. Because selected-row exports pass the same `exportTile` (`renderer.js#L179`), **one change covers normal CSV, table-filtered CSV, selected-row CSV and Query result CSV** — check the Query panel's download path too to confirm it also calls `exportTile`.
  - For `VARCHAR`-family columns only (`VARCHAR`/`CHAR`/`STRING` — **never** numeric/date columns, so real negative numbers or negative dates are untouched), wrap the projection with an expression that prefixes a single quote `' ` (or just `'` — Excel treats a leading apostrophe as text marker and hides it; verify the exact rendering behaviour you want in both raw text editors and Excel: `'=` keeps text in both with one literal apostrophe visible in plain-text viewers, whereas `t="inlineStr"` in XLSX avoids any extra character). A regex guard like `^[ \t\r\n]*[=+@-]` matches leading whitespace before the trigger character, since Excel can strip leading whitespace before formula parsing.
  - Explicitly preserve SQL `NULL` (in DuckDB `'...' || col` on `NULL` evaluates to `NULL`, so `CASE WHEN … THEN … ELSE col END` leaves `NULL` untouched — assert a NULL test row in the test so this does not silently turn into the string `'NULL'`).
  - Keep `COPY` options minimal (or post-process the SQL projection with `REPLACE` — DuckDB supports `SELECT * REPLACE (...)`, which featherBI already uses two lines later at `L228`, so `statement` can stay un-rewritten as a subquery).
  - **Tests:** extend the existing download tests (`tests/outputs.test.mjs` and/or `tests/outputs.spec.mjs`) with fixture values `=1+1`, `+SUM(1,2)`, `-2+3` (in a VARCHAR column!), `@cmd`, `\t=1+1`, a genuine negative number `-42` in an `INTEGER` column, and `NULL`, checking the saved CSV text.

### 4.3 What BI Components does for batch outputs (if we ever build them)

Sources: [`docs/guides/outputs.md`](https://github.com/unytics/bi-components/blob/4c7b777b88bd818e9a17061c5c89c525e686d4a9/docs/guides/outputs.md), [`docs/reference/outputs.md`](https://github.com/unytics/bi-components/blob/4c7b777b88bd818e9a17061c5c89c525e686d4a9/docs/reference/outputs.md), [`src/outputs/kinds.js`](https://github.com/unytics/bi-components/blob/4c7b777b88bd818e9a17061c5c89c525e686d4a9/src/outputs/kinds.js), [`src/xlsx.js`](https://github.com/unytics/bi-components/blob/4c7b777b88bd818e9a17061c5c89c525e686d4a9/src/xlsx.js), [`src/outputs/png.js`](https://github.com/unytics/bi-components/blob/4c7b777b88bd818e9a17061c5c89c525e686d4a9/src/outputs/png.js), [`src/outputs/png_node.js`](https://github.com/unytics/bi-components/blob/4c7b777b88bd818e9a17061c5c89c525e686d4a9/src/outputs/png_node.js), [`python/src/bi_components/outputs/__init__.py`](https://github.com/unytics/bi-components/blob/4c7b777b88bd818e9a17061c5c89c525e686d4a9/python/src/bi_components/outputs/__init__.py) and [`_api.py`](https://github.com/unytics/bi-components/blob/4c7b777b88bd818e9a17061c5c89c525e686d4a9/python/src/bi_components/outputs/_api.py).

#### A. Three strict stages: plan → answers → render; rendering never touches the network

- **Authoring:** `<output-xlsx id="data" include="#countries, #detail" file-name="monthly-sales">`, `<output-email subject="Monthly sales · {period}" include="#kpis, #countries" attach="#data">`, `<output-teams>`, `<output-slack>`, `<output-google-chat>`, `<output-png>`. `include` selects content (`#id`, tag, class); `for="xlsx"` restricts an element (e.g. a detail table) to specific outputs only; filters are **frozen at their defaults** (`today` + `timezone` passed in, no "last month" ambiguity; `{period}`, `{as_of}`, `{title}` placeholders allowed in subject/text — anything else is an `output-placeholder` validation error, and hand-typed figures in subjects trigger an `output-literal-figure` warning).
- **`planOutputs(html, { today, timezone, outputs, answers })`:** returns `{ as_of, today, timezone, state, selection, complete, queries: [{ key, spec, components }], outputs }`. Shared queries are deduplicated by a 16-hex-char key (`SHA-256` of canonical JSON of the query spec). `complete` is `false` while dynamic `<script type="dashboard">` blocks request further queries — host answers and re-plans until `complete` is `true`.
- **Host answers queries:** with its own credentials and per-viewer `rights` (never credentials in the document or page). Answers file records `computed_at` / `as_of` (becomes the "Data at" line in every output) and per-query columns (label, format, variation columns) and rows. **`meta.sql` is dropped** from answers — the SQL behind figures is not forwarded into outgoing email/chat files. A failed or refused query goes into `errors` and its components show `"Not available"`.
- **`renderOutputs(html, answers, options)`:** pure local formatting into `files: [{ name, type, bytes }]`: `email.html` + `email.eml`, `teams.json` (+ `.message.json`), `slack.json`, `google_chat.json`, `<name>.xlsx`, `<name>.png` and `report.json` (verdicts per output — checks, sizes against limits, warnings, errors). **Nothing is sent over the network during render.** Exit code is `1` and **nothing is sent** if any asked output has an error unless `--allow-errors` is passed explicitly.
- **Separation of secrets and scheduling:** BI Components never schedules deliveries itself. Sending is either the host's own code (SMTP, Microsoft Graph, Slack bot token, Teams workflow, Google Chat webhook) or an optional stateless `bi_components.channels` brick with no scheduler. Secrets live only in the host environment — matching featherBI's `SKILL.md` / `ci-snapshots.md` rule ("Credentials never go in the config", "No secret in the config").
- **Error-message redaction at the output boundary (great small detail):** `_api.py` defines `FAILED = "Query failed"` with the comment *"What an output says of a query that failed: never the text of the exception, which may hold a host, a user, a path"*. Internal build logs can keep full messages, but outgoing `.eml`/Slack/email bodies must not embed raw database errors (which frequently contain hostnames, usernames, absolute S3 paths or SQL text).

#### B. `.xlsx` writer that writes values, never formulas (`src/xlsx.js`, 363 lines, zero dependencies)

Used by BI Components so an `.xlsx` works identically in browser and Node without DuckDB's `excel` extension or Excel itself:

- **Text cells are `t="inlineStr"`, and no cell ever gets an `<f>` element** — so `"=1+1"` in data stays literal text **with no visible apostrophe** (`src/xlsx.js` header comment and lines 126/151). Numeric cells write `<v>` numbers with `numFmt` styles, booleans `t="b"`, dates/timestamps as Excel serial values with `yyyy-mm-dd` / `yyyy-mm-dd hh:mm:ss` number formats.
- **XML and Excel quirks handled explicitly:**
  - Strip invalid XML 1.0 characters (control chars, unpaired surrogates) (`INVALID_XML`, line 55).
  - **Escape `_xHHHH_` sequences:** Excel decodes literal `_x0041_` in XML text to `A`; `cellText` replaces `_x` patterns with `_x005F_x…` (line 59: `.replace(/_x([0-9A-Fa-f]{4})_/g, '_x005F_x$1_')`). Most hand-rolled XLSX writers miss this.
  - **Cell/sheet limits:** max cell text 32,767 chars (truncated by code point via `Array.from`), max 1,048,575 data rows (+1 header = Excel's 1,048,576) and 16,384 columns.
  - **Number-format pattern guard (`numberFormat`, line 39):** custom spreadsheet patterns like `#,##0.0,"k"` are accepted only if ≤100 chars, contain a digit placeholder `[0#?]`, have an even number of `"` quotes and contain no control chars. Rationale in comment: an invalid format code makes Excel pop **"repaired records"** on open.
  - Frozen header pane (`<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>`) and computed `<col>` widths.
- **Relevance to featherBI:** Do **not** replace browser XLSX download (DuckDB's `excel` extension already works and is tested there). This is a reference if a future Python batch tool ever needs to emit `.xlsx` from native DuckDB results using only stdlib `zipfile` + XML strings (~100 lines of Python with these exact guards) — no new package needed.

#### C. Chart PNGs without Chromium: ECharts SSR → SVG → resvg WASM

In `src/outputs/png.js` (`chartSvg`, lines 26–42) and `src/outputs/png_node.js`:

1. `echarts.init(null, null, { renderer: 'svg', ssr: true, width: Math.round(width * scale), height: Math.round(height * scale) })` — ECharts' server-side rendering mode needs **no DOM and no browser**.
2. `chart.setOption(option)` → `chart.renderToSVGString()` → `chart.dispose()` in `finally`. Map geometries are registered first (`registerMaps`).
3. `@resvg/resvg-wasm@2.6.2` (optional npm dependency alongside `echarts@6.1.0`, versions in `package.json` `optionalDependencies`) renders the SVG to PNG with `fitTo: { mode: 'width', value: width }` (width constrained to 300–2000 px), white background `#ffffff`, and **bundled subset Inter 4 fonts** (`fontBuffers` for `inter-regular.otf` and `inter-semibold.otf`, `loadSystemFonts: false`, `defaultFontFamily` set). Fonts are subset via `fontTools` `pyftsubset` (Latin, punctuation, currency symbols, arrows; kerning and tabular numbers kept, hinting dropped) and licensed under SIL OFL 1.1 with license file included.
4. PNG `tEXt` metadata chunks are appended after `IHDR`: `Description` (the chart's plain-language summary sentence) and `Creation Time` (`Data at` timestamp) — provenance embedded in the image itself.
5. **Optional dependencies are lazy:** cards and Excel outputs import neither `echarts` nor `@resvg/resvg-wasm`; they load on first PNG use with an actionable install error naming the exact pinned versions.

**Why there is a native executable in the Python package (`bic-render`) — verified detail behind the "no Node to install" docs claim:**
BI Components' Python API docstring says outputs render "with no Node to install", and `png_node.js` explains how: the Python package calls a **renderer binary** (`bic-render`) rather than reimplementing the renderer in Python (`python/src/bi_components/outputs/__init__.py` docstring: *"The renderer: BIC_RENDER_BIN, else the executable of a platform wheel, else the bundle of the pure wheel with node"*). `png_node.js` also accepts preloaded `globalThis.__BIC_RENDER_ASSETS__ = { echarts, resvg, wasm, fonts }` so the platform executable embeds all of them. `_api.py` explicitly states the design goal: *"The renderer: … the executable of a platform wheel, else the bundle of the pure wheel with node"* — Python and Node calls run **the same JS renderer** so a Python render and a Node render cannot differ, and communicate over JSON (`handleRequest`, `PROTOCOL_VERSION`, files base64-encoded).

**Implication for featherBI:** BI Components itself refused to write a second renderer in Python. For featherBI — whose core Builder is pure Python with **no Node requirement** (`AGENTS.md`: "no Node, npm or DuckDB executable" for users) — shipping `echarts` SSR + resvg WASM inside `featherbi` would mean either requiring Node on the user's machine or building/maintaining native platform binaries with embedded JS/WASM. That is heavy machinery for a problem we can solve differently (§4.4).

#### D. Per-channel escaping and hard size limits (protect the sender from bad payloads and silent clipping)

From `src/outputs/kinds.js` and `docs/reference/outputs.md` §Security:

- **Escaping per channel, because markup differs:**
  - **Email:** HTML-escaped, table layout with inline CSS, no `<script>`, no external stylesheets, no classes. Links `https` only, credentials in URLs refused (`--link-host` can restrict link hosts).
  - **Slack:** `&`, `<`, `>` converted to entities so data values like `<!channel>`, `<@U123>` or `<https://x|y>` cannot **mention everyone, ping a user or forge a link**; `*`, `_`, `~`, `` ` `` neutralised.
  - **Teams:** Adaptive-card TextBlock Markdown metacharacters (`*`, `_`, `[`, `]`, `#`, list markers) escaped so data cannot inject links or formatting.
  - **Google Chat:** `<`, `>` and `&` escaped so `<users/…>` mentions cannot be formed.
  - Common theme: **untrusted data values must never become markup, links, mentions or formulas in the outgoing channel.** Note what FeatherBI's HTML pages do by contrast: `ci-snapshots.md` notes pages hold no credentials; HTML escaping in tiles is already handled by featherBI's templates — the *new* risk appears only when writing to Slack/Teams/email markup dialects.

- **Concrete limits (`kinds.js`) — a compact cheat-sheet if batch email/chat is ever implemented:**
  - Default table rows per output (`DEFAULT_ROWS`): email **25**, Teams **10**, Slack **20**, Google Chat **10**.
  - Hard channel row caps (`CHANNEL_ROWS`): email **500**, Teams **50**, Slack **100**, Google Chat **50**.
  - Size limits (`LIMITS`): email HTML warning at **90 KB**, hard limit **100 KB** (Gmail starts clipping messages around 102 KB — the 90 KB warning catches it early); email attachments **10 MB**; Microsoft Graph `graphAttachment` **3 MB**; Teams card **28 KB**, max **6 components**, max **6 table columns**; Slack max **50 blocks**, max **2 charts** per card (native chart limits: 12 series, 20 points, 20-char label, 50-char title), table **100 rows / 20 columns / 10,000 chars**, text block **3,000 chars**, **10 fields**; Google Chat **32,000 bytes**, **100 widgets**, grid **3 columns**, text bars **10 bars**; PNG width **300–2,000 px**.

### 4.4 Options for featherBI's batch/scheduled outputs (owner decision required)

If the owner wants "every Monday send the 4 KPIs and a chart of last week's numbers by mail/chat" — not just a file to double-click — there are three ways, in increasing size:

- **Option 3B-CI (best fit for FeatherBI's current stack, no new runtime dependencies in `featherbi`):**
  Keep scheduling, recipients and secrets **outside** FeatherBI's config and package, in the user's GitHub Actions / GitLab CI job (extending the direction of `ci-snapshots.md`). Inside that job, where **Playwright (`@playwright/test` 1.65.1) is already a devDependency**:
  - Build the dashboard with `featherbi build` as today.
  - Use Playwright to open the built HTML and screenshot the whole `design: report` page or specific tile containers (`locator.screenshot()`) into PNGs. **Advantages over ECharts SSR + resvg:**
    - pixel-identical to what the dashboard actually renders in ECharts canvas — including custom `echarts` option features, free `echarts` tiles, `vega` tiles, maps and DaisyUI styling;
    - **zero new runtime dependencies** (Playwright + Chromium already exist in CI for FeatherBI's own test suite), whereas SSR+resvg cannot render `vega` tiles or arbitrary ECharts canvas-only/custom series identically;
    - works with the existing per-tile Browser state and already-computed SQL in DuckDB-WASM without re-implementing filter expansion outside the page.
  - Or run selected aggregate queries in native Python DuckDB (the Builder already runs them at build time) to produce small summary tables, formatted with channel-specific escaping, row caps (`DEFAULT_ROWS` 25/10/20/10 style limits), and redacted `"Query failed"` strings (never raw DB errors). Attach `.xlsx` if needed (stdlib `zipfile` writer with `src/xlsx.js`'s `inlineStr`/no-`<f>`/`_x005F_` rules).
  - **Two FeatherBI-specific rules this option must respect:**
    1. **Data-equivalence rule from `ci-snapshots.md`:** A built HTML embeds the *entire Snapshot*, not just what is visible on screen. **Never email or post the dashboard HTML itself as a "report summary" to a broader audience than the full Snapshot** — attach/render only aggregated tiles/tables scoped for those recipients.
    2. **Per-recipient audiences need per-audience Snapshots:** Because BI Components applies per-viewer `rights` at query time, its one document can safely serve viewers with different rights. FeatherBI's Snapshot model has no row-level rights per viewer; in CI, the clean way to serve regional or role-scoped groups is **one build per audience with source `read`/`sql` filters for that group** (a CI matrix over audience configs), then each email gets only that audience's aggregates. Never rely on hiding tiles to protect data inside a shared file.

- **Option 3B-local (CLI subcommand like `featherbi report <config> --output email|xlsx|png`):**
  Only if owners/users want this outside CI. Requires a new spec/ADR (CLI surface, filters frozen at defaults vs runtime, output schema, redaction rules, Playwright dependency or pure-table output mode). Recommend pure aggregate/table `.xlsx` + HTML summary `.eml` written by native Python DuckDB (no browser needed for KPIs and tables — very small, stdlib only) and treating PNG screenshots as optional only if a browser is available. **Defer until there is concrete owner demand;** CI scripts using existing `build` already cover most scheduled-report needs without widening the Builder.

- **Option 3C — Explicitly not recommended:**
  - Adding `echarts` SSR Node runner or `@resvg/resvg-wasm` or `bic-render`-style native executables as runtime dependencies of the `featherbi` Python wheel (breaks pure-Python/no-Node install, new runtime deps require owner approval).
  - Sending Slack/Teams/SMTP messages from inside `featherbi` Builder or from `dashboard.yaml` tags, or putting webhooks/SMTP passwords into config.
  - Replacing browser tile CSV/Parquet/XLSX downloads with a custom writer — except adding the small CSV formula guard of §4.2 to the existing `exportTile`.

---

## 5. How the three patterns connect (avoid building overlapping pieces twice)

1. **Reference SQL is shared by Pattern 1 and Pattern 2.**
   Pattern 1B1's `metrics[*].sql` ("known-good reference query returning `value` with documented `format` and business boundary conditions") and Pattern 2's `ref/*.sql` expected tile queries are the **same concept at different scopes**:
   - `metrics` holds project-level named metric definitions for *this* Dashboard config;
   - eval cases hold reference expectations for *a prompt/question against fixture data*.
   Do not invent two separate "known-good SQL" validation subsystems. `validate.py` already has one engine (`described()` + `expand()` + locked read-only DuckDB + `check_format`) used for both Tile SQL and `text` `values` — extend that single seam.

2. **Pattern 2 is the instrument to decide whether Pattern 1B needs to exist.**
   Adding `metrics:` to `dashboard.yaml` is a grammar change (schema, `config.py`, `validate.py`, docs, Skill references, JSON/YAML handling). Instead of assuming it helps, use Pattern 2's harness for a small **ablation**:
   - Run the same 15–30 metric/trap cases with the current Skill (`dashboard.yaml` without `metrics` — using only today's `profile` JSON and Domain playbooks where applicable) vs with per-project metric definitions and traps supplied in context (`metrics` block or an equivalent `context.md` passed to the agent in the harness).
   - Score build validity, correct numbers and `filter_safe` at multiple filter states on unseen/held-out cases (pick the metric-block format and fixed rules before running the held-out set, so we do not tune prompts to the exact errors of one batch).
   - If supplying definitions in context already lifts scores without new `dashboard.yaml` grammar, prefer documenting that practice in the Skill (or supporting an optional reference file read by the Skill) over adding a `metrics` schema. If `metrics` in `dashboard.yaml` specifically prevents regressions on rebuilds because the definitions travel inside the config file, that is the measured argument for Slice 1B.

3. **Reuse existing tests and playbooks before adding new files.**
   - Validator diagnostic changes extend `tests/validate.test.mjs` (`cases` table) and if needed `python-tests/local.test.mjs`.
   - CSV/XLSX export changes extend `tests/outputs.test.mjs` and `tests/outputs.spec.mjs`.
   - Domain-specific figures/traps discovered during eval runs belong back into the corresponding `skill/featherbi/references/domains/<domain>.md` `Figures` / `Traps` sections (if general to the domain) rather than only in an eval log. Domain playbooks are currently read in Brainstorming mode — a separate, small Skill-doc question is whether `Figures`/`Traps` from a matched domain should also be read on specific non-brainstorming requests (owner/Skill doc decision; no code needed).

---

## 6. Decision table for the owner (research evidence, not an approval)

| Option | What changes | Output / user-visible behavior | Cost / size & risk | Code / docs touched | Decision needed from owner |
| --- | --- | --- | --- | --- | --- |
| **1A-a Keep DuckDB hints** | `validate.py` `run()` keeps `Candidate bindings` / caret block | Fewer guess-and-retry turns for column typos; stderr a few lines longer | Very small (~5–10 lines); cap length. No grammar change | `src/featherbi/validate.py`; extend `tests/validate.test.mjs` | Low risk — confirm message-format change does not break `tests/validate.test.mjs` exact-match cases (update expected strings where intentionally sharpened) |
| **1A-b Report all tile errors at once (capped)** | Collect tile-local `ValueError`s in `_check_tiles`, cap (e.g. 25), newline list | Model fixes all broken tiles in one build round instead of N rounds | Small-medium; must not run dependent checks when filter model itself failed | `src/featherbi/validate.py`; `tests/validate.test.mjs` | Owner OK on changing single-tile fail-fast behavior to multi-error reporting (existing tests asserting only first failure still pass if they assert substrings, verify) |
| **1A-c `difflib` hints for preset/dim/controls names** | Suggest 1–3 close names from known presets/dims/params | `"unknown preset \"linee\" — did you mean \"line\"?"` | Very small, stdlib only; keep suggestions as suffix so existing error prefixes stay | `src/featherbi/validate.py`; `tests/validate.test.mjs` | Owner OK on wording additions to existing error strings |
| **1A-d `build --json` diagnostics** | New CLI flag, structured `{code, tile, message}` errors | Machine-readable errors for external agents/scripts | New CLI contract to maintain; versioned codes | `src/featherbi/cli.py`, `validate.py`, `docs/reference/*`, Skill `references/troubleshooting.md` | **Yes — new CLI option, needs spec/owner approval** |
| **1B1 `metrics:` reference-SQL block in `dashboard.yaml`** | New optional top-level YAML key; checked via `described()`; Skill uses it when writing tiles | Named project definitions, synonyms, format, boundary conditions travel in config and are build-checked | Medium: schema, `config.py` passthrough, `validate.py`, docs, Skill; **no browser/`filters.mjs` change** if reference-only | `src/featherbi/schema/dashboard.schema.json`, `validate.py`, `config.py` (if passthrough needed), `docs/reference/config.md`, `skill/featherbi/*` | **Yes — new YAML grammar, needs spec/owner.** Measure value via Pattern 2 ablation first |
| **1B2 `{{metric:name}}` runtime expansion** | New filter/SQL placeholder expanded in Python and browser | Shared aggregates inlined into Tile SQL | Larger: `filters.py` + `filters.mjs` parity, alias/join collisions, browser bundle | `filters.py`, `filters.mjs`, parity tests, renderer, schema | Defer / likely no unless B1 proven insufficient |
| **2-a Golden-case result harness (`--answers`)** | Top-level `evals/` (outside wheel), Python stdlib + existing `duckdb` + `ruamel-yaml` | Deterministic check that golden `dashboard.yaml` configs still build and compute expected numbers under chosen filter states | Medium-small; pure local DuckDB, seconds, zero model cost, zero new deps | `evals/skill/*`; optional small CI job if owner wants it in CI | **Owner OK** to add `evals/` and optionally wire into CI; no runtime dependency change |
| **2-b Model-driven eval runner (`--command`, `--save-answers`, `--baseline`)** | Same `evals/` script shells out to a caller-provided model command | Scores Skill changes on real German/English questions; compares saved answers offline against baseline | Small addition over 2-a once scoring exists; needs strict fixture/egress isolation because model-written `read` Source SQL runs outside `LOCK` | `evals/skill/run.py`, `README` inside `evals/skill/` | **Owner OK**; keep out of PR CI gates and never run on credentialed production sources |
| **3A CSV formula guard (+ XLSX `<f>` assertion)** | `exportTile` CSV branch escapes formula-leading `VARCHAR` values | Downloaded CSVs safe to open in Excel when data contains `=`, `+`, `-`, `@` strings; NULLs and real numbers unchanged | Small (~10–20 lines in `renderer.js`); reuses existing `LIMIT 0` type check | `src/featherbi/assets/renderer.js`; extend `tests/outputs.test.mjs` / `outputs.spec.mjs` | Recommend doing — security hygiene on exported data values; note: changes `src/` so needs normal project lane/review (spec 0012 §1 names CSV export format; check with owner if prefixing is acceptable in exported CSV) |
| **3B Batch/scheduled report outputs via CI + Playwright** | Documented CI pattern or small script in `tools/`/docs using existing `build` + dev Playwright screenshots (and optional native aggregate tables) | Scheduled PNG/report snapshots or summary `.eml` files per audience | Medium: CI runtime (Chromium screenshot); per-audience builds for data scoping | Docs/Skill `ci-snapshots.md` companion or `tools/` script; no `src/featherbi` runtime changes needed | **Yes — new product capability / scope, owner approval.** Secrets stay in CI; per-audience Snapshots only |
| **3C Ship SSR `echarts` + resvg WASM / native renderer binaries in Python package** | New JS/native runtime machinery in `featherbi` | Offline PNG rendering from Python without browser | High; breaks no-Node simplicity or adds platform binaries | Packaging, CI wheels, dependencies | **Not recommended** |

---

## 7. Verification summary and "not found" / open verification items

### Verified by reading source at the pinned commits

- BI Components package version (`1.51.0`), optional deps (`@resvg/resvg-wasm` 2.6.2, `echarts` 6.1.0, quickjs packages), `DUCKDB_URL` pinned to `@duckdb/duckdb-wasm@1.32.0` loaded from jsDelivr, file registration into WASM and SQL views over `read_csv`/`read_json`/`parquet_scan` (`src/connectors/duckdb_engine.js`), `file://` fetch restriction (`docs/reference/components.md#L1236`), sandbox security model (`docs/guides/security.md`), validator result object `{code, line, tag, attribute, message}` (`docs/reference/validate.md`, `src/validate.js#L1174`), `measures.yaml` fields and formula-inlining rule (`docs/reference/measures-file.md`), multi-error load refusal and `dictionary`/`prompt_text()` methods (`python/src/bi_components/measures.py`), eval case/suite formats, `anyOf`, `typedFigures`, `blind-run.md` numbers including `en-34` (`evals/`), `--baseline` semantics on same answers (`docs/reference/cli.md`), output `plan`/`render` separation and redaction (`src/outputs/render.js`, `python/src/bi_components/outputs/_api.py`), `kinds.js` limits, `xlsx.js` `inlineStr`/no-`<f>`/`_x005F_x`/format guards, `png.js` ECharts SSR SVG + `png_node.js` resvg WASM + bundled Inter font subsets, and Python's delegation to `bic-render` binary or Node bundle (`python/src/bi_components/outputs/__init__.py`).
- FeatherBI on `origin/main` (`0ae21cf`): closed schema top-level keys, `validate.py` `LOCK` string, `described()` running `noop` and `sample` states and raising on first failure, `run()` keeping `split("\n")[0]`, `text` `values` validation (`L738–758`), KPI `compare` SQL contract and browser Δ% formula (`renderer.js#L506–509`), `profile` per-column `top`/`distinct`/`nulls`/`samples`/`step` in `sources.py`, browser CSV/Parquet/Excel (`exportTile`) and PNG (`chartPng`) downloads including selected-row path through `exportTile`, Domain playbooks read in Brainstorming mode, test runner structure and `ci-snapshots.md` rules.

### Measured by us (ours, reproducible)

- DuckDB `2.0.1` `BinderException` string for a misspelled column contains `Candidate bindings` and `LINE 1` caret lines that `validate.py` currently strips (script in §2.2).
- DuckDB `2.0.1` `COPY … (FORMAT CSV, HEADER)` writes `=1+1` and `=HYPERLINK(...)` unescaped into CSV (script in §4.2). Native `excel` `COPY` was **not** run because the `excel` extension is not installed in the local environment.

### Not verified / not found (explicit gaps, not filled from assumptions)

- **DuckDB WASM `excel` extension XML output on leading `=` strings:** untested here. Confirm in a browser test whether string cells are written as inline/shared strings (no `<f>`) — expected from OOXML semantics, not assumed.
- **BI Components `eval` model runs were not re-executed.** The 98 % blind-run figures and which model produced them are upstream committed results; we only read `blind-run.md` (and the files list). Token counts there are explicitly chars÷4 estimates.
- **BI Components Python/JS engine parity and sandbox stress tests:** claimed and tested in its own CI (`npm test`, `npm run test:e2e`, Python `pytest`), not run here. Its sandbox security claims should be treated as design evidence, not audited guarantees for FeatherBI — FeatherBI does not rely on a hostile-dashboard sandbox anyway (ADR 0008).
- **Open issues overlap check was shallow:** `gh issue list --state open --search "metric OR measure OR eval OR xlsx OR export OR validator in:title"` returned only #496 ("Refresh energy, recurring files and SaaS examples", labels active/ui/docs). An open FeatherBI issue with a different title could still overlap; search full open issue bodies (`gh issue list --search "metrics" --limit 50` without `in:title`) before turning any slice into an issue. Also remember `AGENTS.md` / owner gate: **do not create GitHub issues or PRs without the owner's go-ahead.**
- **Multi-browser and SSR fidelity checks not run:** No Playwright screenshots or ECharts SSR comparisons were executed; `vega` and free `echarts` SSR parity points are reasoned from how the renderers work (SSR handles ECharts series options only, not Vega-Lite specs and not necessarily custom canvas-only render hooks), to be confirmed if 3B is ever chosen.
- **Workspace state when this note was written:** `main` equalled `origin/main` (`0` ahead, `0` behind). The checkout already had unrelated local changes (`D .foreman/profile`, `M AGENTS.md`, `?? .commandcode/`); none of those were touched. Only this research file was added, uncommitted.
