// featherBI renderer, inlined into every dashboard by `build` after assets/filters.mjs: engine adapter, filters, KPI, chart and text tiles.
// The page chrome is the shell's (references/shell.md): the renderer reaches it only through the view `mount` returns.
const config = JSON.parse(document.getElementById("dashboard").textContent);
// The build's inputs for the shell: the shell module, title, logo, subtitle, period and source label, theme toggle.
const boot = JSON.parse(document.getElementById("featherbi-page").textContent);
// Spec 0018 §5: the page's own words, by key, in the page's language with the author's `labels`; `{slot}` filled from `slots`.
const say = (key, slots = {}) => (boot.labels?.[key] ?? key).replace(/\{(\w+)\}/g, (whole, name) => (Object.hasOwn(slots, name) ? String(slots[name]) : whole));
// Custom tile styles: global, after the app and theme CSS, in tile and declared order (spec 0009, Dependencies).
for (const css of config.tiles.flatMap(t => t.type === "custom" ? t.styles : [])) document.head.append(Object.assign(document.createElement("style"), { textContent: css }));

const el = (tag, className, text) => {
  const node = document.createElement(tag);
  node.className = className;
  if (text != null) node.textContent = text;
  return node;
};

// A text tile's heading level: under its section's title when the sections are stacked.
const LEVEL = config.layout === "stack" ? 3 : 2;

// Engine adapter: the only code that knows which browser DuckDB build runs.
// Haybarn-Wasm and upstream duckdb-wasm share one API; the bundle (module, worker, wasm)
// is assembled by hand from vendor.lock.json because Haybarn has no bundle selector.
async function startEngine({ module, worker, wasm, extensions = {}, later = {} }) {
  const duckdb = await import(module.url); // integrity: the page's import map
  // Each engine reads Parquet through its parquet extension, which its worker would otherwise download without a hash at
  // the first query. The page supplies the pinned copy instead (default: fetched with its hash; offline: inlined): the shim
  // below answers the worker's fetch of that URL, so the engine loads the pinned bytes, whatever the network.
  const base64 = async entry => {
    const bytes = await (await fetch(entry.data ?? entry.url, { integrity: entry.integrity })).arrayBuffer();
    const url = await new Promise(resolve => Object.assign(new FileReader(), { onload: e => resolve(e.target.result) }).readAsDataURL(new Blob([bytes])));
    return url.slice(url.indexOf(",") + 1);
  };
  const [text, ...pinned] = await Promise.all([fetch(worker.url, { integrity: worker.integrity }).then(r => r.text()), ...Object.values(extensions).map(base64)]);
  // The worker fetches the wasm itself, so its hash rides on the Request the worker builds (a no-op if a bundle no longer has that line).
  // (The directive keeps the bundle strict: it must stay the first statement of the worker script.)
  // Upstream reads the extension with a synchronous XMLHttpRequest, Haybarn with fetch: both land on the pinned copy.
  const shim = `"use strict";
const __fbExt = ${JSON.stringify(Object.fromEntries(Object.values(extensions).map((entry, i) => [entry.url, pinned[i]])))}, __fbLate = new Map(), __fbFetch = fetch;
addEventListener("message", ({ data }) => { if (data?.featherbiLateExtension) for (const [url, b64] of data.featherbiLateExtension) __fbLate.set(url, b64); });
const __fbBlob = Object.fromEntries(Object.entries(__fbExt).map(([url, b64]) => [url, URL.createObjectURL(new Blob([Uint8Array.from(atob(b64), c => c.charCodeAt(0))], { type: "application/wasm" }))]));
const __fbOpen = XMLHttpRequest.prototype.open;
const __fbLateBlob = url => __fbBlob[url] ??= __fbLate.has(url) ? URL.createObjectURL(new Blob([Uint8Array.from(atob(__fbLate.get(url)), c => c.charCodeAt(0))], { type: "application/wasm" })) : undefined;
XMLHttpRequest.prototype.open = function (method, url, ...rest) { return __fbOpen.call(this, method, __fbLateBlob(url) ?? url, ...rest); };
self.fetch = (url, init) => { const b64 = __fbExt[url] ?? __fbLate.get(url); return b64 ? Promise.resolve(new Response(Uint8Array.from(atob(b64), c => c.charCodeAt(0)), { status: 200, headers: { "content-type": "application/wasm" } })) : __fbFetch(url, init); };;
`;
  const source = shim + text.replaceAll("new Request(this.mainModuleURL)", `new Request(this.mainModuleURL,{integrity:${JSON.stringify(wasm.integrity)}})`);
  const workerUrl = URL.createObjectURL(new Blob([source], { type: "text/javascript" }));
  const theWorker = new Worker(workerUrl);
  const db = new duckdb.AsyncDuckDB(new duckdb.VoidLogger(), theWorker);
  // The wasm by URL: the CDN in a default build, a data: URL in an offline one (the build verified those bytes, so no hash is left to check).
  await db.instantiate(wasm.url);
  URL.revokeObjectURL(workerUrl);
  // No db.open(): on Haybarn it mounts OPFS, which a file:// page is not allowed to use.
  const conn = await db.connect();
  // Haybarn loads its extensions up front (prefetchExtensions); upstream fetches each one at its first use, through the shim.
  const names = Object.keys(extensions);
  if (names.length && typeof db.prefetchExtensions === "function" && (await db.prefetchExtensions(names)).length !== names.length) throw new Error("the Parquet extension could not be loaded");
  // Without open()'s cast options BIGINT arrives as BigInt and DECIMAL as an unscaled integer.
  // `exact` (SQL tables) keeps an integer a double cannot hold as a BigInt, so an identifier is shown digit for digit.
  // A DECIMAL whose unscaled integer a double cannot hold makes the library's own conversion throw: the nearest double then,
  // for sorting and bars; the exact digits are `rows.exact`.
  const scaled = (value, scale) => {
    try {
      return value.valueOf(scale);
    } catch {
      return Number(String(value)) / 10 ** scale;
    }
  };
  const plain = (value, type, exact) => (typeof value === "bigint" ? (exact && !Number.isSafeInteger(Number(value)) ? value : Number(value)) : value != null && type.scale != null ? scaled(value, type.scale) : value);
  return {
    // snapshots: { <table>: Uint8Array of Parquet }
    async open(snapshots) {
      for (const [table, bytes] of Object.entries(snapshots)) {
        await db.registerFileBuffer(`${table}.parquet`, bytes);
        // pi-lens-ignore: no-sql-in-code-js
        await conn.query(`CREATE TABLE "${table}" AS FROM '${table}.parquet'`);
      }
    },
    async query(sql, params = [], exact = false) {
      const result = await this.arrow(sql, params);
      // A value from its column: a row object read by name answers `__proto__` with its prototype (#441).
      const vectors = result.schema.fields.map(f => result.getChild(f.name));
      const rows = Array.from({ length: result.numRows }, (_, r) => Object.fromEntries(result.schema.fields.map((f, i) => [f.name, plain(vectors[i].get(r), f.type, exact)])));
      rows.columns = result.schema.fields.map(f => f.name); // in SQL order, also when there are no rows
      rows.dates = result.schema.fields.filter(f => String(f.type).startsWith("Date")).map(f => f.name); // DATE columns
      // The TIMESTAMP columns, each with a function that returns its values as exact text, row by row.
      rows.stamps = Object.fromEntries(result.schema.fields.filter(f => String(f.type).startsWith("Timestamp")).map(f => [f.name, () => stampTexts(result.getChild(f.name), f.type)]));
      // The numeric columns, each with its DECIMAL scale (null for the other number types), for table cells.
      // `Int` with its width: an INTERVAL is no number.
      rows.numbers = Object.fromEntries(result.schema.fields.filter(f => /^(Int\d|Uint|Float|Decimal)/.test(String(f.type))).map(f => [f.name, f.type.scale ?? null]));
      // Every column's DuckDB type, for a download that writes what Excel would change as text.
      rows.types = Object.fromEntries(result.schema.fields.map(f => [f.name, String(f.type)]));
      // One value as the engine holds it (spec 0021 §5): a DECIMAL, a TIMESTAMP and an integer beyond a double as exact text,
      // a list or struct as plain data. For what is shown, copied or inspected, where a rounded number would be a wrong value.
      // A column by its name or, a number, by its position: a result may hold any name, and one twice.
      const child = name => (typeof name === "number" ? result.getChildAt(name) : result.getChild(name));
      rows.exact = (index, name) => customValue(child(name), index);
      // The same value as the one text a table shows, copies and inspects; null for NULL.
      rows.text = (index, name) => customText(child(name), index);
      return rows;
    },
    // A file the engine wrote, as bytes, then dropped from its memory.
    async file(name) {
      const bytes = await db.copyFileToBuffer(name);
      await db.dropFile(name);
      return bytes;
    },
    async custom(sql, params, columns) {
      return customResult(await this.arrow(sql, params), columns);
    },
    // A pinned extension the page does not load at the start (Excel, spec 0012 §1): fetched with its hash, published to the
    // worker under the URL the engine asks for, then loaded.
    async extension(name) {
      const entry = later[name];
      if (!entry) throw new Error(`this engine has no ${name} extension`);
      const bytes = new Uint8Array(await (await fetch(entry.data ?? entry.url, { integrity: entry.integrity })).arrayBuffer());
      let binary = "";
      for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
      const b64 = btoa(binary);
      theWorker.postMessage({ featherbiLateExtension: [[entry.url, b64]] });
      await conn.query(`LOAD ${name}`);
    },
    // A file the viewer chose, read in place by the engine under `name`: nothing is copied or uploaded (spec 0015 §3).
    async register(name, file) {
      await db.registerFileHandle(name, file, duckdb.DuckDBDataProtocol?.BROWSER_FILEREADER ?? 2, true);
    },
    async unregister(name) {
      await db.dropFile(name).catch(() => {});
    },
    // The raw Arrow result: the column types (dates, decimals) stay.
    async arrow(sql, params = []) {
      const statement = await conn.prepare(sql);
      try {
        return await statement.query(...params);
      } finally {
        await statement.close();
      }
    },
  };
}

// The values of a TIMESTAMP column as text in the form of the engine's VARCHAR cast, which is the form of the filter options:
// `2025-01-05 14:30:00`, with the fraction of the second the value has, to the column's own precision (a TIMESTAMP_NS keeps
// nine digits), and `+00` for a TIMESTAMP WITH TIME ZONE (always UTC). Read from the column's raw integers, because the
// number a row carries is in milliseconds and cannot hold more than microseconds. A NULL row gets a text nobody reads.
function stampTexts(vector, type) {
  return vector.data.flatMap(chunk =>
    Array.from({ length: chunk.length }, (_, i) => {
      const [date, tail] = splitStamp(chunk.values[i], type.unit); // as the library's own getter indexes a chunk
      return `${date.toISOString().slice(0, 19).replace("T", " ")}${tail}${type.timezone == null ? "" : "+00"}`;
    }),
  );
}
// A raw TIMESTAMP integer in Arrow's TimeUnit (0 seconds, 1 milli-, 2 micro-, 3 nanoseconds) as its whole second, a Date,
// and its fraction as `.5` text without trailing zeros ("" for none), also before 1970.
function splitStamp(raw, unit) {
  const digits = unit * 3;
  const scale = 10n ** BigInt(digits);
  const part = ((BigInt(raw) % scale) + scale) % scale;
  const fraction = digits ? String(part).padStart(digits, "0").replace(/0+$/, "") : "";
  return [new Date(Number((BigInt(raw) - part) / scale) * 1000), fraction && `.${fraction}`];
}
// The Download button in a tile's toolbar (spec 0012 §1): row formats for every tile, and a chart's own local PNG.
// Beside a Zoom button (`tight`) the toolbar asks for the same width as without it, so the tile's title wraps where it did and the tile
// keeps its height: the button's 1.75rem (itself and a gap) are the gap it gives up (`-ms-1`) and 1.5rem of the menu's blank padding. The
// menu is as wide as its label then (`w-auto`), its arrow moved with the padding.
const TIGHT_SELECT = "w-auto ps-0 pe-4 bg-[position:calc(100%-8px)_calc(1px+50%),calc(100%-4.1px)_calc(1px+50%)]";
function downloadButton(handle, tile, tight = false, png) {
  if (!handle.toolbar) return;
  const name = `${page.title} - ${tile.title}`.replace(/[^\w\u00c0-\uffff -]/g, "-");
  const run = async value => {
    if (value === "png") {
      const url = await png();
      if (!url.startsWith("data:image/png;base64,")) throw new Error("The browser returned no PNG");
      return save(`${name}.png`, Uint8Array.from(atob(url.slice(url.indexOf(",") + 1)), c => c.charCodeAt(0)));
    }
    // `selected:<format>` is the same file of the table's selected rows only (spec 0021 §5).
    return exportTile(engine, value.startsWith("selected:") ? { ...tile, statement: tile.selectedStatement } : tile, name)(value.replace("selected:", "")); // the engine exists once the page has started
  };
  const select = el("select", `select select-ghost select-xs max-w-[7rem] shrink-0 ${tight ? TIGHT_SELECT : ""}`);
  select.setAttribute("aria-label", say("downloadTile", { title: tile.title }));
  select.append(new Option(say("download"), ""), new Option("CSV", "csv"), new Option("Parquet", "parquet"), new Option("Excel", "xlsx"));
  const pngOption = png ? new Option("PNG", "png") : null;
  if (pngOption) {
    pngOption.disabled = true; // until the first populated render
    select.append(pngOption);
  }
  select.onchange = async () => {
    if (!select.value) return;
    select.disabled = true;
    try { await run(select.value); } catch (e) { fail(say(select.value === "png" ? "downloadPngFailed" : "downloadFailed", { title: tile.title, error: engineLine(e) }), e); }
    select.disabled = false;
    select.value = "";
  };
  handle.toolbar.append(select);
  // A table with selected rows also offers them alone: the same formats in a named group, while there is a selection.
  const group = el("optgroup", "");
  group.label = say("downloadSelected");
  group.append(new Option("CSV", "selected:csv"), new Option("Parquet", "selected:parquet"), new Option("Excel", "selected:xlsx"));
  const selected = offered => (offered ? select.append(group) : group.remove());
  selected.png = available => { if (pngOption) pngOption.disabled = !available; };
  return selected;
}

// A tile's data as a file the reader saves (spec 0012 §1). The engine writes it and the page reads it back as one blob.
// CSV with a header; Parquet as a file; Excel through the engine's excel extension, with the columns Excel would round or
// turn into a serial number (an integer beyond ±(2^53 − 1), a date or timestamp) written as text.
function exportTile(engine, tile, name) {
  return async format => {
    // The tile's SQL with the page's filters expanded and bound, as the tile itself runs it.
    // A table tile hands over its own statement: its rows under its local filters, in its sort (spec 0021 §5).
    const x = tile.statement?.() ?? filtered(tile.sql, excluded(tile));
    let statement = x.sql.replace(/;\s*$/, "");
    const params = x.params;
    const types = {};
    const file = `featherbi-export.${format}`;
    let options = "";
    if (format === "csv") options = ", HEADER";
    if (format === "parquet") options = "";
    if (format === "xlsx") {
      options = ", HEADER true";
      if (!Object.keys(types).length) {
        // The column types are read once, with no rows, so a date or a big integer is written as text and not as Excel's number.
        // pi-lens-ignore: no-sql-in-code-js
        const empty = await engine.query(`SELECT * FROM (${statement}) LIMIT 0`, params);
        Object.assign(types, empty.types);
      }
      const casts = Object.entries(types).filter(([, type]) => /^(BigInt|HugeInt|UBigInt|UHugeInt|Date|Timestamp)/.test(type));
      if (casts.length) statement = `SELECT * REPLACE (${casts.map(([c]) => `"${c}"::VARCHAR AS "${c}"`).join(", ")}) FROM (${statement})`;
      await engine.extension("excel");
    }
    await engine.query(`COPY (${statement}) TO '${file}' (FORMAT ${format.toUpperCase()}${options})`, params);
    let bytes = await engine.file(file);
    // The wasm excel extension writes one stray byte (its value varies) before the zip (its offsets count from the next one); Excel needs it gone.
    if (format === "xlsx" && !(bytes[0] === 0x50 && bytes[1] === 0x4b)) bytes = bytes.subarray(1);
    save(`${name}.${format}`, bytes);
  };
}

function save(name, bytes) {
  const a = el("a", "");
  a.href = URL.createObjectURL(new Blob([bytes]));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// Spec 0022 §4: only the chart, at its current window and legend/selection state. Native zoom controls, tooltips and
// axis-pointer guides stay out; the page's toolbar and HTML guide are never part of the canvas in the first place.
function chartPng(chart) {
  if (!chart) throw new Error("Chart is not ready");
  const excluded = [];
  try {
    for (const type of ["toolbox", "dataZoom", "tooltip"]) chart.getModel().eachComponent(type, component => {
      const view = chart.getViewOfComponentModel(component);
      // Rich-text tooltip content is added to ZRender directly, outside the tooltip component's group.
      for (const element of [view?.group, view?._tooltipContent?.el]) if (element) {
        excluded.push([element, element.ignore]);
        element.ignore = true;
      }
    });
    chart.dispatchAction({ type: "hideTip" });
    chart.dispatchAction({ type: "updateAxisPointer", currTrigger: "leave" });
    return chart.getDataURL({ type: "png", pixelRatio: 2 });
  } finally {
    // A canvas exception must not hide authored components from the live chart.
    for (const [element, ignore] of excluded) element.ignore = ignore;
    chart.getZr().refresh();
  }
}

// A custom result reads Arrow's raw integer slots: the row getters round timestamps and decimals.
function rawChunk(vector, index) {
  for (const chunk of vector.data) {
    if (index < chunk.length) return { chunk, at: chunk.offset + index, row: index };
    index -= chunk.length;
  }
  throw new RangeError("Arrow row is outside its chunks");
}

function decimalText(vector, index, type) {
  const { chunk, at } = rawChunk(vector, index);
  const stride = type.bitWidth / 32;
  const start = at * stride;
  let integer = 0n;
  for (let i = stride - 1; i >= 0; i--) integer = (integer << 32n) | BigInt(chunk.values[start + i]);
  if (chunk.values[start + stride - 1] & 0x80000000) integer -= 1n << BigInt(type.bitWidth);
  const negative = integer < 0n;
  const digits = String(negative ? -integer : integer).padStart(type.scale + 1, "0");
  return `${negative ? "-" : ""}${type.scale ? `${digits.slice(0, -type.scale)}.${digits.slice(-type.scale)}` : digits}`;
}

const viewerClock = new Intl.DateTimeFormat("en-GB", { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23", timeZoneName: "longOffset" });
function timestampText(vector, index, type) {
  const { chunk, at } = rawChunk(vector, index);
  const [date, tail] = splitStamp(chunk.values[at], type.unit);
  if (type.timezone == null) return `${date.toISOString().slice(0, 19).replace("T", " ")}${tail}`;
  const parts = viewerClock.formatToParts(date);
  const part = name => parts.find(p => p.type === name)?.value;
  const zone = part("timeZoneName");
  const offset = zone === "GMT" ? "+00" : zone.slice(3).replace(/:00$/, "");
  return `${part("year")}-${part("month")}-${part("day")} ${part("hour")}:${part("minute")}:${part("second")}${tail}${offset}`;
}

function dateText(vector, index, type) {
  const { chunk, at } = rawChunk(vector, index);
  const raw = Number(chunk.values[at]);
  if (String(type).startsWith("Date32")) {
    if (raw === 2147483647) return "infinity";
    if (raw === -2147483647) return "-infinity";
    return new Date(raw * 86400000).toISOString().slice(0, 10);
  }
  return new Date(raw).toISOString().slice(0, 10);
}

function timeText(vector, index, type) {
  const { chunk, at } = rawChunk(vector, index);
  const raw = BigInt(chunk.values[at]);
  const digits = type.unit * 3;
  const scale = 10n ** BigInt(digits);
  const whole = raw / scale;
  const fraction = raw % scale;
  const tail = digits && fraction ? `.${String(fraction).padStart(digits, "0").replace(/0+$/, "")}` : "";
  return `${String(whole / 3600n).padStart(2, "0")}:${String((whole / 60n) % 60n).padStart(2, "0")}:${String(whole % 60n).padStart(2, "0")}${tail}`;
}

// An INTERVAL as the engine's VARCHAR cast writes it: `1 year 2 months 3 days 04:05:06.789`, `00:00:00` for none. Arrow
// holds its months, days and nanoseconds in 16 bytes; the library's own getter reads the first two fields only.
function intervalText(vector, index) {
  const { chunk, at } = rawChunk(vector, index);
  const [months, days] = [chunk.values[at * 4], chunk.values[at * 4 + 1]];
  const nanos = (BigInt(chunk.values[at * 4 + 3]) << 32n) | BigInt(chunk.values[at * 4 + 2] >>> 0);
  const count = (n, unit) => (n ? [`${n} ${unit}${Math.abs(n) === 1 ? "" : "s"}`] : []);
  const parts = [...count(Math.trunc(months / 12), "year"), ...count(months % 12, "month"), ...count(days, "day")];
  if (nanos || !parts.length) {
    const micros = (nanos < 0n ? -nanos : nanos) / 1000n;
    const [whole, fraction] = [micros / 1000000n, micros % 1000000n];
    const two = n => String(n).padStart(2, "0");
    parts.push(`${nanos < 0n ? "-" : ""}${two(whole / 3600n)}:${two((whole / 60n) % 60n)}:${two(whole % 60n)}${fraction ? `.${String(fraction).padStart(6, "0").replace(/0+$/, "")}` : ""}`);
  }
  return parts.join(" ");
}

function binaryText(bytes) {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 32768) binary += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return btoa(binary);
}

// `numeral` marks a number that is exact only as its digits (a DECIMAL, an integer beyond a double), for `customText`.
function customValue(vector, index, numeral = text => text) {
  const type = vector.type;
  const kind = String(type);
  const value = vector.get(index); // validity, including a nested NULL, is the vector's own logical row
  if (value == null) return null;
  if (/^Decimal/.test(kind)) return numeral(decimalText(vector, index, type));
  if (/^Timestamp/.test(kind)) return timestampText(vector, index, type);
  if (/^Date(32|64)/.test(kind)) return dateText(vector, index, type);
  if (/^Time/.test(kind)) return timeText(vector, index, type);
  if (/^Interval/.test(kind)) return intervalText(vector, index);
  if (/^Int64/.test(kind)) return Number.isSafeInteger(Number(value)) ? Number(value) : numeral(String(value));
  if (/^Uint64/.test(kind)) return numeral(String(value));
  if (/^(Binary|LargeBinary|FixedSizeBinary)/.test(kind)) return binaryText(value);
  if (/^(List|FixedSizeList)/.test(kind)) {
    const { chunk, at, row } = rawChunk(vector, index);
    const child = new vector.constructor([chunk.children[0]]);
    if (kind.startsWith("FixedSizeList")) return Array.from({ length: type.listSize }, (_, i) => customValue(child, row * type.listSize + i, numeral));
    const offsets = chunk.valueOffsets;
    return Array.from({ length: offsets[at + 1] - offsets[at] }, (_, i) => customValue(child, offsets[at] + i, numeral));
  }
  if (/^Struct/.test(kind)) {
    const { chunk, row } = rawChunk(vector, index);
    return Object.fromEntries(type.children.map((field, i) => [field.name, customValue(new vector.constructor([chunk.children[i]]), row, numeral)]));
  }
  if (/^Map/.test(kind)) {
    const { chunk, at } = rawChunk(vector, index);
    const entries = new vector.constructor([chunk.children[0]]);
    const offsets = chunk.valueOffsets;
    return Array.from({ length: offsets[at + 1] - offsets[at] }, (_, i) => {
      const row = offsets[at] + i;
      return [customValue(entries.getChildAt(0), row, numeral), customValue(entries.getChildAt(1), row, numeral)];
    });
  }
  return value;
}

// A cell's one text (spec 0021 §5): what a table shows, copies and inspects. A list, struct or map is JSON whose numbers
// keep every digit (`[1.50]`, not `["1.50"]` and not a double's `[1.5]`); null for NULL.
const BARE = Symbol("exact numeral");
const exactJson = value =>
  value == null ? "null"
  : value[BARE] !== undefined ? value[BARE]
  : Array.isArray(value) ? `[${value.map(exactJson).join(",")}]`
  : typeof value === "object" ? `{${Object.entries(value).map(([key, item]) => `${JSON.stringify(key)}:${exactJson(item)}`).join(",")}}`
  : typeof value === "bigint" ? String(value)
  : JSON.stringify(value) ?? "null";
function customText(vector, index) {
  const value = customValue(vector, index);
  if (value == null) return null;
  return typeof value === "object" ? exactJson(customValue(vector, index, text => ({ [BARE]: text }))) : String(value);
}

function customResult(result, columns) {
  const vectors = result.schema.fields.map((_, i) => result.getChildAt(i));
  const rows = Array.from({ length: result.numRows }, (_, row) => Object.fromEntries(vectors.map((vector, i) => [result.schema.fields[i].name, customValue(vector, row)])));
  return { columns, rows };
}

// Number and date formats (spec 0005 §2): `Intl` in the config's `locale`; without one en-US, as before `locale` existed.
const number = options => new Intl.NumberFormat(config.locale ?? "en-US", options);
const fixed = digits => ({ minimumFractionDigits: digits, maximumFractionDigits: digits });
const PLAIN = number({ maximumFractionDigits: 2 });
const AXIS = number({ maximumFractionDigits: 20 }); // a tick as the chart library computed it
const PERCENT = number({ style: "percent", maximumFractionDigits: 2 });
const CHANGE = number({ style: "percent", maximumFractionDigits: 1, signDisplay: "exceptZero" });
const DAY = new Intl.DateTimeFormat(config.locale ?? "en-US", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "UTC" });
// A tile's `format`: `number`, `currency`, `percent`, or { style, decimals, currency, unit }; `unit` follows a non-breaking space.
function formatter(format) {
  const { style = "number", decimals, currency = "USD", unit } = typeof format === "string" ? { style: format } : (format ?? {});
  const digits = decimals != null ? fixed(decimals) : style === "number" ? { maximumFractionDigits: 2 } : {};
  const base = number({ ...(style === "currency" ? { style, currency } : style === "percent" ? { style } : {}), ...digits });
  return unit == null ? base : { format: value => `${base.format(value)}\u00a0${unit}` };
}
// A table cell: a DATE in the locale's numeric short form (ISO without `locale`), a number in the locale with exactly the
// scale of a DECIMAL(p,s) column and at most 2 fraction digits otherwise. `rows` is a result of the column's query.
const SCALED = {};
// Used by tables.mjs, which is inlined into this script.
// pi-lens-ignore: no-unused-vars
function cellText(rows, field, value, isDate = rows.dates.includes(field)) {
  if (value == null) return "";
  if (isDate) return config.locale ? DAY.format(new Date(value)) : new Date(value).toISOString().slice(0, 10);
  if (!Object.hasOwn(rows.numbers, field)) return value; // own keys only: a text column may be named `constructor`
  const scale = rows.numbers[field];
  return (scale == null ? PLAIN : (SCALED[scale] ??= number(fixed(scale)))).format(value);
}

// A clicked value in the form of its embedded filter option. An integer beyond a double is embedded as its exact digits
// (the build's filter options), while a tile's rows carry it as a number, or as a BigInt in a SQL table.
// shortcut: two such ids that round to the same number pick the option with the number's exact digits, else the first;
// upgrade when chart and pivot rows keep BigInt.
// A TIMESTAMP WITH TIME ZONE text as the option of the same instant (table-sql.mjs's tableInstant), whatever offset that one is
// written with; else undefined. A chart's categories are in UTC, the options in the offset of the machine that built the page.
const sameInstant = (dim, value) => {
  const options = filters.options[dim] ?? [];
  const instant = tableInstant(value);
  return instant != null && !options.includes(value) ? options.find(o => typeof o === "string" && tableInstant(o) === instant) : undefined;
};
const asOption = (dim, value, exactIdentity = false) => {
  if (exactIdentity) return (typeof value === "string" && filters.zoned?.includes(dim) && sameInstant(dim, value)) || value;
  if (typeof value === "string") return sameInstant(dim, value) || value;
  if (typeof value !== "bigint" && !(typeof value === "number" && Number.isInteger(value) && !Number.isSafeInteger(value))) return value;
  const options = (filters.options[dim] ?? []).filter(o => typeof o === "string");
  const exact = String(BigInt(value)); // the integer the number holds, not its rounded print
  return options.find(o => o === exact) ?? (typeof value === "number" ? options.find(o => Number(o) === value) : undefined) ?? value;
};

// SQL with the current state's filters expanded and bound, leaving out `exclude`.
// Parameters (spec 0018 §1) bind their values; until the page has controls for them (plan 0018 T1b), each is at its default.
const filtered = (sql, exclude) => expand(sql, state, filters.dims, filters.date, filters.tableColumns, exclude, filters.ranges, { params: filters.params ?? {}, values: state.params ?? {} });
// One tile query: the tile's SQL with the active filters expanded and bound.
// Spec 0018 §4: the statements each tile last ran, for its SQL entry, as {label: readable SQL}; only for a tile that shows SQL.
const shownSql = new WeakMap();
const showsSql = tile => (typeof tile.show_sql === "boolean" ? tile.show_sql : boot.showSql === true) && tile.type !== "control";
function noteSql(tile, label, x) {
  if (label == null || !showsSql(tile)) return;
  (shownSql.get(tile) ?? shownSql.set(tile, {}).get(tile))[label] = readable(x.sql, x.params);
}
function run(engine, tile, sql, label = "") {
  const x = filtered(sql, excluded(tile));
  noteSql(tile, label, x);
  // A brushing chart keeps an integer beyond a double exact, so a brushed counter is the one the SQL returned (spec 0008 r3).
  return engine.query(x.sql, x.params, spanAxes(tile).length > 0 || Boolean(tile.lasso));
}

// A lasso tile's key per row, under a symbol no result column can be named: the dimension's own option for the column's original value (an exact BIGINT, the civil
// date of a DATE), not the plotted number or epoch. An integer beyond a double stays exact in the query, so the other columns
// become numbers here, as ECharts plots them.
const KEY = Symbol("lasso key");
function withKeys(tile, rows) {
  const column = tile.lasso;
  if (!column) return rows;
  const stamps = Object.hasOwn(rows.stamps, column) ? rows.stamps[column]() : null;
  rows.forEach((row, i) => {
    let value = row[column];
    if (value != null && rows.dates.includes(column)) value = Number.isNaN(new Date(value).getTime()) ? (value > 0 ? "infinity" : "-infinity") : new Date(value).toISOString().slice(0, 10);
    else if (value != null && stamps) value = stamps[i];
    row[KEY] = value == null ? undefined : optionOf(column, asOption(column, value));
    for (const name in row) if (typeof row[name] === "bigint") row[name] = Number(row[name]);
  });
  return rows;
}

const NO_DATA = say("noData");
const TOO_NARROW = say("chartTooNarrow");

// Fills a KPI tile; the shell paints its card from the patch.
function mountKpi(tile, handle) {
  const format = formatter(tile.format);
  return async (engine, current) => {
    let text = "–";
    let change = "";
    let points = "";
    try {
      // no engine: its own alert is already shown
      const [[row], [base], spark] = await Promise.all([[tile.sql, ""], [tile.compare, "compare"], [tile.spark, "spark"]].map(([sql, label]) => (engine && sql ? run(engine, tile, sql, label) : [])));
      if (row?.value != null) text = format.format(row.value);
      // Δ %: the change of `value` against `compare`; no figure when either is missing or the base is 0.
      if (row?.value != null && base?.value) change = CHANGE.format((row.value - base.value) / Math.abs(base.value));
      if (!current()) return; // an older state's result is never painted
      const ys = spark.map(r => r.y ?? 0);
      const low = Math.min(...ys);
      const span = Math.max(...ys) - low || 1;
      points = ys.map((y, i) => `${ys.length > 1 ? (i / (ys.length - 1)) * 100 : 50},${22 - ((y - low) / span) * 20}`).join(" ");
    } finally {
      if (current()) handle.update({ kpi: { value: text, delta: change, points }, busy: false });
    }
  };
}

// Chart colours come from the active DaisyUI theme. ECharts cannot blend oklch(), so a canvas resolves every colour to RGB.
const pixel = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
const resolve = (color, fallback = "#888") => {
  pixel.fillStyle = fallback; // kept when the browser cannot parse `color`
  pixel.fillStyle = color;
  pixel.fillRect(0, 0, 1, 1);
  return `rgb(${pixel.getImageData(0, 0, 1, 1).data.slice(0, 3).join(",")})`;
};
// A theme's `charts.option` (spec 0003 r6) over the derived theme: mappings merge key by key, any other value replaces.
const mergeTheme = (base, over) => {
  const out = { ...base };
  for (const [key, value] of Object.entries(over)) {
    const plain = v => v !== null && typeof v === "object" && !Array.isArray(v);
    out[key] = plain(value) && plain(base[key]) ? mergeTheme(base[key], value) : value;
  }
  return out;
};
function chartTheme() {
  const derived = derivedChartTheme();
  const over = config.chartOption?.[getComputedStyle(document.documentElement).colorScheme === "dark" ? "dark" : "light"];
  return over ? mergeTheme(derived, over) : derived;
}
function derivedChartTheme() {
  const css = getComputedStyle(document.documentElement);
  const token = name => css.getPropertyValue(`--color-${name}`);
  const blend = (a, percent, b) => resolve(`color-mix(in oklab, ${token(a)} ${percent}%, ${token(b)})`, token(a));
  // Series colours: the theme's hues at one lightness per scheme, so every series stands out from the surface (>= 4.5:1).
  const tone = name => resolve(`oklch(from ${token(name)} ${css.colorScheme === "dark" ? 0.75 : 0.52} max(c, 0.13) h)`, token(name));
  const [surface, text, muted, line] = [resolve(token("base-100")), resolve(token("base-content")), blend("base-content", 75, "base-100"), blend("base-content", 18, "base-100")];
  const axis = { axisLine: { lineStyle: { color: line } }, axisTick: { lineStyle: { color: line } }, axisLabel: { color: muted }, splitLine: { lineStyle: { color: line } }, nameTextStyle: { color: muted } };
  const gap = { borderColor: surface, borderWidth: 2 };
  const onFill = { color: surface }; // labels that sit on a series colour
  return {
    // A theme's `palette` ({light, dark}, a list or null each) replaces the derived series colours in that scheme.
    color: config.palette?.[css.colorScheme === "dark" ? "dark" : "light"] ?? ["primary", "accent", "success", "warning", "secondary", "error", "info"].map(tone),
    backgroundColor: "transparent",
    textStyle: { color: text, fontFamily: getComputedStyle(document.body).fontFamily },
    grid: { left: 8, right: 16, top: 36, bottom: 8, containLabel: true },
    categoryAxis: axis,
    valueAxis: axis,
    timeAxis: axis,
    // A theme's `charts.legend` (spec 0003 r5): its side and marker, under every tile's own `option.legend`.
    legend: { textStyle: { color: text }, top: 0, ...(config.legend?.position && { left: config.legend.position }), ...(config.legend?.icon && { icon: config.legend.icon }) },
    // Spec 0022 §3: the slider's outline of the whole series in the theme's own tones, so it shows in every design, light and dark. The
    // window's fill lies over that outline, so it is see-through. An author's `dataZoom` outweighs a theme.
    dataZoom: { backgroundColor: surface, fillerColor: tone("primary").replace(")", ",0.15)").replace("rgb", "rgba"), borderColor: line, textStyle: { color: muted }, handleStyle: { color: tone("primary") }, moveHandleStyle: { color: tone("primary") }, dataBackground: { lineStyle: { color: muted, opacity: 1 }, areaStyle: { color: muted } }, selectedDataBackground: { lineStyle: { color: tone("primary"), opacity: 1 }, areaStyle: { color: tone("primary") } } },
    tooltip: { backgroundColor: surface, borderColor: line, textStyle: { color: text } },
    visualMap: { inRange: { color: [blend("primary", 15, "base-100"), tone("primary")] }, textStyle: { color: muted } },
    calendar: { itemStyle: { color: "transparent", borderColor: line }, splitLine: { lineStyle: { color: muted } }, dayLabel: { color: muted }, monthLabel: { color: muted }, yearLabel: { color: muted } },
    candlestick: { itemStyle: { color: tone("success"), borderColor: tone("success"), color0: tone("error"), borderColor0: tone("error") } },
    custom: { itemStyle: gap },
    boxplot: { itemStyle: { color: blend("primary", 20, "base-100"), borderColor: tone("primary") } },
    gauge: { axisLine: { lineStyle: { color: [[1, line]] } }, axisLabel: { color: muted }, detail: { color: text }, title: { color: muted } },
    heatmap: { itemStyle: gap },
    sankey: { label: { color: text }, lineStyle: { color: "gradient", opacity: 0.35 } },
    pie: { itemStyle: gap, label: { color: text } },
    funnel: { itemStyle: gap, label: onFill },
    treemap: { itemStyle: { borderColor: surface, gapWidth: 2 }, label: onFill },
    sunburst: { itemStyle: gap, label: onFill },
    // Look-only series styles of the line, area and scatter presets (spec 0003 r6), here so that a theme can change them.
    line: { symbolSize: 7 },
    scatter: { symbolSize: 10 },
  };
}

// The Vega-Lite tile's theme (spec 0012 §4): the page's tokens, background transparent, as the spec's `config`.
function vegaTheme(spec) {
  const css = getComputedStyle(document.documentElement);
  const token = name => css.getPropertyValue(`--color-${name}`);
  const mix = (a, percent, b) => resolve(`color-mix(in oklab, ${token(a)} ${percent}%, ${token(b)})`, token(a));
  const [text, muted, line] = [resolve(token("base-content")), mix("base-content", 75, "base-100"), mix("base-content", 18, "base-100")];
  return {
    background: "transparent",
    title: { color: text, anchor: "start" },
    axis: { labelColor: muted, titleColor: muted, domainColor: line, tickColor: line, gridColor: line },
    legend: { labelColor: text, titleColor: muted },
    view: { stroke: null },
    // Vega-Lite's own 0.7 leaves a default point under 3:1 against the surface (WCAG 1.4.11); a mark's or an encoding's opacity outweighs this.
    // A type's config outranks `mark` once Vega-Embed has merged the author's embed config in: an opacity given there, zero too, stays the author's.
    ...(spec?.usermeta?.embedOptions?.config?.mark?.opacity == null ? { point: { opacity: 1 }, circle: { opacity: 1 }, square: { opacity: 1 } } : {}),
  };
}

// Vega-Lite dims a bound legend's labels with its marks; labels stay readable while the symbols still show the selection.
function vegaReadableLegend(spec) {
  // Only compiled scopes (the root and its group marks) hold guides; row values and metadata are never walked.
  const visit = scope => {
    for (const legend of scope.legends ?? []) {
      const labels = legend.encode?.labels;
      if (labels?.interactive && Array.isArray(labels.update?.opacity)) labels.update.opacity = { value: legend.labelOpacity ?? 1 };
    }
    for (const mark of scope.marks ?? []) if (mark.type === "group") visit(mark);
  };
  visit(spec);
  return spec;
}

// Data bindings of a preset: "@name" or "@name:column" strings in its option are replaced by values from the tile's rows.
const BIND = {
  rows: rows => rows,
  uniq: (rows, col) => [...new Set(rows.map(r => r[col]))],
  min: (rows, col) => rows.reduce((m, r) => (m == null || r[col] < m ? r[col] : m), null),
  max: (rows, col) => rows.reduce((m, r) => (m == null || r[col] > m ? r[col] : m), null),
  // sankey nodes: every distinct value of the listed columns
  names: (rows, cols) => [...new Set(cols.split(",").flatMap(col => rows.map(r => r[col])))].map(name => ({ name })),
  // waterfall: each change `y` becomes a floating bar from the running total before it to the one after it
  steps: rows => {
    let end = 0;
    return rows.map(r => {
      const start = end;
      end += r.y;
      return { ...r, start, end, low: Math.min(start, end), high: Math.max(start, end) };
    });
  },
  // pareto: rows sorted by `y`, largest first, each with `share`, the running total in % of the grand total
  pareto: rows => {
    const total = rows.reduce((sum, r) => sum + r.y, 0);
    let sum = 0;
    return [...rows].sort((a, b) => b.y - a.y).map(r => ({ ...r, share: (100 * (sum += r.y)) / total }));
  },
  // candlestick: its rows as they are. chartOption already writes the DATE values as text; the name stays so the embedded preset is unchanged.
  days: rows => rows,
  // histogram: one rectangle per row, from `lo` to `hi` on the value axis and `count` high; the series of one bin share its width side by side.
  // Whole pixels and no outline, so neighbours meet without a seam.
  bins: rows => (params, api) => {
    const names = BIND.uniq(rows, "series");
    const inBin = rows.filter(r => r.lo === api.value("lo")).map(r => names.indexOf(r.series));
    const [left, y] = api.coord([api.value("lo"), api.value("count")]);
    const [right, bottom] = api.coord([api.value("hi"), 0]);
    const edge = i => Math.round(left + ((right - left) * i) / inBin.length);
    const slot = inBin.filter(i => i < params.seriesIndex).length;
    return { type: "rect", shape: { x: edge(slot), y, width: edge(slot + 1) - edge(slot), height: bottom - y }, style: { fill: api.visual("color") } };
  },
  // timeline: one bar per row, from `start` to `end` on the time axis, in the band of its `name`
  spans: () => (_, api) => {
    const [x, y] = api.coord([api.value("start"), api.value("name")]);
    const height = Math.min(api.size([0, 1])[1] * 0.6, 32);
    return { type: "rect", shape: { x, y: y - height / 2, width: api.coord([api.value("end"), api.value("name")])[0] - x, height }, style: api.style() };
  },
  // Tooltips of the two as text nodes, so data is never read as HTML: "150 – 200: 3" (or "Online · 150 – 200: 3") and "M1 · run: 2025-01-06 08:00 – 2025-01-06 12:00" (UTC, like the axis).
  // The bin edges are values, so they take the tile's `format`; the count stays a plain number.
  bin: (_rows, _column, format) => p => el("span", "", `${p.data.series == null ? "" : `${p.data.series} · `}${format.format(p.data.lo)} – ${format.format(p.data.hi)}: ${PLAIN.format(p.data.count)}`),
  span: () => p => {
    const time = v => new Date(v).toISOString().slice(0, 16).replace("T", " ");
    return el("span", "", `${[p.data.name, p.data.state].filter(v => v != null).join(" · ")}: ${time(p.data.start)} – ${time(p.data.end)}`);
  },
};
const bind = (node, rows, format) => {
  if (typeof node === "string" && node[0] === "@") return BIND[node.slice(1).split(":")[0]](rows, node.split(":")[1], format);
  if (Array.isArray(node)) return node.map(n => bind(n, rows, format));
  if (node && typeof node === "object") return Object.fromEntries(Object.entries(node).map(([k, v]) => [k, bind(v, rows, format)]));
  return node;
};
// A tile `option` restyles the preset: objects merge key by key, arrays item by item. Keys that bind data are ignored, so data comes from the preset only.
// DATA_KEYS comes from filters.mjs, inlined just above.
const restyle = (base, over, skip = DATA_KEYS) => {
  if (!over || typeof over !== "object" || !base || typeof base !== "object") return over === undefined ? base : over;
  const out = Array.isArray(base) ? [...base] : { ...base };
  for (const [k, v] of Object.entries(over)) if (!skip.includes(k)) out[k] = restyle(base[k], v, skip);
  return out;
};

// A free ECharts tile (spec 0012 §3): the author's `option` with the result's columns as each series' data, as `bind` says.
const CARTESIAN = new Set(["bar", "line", "scatter", "boxplot", "candlestick", "effectScatter", "pictorialBar"]);
// `sources` receives, per output series, the clicked-row identity of each data point: its bound roles' values (a click reads its role there).
function freeOption(tile, rows, sources = []) {
  const column = role => tile.bind[role];
  const cell = (row, role) => {
    const v = row[column(role)];
    if (rows.dates.includes(column(role)) && v != null) return new Date(v).toISOString().slice(0, 10);
    return typeof v === "bigint" ? Number(v) : v;
  };
  // An explicit `select` marks its selection: the rows outside the selected set are dimmed. A tile with `click` looks as before.
  const chosen = tile.click == null ? clickDims(tile) : [];
  const roleOf = clickRoles(tile);
  const spanned = spanAxes(tile).filter(s => s.axis === "y" && brushKind(s.target) === "dim");
  const markedY = row => spanned.every(({ target }) => !selected(state.dims, target).length || selected(state.dims, target).includes(optionOf(target, asOption(target, cell(row, "y")))));
  const lassoOk = row => !tile.lasso || !selected(state.dims, tile.lasso).length || selected(state.dims, tile.lasso).includes(row[KEY]);
  const marked = row => lassoOk(row) && markedY(row) && chosen.every((dim, i) => !selected(state.dims, dim).length || selected(state.dims, dim).includes(optionOf(dim, asOption(dim, cell(row, roleOf[i])))));
  const roles = Object.keys(tile.bind);
  // The key is the lasso dimension's own option for the row (`withKeys`); the lasso reads it for each painted mark.
  const identity = r => ({ ...Object.fromEntries(roles.map(role => [role, cell(r, role)])), ...(tile.lasso ? { [KEY]: r[KEY] } : {}) });
  // A bound colour legend (`select.color` and `bind.color`): a cartesian series becomes one named series per colour value.
  // shortcut: every cartesian series in the option is split and takes the colour value as its name; upgrade for several differently styled series.
  const split = tile.click == null && tile.select?.color !== undefined && column("color");
  const series = [].concat(tile.option.series).flatMap(item => {
    const given = { ...item };
    const own = (part, data) => (sources.push(part.map(identity)), { ...given, data });
    if (given.type === "pie" || given.type === "funnel") return [own(rows, rows.map(r => ({ name: String(cell(r, "name") ?? cell(r, "x")), value: cell(r, "value") ?? cell(r, "y") })))];
    // A map keeps every region and marks the selected set (an outline), dimming the others (spec 0013 §2).
    if (given.type === "map") {
      const any = chosen.some(dim => selected(state.dims, dim).length);
      const outline = resolve(getComputedStyle(document.documentElement).getPropertyValue("--color-primary"));
      // The hover label paints under a held pointer; silent keeps the region (not its label) the target, so ZRender sees the same element at press and release.
      given.label = { silent: true, ...given.label };
      given.emphasis = { ...given.emphasis, label: { silent: true, ...given.emphasis?.label } };
      return [own(rows, rows.map(r => ({ name: String(cell(r, "name")), value: cell(r, "value"), ...(!any ? {} : marked(r) ? { itemStyle: { borderColor: outline, borderWidth: 2 } } : { itemStyle: { opacity: 0.3 } }) })))];
    }
    if (given.type === "scatter" && column("lat") && column("lon")) return [own(rows, rows.map(r => [cell(r, "lon"), cell(r, "lat"), cell(r, "value") ?? cell(r, "size")]))];
    const points = part => part.map(r => {
      const point = ["x", "y", "size"].filter(role => column(role)).map(role => cell(r, role));
      return marked(r) ? point : { value: point, itemStyle: { opacity: 0.25 } };
    });
    if (!split || !CARTESIAN.has(given.type)) return [own(rows, points(rows))];
    return [...new Set(rows.map(r => cell(r, "color")))].map(value => {
      const part = rows.filter(r => cell(r, "color") === value);
      return { ...own(part, points(part)), name: String(value) };
    });
  });
  const cartesian = series.some(item => CARTESIAN.has(item.type));
  const named = rows.some(r => typeof cell(r, "x") === "string");
  const base = {
    aria: { enabled: true },
    animation: !matchMedia("(prefers-reduced-motion: reduce)").matches,
    tooltip: { trigger: cartesian ? "axis" : "item", confine: true },
  };
  if (cartesian) {
    // An axis the author did not give: categories for text or dates on x, a value axis otherwise. A span tool reads its names.
    base.xAxis = { type: named ? "category" : "value", ...(named && spanAxes(tile).length ? { data: [...new Set(rows.map(r => cell(r, "x")))] } : {}) };
    base.yAxis = { type: "value" };
    base.grid = { containLabel: true };
  }
  const option = restyle(base, { ...tile.option, series });
  // A category axis of the author's without data takes its names from the bound rows, so a span tool can read them back.
  for (const { axis } of spanAxes(tile)) {
    const model = [].concat(option[`${axis}Axis`])[0];
    if (model?.type === "category" && !model.data) model.data = [...new Set(rows.map(r => cell(r, axis)))];
  }
  // A zoomable free chart: the preset's local view (box, slider, wheel), over the grid the bound axes draw. A dated category axis keeps its days.
  if (cartesian && zoomable(tile)) {
    const x = [].concat(option.xAxis)[0];
    if (x.type === "category" && !x.data) x.data = [...new Set(rows.map(r => cell(r, "x")))];
    if (!tile.option?.dataZoom) {
      option.grid = { ...option.grid, bottom: 36 };
      option.dataZoom = zoomParts();
    } // an author's own dataZoom stays as written
  }
  // The selected span stays marked on the chart that made it; its points all stay (a dimension is shown by dimmed points).
  const spans = spanAxes(tile);
  if (cartesian && spans.length && option.series.length && ([].concat(option[`${spans[0].axis}Axis`])[0].type !== "category" || [].concat(option[`${spans[0].axis}Axis`])[0].data)) markSpans(option, spans, "scatter");
  return option;
}

// The ECharts option of a chart tile: the preset with its data bound, restyled by the tile's `option`.
function chartOption(tile, preset, rows) {
  const dateX = rows.dates.includes("x");
  // The click key columns are the categories. A DATE or TIMESTAMP there arrives as epoch milliseconds, which a category axis
  // would read as an index, so it becomes text: `2025-01-05`, or the exact instant as `stampTexts` writes it.
  const spans = spanAxes(tile);
  const text = Object.fromEntries(
    (tile.preset === "calendar" && spans.length ? ["x"] : preset.click).flatMap(c => {
      if (rows.dates.includes(c)) return [[c, r => (Number.isNaN(new Date(r[c]).getTime()) ? (r[c] > 0 ? "infinity" : "-infinity") : new Date(r[c]).toISOString().slice(0, 10))]];
      if (!Object.hasOwn(rows.stamps, c)) return []; // own keys only: a column may be named `constructor`
      const texts = rows.stamps[c]();
      return [[c, (_, i) => texts[i]]];
    }),
  );
  if (Object.keys(text).length) rows = rows.map((r, i) => ({ ...r, ...Object.fromEntries(Object.entries(text).filter(([c]) => r[c] != null).map(([c, write]) => [c, write(r, i)])) }));
  // Name large integer categories by their exact digits. A DOUBLE's shortest spelling may not be the integer it stores.
  const onX = spans[0]?.target;
  if (onX) {
    const named = [].concat(preset.option[`${spans[0].axis}Axis`])[0]?.type === "category";
    const exactRange = named && brushKind(onX) === "range" && rows.numbers?.[spans[0].column] === null;
    rows = rows.map(r => Object.fromEntries(Object.entries(r).map(([k, v]) => {
      if (k === spans[0].column && named && (typeof v === "bigint" || (exactRange && Number.isInteger(v) && !Number.isSafeInteger(v)))) return [k, String(BigInt(v))];
      return [k, typeof v === "bigint" ? Number(v) : v];
    }).concat(tile.lasso ? [[KEY, r[KEY]]] : [])));
  }
  // A chart that excludes its click dimension keeps every element: dim those outside the selected set (spec 0007 §4).
  const highlighted = clickPairs(tile).flatMap(([dim, i]) =>
    excluded(tile).includes(dim) && selected(state.dims, dim).length ? [{ dim, column: preset.click[i], values: selected(state.dims, dim) }] : [],
  );
  const isSelected = data => highlighted.every(({ dim, column, values }) => values.includes(asOption(dim, data?.[column])));
  const format = formatter(tile.format);
  // A preset's `with.<column>` part joins its option only when the rows have that optional column (candlestick volume).
  const template = Object.entries(preset.with ?? {}).reduce((o, [column, part]) => (rows[0][column] === undefined ? o : restyle(o, part, [])), preset.option);
  const bound = bind(template, rows, format);
  // A category axis the preset leaves to its dataset (pareto, candlestick) gets its names, so a drag can read them back.
  const along = [].concat(bound[`${spans[0]?.axis}Axis`])[0];
  if (along?.type === "category" && !along.data) along.data = BIND.uniq([].concat(bound.dataset)[0].source, spans[0].column);
  // A scatter over days has a time axis in UTC, as its values are; with a `locale` its labels are that locale's dates.
  // Before the value axes get their number labels below.
  let over = tile.option;
  if ((dateX || onX === "date") && tile.preset === "scatter" && bound.xAxis.type === "value") {
    const inferred = dateX && onX !== "date" && tile.option?.xAxis?.type !== "time";
    const valueTemplate = inferred ? tile.option?.xAxis?.axisLabel?.formatter : null;
    const expandsValue = typeof valueTemplate === "string" && valueTemplate.includes("{value}");
    const expanded = expandsValue ? v => valueTemplate.replaceAll("{value}", Number(v).toLocaleString("en-US", { maximumFractionDigits: 20 })) : null;
    const alignWideEnd = inferred && tile.size === "wide";
    // The widest endpoint label: an expanded value template, or the locale's days, which are wider than the library's own.
    const endpoint = expandsValue ? expanded : inferred && config.locale ? v => DAY.format(new Date(v)) : null;
    if (endpoint) {
      // Time axes can retain an interior tick at narrow widths: reserve room for the longest endpoint label at any tick.
      const style = { ...bound.xAxis.axisLabel, ...tile.option?.xAxis?.axisLabel };
      pixel.font = `${style.fontStyle ?? "normal"} ${style.fontWeight ?? "normal"} ${style.fontSize ?? 12}px ${style.fontFamily ?? getComputedStyle(document.body).fontFamily}`;
      const margin = Math.ceil(Math.max(pixel.measureText(endpoint(BIND.min(rows, "x"))).width, pixel.measureText(endpoint(BIND.max(rows, "x"))).width) / 2) + 4;
      // The margins bound the plot itself; the y labels beside it count toward the left one and narrow the plot only past the theme's edge.
      // An author's own left edge beside localized days keeps the y labels inside it, as on every other chart.
      const counted = expandsValue || tile.option?.grid?.left === undefined;
      bound.grid = { ...bound.grid, left: Math.max(8, margin), right: Math.max(16, margin), ...(counted ? { containLabel: false, outerBounds: { left: 8, right: 16, top: 36, bottom: zoomable(tile) ? 36 : tile.option?.grid?.bottom ?? chartTheme().grid.bottom ?? 8 } } : {}) };
    }
    bound.useUTC = true;
    bound.xAxis = {
      ...bound.xAxis,
      type: "time",
      ...(config.locale || alignWideEnd ? { axisLabel: {
        ...bound.xAxis.axisLabel,
        ...(alignWideEnd ? { alignMaxLabel: "right" } : {}),
        ...(config.locale ? { hideOverlap: true, formatter: v => DAY.format(new Date(v)) } : {}),
      } } : {}),
    };
    // A value template keeps its original ECharts expansion; explicit time formats stay untouched.
    if (expandsValue) over = { ...tile.option, xAxis: { ...tile.option.xAxis, axisLabel: { ...tile.option.xAxis.axisLabel, formatter: expanded } } };
  }
  // With a `locale`, the preset's value-axis labels take its form (the chart library writes en-US separators, the Pareto
  // preset a fixed "{value} %" over 0–100). Before the tile's `option`, so an author's own label format replaces it.
  if (config.locale) {
    for (const axis of [bound.xAxis, bound.yAxis].flat()) {
      if (axis?.type !== "value") continue;
      if (!axis.axisLabel?.formatter) axis.axisLabel = { ...axis.axisLabel, formatter: v => AXIS.format(v) };
      else if (axis.axisLabel.formatter === "{value} %") axis.axisLabel.formatter = v => PERCENT.format(v / 100);
    }
    // A scatter's last number is centred on the plot's right edge: the right margin holds half of it (#484).
    if (tile.preset === "scatter" && bound.xAxis.type === "value") {
      const style = { ...bound.xAxis.axisLabel, ...tile.option?.xAxis?.axisLabel };
      pixel.font = `${style.fontStyle ?? "normal"} ${style.fontWeight ?? "normal"} ${style.fontSize ?? 12}px ${style.fontFamily ?? getComputedStyle(document.body).fontFamily}`;
      // That number is the library's last tick: the largest x rounded up to a 1, 2, 3 or 5 step, a fifth of the range. An unrounded x such as 10/7 is far wider.
      // shortcut: the unzoomed axis's tick, since a zoom window's labels have had about as many digits; measure the drawn ticks if one is clipped.
      const [low, top] = [BIND.min(rows, "x"), BIND.max(rows, "x")].map(Number); // a BIGINT x too
      const unit = 10 ** Math.floor(Math.log10((top - low) / 5));
      const ratio = (top - low) / 5 / unit;
      const step = unit * (ratio < 1.5 ? 1 : ratio < 2.5 ? 2 : ratio < 4 ? 3 : ratio < 7 ? 5 : 10);
      const last = step > 0 ? Number((Math.ceil(top / step) * step).toPrecision(12)) : top; // one x has no range
      bound.grid = { ...bound.grid, right: Math.max(16, Math.ceil(pixel.measureText(AXIS.format(last)).width / 2) + 2) };
      // An axis the author ends at the largest x paints that x instead, as long as it is written: it ends at the edge, unless the author aligns it
      // or reverses the axis, which puts that x on the left.
      const own = tile.option?.xAxis?.axisLabel;
      const ends = tile.option?.xAxis?.max === "dataMax" && !tile.option.xAxis.inverse && own?.align === undefined && own?.alignMaxLabel === undefined;
      bound.xAxis.axisLabel = { ...bound.xAxis.axisLabel, hideOverlap: true, ...(ends ? { alignMaxLabel: "right" } : {}) };
    }
  }
  // Immediate by default; explicit durations opt back into ECharts motion.
  const option = restyle({ aria: { enabled: true }, animation: !matchMedia("(prefers-reduced-motion: reduce)").matches && (tile.option?.animationDuration !== undefined || tile.option?.animationDurationUpdate !== undefined), animationDuration: 0, animationDurationUpdate: 250, ...bound }, over);
  // Local view only: inside handles pinch, the slider pans/zooms x, and the third component is box-zoom's y axis.
  if (zoomable(tile)) {
    option.grid = { ...option.grid, bottom: 36 };
    option.dataZoom = zoomParts();
  }
  if (option.tooltip) option.tooltip = { confine: true, valueFormatter: v => (typeof v === "number" ? format.format(v) : v), ...option.tooltip };
  // A `series` column (timeline: `state`) splits the preset's one series into one per value, each over its own rows.
  const by = preset.split ?? "series";
  if (rows[0][by] !== undefined && [...preset.columns, ...preset.optional].includes(by)) {
    const names = BIND.uniq(rows, by);
    option.dataset = names.map(name => ({ ...option.dataset, source: rows.filter(r => r[by] === name) }));
    option.series = names.map((name, datasetIndex) => ({ ...option.series[0], name: String(name), datasetIndex }));
  }
  for (const series of option.series) {
    series.cursor = clickDims(tile).length && preset.click.length ? "pointer" : "default";
    if (highlighted.length) {
      const color = series.itemStyle?.color;
      series.itemStyle = {
        ...series.itemStyle,
        color: params => {
          const original = typeof color === "function" ? color(params) : color ?? params.color;
          return isSelected(params.data) ? original : resolve(original).replace("rgb(", "rgba(").replace(")", ", 0.25)");
        },
      };
      if (series.type === "line") {
        const source = option.dataset?.[series.datasetIndex ?? 0]?.source ?? rows;
        series.data = source.map(row => ({ ...row, value: [row.x, row.y], ...(isSelected(row) ? {} : { itemStyle: { opacity: 0.25 } }) }));
      } else if (series.type === "sankey") {
        const opacity = series.lineStyle?.opacity ?? 0.35;
        series.links = series.links.map(link => (isSelected(link) ? link : { ...link, lineStyle: { ...link.lineStyle, opacity: opacity * 0.25 } }));
      }
    }
  }
  // A lasso's key set is marked on the scatter's full data: the points of other keys dim.
  const lassoSet = tile.lasso ? selected(state.dims, tile.lasso) : [];
  const keyList = rows.map(r => r[KEY]);
  if (lassoSet.length) {
    for (const series of option.series) {
      const color = series.itemStyle?.color;
      series.itemStyle = { ...series.itemStyle, color: params => {
        const original = typeof color === "function" ? color(params) : color ?? params.color;
        return lassoSet.includes(keyList[params.dataIndex]) ? original : resolve(original).replace("rgb(", "rgba(").replace(")", ", 0.25)");
      } };
    }
  }
  // Brush (spec 0008 §2): the tile leaves out its own targets, so the selection is marked on the full data instead.
  if (onX) {
    // A scatter over days: its tooltip is a text node, like every tooltip made here.
    if (onX === "date" && tile.preset === "scatter") {
      const stamp = v => new Date(v).toISOString().slice(0, 16).replace("T", " ").replace(/ 00:00$/, "");
      option.tooltip = { ...option.tooltip, formatter: p => el("span", "", `${stamp(p.data.x)}: ${format.format(p.data.y)}`) };
    }
    // A day cell has no span to draw: the cells outside the selection dim, and the chart holds its days for a drag to read.
    if (tile.preset === "calendar") {
      Object.assign(option.series[0], { encode: { time: 0, value: 1 }, data: rows.map(r => ({ value: [r.x, r.y], ...(!isBrushed(onX) || inBrush(onX, r.x) ? {} : { itemStyle: { opacity: 0.25 } }) })) });
      delete option.dataset;
    } else if (tile.preset === "heatmap") {
      // The painted cells are the mark (a markArea hides under them): all stay with their heat colour, the unselected dim, the selected get an outline.
      const [{ target: tx }, second] = spans;
      const picked = r => (!isBrushed(tx) || inBrush(tx, r.x)) && (!second || !isBrushed(second.target) || inBrush(second.target, r.y));
      const any = spans.some(span => isBrushed(span.target));
      const outline = resolve(getComputedStyle(document.documentElement).getPropertyValue("--color-primary"));
      Object.assign(option.series[0], {
        encode: { x: 0, y: 1, value: 2 },
        label: { ...option.series[0].label, formatter: p => String(p.value[2]) },
        data: rows.map(r => ({ ...r, value: [r.x, r.y, r.value], itemStyle: !any ? {} : picked(r) ? { borderColor: outline, borderWidth: 2 } : { opacity: 0.25 } })),
      });
      delete option.dataset;
    } else {
      // The line's points outside the selection dim; the points stay, as the tile is not filtered by its own target.
      if (tile.preset === "line" && isBrushed(onX)) {
        for (const series of option.series) {
          const source = option.dataset?.[series.datasetIndex ?? 0]?.source ?? option.dataset?.source ?? rows;
          series.data = source.map(row => ({ ...row, value: [row.x, row.y], ...(inBrush(onX, row.x) ? {} : { itemStyle: { opacity: 0.25 } }) }));
        }
      }
      markSpans(option, spans, ["line", "area", "scatter"].includes(tile.preset) ? option.series[0].type : "scatter");
    }
  }
  return option;
}

// The selected span, on a series of its own without data or a name: the legend cannot hide it with one of the tile's series.
// A category axis marks its selected names by position; a value or time axis marks the ends of its targets.
// Silent: a click inside the marked span still reaches the plot.
function markSpans(option, spans, type) {
  // Per span, the runs of its axis to mark: neighbouring selected categories by index (a number there is a position, not a name), or a value or time span.
  // A span without a selection marks its whole axis; two spans mark the rectangle each pair of runs makes.
  let areas = [[{}, {}]];
  for (const { target, axis } of spans) {
    const model = [].concat(option[`${axis}Axis`])[0];
    const runs = [];
    if (model.type === "category") (model.data ?? []).forEach((x, i) => isBrushed(target) && inBrush(target, x) && (runs.at(-1)?.[1] === i - 1 ? (runs.at(-1)[1] = i) : runs.push([i, i])));
    else if (brushKind(target) !== "dim" && isBrushed(target)) runs.push(brushSpan(target));
    if (runs.length) areas = areas.flatMap(([from, to]) => runs.map(([low, high]) => [{ ...from, [`${axis}Axis`]: low }, { ...to, [`${axis}Axis`]: high }]));
  }
  if (!Object.keys(areas[0][0]).length) return;
  const primary = resolve(getComputedStyle(document.documentElement).getPropertyValue("--color-primary"));
  option.series.push({ type, data: [], silent: true, tooltip: { show: false }, markArea: { silent: true, animation: false, itemStyle: { color: primary.replace("rgb(", "rgba(").replace(")", ", 0.18)"), borderColor: primary, borderWidth: 1 }, data: areas } });
}

// A brush target (spec 0008 §2) is `date`, a range filter or a dimension.
const brushKind = target => (target === "date" ? "date" : Object.hasOwn(filters.ranges ?? {}, target) ? "range" : "dim");
// Whether the target holds a selection a brush could have made: a date range other than the default, an endpoint, a set.
const isBrushed = target => {
  if (brushKind(target) === "date") return Boolean(state.from && state.to) && (state.from !== filters.range.from || state.to !== filters.range.to);
  if (brushKind(target) === "dim") return selected(state.dims, target).length > 0;
  const { min, max } = rangeOf(state.ranges, target);
  return min != null || max != null;
};
// Whether a category of a brushing chart lies in its target's selection; a range compares by exact value (spec 0008 r3).
const inBrush = (target, x) => {
  if (brushKind(target) === "date") return String(x).slice(0, 10) >= state.from && String(x).slice(0, 10) <= state.to;
  if (brushKind(target) === "dim") return selected(state.dims, target).includes(optionOf(target, asOption(target, x)));
  const { min, max } = rangeOf(state.ranges, target);
  const at = x == null ? NaN : numeral(String(x));
  return (typeof at === "string" || Number.isFinite(at)) && (min == null || exact(at) >= exact(min)) && (max == null || exact(at) <= exact(max));
};
// A target's selection on a value or time axis; an open end reaches the edge of the plot.
// shortcut: a range endpoint beyond 2^53 is placed as a double, as a value axis holds it; upgrade when a scatter needs such an axis.
const DAY_MS = 86400000;
const brushSpan = target => {
  if (brushKind(target) === "date") return [Date.parse(state.from), Date.parse(state.to) + DAY_MS - 1];
  const { min, max } = rangeOf(state.ranges, target);
  return [min == null ? -Infinity : Number(min), max == null ? Infinity : Number(max)];
};
const clearBrush = target => {
  if (brushKind(target) === "date") Object.assign(state, filters.range);
  else if (brushKind(target) === "dim") setDim(target, []);
  else delete state.ranges[target];
};
// A dragged value at the precision of the drag: the nearest multiple of 1, 2 or 5 times a power of ten that is at least two
// pixels wide, so a drag from 10 to 20 gives 10 and 20, not 10.04 and 19.97.
const snapped = (value, perPixel) => {
  if (!(perPixel > 0)) return value;
  const power = Math.floor(Math.log10(2 * perPixel));
  const lead = (2 * perPixel) / 10 ** power;
  const unit = (lead <= 1 ? 1 : lead <= 2 ? 2 : lead <= 5 ? 5 : 10) * 10 ** power;
  return Number((Math.round(value / unit) * unit).toFixed(Math.min(100, Math.max(0, -power))));
};
// A moved selection's own delta (spec 0022 §2, #458), snapped as `snapped` does but written in decimal: exact at every
// exponent, from 1e-102 to a step of 1 at 10^15. Used by `dragAxis` alone; a newly drawn selection keeps `snapped`.
const editDelta = (value, perPixel) => {
  if (!(perPixel > 0)) return value;
  const power = Math.floor(Math.log10(2 * perPixel));
  const lead = (2 * perPixel) / 10 ** power;
  const digit = lead <= 1 ? 1 : lead <= 2 ? 2 : lead <= 5 ? 5 : 10;
  const count = Math.round(value / (digit * 10 ** power)) * digit;
  return Number.isSafeInteger(count) ? Number(`${count}e${power}`) : value;
};
// The sum of two numbers as they are written, in exact decimal arithmetic: 0.4 + 0.2 is 0.6 and 1e12 + 0.001 keeps its
// thousandth, at any exponent. NaN when a term is no number, or when a sum that is not zero has no double but 0.
const plus = (a, b) => {
  if (!Number.isFinite(a) || !Number.isFinite(b)) return NaN;
  const terms = [a, b].map(v => {
    const [digits, power = 0] = String(v).split("e");
    const [whole, part = ""] = digits.split(".");
    return [BigInt(whole + part), Number(power) - part.length];
  });
  const scale = Math.min(terms[0][1], terms[1][1]);
  const sum = terms.reduce((total, [n, e]) => total + n * 10n ** BigInt(e - scale), 0n);
  const out = Number(`${sum}e${scale}`);
  return out === 0 && sum !== 0n ? NaN : out;
};
// What a drag over a brushing chart selects, per span: [target, value] pairs, or null when any target gets nothing.
// `box` is the dragged rectangle in the chart's pixels, [[x0, x1], [y0, y1]]; each span reads the pair of its own axis.
function brushSelection(chart, spans, box, dragEnds = []) {
  const out = [];
  for (const { target, axis } of spans) {
    const kind = brushKind(target);
    const [low, high] = box[axis === "y" ? 1 : 0];
    const calendar = axis === "calendar";
    const where = axis === "y" ? { yAxisIndex: 0 } : { xAxisIndex: 0 };
    const model = calendar ? null : chart.getOption()[`${axis}Axis`][0];
    // The values inside the span: a day cell whose centre is in the box, a category whose position is; a value or time axis gives its two ends.
    const days = calendar ? chart.getOption().series[0].data.map(d => d.value[0]) : null;
    // A calendar spans the days under its two drag ends (the cell under it, else the nearest populated one), so a drag along one week still gives a span.
    const nearest = point => days.reduce((best, day) => (Math.hypot(...chart.convertToPixel({ calendarIndex: 0 }, day).map((p, i) => p - point[i])) < Math.hypot(...chart.convertToPixel({ calendarIndex: 0 }, best).map((p, i) => p - point[i])) ? day : best));
    const onValues = !calendar && model.type !== "category" && kind === "dim";
    // A dimension on a value axis: the bound marks whose position is in the span carry its values.
    const marks = onValues ? chart.getOption().series.flatMap(s => (s.data ?? []).map(d => (Array.isArray(d) ? d : d?.value)?.[axis === "y" ? 1 : 0])).filter(v => v != null && chart.convertToPixel(where, v) >= low && chart.convertToPixel(where, v) <= high) : null;
    const isoDay = t => [t.getFullYear(), t.getMonth() + 1, t.getDate()].map((n, i) => String(n).padStart(i ? 2 : 4, "0")).join("-"); // the calendar has no useUTC, so its cells are local midnights
    const cellDay = point => { const d = chart.convertFromPixel({ calendarIndex: 0 }, point); return Number.isFinite(d) ? isoDay(new Date(d)) : nearest(point); }; // the day cell under the pixel, empty cells too
    const inside = calendar ? (days.length && dragEnds.length ? dragEnds.map(cellDay) : []) : onValues ? [...new Set(marks)] : model.type === "category" ? model.data.filter((_, c) => chart.convertToPixel(where, c) >= low && chart.convertToPixel(where, c) <= high) : null;
    const ends = inside ? null : [low, high].map(pixel => chart.convertFromPixel(where, pixel)).sort((a, b) => a - b);
    if (kind === "dim") {
      const values = inside.map(x => optionOf(target, asOption(target, x))).filter(v => v !== undefined);
      if (!values.length) return null;
      out.push([target, values]);
    } else if (kind === "date") {
      // Whole days: every day the span touches.
      const spanned = (inside ?? ends.map(ms => (Number.isFinite(ms) ? new Date(ms).toISOString() : ""))).map(x => String(x).slice(0, 10)).filter(isoDate).sort();
      if (!spanned.length || (ends && spanned.length < 2)) return null;
      out.push([target, { from: spanned[0], to: spanned.at(-1) }]);
    } else {
      // Each as an endpoint: a number, or the exact digits of an integer beyond a double (a category of a BIGINT column).
      const numbers = (inside ?? ends.map(v => snapped(v, (ends[1] - ends[0]) / (high - low)))).filter(x => x != null).map(x => numeral(String(x))).filter(v => typeof v === "string" || Number.isFinite(v));
      if (!numbers.length || (ends && numbers.length < 2)) return null;
      out.push([target, { min: numbers.reduce((a, b) => (exact(b) < exact(a) ? b : a)), max: numbers.reduce((a, b) => (exact(b) > exact(a) ? b : a)) }]);
    }
  }
  return out;
}
function applyBrush(selection) {
  settleClick(true); // a table's row click that waits came first (#450), as before every change of the filters below
  for (const [target, value] of selection) {
    if (brushKind(target) === "date") Object.assign(state, value);
    else if (brushKind(target) === "dim") setDim(target, value);
    else put(state.ranges, target, { min: numeral(String(value.min)), max: numeral(String(value.max)) }); // exact digits beyond 2^53 (revision 3)
  }
  changed();
}

// The chart toolbar's icons (spec 0008 §4): drawn, 24 units, one stroke.
function toolIcon(...paths) {
  const NS = "http://www.w3.org/2000/svg";
  const icon = document.createElementNS(NS, "svg");
  for (const [name, value] of Object.entries({ class: "size-4", viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": "1.75", "stroke-linecap": "round", "aria-hidden": "true" })) icon.setAttribute(name, value);
  for (const d of paths) icon.appendChild(document.createElementNS(NS, "path")).setAttribute("d", d);
  return icon;
}
let toolbarTip = null;
function showToolTip(button, text) {
  if (!toolbarTip) {
    toolbarTip = el("div", "pointer-events-none fixed z-50 max-w-[min(18rem,calc(100vw-1rem))] rounded-field bg-neutral px-2 py-1 text-xs text-neutral-content shadow-lg");
    toolbarTip.setAttribute("role", "tooltip");
    toolbarTip.hidden = true;
  }
  // A button in a top-layer panel: its tip lies in that layer too, under or above the whole panel, so it covers none of its buttons.
  const layer = button.closest(":popover-open");
  (layer ?? document.body).append(toolbarTip);
  toolbarTip.textContent = text;
  toolbarTip.hidden = false;
  const { left, width } = button.getBoundingClientRect();
  const { top, height } = (layer ?? button).getBoundingClientRect();
  const x = Math.max(8, Math.min(innerWidth - toolbarTip.offsetWidth - 8, left + width / 2 - toolbarTip.offsetWidth / 2));
  const below = top + height + 8;
  const y = below + toolbarTip.offsetHeight <= innerHeight ? below : Math.max(8, top - toolbarTip.offsetHeight - 8);
  toolbarTip.style.left = `${x}px`;
  toolbarTip.style.top = `${y}px`;
}
// A top-layer panel at its button, once it is open (a hidden one has no size), inside the window: under the button
// where it fits, else above it, else from the window's top, and never above the window's top or below its end (its button
// can lie there after a resize, #443); its classes keep it no taller and no wider than the window. Also used by tables.mjs.
function placeAt(panel, button, left) {
  const at = button.getBoundingClientRect();
  const [width, height] = [panel.offsetWidth, panel.offsetHeight];
  const below = at.bottom + 4;
  Object.assign(panel.style, { inset: "auto", left: `${Math.max(8, Math.min(left(at, width), innerWidth - width - 8))}px`, top: `${Math.max(8, Math.min(below + height <= innerHeight - 8 ? below : at.top - 4 - height, innerHeight - height - 8))}px` });
  if (panel.contains(document.activeElement)) document.activeElement.scrollIntoView({ block: "nearest" }); // in a list taller than the window
}
function hideToolTip() {
  if (toolbarTip) toolbarTip.hidden = true;
}
function toolButton(name, icon) {
  const button = el("button", "btn btn-xs btn-ghost btn-square shrink-0");
  button.type = "button";
  button.setAttribute("aria-label", name);
  button.dataset.tip = name;
  button.append(icon);
  // Its name as it is now: the Zoom button is renamed while Pan is on.
  button.addEventListener("pointerenter", () => showToolTip(button, button.dataset.tip));
  button.addEventListener("pointerleave", hideToolTip);
  button.addEventListener("focus", () => showToolTip(button, button.dataset.tip));
  button.addEventListener("blur", hideToolTip);
  return button;
}
// The chart toolbar (spec 0008 §2–§4): drag tools and local zoom above the renderer-owned plot.
// Nothing is applied before a brush button is released; the marked span is drawn from the filter state (chartOption).
const brushTools = []; // each toolbar's fit to the filter state, run on every change of it
const zoomResets = []; // local windows are not filter state; page Reset clears them explicitly
// Spec 0013 §6 (task 8): the one primary axis of a chart (`tile.zoomAxis`, set by the build) shares its window through the link:
// `state.zoom[key]` = {start, end} (ISO days or numbers), key = sync group or tile id. The chart's other axis stays local.
// A peer applies a window silently (no event), so a window never travels back or starts a query.
const zoomViews = new Map(); // key -> the members of its group, each {apply(window | null)}
// The dataZoom component that zooms physical `axis` 0: one naming it, or (x only) an author's without any axis index, which the library binds to x.
const zoomOn = (d, axis) => [].concat(d[`${axis}AxisIndex`] ?? []).includes(0) || (axis === "x" && !Object.keys(d).some(k => k.endsWith("AxisIndex") && d[k] != null));
const zoomIndexIn = (option, axis) => (option?.dataZoom ?? []).findIndex(d => zoomOn(d, axis));
const zoomIndexOn = (chart, axis) => zoomIndexIn(chart?.getOption(), axis);
// State by meaning: object key order is not part of it.
const canon = v => JSON.stringify(v, (_, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : x));
// Spec 0022 §3: per slot the page keeps the window (`state.zoom`) and the earlier ones, oldest first: {window, origin, local}. `origin` is the chart
// the input was made on, `local` that chart's windows on its other axes ({axis: [low, high] | null}). The charts only draw them. A step is
// recorded where an input ends, never from what a chart reports back: linked charts and one slider drag report many times.
const zoomPast = new Map();
let zoomTurn = 0; // counts the inputs that changed `zoomPast`: a recorded step, an Undo, an emptied history
const zoomNow = slot => (Object.hasOwn(state.zoom, slot) ? state.zoom[slot] : null);
const zoomMark = member => ({ window: zoomNow(member.slot), origin: member, local: member.local() });
// The buttons of a slot's charts (of every slot without one), fitted to what each can still do.
const zoomFit = slot => {
  for (const [key, members] of zoomViews) if (slot === undefined || key === slot) for (const member of members) member.fit?.();
};
// The end of an input that began at `before`: one step when the reader sees another window, none otherwise.
function zoomRecord(before) {
  const { origin } = before;
  const moved = canon([before.window, before.local]) !== canon([zoomNow(origin.slot), origin.local()]);
  if (moved) {
    zoomPast.set(origin.slot, [...(zoomPast.get(origin.slot) ?? []), before]);
    zoomTurn++;
  }
  zoomFit(origin.slot);
  return moved;
}
// Reset zoom, a loaded link and a changed data range leave nothing to undo, and a Pan drag still held there records no step (#460).
function zoomForget(slot) {
  zoomTurn++;
  for (const [key, members] of zoomViews) if (slot === undefined || key === slot) for (const member of members) member.forget?.();
  if (slot === undefined) zoomPast.clear();
  else zoomPast.delete(slot);
  zoomFit(slot);
}
// The page's window, drawn by every chart of the slot; `local` goes only to the chart it belongs to. `gesture`: a drag on `origin`
// itself (Pan), which leaves an axis it fits to the other one's window fitting.
function zoomShow(slot, window, origin, local, gesture) {
  if (canon(window) !== canon(zoomNow(slot))) {
    if (window) put(state.zoom, slot, window);
    else delete state.zoom[slot];
    sync();
  }
  for (const member of zoomViews.get(slot)) member.apply(window, member === origin ? local : undefined, member === origin && gesture);
  zoomFit(slot);
}
// Ctrl/Cmd + wheel: the events of one burst (pauses under 300 ms) are one step, recorded with the first of them that moves the window.
// Any other input that records a step or empties a history ends the burst: the next wheel event starts a step of its own.
// A repaint that only took other steps away does not: the burst goes on while its own step is still in the history.
// Called with each event before it zooms; the function it returns is called after.
function zoomWheel(member) {
  let last = -Infinity;
  let before = null;
  let step = null; // the step this burst recorded
  let turn; // `zoomTurn` as this burst left it
  member.open?.push(() => before);
  return event => {
    if (event.timeStamp - last >= 300 || turn !== zoomTurn || (step && !zoomPast.get(member.slot)?.includes(step))) [before, step] = [zoomMark(member), null];
    last = event.timeStamp;
    turn = zoomTurn;
    return () => {
      const own = turn === zoomTurn; // nothing else came between the event and its window
      if (before && zoomRecord(before)) [before, step] = [null, before];
      if (own) turn = zoomTurn;
    };
  };
}
// One button on one axis that holds data from `lo` to `hi` and shows `a` to `b`; `unit` is one whole entry (a day, a category), 0 on plain numbers.
// The next [a, b], null for the whole axis, undefined when the button changes nothing. Zoom in halves and Zoom out doubles around the middle, a
// move goes a quarter of the window, by at least one whole entry; at the end of the data the window stops and keeps its width.
// A number as `way` is a Pan drag's distance in the axis' values, forth when positive: the window moves by the whole entries nearest to it.
function zoomStep(way, { lo, hi, a, b, unit }) {
  if (![lo, hi, a, b].every(Number.isFinite)) return undefined;
  const snap = v => (unit ? Math.round(v / unit) * unit : v);
  const down = v => (unit ? Math.floor(v / unit) * unit : v);
  const entries = v => (unit ? Math.max(1, Math.round(v / unit)) * unit : v);
  // Whole entries count both ends: the window is measured to the end of its last one.
  [lo, hi, a, b] = [snap(lo), snap(hi) + unit, snap(a), snap(b) + unit];
  const size = b - a;
  let [from, width] = [a, size];
  if (way === "in") {
    width = entries(size / 2);
    from = a + down((size - width) / 2);
  } else if (way === "out") {
    if (size * 2 >= hi - lo) return a <= lo && b >= hi ? undefined : null;
    width = size * 2;
    from = Math.max(lo, Math.min(hi - width, a - down(size / 2)));
  } else {
    // A window that already lies past the data stays where it is.
    const by = typeof way === "number" ? snap(Math.abs(way)) : entries(size / 4);
    from = way === "forth" || way > 0 ? Math.min(a + by, Math.max(a, hi - size)) : Math.max(a - by, Math.min(a, lo));
  }
  return (from === a && width === size) || !(width > 0) ? undefined : [from, from + width - unit];
}
// Spec 0022 §3, the shortcuts of a date axis: the last `count` calendar days, the last one counted in, ending on the last day with data
// (not today) and never longer than the data. Infinity is All. `span` is the linked axis as zoomStep reads it, with the `days` it
// plots in order: every day of a category axis, the first and last of a time axis. Those are the rows' days, not the axis' extent,
// which an author may have widened. The link's window, null for the whole axis, undefined where the axis plots no days.
const ZOOM_DAYS = { days7: 7, days30: 30, days90: 90, all: Infinity };
function zoomDays(count, span) {
  const days = span?.days ?? [];
  if (!days.length) return undefined;
  const [first, end] = [days[0], days.at(-1)];
  const from = count === Infinity ? first : dayOf(Date.parse(end) - (count - 1) * DAY_MS);
  // A day without a row is no entry of a category axis: its window begins on the first day inside that has one.
  return from <= first ? null : { start: span.unit === 1 ? days.find(day => day >= from) : from, end };
}
// A button's meaning on a physical axis: zooming is for both, a move for its own.
const ZOOM_WAY = { in: { x: "in", y: "in" }, out: { x: "out", y: "out" }, left: { x: "back" }, right: { x: "forth" }, down: { y: "back" }, up: { y: "forth" } };
// What a button would change on `member`: the linked `window` and its `local` windows; null when nothing. `spans` are its axes as
// zoomStep reads them, with `flip` on an axis that runs the other way.
function zoomNext(member, action, spans = member.spans()) {
  if (action in ZOOM_DAYS) {
    const window = zoomDays(ZOOM_DAYS[action], spans[member.axis]);
    return window === undefined || canon(window) === canon(zoomNow(member.slot)) ? null : { window };
  }
  const out = {};
  for (const [name, span] of Object.entries(spans)) {
    let way = ZOOM_WAY[action][name];
    if (!way || !span) continue;
    if (span.flip) way = { back: "forth", forth: "back" }[way] ?? way;
    const step = zoomStep(way, span);
    if (step === undefined) continue;
    const next = step && member.windowOf(name, step);
    if (name === member.axis) out.window = next;
    else (out.local ??= {})[name] = next;
  }
  return "window" in out || out.local ? out : null;
}
// Pointers held down anywhere on the page: a zoom button does nothing during a drag, so no step is left half done.
const pressed = new Set();
addEventListener("pointerdown", event => pressed.add(event.pointerId), true);
for (const type of ["pointerup", "pointercancel"]) addEventListener(type, event => pressed.delete(event.pointerId), true);
// A release lost outside the page: the pointer comes back with no button held, or the window loses the focus.
addEventListener("pointermove", event => event.buttons === 0 && pressed.delete(event.pointerId), true);
addEventListener("blur", () => pressed.clear());
function zoomAct(member, action) {
  if (pressed.size) return;
  if (action === "undo") {
    const step = zoomPast.get(member.slot)?.pop();
    if (!step) return;
    zoomTurn++;
    zoomShow(member.slot, step.window, step.origin, step.local);
    return;
  }
  const next = zoomNext(member, action);
  if (!next) return;
  const before = zoomMark(member);
  zoomShow(member.slot, "window" in next ? next.window : before.window, member, next.local ?? {});
  zoomRecord(before);
}
const MIN_DRAG = 4; // pixels; up to it the gesture is a click (the chart library's own threshold), so never both
// Spec 0022 §3, Pan (#460): the drag that began with the press `event` inside the plot of `member`; `width` and `height` are that plot in
// pixels. Every move draws the windows from those of the press and the whole distance, never from the move before: no span changes
// and nothing adds up. The data follows the pointer and stops at its end; linked charts follow. It ends with the pointer's release.
// Escape, a second finger and a cancelled pointer bring the windows of the press back; a change of the filters ends it where it is.
// `ended(dragged, before)` runs once: whether it went further than a click, and the windows it began on.
let panEnd = null; // ends the Pan drag in progress; with `keep` the windows reached stay
let panSlot = null; // the zoom group of that drag
let panStale = null; // true once the filters are not those it began on
function zoomPan(member, event, { width, height }, ended) {
  panEnd?.(true); // a press whose release never arrived
  const before = zoomMark(member);
  const spans = member.spans();
  const began = heldKey();
  let dragged = false;
  const move = e => {
    if (e.pointerId !== event.pointerId) return;
    const [dx, dy] = [e.clientX - event.clientX, e.clientY - event.clientY];
    dragged ||= Math.hypot(dx, dy) > MIN_DRAG;
    if (!dragged) return;
    let { window } = before;
    const local = { ...before.local };
    for (const [name, span] of Object.entries(spans)) {
      // What the plot shows of the axis: a category (unit 1) has a band of its own, any other axis ends at its last value.
      const shown = span.b - span.a + (span.unit === 1 ? 1 : 0);
      // The data goes with the pointer, so the window goes against it: x runs to the right and y up, unless the axis is flipped.
      const step = zoomStep((name === "x" ? -dx / width : dy / height) * shown * (span.flip ? -1 : 1), span);
      if (!step) continue; // where the press found it
      const next = member.windowOf(name, step);
      if (name === member.axis) window = next;
      else local[name] = next;
    }
    zoomShow(member.slot, window, member, local, true);
  };
  const noSelect = e => e.preventDefault();
  const end = keep => {
    removeEventListener("pointermove", move);
    removeEventListener("pointerup", release);
    removeEventListener("pointercancel", release);
    document.removeEventListener("selectstart", noSelect);
    panEnd = panSlot = panStale = null;
    if (!keep) zoomShow(member.slot, before.window, member, before.local, true);
    ended(dragged, before);
  };
  const release = e => e.pointerId === event.pointerId && end(e.type === "pointerup");
  addEventListener("pointermove", move);
  addEventListener("pointerup", release);
  addEventListener("pointercancel", release);
  document.addEventListener("selectstart", noSelect);
  panEnd = end;
  panSlot = member.slot;
  panStale = () => heldKey() !== began;
}
document.addEventListener("keydown", event => event.key === "Escape" && panEnd?.(false));
addEventListener("pointerdown", event => !event.isPrimary && panEnd?.(false), true); // before the charts' own listeners: their pinch begins on the window of the press
brushTools.push(() => panStale?.() && panEnd(true));
// Spec 0022 §4, Inspection (#425): a guide line at one coordinate of the linked axis, on every chart of the zoom slot. It is transient:
// never in the link, the filters, the selection or the zoom history, and no query runs. `guided` = {slot, value, from, keys}: the
// coordinate as the axis' number (a date as its instant), the chart it was pointed at on, and whether the keyboard put it there.
const guidePlaces = new Set(); // each chart's fit to `guided`
let guided = null;
let guideCalm = null; // takes away the library's line and tooltip of the chart the pointer was last over
function guideShow(next) {
  if (!next && !guided) return;
  guided = next;
  for (const place of guidePlaces) place();
}
// A press anywhere (every drag tool, Pan, a slider, a finger), the window losing the focus, Escape and page Reset end it.
addEventListener("pointerdown", () => guideShow(null), true);
addEventListener("blur", () => guideShow(null));
document.addEventListener("keydown", event => event.key === "Escape" && guideShow(null)); // an open Zoom panel takes Escape first (above)
zoomResets.push(() => guideShow(null));
// An instant's text names what tells it from its neighbours: the day, else the minute, the second, or the thousandth of a second.
const STAMPS = [{}, { second: "2-digit" }, { second: "2-digit", fractionalSecondDigits: 3 }].map(more => new Intl.DateTimeFormat(config.locale ?? "en-US", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", ...more, timeZone: "UTC" }));
const guideText = (date, value) => (!date ? AXIS : value % DAY_MS === 0 ? DAY : STAMPS[value % 60000 === 0 ? 0 : value % 1000 === 0 ? 1 : 2]).format(value);
// One chart's guide: a layer over the plot inside `parent`, which is also the keyboard's way to it: one tab stop with a slider's
// keys, stepping through the coordinates the chart plots inside its window. `member` is the chart's place in its zoom slot, and
// `chart` reads the plot, in the layer's pixels:
//   rect(layer)       the plot area, null while nothing is drawn
//   coords()          the coordinates it plots on the linked axis
//   at(value, rect)   where its own scale puts a coordinate along that axis, undefined where the scale has no place for it, the
//                     coordinate is outside what the scale shows (its domain, not a pixel: several coordinates share one), or
//                     its place is outside the plot
//   span()            what the scale shows, [low, high], null where it has no such two ends (a day axis' entries)
//   value(pixel, rect) the coordinate at a place
//   own()             true where the chart library draws its own line under the pointer, along either axis
//   calm()            takes the library's own line and tooltip away, where it has them
// A peer puts the line where its own scale has the coordinate and hides it outside its window; it never moves it to a sample of its
// own and shows no value, so nothing is made up between samples.
function guideMount(tile, parent, member, chart) {
  const upright = member.axis === "x";
  // The ring is drawn inside: the layer's own edge is the tile's, which clips.
  // `z-10`: above the plot, whose canvas would paint its grid over the line.
  const layer = parent.appendChild(el("div", "pointer-events-none absolute inset-0 z-10 overflow-hidden outline-primary -outline-offset-2 focus-visible:outline-2 print:hidden"));
  layer.hidden = true; // no stop before a plot is painted, and none on one that failed
  layer.tabIndex = 0;
  layer.setAttribute("role", "slider");
  layer.setAttribute("aria-label", say("guide", { title: tile.title }));
  layer.setAttribute("aria-orientation", upright ? "horizontal" : "vertical");
  layer.setAttribute("aria-valuemin", "0");
  const line = layer.appendChild(el("div", "absolute bg-base-content"));
  const label = layer.appendChild(el("div", "absolute max-w-full rounded-field bg-base-content px-1 text-xs break-all text-base-100"));
  let coords = null; // sorted, each once; read again after a paint
  const all = () => (coords ??= [...new Set(chart.coords())].filter(Number.isFinite).sort((a, b) => a - b));
  let idle = false;
  const place = () => {
    if (!guided && idle) return; // nothing to take away
    idle = !guided;
    const rect = guided?.slot === member.slot ? chart.rect(layer) : null;
    const at = rect ? chart.at(guided.value, rect) : undefined;
    const text = at === undefined ? say("guideNone") : guideText(member.date, guided.value);
    layer.setAttribute("aria-valuetext", text);
    layer.setAttribute("aria-valuenow", String(at === undefined ? 0 : all().indexOf(guided.value) + 1));
    // The chart under the pointer keeps the line and tooltip of its library, and gets no second line.
    line.hidden = label.hidden = at === undefined || (guided.from === member && !guided.keys && chart.own());
    if (line.hidden) return;
    label.textContent = text;
    const fit = (middle, size, room) => `${Math.max(0, Math.min(room - size, middle - size / 2))}px`;
    Object.assign(line.style, upright ? { left: `${at - 0.5}px`, top: `${rect.y}px`, width: "1px", height: `${rect.height}px` } : { left: `${rect.x}px`, top: `${at - 0.5}px`, width: `${rect.width}px`, height: "1px" });
    // A long label wraps inside the layer and is kept whole in it, along both axes.
    Object.assign(label.style, { left: "0px", top: "0px", width: "" }); // measured with the layer's whole width to wrap in
    const width = Math.min(layer.clientWidth, Math.ceil(label.getBoundingClientRect().width));
    label.style.width = `${width}px`; // moved to the right, it keeps that width
    const height = label.offsetHeight;
    Object.assign(label.style, upright ? { left: fit(at, width, layer.clientWidth), top: fit(rect.y + height / 2, height, layer.clientHeight) } : { left: fit(rect.x + width / 2, width, layer.clientWidth), top: fit(at, height, layer.clientHeight) });
  };
  guidePlaces.add(place);
  const off = () => guided?.from === member && guideShow(null);
  // Mouse and pen only, no button held: a press belongs to the tools, and a finger has no hover (no new touch gesture).
  parent.addEventListener("pointermove", event => {
    if (layer.hidden || event.pointerType === "touch" || event.buttons || pressed.size) return;
    guideCalm = chart.calm;
    const rect = chart.rect(layer);
    const box = layer.getBoundingClientRect();
    const [x, y] = [event.clientX - box.left, event.clientY - box.top];
    if (!rect || x < rect.x || x > rect.x + rect.width || y < rect.y || y > rect.y + rect.height) return void off();
    // The plotted coordinate nearest to the pointer: one of the two around the pointer's own, whichever lies inside the plot.
    const [pixel, list] = [upright ? x : y, all()];
    const here = chart.value(pixel, rect);
    const next = Number.isFinite(here) ? (i => (i < 0 ? list.length : i))(list.findIndex(c => c >= here)) : -1;
    const value = [list[next - 1], list[next]].filter(c => c !== undefined && chart.at(c, rect) !== undefined).sort((a, b) => Math.abs(chart.at(a, rect) - pixel) - Math.abs(chart.at(b, rect) - pixel))[0];
    if (value === undefined) off();
    else if (guided?.from !== member || guided.value !== value || guided.keys) guideShow({ slot: member.slot, value, from: member });
  });
  parent.addEventListener("pointerleave", off);
  // The keyboard: Right and Up to the next plotted coordinate inside the window, Left and Down to the one before, Home and End to
  // the first and last. It stops at the window's edge and never moves the window.
  layer.addEventListener("keydown", event => {
    const way = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1, Home: "first", End: "last" }[event.key];
    const rect = chart.rect(layer);
    if (!way || !rect || pressed.size || event.ctrlKey || event.metaKey || event.altKey) return;
    event.preventDefault();
    // The first and last plotted coordinate the scale shows, looked for from its two ends: a long series is not placed point by
    // point. An axis without such ends (a day axis' entries) is read whole.
    const [low, high] = chart.span() ?? [-Infinity, Infinity];
    const list = all();
    const first = list.findIndex(c => c >= low && chart.at(c, rect) !== undefined);
    if (first < 0) return;
    const last = list.findLastIndex(c => c <= high && chart.at(c, rect) !== undefined);
    const now = guided?.from === member ? list.indexOf(guided.value) : -1;
    const next = way === "first" || ((now < first || now > last) && way === 1) ? first : way === "last" || now < first || now > last ? last : Math.max(first, Math.min(last, now + way));
    guideCalm?.(); // the pointer may rest on another coordinate, of this chart or of a peer: one line is left, the keyboard's
    guideShow({ slot: member.slot, value: list[next], from: member, keys: true });
  });
  layer.addEventListener("blur", off);
  place();
  return {
    layer,
    place, // after the chart drew again (a zoom, a resize): the guide stays at its coordinate
    stale: () => (coords = null), // the chart plots other coordinates
    // The plot failed: what is left of an earlier one is not inspected.
    failed() {
      guideShow(null);
      layer.hidden = true;
    },
    // After a paint with the rows of another state: no guide is left, and a chart that plots no coordinate is no tab stop.
    painted() {
      coords = null;
      guideShow(null);
      layer.hidden = !chart.rect(layer) || !all().length;
      layer.setAttribute("aria-valuemax", String(all().length));
    },
  };
}
const resetZoomButton = () => toolButton(say("resetZoom"), toolIcon("M4 4v6h6", "M5 15a7 7 0 1 0 1-8M4 10"));
// A magnifier with a plus and with a minus, an arrow turning back, and an arrow for each direction.
const ZOOM_BUTTONS = [
  ["in", "zoomIn", "M10.5 4a6.5 6.5 0 1 0 0 13a6.5 6.5 0 0 0 0-13z", "M20 20l-4.9-4.9M7.5 10.5h6M10.5 7.5v6"],
  ["out", "zoomOut", "M10.5 4a6.5 6.5 0 1 0 0 13a6.5 6.5 0 0 0 0-13z", "M20 20l-4.9-4.9M7.5 10.5h6"],
  ["undo", "undoZoom", "M8 5L4 9l4 4", "M4 9h10a5 5 0 0 1 0 10h-3"],
  ["left", "moveLeft", "M19 12H5M11 6l-6 6l6 6"],
  ["right", "moveRight", "M5 12h14M13 6l6 6l-6 6"],
  ["down", "moveDown", "M12 5v14M6 13l6 6l6-6"],
  ["up", "moveUp", "M12 19V5M6 11l6-6l6 6"],
];
const ZOOM_ICON = ["M10.5 4a6.5 6.5 0 1 0 0 13a6.5 6.5 0 0 0 0-13z", "M20 20l-4.9-4.9"];
const PAN_ICON = ["M12 3v18M3 12h18", "M9 6l3-3l3 3M9 18l3 3l3-3M6 9l-3 3l3 3M18 9l3 3l-3 3"]; // arrows to all four sides
// Spec 0022 §3: the zoom buttons of a chart whose zoom the page manages, in a panel behind one toolbar button. The panel is a
// top-layer `auto` popover like a table's Columns list: it lies over the plot and moves nothing, one is open at a time, and a
// press outside it closes it. A button that would change nothing is disabled.
let zoomOpen = null; // the open one, its button and its chart: {panel, toggle, host}
const placeZoom = () => {
  if (!zoomOpen) return;
  const { panel, toggle, host } = zoomOpen;
  // Its button left the page (a collapsed tile, another tab), or the window with its chart (scrolled away): the panel goes with it,
  // so its buttons never act on a chart the reader cannot see.
  if (!toggle.offsetWidth || host.getBoundingClientRect().bottom <= 0 || toggle.getBoundingClientRect().top >= innerHeight) panel.hidePopover();
  else placeAt(panel, toggle, (at, width) => at.right - width);
};
for (const type of ["scroll", "resize"]) addEventListener(type, placeZoom, { capture: true, passive: true });
// Escape closes the panel before it does anything else, and only the panel; the focus returns to its button.
addEventListener("keydown", event => {
  if (event.key !== "Escape" || !zoomOpen) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  const { panel, toggle } = zoomOpen;
  panel.hidePopover();
  toggle.focus();
}, true);
// `host` is the element the shell handed over for the chart; `reset` (a Vega tile) puts Reset zoom into the panel, where a chart
// tile has it in its toolbar. `pan` is the chart's Pan tool: {on(), flip()}. Returns the function that shows that tool's state.
function zoomButtons(bar, member, host, reset, pan) {
  const toggle = bar.appendChild(toolButton(say("zoom"), toolIcon(...ZOOM_ICON)));
  toggle.classList.add("-ms-1"); // see TIGHT_SELECT
  // `select-none`: a drag that begins on it selects no text, which the next drag on the chart would carry off. `print:hidden!`: the open state would outweigh it.
  const panel = el("div", "m-0 w-max max-w-[calc(100vw-1rem)] flex-wrap gap-1 rounded-box border border-base-300 bg-base-100 p-1 text-base-content shadow-md select-none open:flex print:hidden!");
  // Inside the toolbar (or host) the shell handed over. Closed it is empty and takes no room, so that toolbar holds its one row of
  // controls; open it lies in the top layer.
  bar.after(panel);
  panel.popover = "auto";
  panel.setAttribute("role", "group");
  panel.setAttribute("aria-label", say("zoom"));
  toggle.popoverTargetElement = panel; // the browser toggles it, also when the click that closes it is on the button
  toggle.setAttribute("aria-expanded", "false");
  // Before it shows or hides, so the button never says the opposite of what the reader sees.
  panel.addEventListener("beforetoggle", event => {
    const open = event.newState === "open";
    toggle.setAttribute("aria-expanded", String(open));
    panel.replaceChildren(...(open ? [...buttons.filter(([action]) => !(action in ZOOM_DAYS)).map(([, button]) => button), ...(days.length ? [row] : [])] : []));
    if (open) requestAnimationFrame(placeZoom); // once it is open, before it is painted
    if (open) hideToolTip(); // its button's own tip lies under the panel and would look out beside it
    if (open) zoomOpen = { panel, toggle, host };
    else if (zoomOpen?.panel === panel) zoomOpen = null;
  });
  // Opened by keyboard (a click without a press), the focus goes into the panel: other controls stand between the two.
  toggle.addEventListener("click", event => event.detail === 0 && requestAnimationFrame(() => panel.querySelector("button:not(:disabled)")?.focus()));
  // Its button hidden with its toolbar or resized with the text, and moved without a scroll: the chart or the page changed size.
  const moved = new ResizeObserver(placeZoom);
  for (const node of [toggle, host, document.documentElement]) moved.observe(node);
  const buttons = ZOOM_BUTTONS.map(([action, label, ...paths]) => {
    const button = toolButton(say(label), toolIcon(...paths));
    button.onclick = () => zoomAct(member, action);
    return [action, button];
  });
  if (reset) buttons.splice(3, 0, ["reset", Object.assign(resetZoomButton(), { onclick: reset })]); // beside Undo zoom, the other way back
  // Pan (#460) is a drag tool, chosen here and used on the plot: choosing it closes the panel, which lies over that plot. Closed, the
  // panel shows no state, so its button does: the tool's icon and name, not a colour alone.
  const panButton = toolButton(say("pan"), toolIcon(...PAN_ICON));
  buttons.push(["pan", panButton]);
  panButton.onclick = () => {
    pan.flip();
    panel.hidePopover();
    toggle.focus();
  };
  // A date axis' shortcuts (spec 0022 §3), in a row of their own under the icons: their names are their text. `w-0 min-w-full`: the
  // row is as wide as the icons and wraps inside, it never widens the panel.
  const days = !member.date ? [] : Object.entries(ZOOM_DAYS).map(([action, count]) => {
    const button = el("button", "btn btn-xs btn-ghost shrink-0");
    button.type = "button";
    button.textContent = action === "all" ? say("zoomAll") : say("zoomDays", { n: count });
    button.onclick = () => zoomAct(member, action);
    return [action, button];
  });
  const row = el("div", "flex w-0 min-w-full flex-wrap gap-1 border-t border-base-300 pt-1");
  row.append(...days.map(([, button]) => button));
  buttons.push(...days);
  const icons = [toolIcon(...ZOOM_ICON), toolIcon(...PAN_ICON)];
  const showPan = () => {
    const on = pan.on();
    const name = say(on ? "zoomPanOn" : "zoom");
    panButton.setAttribute("aria-pressed", String(on));
    panButton.classList.toggle("btn-active", on);
    toggle.setAttribute("aria-label", name);
    toggle.dataset.tip = name;
    toggle.classList.toggle("btn-active", on);
    toggle.replaceChildren(icons[Number(on)]);
  };
  member.fit = () => {
    const spans = member.spans();
    // Reset zoom and Pan work whenever the chart does, as the tools in a chart tile's toolbar.
    const off = buttons.map(([action]) => (action === "reset" || action === "pan" ? false : action === "undo" ? !zoomPast.get(member.slot)?.length : !zoomNext(member, action, spans)));
    // The keyboard does not stay on a button that switches off: the first of the panel that still works, else its Zoom button.
    if (off[buttons.findIndex(([, button]) => button === document.activeElement)]) (buttons.find((_, i) => !off[i])?.[1] ?? toggle).focus();
    buttons.forEach(([, button], i) => (button.disabled = off[i]));
    if (zoomOpen?.panel !== panel) return;
    // An empty chart has nothing to zoom: its panel closes. Otherwise it follows its button, which a refresh may have moved.
    if (Object.keys(spans).length) placeZoom();
    else panel.hidePopover();
  };
  member.fit();
  return showPan;
}
// A free chart with an author's own `dataZoom` keeps it as written (spec 0022 §5): the page links its window as before and adds
// no zoom buttons, history or windows of its own.
const authoredZoom = tile => !tile.preset && Boolean(tile.option?.dataZoom);
function zoomLink(tile, getChart) {
  // A chart without a linked axis is a slot of its own, outside the link: its windows are all local.
  const key = tile.zoomKey ? zoomSlot(filters, tile.zoomKey, tile.zoomKind) : Symbol(tile.id);
  const date = tile.zoomKind === "date";
  const axisOf = option => option?.[`${tile.zoomAxis}Axis`]?.[0];
  // The link's window in the axis' own values (a category's positions), undefined when the chart shows none of it.
  const valuesOf = (axis, window) => {
    if (axis.type !== "category") return date ? [Date.parse(window.start), Date.parse(window.end)] : [window.start, window.end];
    // Dated daily categories, in whatever order the rows come: the surviving days inside the window, as a refresh keeps them.
    const inside = v => v >= window.start && v <= window.end;
    const first = axis.data.findIndex(inside);
    return first < 0 ? undefined : [first, axis.data.findLastIndex(inside)];
  };
  const part = (dataZoomIndex, span) => (span ? { dataZoomIndex, startValue: span[0], endValue: span[1] } : { dataZoomIndex, start: 0, end: 100 });
  const whole = zoom => zoom.start === 0 && zoom.end === 100;
  // A gesture's window on the primary axis, as the chart shows it: null when it is whole, undefined when unknown. The link holds
  // start before end, whatever the order of the rows.
  const read = option => {
    const zoom = option?.dataZoom?.[zoomIndexIn(option, tile.zoomAxis)];
    if (!zoom) return undefined;
    if (whole(zoom)) return null;
    const axis = axisOf(option);
    let [start, end] = [zoom.startValue, zoom.endValue];
    if (axis.type === "category") [start, end] = [start, end].map(v => (typeof v === "number" ? axis.data[v] : v));
    else if (date) [start, end] = [start, end].map(dayOf);
    return start == null || end == null ? undefined : start <= end ? { start, end } : { start: end, end: start };
  };
  // A gesture's window goes into the link and to the group; true when it moved.
  const link = window => {
    if (window === undefined || canon(window) === canon(zoomNow(key))) return false;
    if (window) put(state.zoom, key, window);
    else delete state.zoom[key];
    sync();
    for (const peer of zoomViews.get(key)) if (peer !== member) peer.apply(window);
    return true;
  };
  // `open`: the marks of inputs that have not ended (a held pointer, a wheel burst), each read when a paint needs it.
  const member = { slot: key, axis: tile.zoomAxis, date, open: [] };
  if (!zoomViews.has(key)) zoomViews.set(key, new Set());
  zoomViews.get(key).add(member);
  if (authoredZoom(tile)) {
    return Object.assign(member, {
      // A peer applies a window silently (no event), so a window never travels back or starts a query.
      apply(window) {
        const chart = getChart();
        const option = chart?.getOption();
        const axis = axisOf(option);
        const index = zoomIndexIn(option, tile.zoomAxis);
        const span = !axis || index < 0 ? undefined : window ? valuesOf(axis, window) : null;
        if (span !== undefined) chart.dispatchAction({ type: "dataZoom", ...part(index, span) }, { silent: true });
      },
      publish() {
        if (link(read(getChart()?.getOption()))) zoomFit(key);
      },
      // After a paint: the link's window, if it has one.
      paint() {
        if (Object.hasOwn(state.zoom, key)) member.apply(state.zoom[key]);
      },
    });
  }
  // Spec 0022 §3, one truth per axis: besides the link's window (`state.zoom`) the page holds this chart's windows on its other axes
  // and each axis' whole extent. The chart is drawn from them after every paint; only a gesture, where it ends, is read from the chart.
  let own = {}; // {axis: window | null}: [low, high] on a number axis, the entries shown on a category axis (they survive a refresh by name)
  let axes = {}; // each zoomable axis at the last paint: {lo, hi, type, data, inverse}; lo and hi are what the unzoomed axis shows
  let seen; // the data range of each axis at the last paint
  // The window a gesture began from nothing draws itself the library's way: an axis is sized by the rows inside the other axis' window,
  // so a scatter fits y to the points in x. A window the page draws (a button, the link, a peer) is not such a gesture.
  let fitted = false;
  const calm = window => !window && !Object.values(own).some(Boolean);
  const place = (axis, held) => {
    if (axis.type !== "category") return held;
    const first = axis.data.findIndex(v => held.includes(v));
    return first < 0 ? undefined : [first, axis.data.findLastIndex(v => held.includes(v))];
  };
  const hold = (axis, [a, b]) => (axis.type === "category" ? axis.data.slice(a, b + 1) : [a, b]);
  // The days a date axis plots, in order (see zoomDays): the entries of a category axis that are days (a row without a date is none,
  // and the rows may come newest first), else the first and last day of the series' rows, which a fixed `min` or `max` does not move.
  const plotted = (name, axis) => {
    if (axis.type === "category") return axis.data.filter(v => /^\d{4}-\d\d-\d\d$/.test(v)).sort();
    let [lo, hi] = [Infinity, -Infinity];
    getChart().getModel().eachSeries(series => {
      const data = series.getData();
      if ((series.get(`${name}AxisIndex`) ?? 0) === 0) for (const dim of data.mapDimensionsAll(name)) [lo, hi] = (([a, b]) => [Math.min(lo, a), Math.max(hi, b)])(data.getDataExtent(dim));
    });
    return lo <= hi ? [dayOf(lo), dayOf(hi)] : [];
  };
  // The library sizes an axis by the rows inside the other axis' window, so it would clip or drop a window on y whenever x moves. While the
  // page draws a window on y, the x zoom therefore leaves the rows in (the plot clips them). A scatter's two number axes are each a window
  // of their own: a linked window on x leaves its y alone, until that window ends.
  const steady = (chart, option, window) => {
    const filterMode = !fitted && (((tile.zoomAxis === "y" || tile.preset === "scatter") && window) || own.y) ? "none" : "filter";
    if (option.dataZoom?.[0] && (option.dataZoom[0].filterMode ?? "filter") !== filterMode) chart.setOption({ dataZoom: [{ filterMode }, { filterMode }, {}] });
  };
  // The page's windows onto the chart, silently: no event, so nothing is read back from it.
  const draw = (window = zoomNow(key)) => {
    const chart = getChart();
    const option = chart?.getOption();
    if (!option?.dataZoom) return;
    const batch = [];
    const index = zoomIndexIn(option, tile.zoomAxis);
    const span = !axisOf(option) || index < 0 ? undefined : window ? valuesOf(axisOf(option), window) : null;
    if (span !== undefined) batch.push(part(index, span));
    for (const [name, held] of Object.entries(own)) {
      const [at, axis] = [zoomIndexIn(option, name), option[`${name}Axis`]?.[0]];
      const kept = at < 0 || !axis ? undefined : held ? place(axis, held) : null;
      if (kept !== undefined) batch.push(part(at, kept));
    }
    steady(chart, option, window);
    if (batch.length) chart.dispatchAction({ type: "dataZoom", batch }, { silent: true });
  };
  return Object.assign(member, {
    // The linked window on the primary axis, and with `local` (the chart the input was made on) its own other axes.
    // A gesture (Pan) is none of the page's windows: with no window on another axis, the axis that fits goes on fitting.
    apply(window, local, gesture) {
      own = { ...own, ...local };
      if (!calm(window) && !(gesture && calm())) fitted = false;
      draw(window);
    },
    local: () => own,
    // Reset zoom: every other axis whole.
    whole: () => Object.fromEntries(Object.keys(own).map(name => [name, null])),
    // A gesture on this chart (`event` is the library's): the axes it touched are read, the primary one into the link and to the group.
    publish(event) {
      const option = getChart()?.getOption();
      if (!option?.dataZoom) return;
      if (calm(zoomNow(key))) fitted = true;
      // The library's own slider and pinch name no component: they zoom x.
      const touched = new Set((event.batch ?? [event]).flatMap(({ dataZoomIndex }) => (dataZoomIndex == null ? ["x"] : ["x", "y"].filter(name => zoomOn(option.dataZoom[dataZoomIndex] ?? {}, name)))));
      for (const name of touched) {
        if (name === tile.zoomAxis) link(read(option));
        if (name === tile.zoomAxis || !axes[name]) continue;
        // In the axis' values, against its whole extent: the library's percentages count from the rows the other axis left in.
        const { startValue, endValue } = option.dataZoom[zoomIndexIn(option, name)];
        const [a, b] = [startValue, endValue].map(v => (typeof v === "string" ? axes[name].data.indexOf(v) : v));
        own = { ...own, [name]: a <= axes[name].lo && b >= axes[name].hi ? null : hold(axes[name], [a, b]) };
      }
    },
    // Each zoomable axis as the buttons read it.
    spans() {
      return Object.fromEntries(Object.entries(axes).map(([name, axis]) => {
        const primary = name === tile.zoomAxis;
        const held = primary ? zoomNow(key) : own[name];
        const [a, b] = !held ? [axis.lo, axis.hi] : (primary ? valuesOf(axis, held) : place(axis, held)) ?? [];
        return [name, { lo: axis.lo, hi: axis.hi, a, b, unit: axis.type === "category" ? 1 : primary && date ? DAY_MS : 0, flip: Boolean(axis.inverse), days: axis.days }];
      }));
    },
    // What a button's step [a, b] on an axis is to the page: the link's window, or this chart's own.
    windowOf(name, [a, b]) {
      const axis = axes[name];
      if (name !== tile.zoomAxis) return hold(axis, [a, b]);
      const [start, end] = axis.type === "category" ? [axis.data[a], axis.data[b]] : date ? [dayOf(a), dayOf(b)] : [a, b];
      return start <= end ? { start, end } : { start: end, end: start };
    },
    // After a paint, which leaves the chart unzoomed: each axis' whole extent is measured there, no row filtered out by the other
    // axis, and the page's windows are drawn. Another data range on the linked axis leaves nothing to undo; on another axis the
    // windows this chart kept for it are left out of Undo.
    paint() {
      const chart = getChart();
      const option = chart?.getOption();
      const was = axes;
      // shortcut: an axis' data range is read from the chart library's zoom proxy, which its public API does not expose; upgrade when it does.
      axes = Object.fromEntries(["x", "y"].flatMap(name => {
        const [index, axis] = [zoomIndexIn(option, name), option?.[`${name}Axis`]?.[0]];
        const extent = index < 0 ? undefined : chart.getModel().getComponent("dataZoom", index)?.getAxisProxy(name, 0)?._extent;
        return !extent || !axis || (axis.type === "category" && !Array.isArray(axis.data)) ? [] : [[name, { lo: extent[0], hi: extent[1], type: axis.type, data: axis.data, inverse: axis.inverse, days: date && name === tile.zoomAxis ? plotted(name, axis) : undefined }]];
      }));
      for (const name of Object.keys(axes)) if (name !== tile.zoomAxis && !(name in own)) own = { ...own, [name]: null };
      // A category window is the entries that are still there (a filter took the others): it never grows back, and with none left it ends.
      const cut = windows => {
        for (const [name, held] of Object.entries(windows)) {
          if (!held || (axes[name] ?? was[name])?.type !== "category") continue;
          const left = new Set(axes[name]?.type === "category" ? axes[name].data : []);
          const kept = held.filter(v => left.has(v));
          if (kept.length < held.length) windows = { ...windows, [name]: kept.length ? kept : null };
        }
        return windows;
      };
      own = cut(own);
      // The same for an input still going on: what the filter took is not the reader's step, and Undo never brings it back.
      for (const mark of member.open.map(get => get()).filter(Boolean)) mark.local = cut(mark.local);
      // A linked category axis holds days: its range is its ends. Another one's window is kept by entry, so every entry counts.
      const now = Object.fromEntries(Object.entries(axes).map(([name, axis]) => [name, canon(axis.type !== "category" ? [axis.lo, axis.hi] : name === tile.zoomAxis ? [axis.data[0], axis.data.at(-1)] : axis.data)]));
      const moved = ["x", "y"].filter(name => seen && seen[name] !== now[name]);
      seen = now;
      draw();
      if (moved.includes(tile.zoomAxis) || (moved.length && !tile.zoomAxis)) zoomForget(key);
      else if (moved.length) {
        const past = zoomPast.get(key) ?? [];
        for (const step of past) if (step.origin === member) step.local = undefined;
        // A step left with nothing to restore, its window being the one after it, is no step: Undo would change nothing.
        const kept = past.filter((step, i) => step.local || canon(step.window) !== canon(i + 1 < past.length ? past[i + 1].window : zoomNow(key)));
        if (kept.length < past.length) {
          zoomPast.set(key, kept);
          zoomFit(key);
        }
      }
      member.fit?.();
    },
    // After the chart library dropped its windows (a theme switch).
    redraw: () => draw(),
  });
}
// Spec 0013 §1: the page reads the build's normalized `select`, a map from role to target. A tile with `click` keeps its
// click (and its array form). Otherwise the brush presets brush `x` (and `y` on a scatter), and every other chart clicks the
// roles of its click columns, in order up to the first role `select` leaves out. Other roles only feed `excluded`.
// A brush needs the x target (a scatter adds y after it): a `y`-only mapping stays out of the brush, never read as an x span.
// Spec 0013 §2 (task 3): the other axis charts span the axis their category or value role draws: [role, axis, result column].
// A horizontal bar draws SQL `x` along its physical y, so its span is the `y` role there; a calendar spans its day cells.
const RANGE_SECOND = ["bar", "stacked-bar", "hbar"];
const SPAN_PRESETS = { bar: ["x", "x", "x"], "stacked-bar": ["x", "x", "x"], waterfall: ["x", "x", "x"], pareto: ["x", "x", "x"], candlestick: ["x", "x", "x"], heatmap: ["x", "x", "x"], boxplot: ["name", "x", "name"], histogram: ["x", "x", "lo"], hbar: ["y", "y", "x"], calendar: ["x", "calendar", "x"] };
// A legacy `click` tile keeps its click only. A chart without such an axis (pie, map, ...) has no span, and so no tool.
function spanAxes(tile) {
  if (tile.click != null) return [];
  // A line or area adds its physical y only for an explicit range target there (a legacy brush maps x alone).
  if (["line", "area", "scatter"].includes(tile.preset)) return tile.select?.x === undefined ? [] : ["x", "y"].slice(0, tile.preset === "scatter" || (tile.select.y !== undefined && brushKind(tile.select.y) === "range") ? 2 : 1).flatMap(role => (tile.select[role] === undefined ? [] : [{ target: tile.select[role], axis: role, column: role }]));
  const free = !tile.preset && tile.bind?.x !== undefined && [].concat(tile.option?.series ?? []).some(item => CARTESIAN.has(item.type));
  const [role, axis, column] = tile.preset ? SPAN_PRESETS[tile.preset] ?? [] : free ? ["x", "x", tile.bind.x] : [];
  if (tile.preset === "hbar" && tile.select?.y === undefined && tile.select?.x !== undefined && brushKind(tile.select.x) === "range") return [{ target: tile.select.x, axis: "x", column: "y" }]; // a numeric range alone spans the bars' own axis
  const first = role && tile.select?.[role] !== undefined ? [{ target: tile.select[role], axis, column }] : [];
  // Spec 0013 §2 (task 4): a heatmap, or a free chart with a bound y, that selects on y too is a rectangle over both axes.
  if (!first.length) return first;
  if (role === "x" && tile.select.y !== undefined && (tile.preset === "heatmap" || (free && tile.bind.y !== undefined))) return [...first, { target: tile.select.y, axis: "y", column: free ? tile.bind.y : "y" }];
  // A value-axis preset (bar, hbar, ...) whose other role is a range target adds that physical axis: a bar's y, an hbar's x.
  const other = { x: "y", y: "x" }[role];
  const target = tile.select?.[other];
  return RANGE_SECOND.includes(tile.preset) && target !== undefined && brushKind(target) === "range" ? [...first, { target, axis: other, column: other }] : first;
}
const brushTargets = tile => spanAxes(tile).map(span => span.target);
// Spec 0013 §2 (task 6): a free map with a `name` target selects regions by click, Rectangle and Lasso; the dimension, or undefined.
const regionTarget = tile => (tile.click == null && !tile.preset && [].concat(tile.option?.series ?? []).some(item => item.type === "map") ? tile.select?.name : undefined);
// The regions of the map series on screen that have a plotted row: [pixel of the region's centroid, that row's identity]. The centroid is the area-weighted mean of the
// embedded geometry's outer rings (holes ignored), projected by the series' own view, so it follows what is plotted.
// shortcut: planar mean in longitude/latitude, as the map's own projection is linear; upgrade with a projected map.
function regionCentroids(chart, rowOf) {
  const out = [];
  chart.getModel().eachSeries(series => {
    const geo = series.subType === "map" ? config.maps?.[series.get("map")] : null;
    if (!geo || !series.coordinateSystem?.dataToPoint) return;
    const data = series.getData();
    for (const { properties, geometry } of geo.features) {
      const at = data.indexOfName(properties.name); // an outline without a plotted row selects nothing
      const row = at < 0 ? undefined : rowOf(series, data.getRawIndex(at));
      if (!row) continue; // ECharts also lists unplotted regions, without a bound row
      let area = 0, x = 0, y = 0;
      for (const polygon of geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates) {
        const ring = polygon[0];
        for (let i = 0; i < ring.length; i++) {
          const [x0, y0] = ring[i], [x1, y1] = ring[(i + 1) % ring.length];
          const cross = x0 * y1 - x1 * y0;
          area += cross / 2; x += (x0 + x1) * cross; y += (y0 + y1) * cross;
        }
      }
      if (area) out.push([series.coordinateSystem.dataToPoint([x / (6 * area), y / (6 * area)]), row]);
    }
  });
  return out;
}
const CLICK_ROLE = { source: "x", target: "y", series: "color" };
// A horizontal bar draws SQL `y` along the physical x axis and SQL `x` along y (its `encode`): a role is the axis.
const clickRole = (tile, column) => {
  const role = CLICK_ROLE[column] ?? column;
  return tile.preset === "hbar" ? { x: "y", y: "x" }[role] ?? role : role;
};
const clickRoles = tile => (tile.preset ? config.presets[tile.preset].click.map(c => clickRole(tile, c)) : [tile.select?.x === undefined && tile.select?.name !== undefined ? "name" : "x"]);
// The [dimension, index of the preset's click column] pairs a click sets, each role keeping its own column.
const clickPairs = tile => {
  if (tile.click != null) return [].concat(tile.click).map((dim, i) => [dim, i]);
  // A line or area picks a point by an explicit dimension on x; a range or date there is brush-only, and so is the legacy `brush` (normalized to the same `select`).
  if (["line", "area", "scatter"].includes(tile.preset)) return tile.preset !== "scatter" && tile.brush === undefined && tile.select?.x !== undefined && brushKind(tile.select.x) === "dim" ? [[tile.select.x, 0]] : [];
  return clickRoles(tile).flatMap((role, i) => (tile.select?.[role] === undefined ? [] : [[tile.select[role], i]]));
};
const clickDims = tile => clickPairs(tile).map(([dim]) => dim);
const freeCartesian = tile => !tile.preset && tile.bind?.x !== undefined && [].concat(tile.option?.series ?? []).some(item => CARTESIAN.has(item.type));
const zoomable = tile => (["line", "area", "scatter"].includes(tile.preset) || freeCartesian(tile) || (tile.zoomAxis !== undefined && tile.type === "echarts")) && tile.zoom !== false;
// The local view's components: inside handles pinch, the slider pans/zooms x, and the third component is box-zoom's y axis.
const zoomParts = () => [
  { type: "inside", xAxisIndex: 0, zoomOnMouseWheel: false, moveOnMouseMove: false, moveOnMouseWheel: false },
  { type: "slider", xAxisIndex: 0, height: 20, bottom: 7 }, // the library draws the band below its move handle, 7 px under the given place: at 0 the low parts of the outline are cut off
  { type: "inside", yAxisIndex: 0, disabled: true, filterMode: "none" },
];
// The dimensions a chart's click and bound legend set (spec 0013 §2): with the span targets, what Clear selection clears.
const ownedDims = tile => [...new Set([...clickDims(tile), ...(tile.click == null && tile.select?.color !== undefined ? [tile.select.color] : [])])];
// The tool's Clear selection leaves a button that is about to switch off: focus goes to another control of the tile, else the tile's own host.
// Never a control that is switched off itself (Download while an export runs, #459): the focus would fall to the page.
function parkFocus(handle, ...others) {
  const next = [...others, handle.toolbar?.querySelector("select")].find(node => node && !node.disabled);
  if (next) return next.focus();
  handle.host.tabIndex = -1;
  handle.host.focus();
}
// A chart with a click or legend but no drag tool: the same named group, with Clear selection only (the shell's toolbar; none, no button).
// `zoom(bar)` adds a Vega tile's Zoom button after it, as on a chart tile.
function mountClear(handle, owned, zoom) {
  if (!handle.toolbar || (!owned.length && !zoom)) return;
  const bar = handle.toolbar.appendChild(el("div", "chart-actions flex shrink-0 flex-nowrap justify-end gap-1"));
  bar.setAttribute("role", "group");
  bar.setAttribute("aria-label", say("chartActions"));
  if (!owned.length) return void zoom(bar);
  const clear = bar.appendChild(toolButton(say("clearSelection"), toolIcon("M4 9V5h4M16 5h4v4M20 15v4h-4M8 19H4v-4", "M9 9l6 6M15 9l-6 6")));
  clear.onclick = () => {
    settleClick(true);
    owned.forEach(clearBrush);
    changed();
  };
  const sync = () => {
    const none = !owned.some(isBrushed);
    if (none && document.activeElement === clear) parkFocus(handle, bar.querySelector(":scope > button:not([data-edit]) ~ button:not([data-edit])")); // the Zoom button after it, when the tile has one
    clear.disabled = none;
  };
  brushTools.push(sync);
  sync();
  zoom?.(bar);
  return { bar, clear };
}
// Spec 0022 §2: one axis of a tile's edit model, or null when the form has nothing to change there: nothing selected, a
// sparse set, an open end, a set on a value axis. `names` are a category axis' values in its own order, a missing one (SQL
// NULL) as null; a value or time axis has none. `labels` name the slots where a slot without a category still has a name.
function editAxis(target, axis, names, labels) {
  const kind = brushKind(target);
  const { min, max } = rangeOf(state.ranges, target);
  if (!isBrushed(target) || (kind === "range" && (min == null || max == null))) return null;
  if (!names) {
    const [low, high] = kind === "date" ? [state.from, state.to].map(d => Date.parse(d)) : [Number(min), Number(max)];
    return kind !== "dim" && low <= high && Number.isFinite(low) && Number.isFinite(high) ? { target, axis, kind } : null;
  }
  // Vega holds a DATE on an ordinal or band axis as its UTC instant: the day it names, in every time zone.
  if (kind === "date") names = names.map(x => (typeof x === "number" && Math.abs(x) <= 8.64e15 ? dayOf(x) : x));
  // A set's slots hold the filter's own typed option, or none: SQL NULL is no option, whatever text another option has (`null`).
  const values = kind === "dim" ? names.map(x => (x == null ? undefined : optionOf(target, asOption(target, x)))) : null;
  const at = names.flatMap((x, i) => (values ? values[i] !== undefined && selected(state.dims, target).includes(values[i]) : inBrush(target, x)) ? [i] : []);
  // Never a sparse set as its bounding interval, nor a set the axis shows only part of.
  if (!at.length || at.at(-1) - at[0] !== at.length - 1 || (values && at.length !== selected(state.dims, target).length)) return null;
  if (!values) {
    // A range is edited on an ordered axis only, ascending or descending (`ORDER BY day DESC`): there the ends of a span are
    // its least and its greatest value. Every category must be a value of the range's kind: a missing or foreign one (NULL,
    // text) has no place in the order, and would hide an inversion or become a bound.
    const day = x => String(x).slice(0, 10);
    const ordered = x => x != null && (kind === "date" ? isoDate(day(x)) : (v => typeof v === "string" || Number.isFinite(v))(numeral(String(x))));
    if (!names.every(ordered)) return null;
    const less = (i, j) => (kind === "date" ? day(names[i]) < day(names[j]) : exact(numeral(String(names[i]))) < exact(numeral(String(names[j]))));
    if (!names.every((_, i) => !i || !less(i, i - 1)) && !names.every((_, i) => !i || !less(i - 1, i))) return null;
  }
  return { target, axis, kind, low: at[0], high: at.at(-1), labels: (labels ?? names).map(String), values, names };
}
// The open Edit selection form, placed like the Zoom panel: one at a time, at its button, closed with its chart out of sight.
let editOpen = null; // {panel, toggle, host, close}
const placeEdit = () => {
  if (!editOpen) return;
  const { panel, toggle, host, close } = editOpen;
  if (!toggle.offsetWidth || host.getBoundingClientRect().bottom <= 0 || toggle.getBoundingClientRect().top >= innerHeight) close();
  else placeAt(panel, toggle, (at, width) => at.right - width);
};
for (const type of ["scroll", "resize"]) addEventListener(type, placeEdit, { capture: true, passive: true });
// Escape closes the form before it does anything else, and only the form; the focus returns to its button.
addEventListener("keydown", event => {
  if (event.key !== "Escape" || !editOpen) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  editOpen.close();
}, true);
let editors = 0; // for the forms' ids
// Spec 0022 §2, #459: Edit selection, one form for both engines: a committed interval selection changed by keyboard or a
// single pointer. A tile has one edit model or none: `read()` gives it from the live chart and the filter state ({axes:
// [editAxis]}, null with nothing to edit), and it counts only while the chart shows the finished result of the current
// state (`ready`). The button, opening, staying open and Apply all ask that one model; a form whose model is no longer the
// one it opened on is dropped, never mapped onto the new one. Apply changes every axis in one change (`applyBrush`), or none.
function selectionEditor({ bar, after, handle, read }) {
  let ready = false; // the chart shows a finished paint of the current result
  let fill = null; // an ECharts paint under way: {installed, finished}; the model is published when both hold
  let held = ""; // the model the form opened on
  let fields = null; // the open form's inputs, per axis
  let parked = null; // the button that took the focus while this one was off
  const edit = toolButton(say("editSelection"), toolIcon("M4 20h4L19 9l-4-4L4 16z", "M13 7l4 4"));
  after.after(edit); // beside Clear selection
  edit.dataset.edit = "";
  edit.disabled = true;
  edit.setAttribute("aria-expanded", "false");
  // A top-layer panel like Zoom's: it lies over the plot, outside its events, moves nothing, and a press outside closes it.
  const panel = el("form", "m-0 w-72 max-w-[calc(100vw-1rem)] max-h-[calc(100vh-1rem)] overflow-y-auto flex-col gap-2 rounded-box border border-base-300 bg-base-100 p-2 text-base-content shadow-md open:flex print:hidden!");
  bar.after(panel);
  panel.popover = "auto";
  panel.noValidate = true; // refused beside the field, in the page's language
  panel.setAttribute("role", "group");
  panel.setAttribute("aria-label", say("editSelection"));
  edit.popoverTargetElement = panel;
  const model = () => (ready ? read() : null);
  // What the form offers and applies: the filter state, and per axis its target, committed bounds and ordered typed slots.
  const keyOf = now => heldKey() + JSON.stringify(now.axes.map(a => [a.target, a.axis, a.low, a.high, a.labels, a.values?.map(v => (v === undefined ? null : [typeof v, String(v)]))]));
  const close = () => {
    if (!fields) return;
    const inside = panel.contains(document.activeElement);
    panel.hidePopover();
    if (inside) edit.focus();
  };
  // The keyboard does not stay on a button that switches off: the nearest action of the group that works, and back once this one does.
  const park = () => {
    const next = [...bar.querySelectorAll(":scope > button")].filter(button => button !== edit && !button.disabled && button.offsetWidth).at(-1);
    if (!next) return parkFocus(handle);
    parked = next;
    next.focus();
    next.addEventListener("blur", () => (parked = null), { once: true });
  };
  const place = () => {
    const now = model();
    if (fields && (!now || keyOf(now) !== held)) close();
    if (!now && document.activeElement === edit) park();
    edit.disabled = !now;
    if (now && parked && document.activeElement === parked) edit.focus();
  };
  const build = now => {
    const id = `edit-selection-${++editors}`;
    fields = now.axes.map((a, i) => {
      const row = panel.appendChild(el("div", "flex flex-wrap items-end gap-1"));
      const range = rangeOf(state.ranges, a.target);
      const inputs = [["rangeMinimum", a.values ? a.low : a.kind === "date" ? state.from : range.min], ["rangeMaximum", a.values ? a.high : a.kind === "date" ? state.to : range.max]].map(([key, value], end) => {
        // The label beside its field, not around it: a list's entries are no part of its name.
        const field = row.appendChild(el("div", "flex min-w-0 flex-1 basis-28 flex-col gap-1 text-xs"));
        const label = field.appendChild(el("label", "wrap-anywhere", say(key, { name: a.target }))); // a long target name breaks, never clips
        const input = field.appendChild(el(a.values ? "select" : "input", `${a.values ? "select select-xs" : "input input-xs"} w-full min-w-0 border-base-content/70`));
        label.htmlFor = input.id = `${id}-${i}-${end}`;
        if (a.values) a.labels.forEach((name, at) => (input.appendChild(new Option(name, at)).disabled = a.values[at] === undefined));
        else if (a.kind === "date") input.type = "date";
        else input.inputMode = "decimal";
        input.value = String(value); // a range's own digits, as the state holds them
        return input;
      });
      // Why Apply changed nothing, and what to enter: beside its fields, announced.
      const problem = panel.appendChild(el("p", "m-0 text-xs"));
      problem.id = `${id}-${i}-problem`;
      problem.setAttribute("role", "alert");
      problem.hidden = true;
      return { inputs, problem };
    });
    const actions = panel.appendChild(el("div", "flex flex-wrap gap-1"));
    actions.appendChild(el("button", "btn btn-xs btn-primary", say("apply"))).type = "submit";
    const cancel = actions.appendChild(el("button", "btn btn-xs btn-ghost", say("cancel")));
    cancel.type = "button";
    cancel.onclick = close;
  };
  panel.addEventListener("beforetoggle", event => {
    if (event.newState !== "open") {
      fields = null;
      panel.replaceChildren();
      edit.setAttribute("aria-expanded", "false");
      if (editOpen?.panel === panel) editOpen = null;
      return;
    }
    const now = model();
    if (!now) return event.preventDefault();
    held = keyOf(now);
    build(now);
    edit.setAttribute("aria-expanded", "true");
    editOpen = { panel, toggle: edit, host: handle.host, close };
    hideToolTip(); // its button's own tip lies under the panel
    requestAnimationFrame(() => {
      placeEdit(); // once it is open, before it is painted
      fields?.[0].inputs[0].focus();
    });
  });
  const moved = new ResizeObserver(placeEdit);
  for (const node of [edit, handle.host, document.documentElement, panel]) moved.observe(node); // the panel too: a refusal makes it taller
  panel.onsubmit = event => {
    event.preventDefault();
    settleClick(true); // a table's row click that waits came first (#450): a change it makes ends this form
    const now = fields && model();
    if (!now || keyOf(now) !== held) return close(); // the live model again, before a field is read
    const selection = [];
    let refused = null;
    fields.forEach(({ inputs, problem }, i) => {
      const a = now.axes[i];
      const [low, high] = inputs.map(input => input.value.trim());
      let bad = null; // [input, message]
      let value = null;
      if (a.values) {
        if (Number(low) > Number(high)) bad = [inputs[0], say("minAboveMax")];
        else if (Number(low) !== a.low || Number(high) !== a.high) value = a.values.slice(Number(low), Number(high) + 1).filter(v => v !== undefined); // a slot without an option is skipped
        if (value && !value.length) value = null; // an empty set would clear the filter: never applied
      } else if (a.kind === "date") {
        const wrong = inputs.find(input => !isoDate(input.value));
        if (wrong) bad = [wrong, say("enterDate")];
        else if (low > high) bad = [inputs[0], say("minAboveMax")];
        else if (low !== state.from || high !== state.to) value = { from: low, to: high };
      } else {
        const [min, max] = [low, high].map(numeral);
        const wrong = inputs.find((_, end) => !(typeof [min, max][end] === "string" || Number.isFinite([min, max][end])));
        const range = rangeOf(state.ranges, a.target);
        if (wrong) bad = [wrong, say("enterNumber")];
        else if (exact(min) > exact(max)) bad = [inputs[0], say("minAboveMax")];
        else if (exact(min) != exact(range.min) || exact(max) != exact(range.max)) value = { min, max }; // a BigInt and a number compare by value
      }
      for (const input of inputs) {
        // Refused by more than colour: a heavier boundary, and the reason in words.
        input.classList.toggle("border-2", input === bad?.[0]);
        for (const attribute of ["aria-invalid", "aria-describedby"]) input.removeAttribute(attribute);
      }
      problem.textContent = bad?.[1] ?? "";
      problem.hidden = !bad;
      if (bad) {
        bad[0].setAttribute("aria-invalid", "true");
        bad[0].setAttribute("aria-describedby", problem.id);
        refused ??= bad[0];
      } else if (value) selection.push([a.target, value]);
    });
    if (refused) return refused.focus();
    close();
    if (selection.length) applyBrush(selection); // every axis in one change
  };
  // Every change of the filter state: the model is read again, and a form that opened on another one is closed.
  brushTools.push(place);
  const stale = () => {
    ready = false;
    fill = null;
    place();
  };
  const done = () => {
    if (!fill?.installed || !fill.finished) return;
    fill = null;
    ready = true;
    place();
  };
  return {
    place, // the live chart changed without a query (a Vega control of its own): the model is read again
    stale, // a query for this tile is asked for or begins, or its paint failed: no model until a paint finishes
    publish() { // the chart shows the finished result of the current state
      fill = null;
      ready = true;
      place();
    },
    // ECharts paints over several frames: armed just before `setOption`, the model counts once the option, the page's zoom and
    // inspection are installed and the chart has reported that paint `finished`, in either order.
    arm() {
      stale();
      fill = { installed: false, finished: false };
    },
    installed() {
      if (fill) fill.installed = true;
      done();
    },
    finished() {
      if (fill) fill.finished = true;
      done();
    },
  };
}
// The dashboard's filter state by meaning, without the zoom windows: a drag that began on another one is stale, also when
// the newer filter is not its own target (it changes the rows it was read from).
const heldKey = () => canon(filterSnapshot());
// Spec 0022 §2, #458: one axis of a selection a drag can move or resize: the form's edit model of it (`editAxis`) with its
// place on the plot, in whole units (a category slot, a UTC day, a number). `cell(i)` gives a category's two pixel edges;
// `px(value)`, `perPixel` (signed, values per pixel, the mean over the plot: two neighbouring pixels of a short window over
// large numbers are one double) and `extent` (the plotted data's ends, where a move stops) describe a value or time axis.
// shortcut: one `perPixel` for the axis, so a log axis moves by its mean scale; upgrade when a preset draws one.
function dragAxis({ target, axis, kind, names, values, labels, low: first, high: last }, { cell, px, perPixel, extent }) {
  const { min, max } = rangeOf(state.ranges, target);
  if (names) {
    const pitch = names.length > 1 ? Math.abs(cell(1)[0] - cell(0)[0]) : Math.abs(cell(0)[1] - cell(0)[0]);
    const sign = names.length > 1 && cell(1)[0] < cell(0)[0] ? -1 : 1;
    const day = x => String(x).slice(0, 10);
    // A range's categories are ordered, ascending or descending (`editAxis`): the ends of a span are its least and its greatest value.
    const up = values || names.length < 2 || (kind === "date" ? day(names[0]) <= day(names.at(-1)) : exact(numeral(String(names[0]))) <= exact(numeral(String(names.at(-1)))));
    const [least, most] = kind === "date" ? [state.from, state.to] : [min, max];
    // The pair a span stands for, [least, greatest]. A bound that did not move keeps the state's own value: its exact
    // digits, a day the axis has no category for.
    const pair = (a, b) => {
      const [lo, hi] = up ? [a, b] : [b, a];
      const [from, to] = up ? [first, last] : [last, first];
      return [lo === from ? least : names[lo], hi === to ? most : names[hi]].map(x => (kind === "date" ? day(x) : x));
    };
    return {
      target, axis, low: first, high: last, sign, min: 0, max: names.length - 1,
      at: (a, b) => (sign > 0 ? [Math.min(...cell(a)), Math.max(...cell(b))] : [Math.max(...cell(a)), Math.min(...cell(b))]),
      mark: i => (cell(i)[0] + cell(i)[1]) / 2,
      step: d => (pitch ? Math.round(d / pitch) : 0),
      // A set is its slots' own options; a slot without one (SQL NULL) is skipped, as the form does.
      value: (a, b) => (values ? values.slice(a, b + 1).filter(v => v !== undefined) : (([from, to]) => (kind === "date" ? { from, to } : { min: from, max: to }))(pair(a, b))),
      texts: (a, b) => (values ? [labels[a], labels[b]] : pair(a, b).map(x => String(kind === "range" ? numeral(String(x)) : x))), // as `applyBrush` writes them
    };
  }
  const day = kind === "date";
  const [low, high] = day ? [state.from, state.to].map(d => Date.parse(d) / DAY_MS) : [Number(min), Number(max)];
  const per = Math.abs(perPixel);
  if (!(per > 0) || !Number.isFinite(per)) return null;
  const [least, most] = extent.every(Number.isFinite) ? extent : [NaN, NaN];
  // A delta is never finer than the decimal step a double of the bounds' size still tells apart: 1 at 10^15, 0.001 at
  // 10^12, none near 0.
  const finest = 10 ** Math.ceil(Math.log10(2 ** (Math.floor(Math.log2(Math.max(Math.abs(low), Math.abs(high)))) - 52)));
  const pair = (a, b) => (day ? [a, b].map(v => dayOf(v * DAY_MS)) : [a === low ? min : a, b === high ? max : b]); // an unmoved bound keeps its own digits
  return {
    target, axis, low, high, sign: perPixel < 0 ? -1 : 1,
    min: day ? Math.floor(least / DAY_MS) : least, max: day ? Math.floor(most / DAY_MS) : most,
    // A day span is drawn to the end of its last day (`brushSpan`); the day itself is plotted at its start.
    at: (a, b) => (day ? [px(a * DAY_MS), px((b + 1) * DAY_MS - 1)] : [px(a), px(b)]),
    mark: v => px(day ? v * DAY_MS : v),
    // One snapped delta for the gesture: whole days, or the drag's own number precision (`editDelta`).
    step: d => (day ? Math.round((d * per) / DAY_MS) : editDelta(d * per, Math.max(per, finest / 2))),
    value: (a, b) => (([from, to]) => (day ? { from, to } : { min: from, max: to }))(pair(a, b)),
    texts: (a, b) => pair(a, b).map(x => String(day ? x : numeral(String(x)))), // as `applyBrush` writes them
  };
}
const GRIP = [6, 24]; // a painted grip in CSS pixels, along its axis and across it (ADR 0007: a 24 px target with the pointer's own reach)
// Spec 0022 §2, #458: the page's own drag on a committed interval selection, one gesture and one preview for both engines.
// `read()` gives {area: the plot's rectangle, axes: [dragAxis]} in `plot`'s pixels, or null with nothing to edit; `on()` says
// whether the drag tool is active; `tips()` are the chart's own tooltip nodes, wherever they are mounted; `control(event)`
// is true on a legend or another control drawn in the plot, where the selection has no part; `own()` tells the chart that
// a press is the page's edit and returns what gives the drag back once that pointer is released. One hit map
// (`mapOf`) paints the frame and its grips, gives the cursor and decides the press, whose action is locked until it ends:
// two resize strips that meet resize both bounds, one strip or a painted grip one bound, the rest of the frame moves the
// selection and the rest of the plot draws a new one (the caller's own brush). The preview filters nothing; the release
// applies every axis in one change (`applyBrush`), or none.
function selectionDrag({ plot, read, on = () => true, tips = () => [], control = () => false, own = () => () => {} }) {
  const frame = el("div", "pointer-events-none absolute border-2 border-primary");
  const grips = Array.from({ length: 4 }, () => el("i", "pointer-events-none absolute border-2 border-base-content bg-base-100")); // told by shape, on the design's text colour
  const band = el("div", "pointer-events-none absolute border-2 border-dashed border-primary bg-primary/15");
  const chip = el("div", "pointer-events-none absolute z-10 max-w-full rounded-field bg-neutral px-1.5 py-0.5 text-xs text-neutral-content tabular-nums");
  for (const node of [frame, ...grips, band, chip]) node.hidden = true;
  const limits = (area, axis) => (axis === "y" ? [area.y, area.y + area.height] : [area.x, area.x + area.width]);
  const other = axis => (axis === "y" ? "x" : "y");
  // An interval along its axis in screen order, clipped to the plot; a point or a sliver gets 4 px, fitted inward. Null: out of the window.
  const spanOf = (a, area, values) => {
    const [a0, a1] = limits(area, a.axis);
    const [e0, e1] = a.at(...values).sort((p, q) => p - q);
    if (!(e1 >= a0 && e0 <= a1)) return null;
    const [s0, s1] = [Math.max(e0, a0), Math.min(e1, a1)];
    if (s1 - s0 >= 4) return [s0, s1];
    const centre = Math.min(Math.max((s0 + s1) / 2, a0 + 2), a1 - 2);
    return [centre - 2, centre + 2];
  };
  // The rectangle the intervals draw; an axis without an interval spans the plot.
  const boxOf = (now, values) => {
    const box = { x: limits(now.area, "x"), y: limits(now.area, "y") };
    for (const [i, a] of now.axes.entries()) {
      const span = spanOf(a, now.area, values[i]);
      if (!span) return null;
      box[a.axis] = span;
    }
    return box;
  };
  const lay = (node, { x, y }) => {
    node.hidden = false;
    Object.assign(node.style, { left: `${x[0]}px`, top: `${y[0]}px`, width: `${x[1] - x[0]}px`, height: `${y[1] - y[0]}px` });
  };
  // The one hit map: the frame (`box`) and its resize targets, each {axis, part: the bound, rect, grip: painted}.
  // Per axis, a bound whose plotted value the window cuts off is no end: nothing resizes there. A strip reaches inward from
  // a real end, 12 px or through the end's own day or category plus 2 px. Strips that would touch the frame's central
  // 24 px make the axis compact: it has no strips, the frame moves, and a bound resizes on its painted grip alone. A grip
  // stands on its edge's middle, moved into the plot; it is left out where its side is shorter than it, where it comes
  // within 1 px of the frame's middle or of a single value's own place, and where it would overlap another bound's target.
  const mapOf = now => {
    const box = boxOf(now, now.axes.map(a => [a.low, a.high]));
    if (!box) return null;
    const targets = [];
    for (const a of now.axes) {
      const [a0, a1] = limits(now.area, a.axis);
      const [s0, s1] = box[a.axis];
      const middle = (s0 + s1) / 2;
      const ends = [0, 1].flatMap(far => {
        const part = Boolean(far) === a.sign > 0 ? "high" : "low";
        const mark = a.mark(a[part]);
        // In the window or not, to the rounding of a double: an end the window cuts off by a fraction of a pixel is cut off.
        return mark >= a0 - 1e-6 && mark <= a1 + 1e-6 ? [{ part, mark: Math.min(Math.max(mark, a0), a1), edge: far ? s1 : s0, far }] : [];
      });
      const strips = ends.map(end => {
        const depth = Math.max(12, Math.abs(end.mark - end.edge) + 2);
        return { ...end, reach: end.far ? [end.edge - depth, end.edge] : [end.edge, end.edge + depth] };
      });
      const side = box[other(a.axis)];
      const compact = a.low === a.high || strips.some(strip => strip.reach[1] >= middle - 12 && strip.reach[0] <= middle + 12);
      if (!compact) for (const strip of strips) targets.push({ axis: a.axis, part: strip.part, rect: { [a.axis]: strip.reach, [other(a.axis)]: side } });
      if (side[1] - side[0] < GRIP[1] || a1 - a0 < GRIP[0]) continue;
      const across = (side[0] + side[1]) / 2;
      for (const end of ends) {
        const centre = Math.min(Math.max(end.edge, a0 + GRIP[0] / 2), a1 - GRIP[0] / 2);
        const reach = [centre - GRIP[0] / 2, centre + GRIP[0] / 2];
        const clear = at => reach[1] < at - 1 || reach[0] > at + 1;
        if (clear(middle) && (a.low !== a.high || clear(end.mark))) targets.push({ axis: a.axis, part: end.part, grip: true, rect: { [a.axis]: reach, [other(a.axis)]: [across - GRIP[1] / 2, across + GRIP[1] / 2] } });
      }
    }
    const meet = (p, q) => p.x[0] < q.x[1] && p.x[1] > q.x[0] && p.y[0] < q.y[1] && p.y[1] > q.y[0];
    return { box, targets: targets.filter(t => !t.grip || !targets.some(o => (o.axis !== t.axis || o.part !== t.part) && meet(t.rect, o.rect))) };
  };
  // The pointer in `plot`'s pixels, or null outside the plot's rectangle. A pointer reported in whole pixels is in the plot
  // on the pixel that encloses a fractional limit, and counts as on the limit there; nothing else is widened.
  const pointOf = (event, area) => {
    const box = plot.getBoundingClientRect();
    const point = [];
    for (const [client, origin, from, size] of [[event.clientX, box.left, area.x, area.width], [event.clientY, box.top, area.y, area.height]]) {
      const [near, far] = [origin + from, origin + from + size];
      const whole = Number.isInteger(client);
      if (client < (whole ? Math.floor(near) : near) || client > (whole ? Math.ceil(far) : far)) return null;
      point.push(Math.min(Math.max(client, near), far) - origin);
    }
    return point;
  };
  // What a press at a point does, per axis: "low" or "high" (that bound is resized) or "move"; null where the selection has no part.
  const partsAt = (now, map, [x, y]) => {
    const inside = rect => x >= rect.x[0] && x <= rect.x[1] && y >= rect.y[0] && y <= rect.y[1];
    const strips = map.targets.filter(t => !t.grip && inside(t.rect));
    const hits = strips.length ? strips : map.targets.filter(t => t.grip && inside(t.rect)).slice(0, 1);
    if (!hits.length && !inside(map.box)) return null;
    return now.axes.map(a => hits.find(t => t.axis === a.axis)?.part ?? "move");
  };
  const cursorOf = (now, parts) => {
    const ends = parts.flatMap((part, i) => (part === "move" ? [] : [now.axes[i]]));
    // A corner's diagonal: whether both ends lie on the near (left, top) or both on the far side of the screen.
    const far = parts.map((part, i) => (part === "high") === now.axes[i].sign > 0);
    return ends.length > 1 ? (far[0] === far[1] ? "nwse" : "nesw") : ends.length ? ends[0].axis : "move";
  };
  let shown = null; // {now, map} the frame was last placed for: the hover reads it, a press reads the chart again
  let stop = null; // ends the gesture in progress
  let held = ""; // the filter state the gesture began on
  let dragged = false;
  const gone = () => !plot.getClientRects().length;
  const place = () => {
    const now = on() ? read() : null;
    const map = now && mapOf(now);
    shown = map ? { now, map } : null;
    if (map && !frame.isConnected) plot.append(frame, ...grips, band, chip); // the chart library empties its node when it starts
    frame.hidden = true;
    if (map) lay(frame, map.box);
    const painted = map ? map.targets.filter(t => t.grip) : [];
    grips.forEach((grip, i) => {
      grip.hidden = true;
      if (painted[i]) lay(grip, painted[i].rect);
    });
  };
  // The pointer over the selection shows what a drag there would do.
  plot.addEventListener("pointermove", event => {
    if (stop) return;
    const point = shown && pointOf(event, shown.now.area);
    const parts = point && partsAt(shown.now, shown.map, point);
    if (parts && !control(event)) plot.dataset.drag = cursorOf(shown.now, parts);
    else delete plot.dataset.drag;
  });
  plot.addEventListener("pointerleave", () => !stop && delete plot.dataset.drag);
  // A drag is never also a click.
  plot.addEventListener("pointerdown", event => {
    if (event.isPrimary) dragged = false;
  }, true);
  document.addEventListener("keydown", event => event.key === "Escape" && stop?.());
  // A primary press on the selection begins its edit: true, and the gesture is the page's.
  const press = event => {
    if (!event.isPrimary || event.button !== 0 || !on()) return false;
    const now = read();
    const map = now && mapOf(now);
    const start = map && pointOf(event, now.area);
    const parts = start && partsAt(now, map, start);
    if (!parts) return false;
    stop?.();
    held = heldKey();
    // The chart's own drag is off until this pointer is released (or its release is found lost), also after Escape.
    const free = own();
    const released = e => {
      if (e.pointerId !== event.pointerId || (e.type === "pointermove" && e.buttons & 1)) return;
      for (const type of ["pointerup", "pointercancel", "pointermove"]) removeEventListener(type, released, true);
      setTimeout(free); // after the release's own mouse events
    };
    for (const type of ["pointerup", "pointercancel", "pointermove"]) addEventListener(type, released, true);
    plot.dataset.drag = cursorOf(now, parts); // the locked action, wherever the pointer goes
    const moving = parts.every(part => part === "move");
    const local = e => {
      const box = plot.getBoundingClientRect();
      return [e.clientX - box.left, e.clientY - box.top];
    };
    // Each axis by one snapped delta: a move keeps the width and stops at the data's edge, an end never passes the other.
    const valuesAt = point => now.axes.map((a, i) => {
      const d = a.step((point[a.axis === "y" ? 1 : 0] - start[a.axis === "y" ? 1 : 0]) * a.sign);
      const [least, most] = [Math.min(a.low, a.min), Math.max(a.high, a.max)].map((v, k) => (Number.isFinite(v) ? v : [a.low, a.high][k]));
      // Sums in decimal (`plus`): the same delta on both bounds keeps the width, and the data's ends count only where they
      // limit the move. A bound without a double (it would be 0, or infinite) leaves the selection as it is.
      const by = moving ? Math.min(Math.max(d, plus(least, -a.low)), plus(most, -a.high)) : d;
      const to = moving ? [plus(a.low, by), plus(a.high, by)] : parts[i] === "low" ? [Math.min(Math.max(plus(a.low, d), least), a.high), a.high] : parts[i] === "high" ? [a.low, Math.max(Math.min(plus(a.high, d), most), a.low)] : [a.low, a.high];
      return to.every(Number.isFinite) ? to : [a.low, a.high];
    });
    const hidden = new Set(); // the chart's own tooltips, out of the preview's way while it is held
    const noSelect = e => e.preventDefault();
    // A second contact anywhere on the page drops the preview; the release that follows applies nothing and is no click.
    const second = e => {
      if (e.isPrimary) return;
      dragged = true;
      stop();
    };
    const move = e => {
      if (e.pointerId !== event.pointerId) return;
      if (!(e.buttons & 1) || gone()) return void stop(); // the release was lost, or a tab change hid the tile: nothing is written
      const point = local(e);
      dragged ||= Math.hypot(point[0] - start[0], point[1] - start[1]) > MIN_DRAG; // up to it the gesture is a click
      if (!dragged) return;
      for (const tip of tips()) {
        tip.setAttribute("data-drag-held", ""); // app.css
        hidden.add(tip);
      }
      const values = valuesAt(point);
      const box = boxOf(now, values);
      band.hidden = chip.hidden = true;
      if (!box) return;
      lay(band, box);
      // The endpoints as text; two axes are told apart by their targets' names. A long name wraps inside the chip, also unbroken.
      chip.replaceChildren(...now.axes.map((a, i) => {
        const line = el("div", "flex flex-wrap gap-x-1");
        const [low, high] = a.texts(...values[i]);
        line.append(...(now.axes.length > 1 ? [el("span", "min-w-0 wrap-anywhere", `${a.target}:`)] : []), el("span", "min-w-0 wrap-anywhere", low), "–", el("span", "min-w-0 wrap-anywhere", high));
        return line;
      }));
      chip.style.left = "0"; // measured with the plot's whole width to wrap in
      chip.hidden = false;
      const above = box.y[0] - chip.offsetHeight - 4;
      Object.assign(chip.style, { left: `${Math.max(0, Math.min(box.x[0], plot.clientWidth - chip.offsetWidth))}px`, top: `${above >= 0 ? above : box.y[0] + 4}px` });
    };
    const end = e => {
      if (e.pointerId !== event.pointerId) return; // another contact neither applies nor ends this drag
      const fresh = heldKey() === held;
      stop();
      if (e.type !== "pointerup" || !dragged || !fresh || gone()) return; // a newer change of the filters wins
      const values = valuesAt(local(e));
      const selection = now.axes.flatMap((a, i) => {
        if (values[i][0] === a.low && values[i][1] === a.high) return [];
        const value = a.value(...values[i]);
        return Array.isArray(value) && !value.length ? [] : [[a.target, value]]; // an empty set would clear the filter: never applied
      });
      if (selection.length) applyBrush(selection); // every axis in one change
    };
    stop = () => {
      removeEventListener("pointermove", move);
      removeEventListener("pointerup", end);
      removeEventListener("pointercancel", end);
      document.removeEventListener("selectstart", noSelect);
      document.removeEventListener("pointerdown", second, true);
      for (const tip of hidden) tip.removeAttribute("data-drag-held"); // hover is the chart's again
      delete plot.dataset.drag;
      band.hidden = chip.hidden = true;
      stop = null;
    };
    addEventListener("pointermove", move);
    addEventListener("pointerup", end);
    addEventListener("pointercancel", end);
    document.addEventListener("selectstart", noSelect);
    document.addEventListener("pointerdown", second, true);
    return true;
  };
  // Every change of the filter state: a gesture that began on another state is dropped, and the frame follows.
  brushTools.push(() => {
    if (stop && (heldKey() !== held || gone())) stop();
    place();
  });
  return { place, press, inPlot: (event, area) => Boolean(pointOf(event, area)), dragged: () => dragged, busy: () => Boolean(stop) };
}
// `rowOf(series, rawIndex)`: the mark's bound source row (rawIndex is not renumbered by a local zoom), as the chart painted it.
function mountTools(tile, handle, getChart, rowOf = () => undefined) {
  const host = handle.host;
  const spans = spanAxes(tile);
  const targets = spans.map(span => span.target);
  const regions = regionTarget(tile); // a map's `name` dimension: Rectangle and Lasso select its regions
  const lasso = tile.lasso ?? regions; // spec 0013 §4: the dimension whose key set a lasso selects
  const marked = [...new Set([...targets, ...(lasso ? [lasso] : []), ...ownedDims(tile)])]; // what Clear selection clears
  const onY = spans.length === 1 && spans[0].axis === "y";
  const days = spans.length === 1 && spans[0].axis === "calendar"; // a day span runs from the start day to the end day, in both directions // a horizontal bar's categories run down the plot
  const zoom = zoomable(tile);
  const link = zoom ? zoomLink(tile, getChart) : null;
  const managed = zoom && !authoredZoom(tile); // the page's own zoom: buttons, steps and Undo (spec 0022 §3)
  const frame = host.appendChild(el("div", "relative flex size-full flex-col"));
  // Spec 0022 §4: the guide of a chart with a linked date or number axis. Beside the plot, not in it: the plot is one image to a
  // screen reader. A value axis over categories (a bar's) has none.
  if (link && tile.zoomAxis) {
    const [name, across] = [`${tile.zoomAxis}Axis`, `${{ x: "y", y: "x" }[tile.zoomAxis]}Axis`];
    const finder = { [`${name}Index`]: 0 };
    const isDay = v => /^\d{4}-\d\d-\d\d$/.test(v);
    const model = () => getChart()?.getModel();
    // A category axis' entries (a line's days), null on a time or value axis.
    const entries = () => (axis => (axis?.get("type") === "category" ? [].concat(axis.get("data") ?? []) : null))(model()?.getComponent(name, 0));
    let index = { of: null, at: new Map() }; // each entry's position, for the entries it was read from
    // What the axis' scale shows, in its own values (a category axis' positions): the window, exactly.
    const shown = () => model()?.getComponent(name, 0)?.axis?.scale.getExtent() ?? [];
    const guide = guideMount(tile, frame, link, {
      rect: () => area(),
      coords() {
        const days = entries();
        if (!model()?.getComponent(name, 0)) return [];
        if (days) return link.date ? days.filter(isDay).map(day => Date.parse(day)) : [];
        const named = model().getComponent(across, 0)?.get("type") === "category";
        const out = [];
        // Every point of the series the reader sees, also those outside the window: a legend-hidden series is none of them, nor
        // are bars on plain categories, nor a row that draws no point (it has no value on the other axis).
        model().eachSeries(series => {
          if (series.coordinateSystem?.type !== "cartesian2d" || (series.get(`${name}Index`) ?? 0) !== 0 || (named && series.subType === "bar")) return;
          const data = series.getRawData();
          const other = data.mapDimensionsAll({ x: "y", y: "x" }[tile.zoomAxis]);
          for (const dim of data.mapDimensionsAll(tile.zoomAxis)) data.each([dim, ...other], (v, ...rest) => rest.every(o => o != null && o === o) && out.push(v)); // the last is the row's number
        });
        return out;
      },
      at(value) {
        const days = entries();
        if (days && index.of !== model().getComponent(name, 0).get("data")) index = { of: model().getComponent(name, 0).get("data"), at: new Map(days.map((day, i) => [day, i])) };
        // A day axis has a place for its own days only: a day it has no row for, or a time of day, has none.
        const on = !days ? value : link.date && value % DAY_MS === 0 ? index.at.get(dayOf(value)) : undefined;
        const [low, high] = shown();
        const at = on >= low && on <= high ? getChart().convertToPixel(finder, on) : NaN;
        return Number.isFinite(at) ? at : undefined;
      },
      span: () => (entries() ? null : (ends => (ends.every(Number.isFinite) ? ends : null))(shown())),
      value(pixel) {
        const days = entries();
        const on = getChart().convertFromPixel(finder, pixel);
        return !days ? on : isDay(days[Math.round(on)]) ? Date.parse(days[Math.round(on)]) : NaN;
      },
      // An axis tooltip draws its line on the chart's base axis, which may be the other one (a line of numbers over names): the
      // plot under the pointer keeps that one line. A tooltip whose pointer is `none` draws no line, and one that opens on a click
      // only draws it once clicked, until the pointer leaves.
      own() {
        const tooltip = model().getComponent("tooltip");
        if (tooltip?.get("show") === false || tooltip?.get("trigger") !== "axis" || tooltip.get(["axisPointer", "type"]) === "none") return false;
        const on = model().getComponent("axisPointer")?.get("triggerOn") || tooltip.get("triggerOn") || "mousemove|click"; // as the library reads it
        return on.includes("mousemove") || [name, across].some(axis => model().getComponent(axis, 0)?.get(["axisPointer", "status"]) === "show");
      },
      calm() {
        getChart()?.dispatchAction({ type: "hideTip" }); // the pointer's chart may be gone by the time a peer's keys call
        getChart()?.dispatchAction({ type: "updateAxisPointer", currTrigger: "leave" });
      },
    });
    const paint = link.paint;
    let wired = null; // the chart whose events the guide follows
    link.paint = () => {
      paint();
      const chart = getChart();
      if (chart && wired !== chart) {
        wired = chart;
        chart.on("rendered", guide.place);
        for (const type of ["legendselectchanged", "legendselectall", "legendinverseselect"]) chart.on(type, guide.stale);
      }
      guide.painted();
    };
    link.failed = guide.failed;
  }
  // In the shell's toolbar beside the heading, outside the plot; a handle without one keeps an overlay (above the no-data text, so the tile keeps its design height).
  const bar = handle.toolbar ? handle.toolbar.appendChild(el("div", "chart-actions flex shrink-0 flex-nowrap justify-end gap-1")) : frame.appendChild(el("div", "absolute right-0 top-0 z-10 flex justify-end gap-1"));
  bar.setAttribute("role", "group");
  bar.setAttribute("aria-label", say("chartActions"));
  const plot = frame.appendChild(el("div", "relative min-h-0 flex-1"));
  // A selection frame with corner ticks, a zoom frame with a plus, and the selection frame struck through.
  // Two targets make the drag a Rectangle over both axes.
  const select = targets.length ? bar.appendChild(toolButton(targets.length > 1 ? say("rectangle") : say("selectRange"), targets.length > 1 ? toolIcon("M5 6h14v12H5z") : toolIcon("M4 9V5h4M16 5h4v4M20 15v4h-4M8 19H4v-4"))) : null;
  const rectButton = regions ? bar.appendChild(toolButton(say("rectangle"), toolIcon("M5 6h14v12H5z"))) : null;
  const lassoButton = lasso ? bar.appendChild(toolButton(say("lasso"), toolIcon("M12 5c5 0 8 2 8 5s-3 5-8 5c-1 0-2 0-3-.3", "M9 14.7c-1.5 1-1 3 .5 4.3 1 .9 2.500.5 2.500-1"))) : null;
  const box = zoom ? bar.appendChild(toolButton(say("zoomBox"), toolIcon("M4 5h16v14H4z", "M9 12h6M12 9v6"))) : null;
  const reset = zoom ? bar.appendChild(resetZoomButton()) : null;
  const clear = marked.length ? bar.appendChild(toolButton(say("clearSelection"), toolIcon("M4 9V5h4M16 5h4v4M20 15v4h-4M8 19H4v-4", "M9 9l6 6M15 9l-6 6"))) : null;
  // Zoom and its panel last, so Tab still goes from Reset zoom to Clear selection. Pan is one more drag tool, chosen in that panel:
  // another tool replaces it, and switched off it gives the drag back to the tool it took it from.
  const showPan = managed ? zoomButtons(bar, link, host, undefined, {
    on: () => active === "pan",
    flip() {
      [active, replaced] = active === "pan" ? [replaced, "none"] : ["pan", active];
      sync();
      mover?.place();
    },
  }) : null;
  let active = targets.length ? "select" : regions ? "none" : lasso ? "lasso" : "box"; // a map clicks and roams until a tool is chosen // Select range wins by default; without brush, Lasso, then Zoom box.
  let replaced = "none"; // the tool Pan was chosen over
  const sync = () => {
    showPan?.();
    for (const [button, tool] of [[select, "select"], [rectButton, "rect"], [lassoButton, "lasso"], [box, "box"]]) {
      if (!button) continue;
      button.setAttribute("aria-pressed", String(active === tool));
      button.classList.toggle("btn-active", active === tool);
    }
    plot.style.touchAction = active === "select" ? (targets.length > 1 ? "none" : "pan-y") : active === "box" || active === "lasso" || active === "rect" || active === "pan" ? "none" : "pan-y";
    // A drag pans x only while neither rectangle tool owns it.
    if (zoom && !tile.option?.dataZoom) getChart()?.setOption({ dataZoom: [{ moveOnMouseMove: active === "none" }, {}, {}] });
    // A drag belongs to Rectangle and Lasso while one is chosen; the map's own roam (as configured) returns with no tool.
    if (regions) getChart()?.setOption({ series: [].concat(tile.option.series).map(item => (item.type === "map" ? { roam: active === "none" ? item.roam ?? false : false } : {})) });
    if (!marked.length) return;
    const none = !marked.some(isBrushed);
    if (none && document.activeElement === clear) parkFocus(handle, select, rectButton, lassoButton, box, reset); // the keyboard does not stay on a button that switches off
    clear.disabled = none;
  };
  const choose = tool => {
    active = active === tool ? "none" : tool;
    sync();
    mover?.place();
  };
  if (select) select.onclick = () => choose("select");
  if (rectButton) rectButton.onclick = () => choose("rect");
  if (lassoButton) lassoButton.onclick = () => choose("lasso");
  if (box) box.onclick = () => choose("box");
  const pendingClicks = new Map();
  let firstClick, lastClick;
  // Observe both constituent clicks even when one has no ZRender filter action.
  if (zoom) plot.addEventListener("click", event => {
    firstClick = lastClick;
    lastClick = event;
  }, { capture: true });
  const deferClick = (event, callback) => {
    if (!zoom) return callback();
    // shortcut: the browser doesn't expose its double-click interval; keep the existing 500 ms wait unless this gesture changes.
    pendingClicks.set(event, setTimeout(() => {
      pendingClicks.delete(event);
      callback();
    }, 500));
  };
  // A drag on the plot (box, slider, pan) or a pinch is one step, recorded when it is released.
  let held = null; // the windows it began on
  if (managed) {
    link.open.push(() => held);
    // After the release's own handlers, whatever their order.
    const done = () => held && setTimeout(() => {
      if (held) zoomRecord(held);
      held = null;
    });
    plot.addEventListener("pointerdown", event => {
      if (event.pointerType !== "touch") held = zoomMark(link);
    }, true);
    plot.addEventListener("touchstart", () => (held ??= zoomMark(link)), { capture: true, passive: true });
    for (const type of ["pointerup", "pointercancel"]) addEventListener(type, event => event.pointerType !== "touch" && done());
    for (const type of ["touchend", "touchcancel"]) addEventListener(type, event => !event.touches.length && done());
  }
  const wheeled = managed ? zoomWheel(link) : null;
  // Reset zoom is no step: it leaves nothing to undo. A live Pan in this zoom group ends where it is, so a later second finger cannot
  // restore its press window. The page's windows end for the group, and this chart's own with them; an author's dataZoom reports its reset.
  const resetZoom = () => {
    const chart = getChart();
    if (!chart) return;
    if (panSlot === link.slot) panEnd?.(true);
    held = null;
    if (managed) zoomShow(link.slot, null, link, link.whole());
    else for (const [dataZoomIndex] of (chart.getOption()?.dataZoom ?? []).entries()) chart.dispatchAction({ type: "dataZoom", dataZoomIndex, start: 0, end: 100 });
    zoomForget(link.slot);
  };
  if (reset) reset.onclick = resetZoom;
  if (zoom) zoomResets.push(() => {
    for (const timer of pendingClicks.values()) clearTimeout(timer);
    pendingClicks.clear();
    resetZoom();
  });
  const clearSelection = () => {
    settleClick(true);
    marked.forEach(clearBrush);
    changed();
  };
  if (clear) clear.onclick = clearSelection;
  brushTools.push(sync);
  sync();
  // Spec 0022 §2: the edit model's axes, read from the painted chart. A calendar's day cells have no such axis, and a lasso
  // or a map's regions are no interval.
  const editor = targets.length && !days ? selectionEditor({
    bar, after: clear, handle,
    read() {
      const model = getChart()?.getModel();
      const axes = spans.map(({ target, axis }) => {
        const on = model?.getComponent(`${axis}Axis`, 0);
        return on ? editAxis(target, axis, on.get("type") === "category" ? [].concat(on.get("data") ?? []) : null) : null;
      });
      return axes.includes(null) ? null : { axes };
    },
  }) : null;
  // The plot area in the chart's pixels, null while the chart shows no data.
  // shortcut: read from the chart library's grid model, which its public API does not expose; upgrade when it does.
  const area = () => (getChart()?.getModel().getComponent("grid") ?? getChart()?.getModel().getComponent("calendar"))?.coordinateSystem?.getRect() ?? (regions && getChart() ? { x: 0, y: 0, width: getChart().getWidth(), height: getChart().getHeight() } : null);
  const within = (rect, x, y) => x >= rect.x && x <= rect.x + rect.width && y >= rect.y && y <= rect.y + rect.height;
  const local = event => {
    const box = plot.getBoundingClientRect();
    return [event.clientX - box.left, event.clientY - box.top];
  };
  // ECharts 6.1 cancels even its disabled wheel behavior. Stop only its propagation for a plain wheel, never the native
  // page-scroll default; modified wheels are cancelled below to avoid the browser's own zoom and change only dataZoom.
  if (zoom) plot.addEventListener("wheel", event => {
    if (!event.ctrlKey && !event.metaKey) return event.stopImmediatePropagation();
    const chart = getChart();
    const xIndex = zoomIndexOn(chart, "x");
    const current = chart?.getOption()?.dataZoom?.[xIndex];
    const rect = area();
    if (!current || !rect || !event.deltaY) return;
    event.preventDefault();
    const { start, end } = current;
    const span = end - start;
    const next = Math.max(1, Math.min(100, span * (event.deltaY > 0 ? 1.1 : 1 / 1.1)));
    const [x] = local(event);
    const at = Math.max(0, Math.min(1, (x - rect.x) / rect.width));
    const anchor = start + span * at;
    const from = Math.max(0, Math.min(100 - next, anchor - (anchor - start) * next / span));
    const after = wheeled?.(event);
    chart.dispatchAction({ type: "dataZoom", dataZoomIndex: xIndex, start: from, end: from + next });
    after?.();
  }, { capture: true, passive: false });
  // ECharts' pinch steps the zoom by a fixed 1.1 on every two-finger move, even a parallel one (it reads as zoom out). Two touches that
  // keep their starting separation translate the x window instead, span unchanged, and ECharts never sees those moves. Once the
  // separation changes past the tolerance the gesture is a pinch and ECharts handles it as before.
  if (zoom) {
    let start = null; // the two touches and the window when the second finger landed
    let pinching = false;
    const read = event => [...event.touches].map(t => [t.clientX, t.clientY]);
    const gap = ([a, b]) => Math.hypot(a[0] - b[0], a[1] - b[1]);
    plot.addEventListener("touchstart", event => {
      const chart = getChart();
      const current = chart?.getOption()?.dataZoom?.[zoomIndexOn(chart, "x")];
      start = event.touches.length === 2 && current ? { at: read(event), start: current.start, end: current.end } : null;
      pinching = false;
      // ECharts answers the landing of a second finger with a zoom step of its own, before either finger moves. With Pan on that
      // finger brings back the windows of the press (#460), so its landing stays here: nothing is drawn, published or clicked. ECharts
      // measures each move of a pinch against the pair before it, so it is given the landed pair and the first move counts (#467).
      if (active !== "pan" || event.touches.length !== 2) return;
      event.stopPropagation();
      // shortcut: the pair goes into the chart library's gesture track, which its public API does not expose; without it the pinch only loses its first move. Upgrade when it does.
      const { handler } = chart?.getZr() ?? {};
      handler?._gestureMgr?.clear()._doTrack?.(event, undefined, handler.proxy.dom);
    }, { capture: true, passive: true });
    plot.addEventListener("touchend", () => { start = null; }, { capture: true, passive: true });
    plot.addEventListener("touchmove", event => {
      const rect = area();
      if (!start || pinching || !rect || event.touches.length !== 2) return;
      const now = read(event);
      // shortcut: 8 px or 10% separation tolerance (fingers are never exactly parallel); a slow pinch pans until it passes.
      if (Math.abs(gap(now) - gap(start.at)) > Math.max(8, gap(start.at) / 10)) return void (pinching = true);
      event.stopImmediatePropagation();
      const span = start.end - start.start;
      const moved = (now[0][0] + now[1][0] - start.at[0][0] - start.at[1][0]) / 2;
      const chart = getChart();
      const from = Math.max(0, Math.min(100 - span, start.start - moved / rect.width * span)); // the data follows the fingers
      chart.dispatchAction({ type: "dataZoom", dataZoomIndex: zoomIndexOn(chart, "x"), start: from, end: from + span });
    }, { capture: true, passive: true });
  }
  const band = plot.appendChild(el("div", "pointer-events-none absolute border border-primary bg-primary/15"));
  band.hidden = true;
  // A legend or another control the chart draws in the plot keeps its own press: no selection cursor, edit or new drag there.
  // shortcut: the component under the pointer is read from ZRender's hit element, which the public API does not tell; upgrade when it does.
  const onControl = event => {
    for (let node = getChart()?.getZr().findHover(...local(event))?.target; node; node = node.parent) if (node.__ecComponentInfo) return ["legend", "dataZoom", "toolbox", "visualMap", "timeline"].includes(node.__ecComponentInfo.mainType);
    return false;
  };
  // Spec 0022 §2, #458: the selection as intervals a drag can move and resize, read from the painted chart, while Select
  // range or Rectangle is on. The axes are the form's (`editAxis`): what it cannot edit, a drag only draws anew.
  const mover = targets.length && !days ? selectionDrag({
    plot,
    on: () => active === "select",
    // shortcut: the tooltip's node is read from the chart library's view, which its public API does not expose; upgrade when it does.
    // A rich-text tooltip is no node: it is drawn on the canvas, which the preview lies over.
    tips: () => (chart => [chart?.getModel().getComponent("tooltip")].flatMap(model => (model && chart.getViewOfComponentModel(model)?._tooltipContent?.el) || []).filter(node => node instanceof Element))(getChart()),
    control: event => onControl(event),
    // The page's edit is never also a pan (#421 C0): an inside zoom's own drag, as an author's `dataZoom` has it, is off for the press.
    own() {
      const chart = getChart();
      const zooms = chart.getOption().dataZoom ?? [];
      const set = on => chart.isDisposed() || chart.setOption({ dataZoom: zooms.map(z => (z.type === "inside" && z.moveOnMouseMove !== false ? { moveOnMouseMove: on && z.moveOnMouseMove } : {})) });
      if (!zooms.some(z => z.type === "inside" && z.moveOnMouseMove !== false)) return () => {};
      set(false);
      return () => set(true);
    },
    read() {
      const chart = getChart();
      const model = chart?.getModel();
      const rect = area();
      if (!model || !rect) return null;
      // The ends of the plotted data on a value or time axis, where a move stops.
      // shortcut: read from the chart library's series models, as `area` reads its grid; upgrade when its public API gives them.
      const extent = axis => {
        let [low, high] = [Infinity, -Infinity];
        model.eachSeries(series => {
          const data = series.coordinateSystem?.type === "cartesian2d" ? series.getRawData() : null;
          const [a, b] = data?.mapDimension(axis) ? data.getDataExtent(data.mapDimension(axis)) : [];
          if (a <= b) [low, high] = [Math.min(low, a), Math.max(high, b)];
        });
        return [low, high];
      };
      const axes = [];
      for (const { target, axis } of spans) {
        const on = model.getComponent(`${axis}Axis`, 0);
        const names = on?.get("type") === "category" ? [].concat(on.get("data") ?? []) : null;
        const base = on ? editAxis(target, axis, names) : null;
        if (!base) return null;
        const where = { [`${axis}AxisIndex`]: 0 };
        const px = v => chart.convertToPixel(where, v);
        const [p0, p1] = axis === "y" ? [rect.y, rect.y + rect.height] : [rect.x, rect.x + rect.width];
        // A line's categories are points, a bar's are bands: as the marked span is drawn.
        const half = !names || on.get("boundaryGap") === false ? 0 : (names.length > 1 ? px(1) - px(0) : p1 - p0) / 2;
        const made = dragAxis(base, names ? { cell: i => [px(i) - half, px(i) + half] } : { px, perPixel: (chart.convertFromPixel(where, p1) - chart.convertFromPixel(where, p0)) / (p1 - p0), extent: extent(axis) });
        if (!made) return null;
        axes.push(made);
      }
      return { area: rect, axes };
    },
  }) : null;
  // A press that has moved further is a drag wherever it ends: back at its start it selects nothing, and it is no click
  // that clears the selection either.
  let dragged = false;
  let multiTouch = false;
  let panPress = false; // the press now held began a Pan drag: its step ends with the slot's history
  if (managed) link.forget = () => panPress && (held = null);
  let stop = null; // ends the listening of the gesture in progress
  // Escape drops the shape in progress and its pending release: no state changes, and the next gesture starts clean.
  document.addEventListener("keydown", event => event.key === "Escape" && stop?.());
  plot.addEventListener("pointerdown", event => {
    if (event.isPrimary) dragged = panPress = false;
    // The second finger turns the rectangle gesture into ECharts' pinch; its later primary release applies no selection.
    if (zoom && !event.isPrimary && (stop || panPress)) {
      multiTouch = true;
      dragged = true; // with Pan too: two fingers are never a click that clears the selection (#467)
      stop?.(); // the shape in progress (box, rectangle or lasso) is dropped, never completed
      return;
    }
    const rect = area();
    const start = local(event);
    const tool = active;
    if (!["select", "box", "pan"].includes(tool) || !rect || !event.isPrimary || event.button !== 0 || (tool === "select" && onControl(event))) return;
    // On the selection: its edit (spec 0022 §2), locked for the gesture and never a replacement. Anywhere else in the plot
    // the press draws a new selection, as before.
    const edits = tool === "select" && mover?.press(event);
    if (!edits && !within(rect, ...start)) return;
    multiTouch = false;
    stop?.(); // a press whose release never arrived
    if (edits) return;
    // Pan draws the windows; the held pointer above records them as one step when it is released, as for every drag on the plot.
    panPress = tool === "pan";
    if (panPress) return zoomPan(link, event, rect, moved => (dragged = moved));
    const dimensions = tool === "box" ? 2 : targets.length;
    const clamp = ([x, y]) => [Math.min(Math.max(x, rect.x), rect.x + rect.width), Math.min(Math.max(y, rect.y), rect.y + rect.height)];
    // The dragged rectangle; a single brush target spans the plot's height, while box zoom always uses both axes.
    const boxTo = end => [[start[0], end[0]], [start[1], end[1]]].map((pair, i) => (dimensions > 1 || days || i === Number(onY) ? pair : [[rect.x, rect.x + rect.width], [rect.y, rect.y + rect.height]][i]).sort((a, b) => a - b));
    const noSelect = e => e.preventDefault();
    const move = e => {
      if (e.pointerId !== event.pointerId) return;
      const point = local(e);
      dragged ||= Math.hypot(point[0] - start[0], point[1] - start[1]) > MIN_DRAG;
      const [[x0, x1], [y0, y1]] = boxTo(clamp(point));
      Object.assign(band.style, { left: `${x0}px`, top: `${y0}px`, width: `${x1 - x0}px`, height: `${y1 - y0}px` });
      band.hidden = false;
    };
    const end = e => {
      if (e.pointerId !== event.pointerId) return; // another finger neither applies nor ends this drag
      stop();
      const box = boxTo(clamp(local(e)));
      // A brush or box zoom that ends with zero width is ignored.
      if (e.type !== "pointerup" || multiTouch || (dimensions > 1 ? box : days ? [] : [box[Number(onY)]]).some(([low, high]) => high - low <= MIN_DRAG) || (days && box.every(([low, high]) => high - low <= MIN_DRAG)) || !area()) return;
      const chart = getChart();
      if (tool === "box") {
        const endpoints = (axis, pixels) => {
          const name = `${axis}Axis`;
          const model = chart.getOption()[name][0];
          const values = pixels.map(pixel => chart.convertFromPixel({ [`${name}Index`]: 0 }, pixel));
          if (model.type !== "category") return values.sort((a, b) => a - b);
          return values.map(Math.round).sort((a, b) => a - b).map(i => Math.max(0, Math.min(model.data.length - 1, i)));
        };
        const [x0, x1] = endpoints("x", box[0]);
        const [y0, y1] = endpoints("y", box[1]);
        const index = axis => zoomIndexOn(chart, axis);
        const batch = [["x", x0, x1], ["y", y0, y1]].flatMap(([axis, startValue, endValue]) => (index(axis) < 0 ? [] : [{ dataZoomIndex: index(axis), startValue, endValue }]));
        if (batch.length) chart.dispatchAction({ type: "dataZoom", batch });
        return;
      }
      const selection = brushSelection(chart, spans, box, [clamp(start), clamp(local(e))]);
      if (selection) applyBrush(selection);
    };
    stop = () => {
      removeEventListener("pointermove", move);
      removeEventListener("pointerup", end);
      removeEventListener("pointercancel", end);
      document.removeEventListener("selectstart", noSelect);
      band.hidden = true;
      stop = null;
    };
    addEventListener("pointermove", move);
    addEventListener("pointerup", end);
    addEventListener("pointercancel", end);
    document.addEventListener("selectstart", noSelect);
  });
  // Lasso (spec 0013 §2, §4): the polygon is drawn on the chart's own drawing layer, so a repaint keeps it; on release the
  // painted scatter marks inside give their key set, applied once.
  if (lasso) {
    // Ray casting: an odd number of edges to the right of the point means inside.
    const inside = (shape, [x, y]) => {
      let odd = false;
      for (let i = 0, j = shape.length - 1; i < shape.length; j = i++) {
        const [xi, yi] = shape[i];
        const [xj, yj] = shape[j];
        if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) odd = !odd;
      }
      return odd;
    };
    // The marks ECharts has laid out on a cartesian plot: legend-hidden series are not in the model, an absent or non-finite
    // value has no position, and each series is read on its own axes. Other series and coordinate systems select nothing.
    const marks = () => {
      if (regions) return regionCentroids(getChart(), rowOf);
      const out = [];
      getChart().getModel().eachSeries(series => {
        const plane = series.coordinateSystem;
        if (series.subType !== "scatter" || plane?.type !== "cartesian2d") return;
        const data = series.getData();
        for (let i = 0; i < data.count(); i++) {
          const at = data.getItemLayout(i);
          if (!at || !Number.isFinite(at[0]) || !Number.isFinite(at[1])) continue;
          // A mark laid out on the grid's edge can land a float-rounding hair outside it (x=444.00000000000006 on a 444 edge). Clamping to the plot
          // reconciles only a drift under a millionth of a pixel; the axis range and the window still decide, and the mark keeps its own position.
          const area = plane.getArea();
          const edge = [Math.min(Math.max(at[0], area.x), area.x + area.width), Math.min(Math.max(at[1], area.y), area.y + area.height)];
          if (Math.hypot(edge[0] - at[0], edge[1] - at[1]) < 1e-6 && plane.containPoint(edge)) out.push([at, rowOf(series, data.getRawIndex(i))?.[KEY]]);
        }
      });
      return out;
    };
    plot.addEventListener("pointerdown", event => {
      const rect = area();
      if (!["lasso", "rect"].includes(active) || !rect || !event.isPrimary || event.button !== 0 || !within(rect, ...local(event))) return;
      stop?.();
      multiTouch = false;
      const tool = active;
      const start = local(event);
      const shape = [start];
      const primary = resolve(getComputedStyle(document.documentElement).getPropertyValue("--color-primary"));
      const outline = new echarts.graphic.Polygon({ silent: true, z: 1000, shape: { points: shape }, style: { fill: primary.replace("rgb(", "rgba(").replace(")", ", 0.15)"), stroke: primary, lineWidth: 1.5 } });
      getChart().getZr().add(outline);
      const noSelect = e => e.preventDefault();
      const move = e => {
        if (e.pointerId !== event.pointerId) return;
        // A Rectangle is the four corners between the press and the pointer; a Lasso follows the pointer.
        if (tool === "rect") shape.splice(0, shape.length, ...(([x0, y0], [x1, y1]) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]])(start, local(e)), start);
        else shape.push(local(e));
        dragged ||= Math.hypot(...local(e).map((v, i) => v - start[i])) > MIN_DRAG;
        outline.setShape({ points: shape.slice() });
      };
      const end = e => {
        if (e.pointerId !== event.pointerId) return;
        stop();
        if (e.type !== "pointerup" || !dragged || shape.length < 3 || !getChart()) return;
        const keys = new Set();
        for (const [at, found] of marks()) {
          const key = regions ? optionOf(regions, asOption(regions, found?.name)) : found;
          if (key !== undefined && inside(shape, at)) keys.add(key);
        }
        if (!keys.size) return; // a lasso around nothing selects nothing
        settleClick(true);
        setDim(lasso, [...keys]);
        changed();
      };
      stop = () => {
        removeEventListener("pointermove", move);
        removeEventListener("pointerup", end);
        removeEventListener("pointercancel", end);
        document.removeEventListener("selectstart", noSelect);
        getChart()?.getZr().remove(outline);
        stop = null;
      };
      addEventListener("pointermove", move);
      addEventListener("pointerup", end);
      addEventListener("pointercancel", end);
      document.addEventListener("selectstart", noSelect);
    });
  }
  return {
    plot,
    link,
    managed,
    editor,
    refit: sync,
    place: () => mover?.place(), // after every paint: the frame follows the plot
    dragged: () => dragged || Boolean(mover?.dragged()), // a completed drag is never also a click on what lies under it
    deferClick,
    onDoubleClick() {
      for (const event of [firstClick, lastClick]) {
        clearTimeout(pendingClicks.get(event));
        pendingClicks.delete(event);
      }
      resetZoom();
    },
    // ZRender can synthesize a click from touchend without a DOM click.
    onClick(event) {
      if (!marked.length || dragged || mover?.dragged() || stop || mover?.busy() || event.target || !marked.some(isBrushed) || !getChart().containPixel({ gridIndex: 0 }, [event.offsetX, event.offsetY])) return;
      deferClick(event.event, clearSelection);
    },
  };
}

// Spec 0013 §2: a legend bound to the tile's `select` colour role filters that dimension. Plain click replaces, Ctrl/Cmd
// toggles, Alt only hides the series in this chart (kept across redraws). An unbound legend keeps ECharts' own behaviour.
function legendBinding(tile) {
  const dim = tile.click == null ? tile.select?.color : undefined;
  if (dim === undefined) return null;
  const hidden = new Set();
  const pending = new Map();
  let firstClick, lastClick;
  const cancel = pair => {
    for (const [timer, { event }] of pending) if (!pair || event === firstClick || event === lastClick) {
      clearTimeout(timer);
      pending.delete(timer);
    }
  };
  const settle = () => {
    for (const [timer, { name }] of pending) {
      clearTimeout(timer);
      pending.delete(timer);
      pick([dim], [name], false, false, true);
    }
  };
  let keys = {};
  return {
    // A double-click cancels its own two filter changes, not an earlier separate legend click.
    cancel,
    attach(chart, host) {
      zoomResets.push(() => cancel());
      // ECharts' legend event carries no mouse event: note the modifiers of the click that is being dispatched.
      host.addEventListener("click", event => {
        firstClick = lastClick;
        lastClick = event;
        keys = { alt: event.altKey, toggle: event.ctrlKey || event.metaKey, add: event.shiftKey };
        setTimeout(() => (keys = {}));
      }, true);
      chart.on("legendselectchanged", ({ name, selected: shown }) => {
        if (keys.alt) {
          for (const [n, on] of Object.entries(shown)) {
            if (on) hidden.delete(n);
            else hidden.add(n);
          }
          return;
        }
        // ECharts has toggled the entry: put the local hide state back, then filter if no double-click follows.
        chart.setOption({ legend: { selected: Object.fromEntries(Object.keys(shown).map(n => [n, !hidden.has(n)])) } });
        const current = { ...keys };
        // Modified clicks are not the ordinary clicks whose pair becomes an isolation double-click; keep their filter update synchronous.
        if (current.toggle || current.add) {
          settle(); // an earlier independent plain pick precedes this synchronous modifier
          return pick([dim], [name], Boolean(current.toggle), Boolean(current.add), true);
        }
        const timer = setTimeout(() => {
          pending.delete(timer);
          pick([dim], [name], false, false, true);
        }, 500);
        pending.set(timer, { event: lastClick, name });
      });
    },
    // The legend and series follow the filter state (also after a link or Reset): the selected entries are bold, the others dim.
    decorate(option) {
      const all = [].concat(option.series ?? []);
      // Legend entries are series names, or the datum names of a pie or funnel.
      const names = [...new Set(all.flatMap(item => (item.type === "pie" || item.type === "funnel" ? (item.data ?? []).map(d => d.name) : typeof item.name === "string" ? [item.name] : [])))];
      if (!option.legend || Array.isArray(option.legend) || !names.length) return option;
      const chosen = selected(state.dims, dim);
      const inside = name => !chosen.length || chosen.includes(optionOf(dim, name));
      const muted = resolve(getComputedStyle(document.documentElement).getPropertyValue("--color-base-content")).replace("rgb(", "rgba(").replace(")", ", 0.65)");
      option.legend = {
        ...option.legend,
        selected: Object.fromEntries(names.map(name => [name, !hidden.has(name)])),
        ...(chosen.length && { data: names.map(name => ({ name, textStyle: inside(name) ? { fontWeight: "bold" } : { color: muted } })) }),
      };
      for (const item of all) {
        if (item.type === "pie" || item.type === "funnel") {
          item.data = (item.data ?? []).map(d => (inside(d.name) ? d : { ...d, itemStyle: { ...d.itemStyle, opacity: 0.3 } }));
        } else if (typeof item.name === "string" && !inside(item.name)) {
          item.itemStyle = { ...item.itemStyle, opacity: 0.3 };
          item.lineStyle = { ...item.lineStyle, opacity: 0.3 };
        }
      }
      return option;
    },
  };
}

// The legend entries of an option: explicit legend data, else series names or pie/funnel datum names.
function legendNames(option) {
  const legends = [].concat(option?.legend ?? []).filter(Boolean);
  if (!legends.length) return [];
  const all = [].concat(option.series ?? []).flatMap(item => item.type === "pie" || item.type === "funnel" ? (item.data ?? []).map(d => d.name) : typeof item.name === "string" ? [item.name] : []);
  return [...new Set(legends.filter(legend => legend.selectedMode !== false).flatMap(legend => Array.isArray(legend.data) ? legend.data.map(item => String(typeof item === "string" ? item : item.name)) : all))];
}

// Spec 0022 §4: legend isolation and colour highlighting are inspection only. An author-supplied visualMap stays untouched.
let inspectOpen = null;
const placeInspect = () => {
  if (!inspectOpen) return;
  const { panel, toggle, host } = inspectOpen;
  if (!toggle.offsetWidth || host.getBoundingClientRect().bottom <= 0 || toggle.getBoundingClientRect().top >= innerHeight) panel.hidePopover();
  else placeAt(panel, toggle, (at, width) => at.right - width);
};
for (const type of ["scroll", "resize"]) addEventListener(type, placeInspect, { capture: true, passive: true });
addEventListener("keydown", event => {
  if (event.key !== "Escape" || !inspectOpen) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  const { panel, toggle } = inspectOpen;
  panel.hidePopover();
  toggle.focus();
}, true);
// Keep the title's wrap from before the added actions (Inspect, Edit selection #459): they take their width from the
// toolbar's existing horizontal overflow. Only the default shell's labelled title row gets measured; a custom shell owns
// its toolbar ancestry and styles. True when the row is the default shell's. `whenMoved` (a Vega tile): the row is left as
// it is laid out while the added actions move nothing, so a toolbar with room shows all of its controls, and the keyboard's
// focus brings a control the scrolled toolbar cuts into view.
function keepTitleWrap(handle, bar, whenMoved) {
  const row = handle.toolbar.parentElement;
  const title = handle.toolbar.previousElementSibling;
  const titleId = handle.host.closest("[aria-labelledby]")?.getAttribute("aria-labelledby");
  if (!handle.toolbar.classList.contains("chart-toolbar") || !titleId || !title?.contains(document.getElementById(titleId))) return false;
  let width;
  // A focused control whole inside the toolbar's scrolled box, its focus ring too.
  const reveal = node => {
    const rect = node.getBoundingClientRect();
    const clip = handle.toolbar.getBoundingClientRect();
    const style = getComputedStyle(node);
    const ring = Math.max(0, (parseFloat(style.outlineWidth) || 0) + (parseFloat(style.outlineOffset) || 0));
    let delta = 0;
    if (rect.left - ring < clip.left) delta = rect.left - ring - clip.left;
    else if (rect.right + ring > clip.right) delta = rect.right + ring - clip.right;
    handle.toolbar.scrollLeft += delta;
  };
  const fit = () => {
    width = row.clientWidth;
    row.style.removeProperty("flex-wrap");
    title.style.removeProperty("flex");
    const scrollLeft = handle.toolbar.scrollLeft;
    const added = [...bar.querySelectorAll("[data-added], [data-edit]")];
    const active = added.find(node => node === document.activeElement);
    const shown = [title.getBoundingClientRect().height, handle.toolbar.getBoundingClientRect().top];
    for (const node of added) node.hidden = true;
    const original = title.getBoundingClientRect();
    const top = handle.toolbar.getBoundingClientRect().top;
    const wrapped = top > original.top;
    for (const node of added) node.hidden = false;
    active?.focus({ preventScroll: true });
    handle.toolbar.scrollLeft = scrollLeft;
    const moved = Math.abs(shown[0] - original.height) > 0.5 || Math.abs(shown[1] - top) > 0.5;
    if (!wrapped && (moved || !whenMoved)) {
      row.style.flexWrap = "nowrap";
      title.style.flex = `1 0 ${original.width}px`;
    }
    if (active) reveal(active);
  };
  // The keyboard's focus only: a press on a half-shown control must not move it from under the pointer. Not the panels' fields, which lie outside the toolbar's box.
  if (whenMoved) handle.toolbar.addEventListener("focusin", event => event.target.matches(":focus-visible") && !event.target.closest("[popover]") && reveal(event.target));
  queueMicrotask(fit); // after the tile's Download control has joined the toolbar
  new ResizeObserver(() => row.clientWidth !== width && fit()).observe(row);
  return true;
}
function chartInspection(tile, handle, getChart, legend) {
  const hasLegend = Boolean(tile.option?.legend || (tile.preset && config.presets[tile.preset].option.legend));
  const hasColour = Boolean(tile.preset && config.presets[tile.preset].option.visualMap && tile.option?.visualMap === undefined);
  if (!hasLegend && !hasColour) return null;
  let isolated = null;
  let prior = null;
  let nativePrior = null;
  let restore = null;
  let range = null;
  let legendButtons = new Map();
  const names = () => legendNames(getChart()?.getOption());
  const visibility = () => {
    const selected = Object.assign({}, ...[].concat(getChart()?.getOption().legend ?? []).map(part => part.selected));
    return Object.fromEntries(names().map(name => [name, selected[name] !== false]));
  };
  const show = selected => {
    for (const [name, on] of Object.entries(selected)) getChart()?.dispatchAction({ type: on ? "legendSelect" : "legendUnSelect", name });
  };
  const colourScale = () => hasColour ? getChart()?.getOption().visualMap?.[0] : null;
  const applyColour = () => {
    const scale = colourScale();
    if (!scale) return;
    const chart = getChart();
    chart.setOption({ visualMap: [{ outOfRange: { opacity: range ? 0.15 : 1 } }] });
    chart.dispatchAction({ type: "selectDataRange", visualMapIndex: 0, selected: range ?? [scale.min, scale.max] });
  };
  const isolate = (name, snapshot = null) => {
    if (isolated === name) {
      show(prior);
      isolated = prior = null;
    } else {
      if (isolated === null) prior = snapshot ?? visibility();
      isolated = name;
      show(Object.fromEntries(names().map(other => [other, other === name])));
    }
    for (const [other, button] of legendButtons) {
      const on = isolated === other;
      button.textContent = say(on ? "restoreSeries" : "isolateSeries", { name: other });
      button.setAttribute("aria-pressed", String(on));
      button.classList.toggle("btn-active", on);
    }
  };
  const toggle = handle.toolbar ? toolButton(say("inspect"), toolIcon("M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12z", "M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z")) : null;
  let panel = null;
  const fill = () => {
    if (!panel) return;
    const parts = [];
    legendButtons = new Map();
    const entries = names();
    if (entries.length) {
      const group = el("div", "flex w-full flex-wrap gap-1");
      group.setAttribute("role", "group");
      group.setAttribute("aria-label", say("seriesVisibility"));
      for (const name of entries) {
        const button = el("button", "btn btn-xs btn-ghost h-auto min-h-6 min-w-0 max-w-full flex-auto whitespace-normal break-words", say(isolated === name ? "restoreSeries" : "isolateSeries", { name }));
        button.type = "button";
        button.setAttribute("aria-pressed", String(isolated === name));
        button.classList.toggle("btn-active", isolated === name);
        button.onclick = () => isolate(name);
        legendButtons.set(name, button);
        group.appendChild(button);
      }
      parts.push(group);
    }
    const scale = colourScale();
    if (scale) {
      const form = el("form", "flex w-full flex-wrap items-end gap-1 border-t border-base-300 pt-1");
      form.setAttribute("role", "group");
      form.setAttribute("aria-label", say("colourHighlight"));
      const inputs = ["highlightMinimum", "highlightMaximum"].map((key, i) => {
        const label = el("label", "min-w-0 flex-1 basis-24 text-xs", say(key));
        const input = el("input", "input input-xs mt-1 w-full min-w-0 border-base-content/70");
        input.type = "number";
        input.required = true;
        input.step = "any";
        input.value = String(range?.[i] ?? (i ? scale.max : scale.min));
        label.appendChild(input);
        form.appendChild(label);
        return input;
      });
      const error = el("p", "m-0 w-full text-xs");
      error.setAttribute("role", "alert");
      form.onsubmit = event => {
        event.preventDefault();
        const [min, max] = inputs.map(input => input.valueAsNumber);
        const message = min > max ? say("minAboveMax") : "";
        inputs[0].setCustomValidity(message);
        error.textContent = message;
        if (min > max) return; // an inline custom error leaves Reset clickable; Firefox's validation bubble consumes its first click
        if (!form.reportValidity()) return;
        range = [min, max];
        applyColour();
        reset.disabled = false;
      };
      const clearValidity = () => {
        inputs.forEach(input => input.setCustomValidity(""));
        error.textContent = "";
      };
      for (const input of inputs) input.oninput = clearValidity;
      const apply = el("button", "btn btn-xs btn-primary", say("apply"));
      apply.type = "submit";
      const reset = el("button", "btn btn-xs btn-ghost", say("reset"));
      reset.type = "button";
      reset.disabled = !range;
      reset.onclick = () => {
        range = null;
        clearValidity();
        inputs.forEach((input, i) => (input.value = String(i ? scale.max : scale.min)));
        reset.disabled = true;
        applyColour();
      };
      form.append(error, apply, reset);
      parts.push(form);
    }
    panel.replaceChildren(...parts);
  };
  if (toggle) {
    const bar = handle.toolbar.querySelector(".chart-actions") ?? handle.toolbar.appendChild(el("div", "chart-actions flex shrink-0 flex-nowrap justify-end gap-1"));
    bar.appendChild(toggle);
    toggle.disabled = true;
    toggle.dataset.added = "";
    if (keepTitleWrap(handle, bar)) bar.classList.add("ms-auto");
    panel = el("div", "m-0 w-72 max-w-[calc(100vw-1rem)] max-h-[calc(100vh-1rem)] overflow-y-auto flex-col gap-1 rounded-box border border-base-300 bg-base-100 p-2 text-base-content shadow-md open:flex print:hidden!");
    bar.after(panel);
    panel.popover = "auto";
    panel.setAttribute("role", "group");
    panel.setAttribute("aria-label", say("inspect"));
    toggle.popoverTargetElement = panel;
    toggle.setAttribute("aria-expanded", "false");
    panel.addEventListener("beforetoggle", event => {
      const open = event.newState === "open";
      toggle.setAttribute("aria-expanded", String(open));
      if (open) {
        fill();
        inspectOpen = { panel, toggle, host: handle.host };
        requestAnimationFrame(placeInspect);
        hideToolTip();
      } else {
        panel.replaceChildren();
        if (inspectOpen?.panel === panel) inspectOpen = null;
      }
    });
    toggle.addEventListener("click", event => event.detail === 0 && requestAnimationFrame(() => {
      if (inspectOpen?.panel === panel && document.activeElement === toggle) panel.querySelector("button:not(:disabled), input")?.focus();
    }));
    const moved = new ResizeObserver(placeInspect);
    for (const node of [toggle, handle.host, document.documentElement]) moved.observe(node);
  }
  // Capture visibility before ECharts applies the first click of a native pair (notably selectedMode: single).
  handle.host.addEventListener("click", event => {
    if (event.detail === 1 && isolated === null) nativePrior = visibility();
  }, true);
  let pressed = null;
  const legendHit = target => {
    let index, component;
    for (let node = target; node && (index === undefined || component === undefined); node = node.parent) {
      // shortcut: ECharts emits no legend dblclick event, so read the hit item and component from its internal ZRender metadata; upgrade when it does.
      if (node.__legendDataIndex !== undefined) index = node.__legendDataIndex;
      if (node.__ecComponentInfo?.mainType === "legend") component = node.__ecComponentInfo.index;
    }
    return index === undefined ? null : { index, component };
  };
  const inspection = {
    // A native legend click can repaint and detach the second target; the first press of the same item retains its component.
    press(event) {
      const hit = legendHit(event.target);
      if (!hit || hit.component !== undefined || hit.index !== pressed?.index) pressed = hit;
    },
    // A ZRender legend target is its text or the group containing the marker and text. Returning true keeps double-click zoom out.
    doubleClick(event) {
      const hit = legendHit(event.target);
      const target = hit?.component !== undefined || hit?.index !== pressed?.index ? hit : pressed;
      pressed = null;
      if (!target || target.component === undefined) return false;
      const { index, component } = target;
      const model = getChart().getModel().getComponent("legend", component);
      if (!model || model.get("selectedMode") === false) return false;
      const name = model.getData()[index]?.get("name");
      if (!names().includes(name)) return false;
      const mouse = event.event;
      if (mouse?.altKey || mouse?.ctrlKey || mouse?.metaKey || mouse?.shiftKey) {
        nativePrior = null;
        return true; // only an unmodified double-click isolates; a modified pair never resets zoom either
      }
      legend?.cancel(true);
      isolate(name, nativePrior);
      nativePrior = null;
      return true;
    },
    paint() {
      if (toggle) toggle.disabled = !names().length && !colourScale();
      if (restore) {
        show(restore);
        restore = null;
      }
      if (isolated && names().includes(isolated)) show(Object.fromEntries(names().map(name => [name, name === isolated])));
      if (range) applyColour();
    },
    reset() {
      legend?.cancel();
      if (isolated !== null) restore = prior;
      isolated = prior = nativePrior = null;
      range = null;
      panel?.hidePopover();
    },
  };
  zoomResets.push(inspection.reset);
  return inspection;
}

let echarts; // the chart library, loaded once when the dashboard has a chart tile
const charts = [];
let vegaEmbed; // vega-embed, loaded once when the dashboard has a vega tile

// Mounts a chart tile in its loading state and returns the function that draws it from its rows.
function mountFreeChart(tile, handle) {
  let chart;
  let sources = []; // per series, the bound values of each data point's source row
  const legend = legendBinding(tile);
  // A free cartesian chart with a span target or a zoom gets the same toolbar, over the plot it owns.
  const tools = spanAxes(tile).length || tile.lasso || regionTarget(tile) || zoomable(tile) ? mountTools(tile, handle, () => chart, (series, raw) => sources[series.seriesIndex]?.[raw]) : null;
  const link = tools?.link; // a zoomable chart's place in its zoom slot
  const editor = tools?.editor;
  if (!tools) mountClear(handle, ownedDims(tile));
  const inspection = chartInspection(tile, handle, () => chart, legend);
  const download = downloadButton(handle, tile, Boolean(tools?.managed), () => chartPng(chart));
  const start = () => {
    // The map geometries this page carries, registered once the library is there.
    for (const [name, geo] of Object.entries(config.maps ?? {})) echarts.registerMap(name, geo);
    const node = tools?.plot ?? handle.host;
    chart = echarts.init(node, chartTheme());
    charts.push(chart);
    new ResizeObserver(() => chart.resize()).observe(node);
    if (tools) chart.getZr().on("click", tools.onClick);
    if (editor) chart.on("finished", editor.finished);
    if (tools) chart.on("finished", tools.place);
    if (inspection) {
      chart.getZr().on("mousedown", inspection.press);
      chart.getZr().on("dblclick", event => inspection.doubleClick(event) || (zoomable(tile) && tools?.onDoubleClick(event)));
    }
    if (zoomable(tile)) {
      if (!inspection) chart.getZr().on("dblclick", tools.onDoubleClick);
      chart.on("datazoom", event => link?.publish(event));
    }
    // A click filters the dashboard by the clicked row's `click` column, which `bind` names by role: `click: [region]` is a
    // dimension, and the row's value is the one bound to x (or name, for a pie).
    chart.on("click", p => {
      const dims = clickDims(tile);
      const raw = p.data;
      // The selected role's value comes from the clicked point's source row; a point without one reads its first coordinate.
      if (tools?.dragged()) return;
      const row = sources[p.seriesIndex]?.[p.dataIndex];
      const value = row ? row[clickRoles(tile)[0]] : Array.isArray(raw) ? raw[0] : Array.isArray(raw?.value) ? raw.value[0] : raw?.name ?? p.name;
      if (!dims.length || value == null) return;
      const mouse = p.event?.event;
      const apply = () => pick(dims.slice(0, 1), [asOption(dims[0], value)], Boolean(mouse?.ctrlKey || mouse?.metaKey), Boolean(mouse?.shiftKey));
      if (zoomable(tile)) tools.deferClick(mouse, apply); // a double-click's two clicks never select; the reset cancels them
      else apply();
    });
    legend?.attach(chart, node);
  };
  const fill = async (engine, current) => {
    try {
      if (!engine || !echarts) return;
      const rows = withKeys(tile, await run(engine, tile, tile.sql));
      if (!current()) return;
      if (!chart) start();
      handle.update({ empty: rows.length ? null : NO_DATA });
      if (rows.length) {
        sources = [];
        const option = freeOption(tile, rows, sources);
        editor?.arm();
        chart.setOption(legend ? legend.decorate(option) : option, true);
        inspection?.paint();
        link?.paint();
        tools?.refit?.();
        editor?.installed();
      } else {
        chart.clear();
        inspection?.paint();
        link?.paint();
      }
      download?.png(Boolean(rows.length));
    } catch (error) {
      if (current()) link?.failed?.();
      if (current()) editor?.stale();
      throw error;
    } finally {
      if (current()) handle.update({ busy: false });
    }
  };
  fill.invalidate = () => editor?.stale();
  return fill;
}

// How far from a line point a click still picks it, in px: the size of a drawn symbol's hit area and a little more.
const LINE_REACH = 12;

function mountChart(tile, handle) {
  const preset = config.presets[tile.preset];
  let chart;
  const legend = legendBinding(tile);
  // Brush and zoom controls belong to the tile's chart host, not to the page shell.
  // A lasso reads each painted mark's key from its source row (`withKeys`); ECharts copies a dataset without symbol keys, so they are kept here.
  let keys = [];
  const tools = !brushTargets(tile).length && !zoomable(tile) && !tile.lasso ? null : mountTools(tile, handle, () => chart, (_, raw) => keys[raw]);
  const link = tools?.link; // a zoomable chart's place in its zoom slot
  const editor = tools?.editor;
  if (!tools) mountClear(handle, ownedDims(tile));
  const inspection = chartInspection(tile, handle, () => chart, legend);
  const download = downloadButton(handle, tile, Boolean(tools?.managed), () => chartPng(chart));

  const start = () => {
    const node = tools?.plot ?? handle.host;
    chart = echarts.init(node, chartTheme());
    charts.push(chart);
    new ResizeObserver(() => chart.resize()).observe(node);
    // A click selects the clicked element's key columns in the tile's click dimensions; with Ctrl or Cmd it toggles them.
    const pickRow = (row, mouse) => {
      if (tools?.dragged()) return;
      const pairs = clickPairs(tile).filter(([, i]) => i < preset.click.length);
      const dims = pairs.map(([dim]) => dim);
      const values = pairs.map(([dim, i]) => asOption(dim, row?.[preset.click[i]]));
      if (!dims.length || values.some(v => v == null)) return;
      const toggle = Boolean(mouse?.ctrlKey || mouse?.metaKey);
      const apply = () => pick(dims, values, toggle, Boolean(mouse?.shiftKey));
      if (zoomable(tile)) tools.deferClick(mouse, apply);
      else apply();
    };
    const pointClicks = new WeakSet(); // the DOM clicks a drawn point already handled
    chart.on("click", p => {
      if (p.event?.event) pointClicks.add(p.event.event);
      pickRow(p.data, p.event?.event);
    });
    // Issue #344: on a dense axis ECharts draws only some point symbols, so a day without one has nothing to click. A click
    // on the line picks the nearest point within reach, drawn or not.
    if (["line", "area"].includes(tile.preset) && clickPairs(tile).length) chart.getZr().on("click", event => setTimeout(() => {
      // After this click's handlers ran, whatever their order: a click a drawn point took is not picked twice.
      if (pointClicks.has(event.event)) return;
      let best = null;
      chart.getModel().eachSeriesByType("line", series => {
        const data = series.getData();
        const [xDim, yDim] = ["x", "y"].map(axis => data.getDimension([].concat(series.getEncode().get(axis))[0])); // a name or a list of names
        data.each(i => {
          // The point's place from its values: a thinned point has no drawn symbol to take it from.
          const [x, y] = chart.convertToPixel({ seriesIndex: series.seriesIndex }, [data.get(xDim, i), data.get(yDim, i)]);
          const d = Math.hypot(x - event.offsetX, y - event.offsetY);
          if (d < (best?.d ?? Infinity)) best = { d, row: data.getRawDataItem(i) };
        });
      });
      if (best && best.d <= LINE_REACH) pickRow(best.row, event.event);
    }));
    if (tools) chart.getZr().on("click", tools.onClick);
    if (editor) chart.on("finished", editor.finished);
    if (tools) chart.on("finished", tools.place);
    legend?.attach(chart, node);
    if (inspection) {
      chart.getZr().on("mousedown", inspection.press);
      chart.getZr().on("dblclick", event => inspection.doubleClick(event) || (zoomable(tile) && tools?.onDoubleClick(event)));
    }
    if (zoomable(tile)) {
      if (!inspection) chart.getZr().on("dblclick", tools.onDoubleClick);
      chart.on("datazoom", event => link?.publish(event));
    }
  };
  const fill = async (engine, current) => {
    try {
      if (!engine || !echarts) return; // their own alerts are already shown
      const rows = withKeys(tile, await run(engine, tile, tile.sql));
      if (!current()) return; // an older state's result is never painted
      if (!chart) start();
      handle.update({ empty: rows.length ? null : NO_DATA });
      if (rows.length) {
        // notMerge replaces the data and leaves the chart unzoomed: the page's windows are drawn onto it again (`paint`).
        const option = chartOption(tile, preset, rows);
        legend?.decorate(option);
        editor?.arm();
        chart.setOption(option, true);
        inspection?.paint();
        link?.paint();
        keys = rows; // the painted rows, published with the paint they belong to; a lasso reads each mark's [KEY]
        editor?.installed();
      } else {
        chart.clear();
        inspection?.paint();
        link?.paint();
        keys = [];
      }
      download?.png(Boolean(rows.length));
    } catch (error) {
      if (current()) link?.failed?.();
      if (current()) editor?.stale();
      throw error;
    } finally {
      if (current()) handle.update({ busy: false });
    }
  };
  fill.invalidate = () => editor?.stale();
  return fill;
}

// A Vega-Lite tile (spec 0012 §4): the page puts the query's rows in as `data.values`; the page's theme is the spec's
// `config` unless the spec sets its own. `click: [<dim>]` filters by the clicked mark's row, like a chart tile: the value
// comes from the row's column of the dimension's name. A spec the page rejects (Vega-Lite's own message) fails the tile.
function mountVega(tile, handle) {
  let rows = []; // the last rows, re-embedded when the theme switches
  let view = null; // the live Vega view; a filter change updates it in place
  let drawn = ""; // the rows that view was embedded with
  let narrow = false; // the fitted plot has no width or height left: the tile says so instead of an empty frame (#473)
  let syncing = false; // the page's own writes into the view never come back as a gesture
  let asked = 0; // the fills asked for, and the one whose finished result the editor shows (`shown`)
  let shown = -1;
  const pending = new Set(); // interval links the drag has moved and the release has not yet applied
  const links = vegaLinks(tile);
  // Vega's own brush drag, by its pointer: only that pointer's release applies the intervals it moved, all in one change.
  // Anything else that ends it (a cancel, Escape, a second finger) puts the filter state back into the view.
  let native = null;
  const release = apply => {
    native = null;
    setTimeout(() => {
      const live = view;
      const done = [...pending];
      pending.clear();
      if (!live || syncing) return;
      if (apply) vegaApply(done.map(link => [link, vegaRead(live, link, live.featherbi[link.role])]));
      else vegaSync();
    }, 0);
  };
  const abandon = () => {
    release(false);
    dispatchEvent(new PointerEvent("pointerup")); // Vega's drag stream ends at the window's release: nothing is left for a later one
  };
  document.addEventListener("pointerup", event => event.pointerId === native && release(true));
  document.addEventListener("pointercancel", event => event.pointerId === native && abandon());
  document.addEventListener("keydown", event => event.key === "Escape" && native !== null && abandon());
  // A selection signal that moved without a drag (a zoom, a resize) moved the drawn span, not the filter: the state is projected again.
  let again = 0;
  const resync = () => (again ||= setTimeout(() => {
    again = 0;
    vegaSync();
  }));
  // Before Vega's own streams: a primary press on the view is Vega's drag, and a second finger ends that one.
  let began = ""; // the filter state Vega's drag began on
  document.addEventListener("pointerdown", event => !event.isPrimary && native !== null && abandon(), true); // a second finger, anywhere on the page
  // Pan (#460): while it is on, a press belongs to the page. Vega's own drag never starts, so an interval selects nothing, and a
  // press inside the plot moves the windows instead: one step, recorded where the drag ends. A drag is never also a click.
  let panning = false;
  let panned = false; // the last press went further than a click
  handle.host.addEventListener("pointerdown", event => {
    if (!event.isPrimary) return event.stopPropagation();
    panned = false;
    if (panning) {
      event.stopPropagation();
      const live = view;
      const marks = live?.container().querySelector(".marks"); // the drawing, which the plot lies in at the view's origin, inside its padding
      if (event.button !== 0 || !marks) return;
      const [at, [left, top], pad, width, height] = [marks.getBoundingClientRect(), live.origin(), live.padding(), live.width(), live.height()];
      const [x, y] = [event.clientX - at.left - left - pad.left, event.clientY - at.top - top - pad.top];
      if (x < 0 || x > width || y < 0 || y > height) return;
      return zoomPan(group, event, { width, height }, (dragged, before) => {
        panned = dragged;
        zoomRecord(before);
      });
    }
    const legend = event.target.closest(".role-legend");
    let hit = legend ? null : view?._handler?.pickEvent?.(event); // canvas: Vega's hit item carries its legend group, not DOM ancestry
    while (hit && hit.mark?.role !== "legend") hit = hit.mark?.group;
    if (event.button !== 0 || legend || hit) return;
    // A touch is aimed at a mark its contact area reaches (Vega's brush, 1 px away) while the press itself lies outside the
    // plot: by its own coordinates such a press begins nothing, neither the page's edit nor Vega's brush.
    const area = mover && plotRect();
    if (area && !mover.inPlot(event, area)) return event.stopPropagation();
    // On the selection: the page's edit (spec 0022 §2), so neither Vega's brush nor an author's scale binding sees the press.
    // Any other press is Vega's own drag.
    if (mover?.press(event)) event.stopPropagation();
    else [native, began] = [event.pointerId, heldKey()];
  }, true);
  handle.host.addEventListener("click", event => (panned || mover?.dragged()) && event.stopPropagation(), true); // a completed drag is no click on a mark
  // A newer change of the filters wins over Vega's drag in progress: it ends there and its release applies nothing.
  brushTools.push(() => native !== null && heldKey() !== began && abandon());
  // The primary axis' window lives in the scale-bound parameter's signal `<param>_<field>`: undefined while unzoomed, else the domain.
  // The page's own writes (`quiet`) never come back as a gesture.
  let quiet = false;
  const field = [tile.spec, ...vegaUnits(tile.spec)].map(u => u.encoding?.[tile.zoomAxis]).find(e => typeof e?.field === "string")?.field;
  const signal = `${tile.zoomParam ?? "featherbi_zoom"}_${field}`; // the author's own scale-bound parameter, else the generated one
  const slot = zoomSlot(filters, tile.zoomKey, tile.zoomKind);
  const date = tile.zoomKind === "date";
  const has = (v, name = signal) => { try { v.signal(name); return true; } catch { return false; } }; // the signal is undefined, not absent, while unzoomed
  const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
  // Spec 0022 §3: the buttons and the history are for the zoom binding the page generated. Its other axis has a binding without a
  // gesture: only the buttons move that window, so the page holds it.
  const generated = Boolean(tile.zoomKey && tile.zoom !== false && !tile.zoomParam);
  const side = generated ? vegaSide(tile) : null;
  const sideSignal = `featherbi_side_${side?.field}`;
  // Spec 0022 §3, one truth per axis: the page holds the link's window (`state.zoom`), the other axis' window and each axis' whole
  // extent; the view is drawn from them and only a gesture is read from it.
  let local = null; // the other axis' window, [low, high]
  let full = {}; // {axis: [low, high]}: what each unzoomed axis shows, the scale's own domain (transform, fixed domain, nice and zero included)
  let seen; // those extents at the last query
  let times = []; // a date axis' plotted instants, in order: the day shortcuts end on the last of them, not on the scale's padded or fixed end
  // What the author's marks draw, after the spec's transforms (a filter, a calculated field): the field of each drawn item's row.
  // A window clips items and removes none, so a zoomed view reads the same.
  // `on`: only the marks that axis places by this field. A reference line (a y-only rule, one between fixed ends) holds no slot of x,
  // whatever its row carries.
  const plotted = (node, name = field, on) => (node.marktype === "group" ? node.items.flatMap(item => item.items.flatMap(child => plotted(child, name, on))) : node.role === "mark" && (!on || scaled[on]?.get(node.name)?.includes(name)) ? node.items.map(item => item.datum?.[name]) : []);
  // Where each mark is drawn on the linked axis: the compiled view's own field for it, by the mark's name (a mean, a time unit's
  // start), read from each drawn item's row.
  let placed = new Map();
  let scaled = {}; // {x, y}: by mark name, the fields the compiled view places that mark by on that scale
  const marksOf = spec => (spec?.marks ?? []).flatMap(mark => [mark, ...marksOf(mark)]);
  const place = compiled => {
    scaled = Object.fromEntries(["x", "y"].map(role => [role, new Map(marksOf(compiled).map(mark => [mark.name, ["", "c", "2"].flatMap(end => mark.encode?.update?.[role + end] ?? []).filter(rule => rule.scale === role && typeof rule.field === "string").flatMap(rule => vega.field(rule.field).fields)]))]));
    placed = new Map(marksOf(compiled).flatMap(mark => {
      const rule = ["", "c"].flatMap(end => mark.encode?.update?.[tile.zoomAxis + end] ?? []).find(rule => rule.scale === tile.zoomAxis && typeof rule.field === "string");
      return rule && mark.name ? [[mark.name, vega.field(rule.field)]] : [];
    }));
  };
  const drawnAt = node => (node.marktype === "group" ? node.items.flatMap(item => item.items.flatMap(drawnAt)) : node.role === "mark" && placed.has(node.name) ? node.items.map(item => (item.datum == null ? NaN : placed.get(node.name)(item.datum))) : []);
  const domain = name => (d => [Math.min(...d), Math.max(...d)])(view.scale(name).domain().map(Number)); // what a scale shows
  // Read while the view is unzoomed: a zoomed scale shows the window, not its own domain.
  const measure = () => {
    full = !generated || !view || !has(view) ? {} : { [tile.zoomAxis]: domain(tile.zoomAxis), ...(side && has(view, sideSignal) ? { [side.role]: domain(side.role) } : {}) };
    // shortcut: the field is read from the drawn rows, so one they lack under its own name (an aggregate's) falls back to the scale's domain; upgrade when such a chart needs the shortcuts.
    times = date && tile.zoomAxis in full ? plotted(view.scenegraph().root).map(t => (t == null ? NaN : Number(t))).filter(Number.isFinite).sort((a, b) => a - b) : [];
  };
  // A window ends with its last day, that day's rows counted in (spec 0022 §3): at its last row of that day, at midnight when it has none.
  const dayEnd = day => (at => (last => (last > at ? last : at))(times.findLast(t => t < at + DAY_MS)))(Date.parse(day));
  // The page's windows into the view's signals; the next run draws them.
  const show = (window, other = local) => {
    view.signal(signal, window ? (date ? [Date.parse(window.start), dayEnd(window.end)] : [window.start, window.end]) : null);
    if (side && has(view, sideSignal)) view.signal(sideSignal, other);
  };
  const group = {
    slot,
    axis: tile.zoomAxis,
    date,
    // The linked window, and with `own` (this chart is where the input was made) the other axis' window.
    apply(window, own) {
      if (side && own && side.role in own) local = own[side.role];
      if (!view || !has(view)) return;
      quiet = true;
      show(window);
      view.runAsync().finally(() => (quiet = false));
    },
    local: () => (side ? { [side.role]: local } : {}),
    spans() {
      // The way an axis runs on screen: x to the right and y up, unless the scale is reversed.
      const flip = name => (([from, to]) => (name === "x" ? to < from : from < to))(view.scale(name).range());
      const now = zoomNow(slot);
      return Object.fromEntries(Object.entries(view ? full : {}).map(([name, [lo, hi]]) => {
        const primary = name === tile.zoomAxis;
        const [a, b] = !primary ? local ?? [lo, hi] : !now ? [lo, hi] : date ? [Date.parse(now.start), Date.parse(now.end)] : [now.start, now.end];
        const days = !primary || !date ? undefined : (times.length ? [times[0], times.at(-1)] : [lo, hi]).filter(Number.isFinite).map(dayOf);
        return [name, { lo, hi, a, b, unit: primary && date ? DAY_MS : 0, flip: flip(name), days }];
      }));
    },
    windowOf: (name, [a, b]) => (name !== tile.zoomAxis ? [a, b] : date ? { start: dayOf(a), end: dayOf(b) } : { start: a, end: b }),
    // After an embed, which leaves the view unzoomed: its extents, then the link's window and the page's own for the other axis.
    paint() {
      measure();
      if (Object.hasOwn(state.zoom, slot) || local) group.apply(zoomNow(slot));
    },
    // After a query: another extent on the linked axis leaves nothing to undo; on the other axis its kept windows are left out of Undo.
    ranged() {
      const now = [canon(full[tile.zoomAxis]), canon(full[side?.role])];
      if (seen && seen[0] !== now[0]) zoomForget(slot);
      else if (seen && seen[1] !== now[1]) for (const step of zoomPast.get(slot) ?? []) if (step.origin === group) step.local = undefined;
      seen = now;
      group.fit?.();
    },
  };
  const zoomUp = embedded => {
    if (!tile.zoomKey || !has(embedded)) return;
    embedded.addSignalListener(signal, (_, domain) => {
      if (quiet || view !== embedded) return;
      const next = Array.isArray(domain) && domain.length === 2 ? { start: Math.min(...domain), end: Math.max(...domain) } : null;
      if (next && date) [next.start, next.end] = [dayOf(next.start), dayOf(next.end)];
      if (same(next, Object.hasOwn(state.zoom, slot) ? state.zoom[slot] : null)) return;
      if (next) put(state.zoom, slot, next);
      else delete state.zoom[slot];
      sync();
      for (const peer of zoomViews.get(slot)) if (peer !== group) peer.apply(next);
    });
    group.paint();
  };
  // Spec 0022 §4: the guide of a view with a linked date or number axis, an author's own scale binding included: it only reads
  // the scale. Bars on plain categories have none.
  const units = [tile.spec, ...vegaUnits(tile.spec)];
  const bars = units.some(u => (u.mark?.type ?? u.mark) === "bar") && ["nominal", "ordinal"].includes(units.map(u => u.encoding?.[{ x: "y", y: "x" }[tile.zoomAxis]]).find(e => typeof e?.field === "string")?.type);
  const guide = !tile.zoomKey || tile.zoom === false || bars ? null : guideMount(tile, handle.host, group, {
    // The plot lies in the drawing at the view's origin, inside its padding.
    rect(layer) {
      const marks = view?.container().querySelector(".marks");
      if (!marks) return null;
      const [at, box, [left, top], pad] = [marks.getBoundingClientRect(), layer.getBoundingClientRect(), view.origin(), view.padding()];
      return { x: at.left - box.left + left + pad.left, y: at.top - box.top + top + pad.top, width: view.width(), height: view.height() };
    },
    coords: () => (view ? drawnAt(view.scenegraph().root).map(t => (t == null ? NaN : Number(t))) : []),
    // A view without a scale of the axis' name (an author's own layout) has no place for a guide. A clamped scale draws what is
    // outside its domain at its end: such a coordinate is not shown. Nor is one that a scale of a fixed pixel range puts outside
    // the plot, however the domain holds it.
    at(value, rect) {
      try {
        const [low, high] = domain(tile.zoomAxis);
        const at = value >= low && value <= high ? view.scale(tile.zoomAxis)(value) : NaN;
        return at >= -0.01 && at <= rect[tile.zoomAxis === "x" ? "width" : "height"] + 0.01 ? at + rect[tile.zoomAxis] : undefined; // the plot's edge, to a rounding
      } catch {
        return undefined;
      }
    },
    span() {
      try {
        return (ends => (ends.every(Number.isFinite) ? ends : null))(domain(tile.zoomAxis));
      } catch {
        return null;
      }
    },
    value(pixel, rect) {
      try {
        return Number(view.scale(tile.zoomAxis).invert(pixel - rect[tile.zoomAxis]));
      } catch {
        return NaN;
      }
    },
    own: () => false,
    calm() {},
  });
  if (guide) handle.host.classList.add("relative");
  const whole = side ? { [side.role]: null } : {};
  if (tile.zoomKey && tile.zoom !== false) {
    if (!zoomViews.has(slot)) zoomViews.set(slot, new Set());
    zoomViews.get(slot).add(group);
    zoomResets.push(() => group.apply(null, whole));
  }
  // Reset zoom is no step: it leaves nothing to undo. The panel's button and the view's own double-click are the same reset.
  const reset = () => {
    zoomShow(slot, null, group, whole);
    zoomForget(slot);
  };
  const actions = mountClear(handle, [...new Set([...[].concat(tile.click ?? []), ...links.map(link => link.target)])], !generated ? undefined : bar => {
    const showPan = zoomButtons(bar, group, handle.host, reset, {
      on: () => panning,
      flip() {
        panning = !panning;
        touch(); // one finger pans the plot, not the page
        showPan();
        mover?.place();
      },
    });
    showPan();
  });
  // The spec with the page's parameters and the binding each link resolves to, prepared once and embedded with each state's
  // rows. A spec that cannot be prepared (`params` that is no list) fails its own tile, through its fill.
  let prepared = null;
  let unprepared = null;
  try {
    prepared = vegaSpec(tile, links, []);
  } catch (error) {
    unprepared = error;
  }
  // Spec 0022 §2: Edit selection only with an x or y role the spec binds to an interval selection. The edit model's axes come
  // from the live view's scales.
  const ranged = Object.entries(prepared?.bound ?? {}).some(([role, param]) => (role === "x" || role === "y") && param.kind === "interval");
  // The plot in the host's pixels: it lies in the drawing at the view's origin, inside its padding.
  const plotRect = () => {
    const marks = view?.container().querySelector(".marks");
    if (!marks) return null;
    const [at, box, [left, top], pad] = [marks.getBoundingClientRect(), handle.host.getBoundingClientRect(), view.origin(), view.padding()];
    return { x: at.left - box.left + left + pad.left, y: at.top - box.top + top + pad.top, width: view.width(), height: view.height() };
  };
  // The edit model's axes; with `area` (the plot's rectangle) each also has its place on the plot, for a drag (`dragAxis`).
  const editAxes = area => {
      if (!view?.featherbi || narrow) return null;
      const axes = [];
      for (const { role, target, field } of links) {
        if (view.featherbi[role].kind !== "interval") continue;
        if (role !== "x" && role !== "y") return null;
        let names = null;
        let slots; // a set's slots by the scale's own names: a gap keeps its name
        try {
          const scale = view.scale(role);
          if (scale.type === "band" || scale.type === "point") {
            // The axis' slots are the scale's, which holds SQL NULL and the text `null` in one: such a slot is the text where a
            // drawn row has it (after the spec's own transforms), and NULL, no category, where none does. A set's slot is a
            // category only while a row is drawn there: a domain the author fixed keeps slots the rows have left, as gaps.
            const domain = scale.domain();
            const key = v => (v instanceof Date ? String(+v) : String(v));
            const drawn = new Map(plotted(view.scenegraph().root, field, role).filter(v => v != null).map(v => [key(v), v]));
            const set = brushKind(target) === "dim";
            if (set) slots = domain;
            names = domain.map(d => (d != null ? (set ? drawn.get(key(d)) ?? null : d) : domain.some(o => o != null && key(o) === key(d)) ? null : drawn.get(key(d)) ?? null));
          }
        } catch {
          return null; // a view without a scale of the role's name
        }
        let made = editAxis(target, role, names, slots);
        if (made && area) {
          try {
            const scale = view.scale(role);
            const px = v => area[role] + scale(v);
            if (names) {
              const domain = scale.domain();
              made = dragAxis(made, { cell: i => (at => [at, at + (scale.bandwidth?.() ?? 0)])(px(domain[i])) });
            } else {
              // Where a move stops: the ends of the plotted rows (a missing coordinate is no 0), else of the scale.
              const ends = plotted(view.scenegraph().root, field, role).reduce(([low, high], v) => (v == null || !Number.isFinite(Number(v)) ? [low, high] : [Math.min(low, Number(v)), Math.max(high, Number(v))]), [Infinity, -Infinity]);
              const [p0, p1] = scale.range();
              made = dragAxis(made, { px, perPixel: (Number(scale.invert(p1)) - Number(scale.invert(p0))) / (p1 - p0), extent: ends[0] <= ends[1] ? ends : scale.domain().map(Number) });
            }
          } catch {
            return null;
          }
        }
        if (!made) return null;
        axes.push(made);
      }
      return axes.length ? { axes, area } : null;
  };
  const editor = ranged && actions?.clear ? selectionEditor({ bar: actions.bar, after: actions.clear, handle, read: () => editAxes() }) : null;
  // Spec 0022 §2, #458: a drag on the selection moves and resizes it, outside Pan; the frame lies over the embedded view.
  const mover = ranged ? selectionDrag({
    plot: handle.host,
    on: () => !panning,
    tips: () => [document.getElementById("vg-tooltip-element")].filter(Boolean), // the page's Vega tooltip: while a view is held, only that view's
    read: () => (area => (area ? editAxes(area) : null))(plotRect()),
  }) : null;
  if (mover) handle.host.classList.add("relative");
  // One finger edits or draws the interval, as a chart's active tool does; the other direction still scrolls the page.
  const drags = Object.entries(prepared?.bound ?? {}).filter(([role, param]) => (role === "x" || role === "y") && param.kind === "interval").map(([role]) => role);
  const touch = () => (handle.host.style.touchAction = panning || drags.length > 1 ? "none" : drags[0] === "x" ? "pan-y" : drags[0] === "y" ? "pan-x" : "");
  touch();
  if (editor) keepTitleWrap(handle, actions.bar, true); // as on a chart tile: Edit selection moves no title line (#459)
  const download = downloadButton(handle, tile, generated, async () => {
    if (!view) throw new Error("Chart is not ready");
    if (native !== null) {
      abandon(); // an unfinished brush is not a committed selection
      await new Promise(resolve => setTimeout(resolve, 0));
    }
    await writes;
    return view.toImageURL("png", 2);
  });
  if (generated) {
    handle.host.addEventListener("dblclick", reset);
    // Vega zooms on Ctrl/Cmd + wheel itself: the step is read once its view has run.
    const wheeled = zoomWheel(group);
    handle.host.addEventListener("wheel", event => {
      const live = view;
      if (!live || !(event.ctrlKey || event.metaKey)) return;
      const after = wheeled(event);
      setTimeout(() => live.runAsync().then(after));
    }, { capture: true, passive: true });
  }
  const embed = async () => {
    if (unprepared) throw unprepared;
    const [spec, bound] = [{ ...structuredClone(prepared.spec), data: { name: "rows", values: rows } }, structuredClone(prepared.bound)];
    const result = await vegaEmbed(handle.host, spec, { actions: false, ...(tile.spec.config ? {} : { config: vegaTheme(tile.spec), ...(tile.spec.usermeta?.embedOptions?.patch ? {} : { patch: vegaReadableLegend }) }) });
    const embedded = result.view;
    // An interval's pixel span is the signal `<param>_<channel>`; Vega-Lite numbers it when a field of that name took the name
    // first (`x: {field: x}`). The compiled spec says which: the one the data signal inverts. The rows are left out:
    // no signal lives in them, and a BIGINT in a list does not serialize.
    const compiled = JSON.stringify(result.vgSpec ?? "", (key, value) => (key === "data" ? undefined : value));
    for (const link of links) {
      const base = `${bound[link.role].name}_${link.role}`;
      bound[link.role].span = [base, `${base}_1`, `${base}_2`].find(name => compiled.includes(`invert(\\"${link.role}\\", ${name})`)) ?? base;
    }
    view = embedded;
    place(result.vgSpec);
    pending.clear();
    if (guide) handle.host.append(guide.layer); // the embed emptied the host
    // After every run of the view (a zoom, a resize), the guide is put where the scale now has its coordinate. A plot
    // fitted into its host may have no room left beside its axes (an authored pixel range wider than the tile): the
    // spec stays as written, the tile explains and points to its rows, and the chart is back once it has room.
    // Only a fitted dimension can run out of room: a size the author wrote (a strip of height 0) is drawn as written.
    const fit = result.vgSpec?.autosize?.type ?? result.vgSpec?.autosize;
    const [fitX, fitY] = [fit === "fit" || fit === "fit-x", fit === "fit" || fit === "fit-y"];
    const fits = () => {
      const now = (fitX && !(embedded.width() > 0)) || (fitY && !(embedded.height() > 0));
      if (now === narrow) return;
      narrow = now;
      handle.host.style.visibility = narrow ? "hidden" : ""; // hidden, not removed: the view still follows its host's size
      handle.update({ empty: narrow ? TOO_NARROW : null });
      download?.png(!narrow);
    };
    const ran = () => {
      if (view !== embedded) return;
      fits();
      guide?.place();
      if (!syncing) editor?.place(); // a run of the view's own (a control of the spec) may plot other categories; never read mid-write
      if (!syncing) mover?.place(); // the frame follows a zoom and a new size
      embedded.runAfter(ran, true);
    };
    fits();
    embedded.runAfter(ran, true);
    drawn = rowsKey(rows);
    embedded.addEventListener("click", (event, item) => {
      const dims = [].concat(tile.click ?? []);
      const values = dims.map(dim => asOption(dim, item?.datum?.[dim]));
      if (!dims.length || values.some(v => v == null)) return;
      pick(dims, values, Boolean(event?.ctrlKey || event?.metaKey));
    });
    // A selection the page did not write: a point applies at once, an interval when the drag is released.
    for (const link of links) {
      embedded.addSignalListener(bound[link.role].name, () => {
        if (syncing || view !== embedded) return;
        if (bound[link.role].kind !== "interval") vegaApply([[link, vegaRead(embedded, link, bound[link.role])]]);
        else if (native !== null) pending.add(link);
        else resync();
      });
    }
    view.featherbi = bound;
    await vegaSync();
    zoomUp(embedded);
  };
  // Writes the page's filter state into the view's selections, where they differ; the view is not embedded again.
  // One at a time: a second write never runs the view between the two axes of the first (Vega-Lite's scale trigger reads both).
  let writes = Promise.resolve();
  const vegaSync = (data = false) => (writes = writes.catch(() => {}).then(async () => {
    if (!view?.featherbi) return;
    syncing = true;
    try {
      if (data) {
        // Other rows, other extents: they are read from the unzoomed view, and the page's windows are drawn again. That run is no gesture.
        const zoomed = generated && has(view) && (zoomNow(slot) || local);
        quiet = Boolean(zoomed);
        if (zoomed) show(null, null);
        await view.change("rows", vega.changeset().remove(() => true).insert(rows)).runAsync();
        measure();
        if (zoomed) {
          show(zoomNow(slot));
          await view.runAsync();
        }
      }
      for (const link of links) await vegaWrite(view, link, view.featherbi[link.role], rows);
      await view.runAsync(); // the intervals' spans in one run: both axes of one parameter arrive together
      await vegaExact(view, links, rows);
    } finally {
      syncing = false;
      quiet = false;
      editor?.place();
      mover?.place();
    }
  }));
  const fill = async (engine, current) => {
    try {
      if (!engine || !vegaEmbed) return; // their own alerts are already shown
      rows = await run(engine, tile, tile.sql);
      if (!current()) return; // an older state's result is never painted
      handle.update({ empty: rows.length ? (narrow ? TOO_NARROW : null) : NO_DATA });
      if (!rows.length) {
        view = null;
        full = {};
        narrow = false;
        handle.host.style.visibility = "";
        handle.host.replaceChildren(); // an empty chart is the shell's "No data" message
        mover?.place();
      } else if (view) {
        const key = rowsKey(rows);
        await vegaSync(key !== drawn);
        drawn = key;
      } else await embed();
      group.ranged();
      guide?.painted();
      download?.png(Boolean(rows.length) && !narrow);
      // The edit model counts once the view has run everything it was given: the rows, the queued writes, the windows.
      if (view && rows.length) {
        await writes;
        await view.runAsync();
        if (current()) {
          shown = asked;
          editor?.publish();
        }
      }
    } catch (error) {
      if (current()) guide?.failed();
      if (current()) editor?.stale();
      throw error;
    } finally {
      if (current()) handle.update({ busy: false });
    }
  };
  // The theme replaces the view: a form drawn from the old one is dropped at once, whatever the new one plots, and the edit
  // model counts again once the replacement has run.
  // shortcut: a theme switch while a query for this tile is under way leaves Edit off until the next refresh; upgrade if that is reported.
  fill.theme = () => {
    if (!vegaEmbed || !rows.length) return;
    const at = asked;
    editor?.stale();
    embed().then(async () => {
      const live = view;
      editor?.stale(); // a fill that ended meanwhile published the replaced view
      await writes;
      await live.runAsync();
      if (asked === at && shown === at && view === live) editor?.publish();
    });
  };
  fill.invalidate = () => {
    asked++;
    editor?.stale();
  };
  return fill;
}

// A Vega-Lite tile's `select` (spec 0013 §5): per role, the filter target and the result column the encoding names.
const rowsKey = rows => JSON.stringify(rows, (_, v) => (typeof v === "bigint" ? String(v) : v));
const vegaUnits = spec => (Array.isArray(spec.layer) ? spec.layer : [spec]);
// The selection types that fit a target: a set on a categorical axis may be dragged (interval) or picked (point).
const vegaKinds = (target, role, type) => (brushKind(target) !== "dim" ? ["interval"] : (role === "x" || role === "y") && (type === "nominal" || type === "ordinal") ? ["interval", "point"] : ["point"]);
function vegaLinks(tile) {
  if (tile.click != null) return [];
  return Object.entries(tile.select ?? {}).flatMap(([role, target]) => {
    const encoded = [tile.spec, ...vegaUnits(tile.spec)].map(u => u.encoding?.[role]).find(e => typeof e?.field === "string");
    return encoded === undefined ? [] : [{ role, target, field: encoded.field, kinds: vegaKinds(target, role, encoded.type) }];
  });
}
// The other axis of a tile with a linked one, when it draws a number field: {role, field}.
function vegaSide(tile) {
  const role = { x: "y", y: "x" }[tile.zoomAxis];
  const encoded = [tile.spec, ...vegaUnits(tile.spec)].map(u => u.encoding?.[role]).find(e => typeof e?.field === "string");
  return encoded?.type === "quantitative" ? { role, field: encoded.field } : null;
}
// A copy of the spec with the page's rows in; each link that no author parameter covers gets one of its own.
function vegaSpec(tile, links, data) {
  const spec = { ...structuredClone(tile.spec), data: { name: "rows", values: data } };
  if (spec.width == null) spec.width = "container"; // the tile's sized host fills the chart; the spec's own size wins
  if (spec.height == null) spec.height = "container";
  const units = vegaUnits(spec);
  const unitName = i => (spec.layer ? units[i].name ?? `layer_${i}` : "");
  // The author's parameters with the view each one belongs to: a layer's own, or the top level's (its `views`, else the first layer).
  const owned = [...units.flatMap((unit, i) => (unit.params ?? []).map(param => ({ param, unit: unitName(i) }))), ...(spec.layer ? (spec.params ?? []).map(param => ({ param, unit: param.views?.[0] ?? unitName(0) })) : [])];
  const bound = {};
  for (const link of links) {
    let found = null;
    for (const { param, unit } of owned) {
      const select = typeof param.select === "string" ? { type: param.select } : param.select;
      if (found || !select || !link.kinds.includes(select.type) || param.bind === "scales" || select.bind === "scales") continue;
      if ((select.encodings ?? []).includes(link.role) || (select.fields ?? []).includes(link.field)) found = { name: param.name, unit, kind: select.type };
    }
    // An author's set selection with no opacity encoding of its own still has to show its marks.
    if (found && brushKind(link.target) === "dim") {
      const at = units.findIndex((_unit, i) => (spec.layer ? unitName(i) : "") === found.unit);
      const unit = units[Math.max(at, 0)];
      if (!unit.encoding?.opacity && !spec.encoding?.opacity) (unit.encoding ??= {}).opacity = { condition: { param: found.name, value: 1 }, value: 0.35 };
    }
    if (!found) {
      const kind = link.kinds[0];
      const name = `featherbi_${link.role}`;
      const at = units.length - 1;
      const unit = units[at];
      (unit.params ??= []).push({ name, select: kind === "point" ? { type: "point", fields: [link.field] } : { type: "interval", encodings: [link.role], translate: false } }); // the page moves a selection itself (spec 0022 §2): a press on it never starts Vega's own move
      if ((kind === "point" || link.kinds.includes("point")) && !unit.encoding?.opacity && !spec.encoding?.opacity) (unit.encoding ??= {}).opacity = { condition: { param: name, value: 1 }, value: 0.35 };
      found = { name, unit: unitName(at), kind };
    }
    bound[link.role] = found;
  }
  // Spec 0013 §6: native wheel zoom on the primary axis when the author binds none; the drag stays with the selections.
  // Wheel zoom is Ctrl/Cmd only, so a plain wheel scrolls the page. An author's own scale binding is the viewport and stays as written.
  if (tile.zoomAxis && tile.zoom !== false && !tile.zoomParam) {
    (units.at(-1).params ??= []).push({ name: "featherbi_zoom", bind: "scales", select: { type: "interval", encodings: [tile.zoomAxis], zoom: "wheel![event.ctrlKey || event.metaKey]", translate: false } });
    // Spec 0022 §3: the other axis, when it is a number axis, is bound without any gesture: the zoom buttons move it, in this chart only.
    const side = vegaSide(tile);
    if (side) units.at(-1).params.push({ name: "featherbi_side", bind: "scales", select: { type: "interval", encodings: [side.role], zoom: false, translate: false } });
  }
  return { spec, bound };
}
const dayOf = ms => new Date(ms).toISOString().slice(0, 10);
// What the view's selection holds as filter value (a set, a range or a date span), null when it selects nothing.
function vegaRead(view, link, param) {
  const held = view.signal(param.name)?.[link.field];
  if (!Array.isArray(held) || !held.length) return null;
  if (brushKind(link.target) === "dim") return held;
  const [low, high] = [Number(held[0]), Number(held[1])].sort((a, b) => a - b);
  if (!Number.isFinite(low) || !Number.isFinite(high)) return null;
  return brushKind(link.target) === "date" ? { from: dayOf(low), to: dayOf(high) } : { min: low, max: high };
}
// A completed gesture becomes filter state, the way a chart's drag does: [link, value] pairs, all in one change.
function vegaApply(pairs) {
  settleClick(true);
  const selection = [];
  let cleared = false;
  for (const [link, value] of pairs) {
    if (value === null) {
      clearBrush(link.target);
      cleared = true;
    } else if (brushKind(link.target) === "dim") {
      const values = value.map(v => optionOf(link.target, asOption(link.target, v))).filter(v => v !== undefined);
      if (values.length) selection.push([link.target, values]);
    } else selection.push([link.target, value]);
  }
  if (selection.length) applyBrush(selection);
  else if (cleared) changed();
}
// A drawn interval lives in the view as pixels, and its values come back from them a hair off: an end mark of the filter's range would
// fall out of it. Where every axis of an interval has a closed range in the filter state, the selection holds exactly those values.
// Only an axis the selection stores as a continuous range (type `R`): one stored as a list of members (a band or point axis) keeps them.
async function vegaExact(view, links, rows) {
  for (const name of new Set(links.filter(link => brushKind(link.target) !== "dim").map(link => view.featherbi[link.role].name))) {
    const link = links.find(link => view.featherbi[link.role].name === name);
    const fields = view.signal(`${name}_tuple_fields`) ?? [];
    const held = view.data(`${name}_store`) ?? [];
    const active = links.some(link => view.featherbi[link.role].name === name && isBrushed(link.target));
    if (!active) {
      if (held.length) await view.change(`${name}_store`, vega.changeset().remove(() => true)).runAsync();
      continue;
    }
    const values = fields.map(({ field, type }, i) => {
      const linked = links.find(link => link.field === field && view.featherbi[link.role].name === name);
      if (type !== "R") {
        // A sorted ordinal's pixel neighbours need not be its numeric neighbours.
        if (linked && brushKind(linked.target) === "range" && isBrushed(linked.target)) return view.scale(linked.role).domain().filter(value => inBrush(linked.target, value));
        return held[0]?.values[i] ?? null;
      }
      const target = linked?.target;
      if (target === undefined) return null;
      // A zoomed scale is only the viewport; inactive and open bounds span the queried data instead.
      const domain = rows.reduce(([low, high], row) => {
        const value = Number(row[linked.field]);
        return Number.isFinite(value) ? [Math.min(low, value), Math.max(high, value)] : [low, high];
      }, [Infinity, -Infinity]);
      if (!isBrushed(target)) return domain;
      const range = brushKind(target) === "date" ? null : rangeOf(state.ranges, target);
      const ends = (brushKind(target) === "date" ? [Date.parse(state.from), Date.parse(state.to) + DAY_MS - 1] : [range.min, range.max]).map((v, i) => Number(v == null ? domain[i] : v));
      // An open bound beyond the queried extent is empty: pin it to the explicit end instead of reversing the pair.
      if (range && (range.min == null) !== (range.max == null) && ends[0] > ends[1]) {
        const at = range.min == null ? ends[1] : ends[0];
        return [at, at];
      }
      return ends.every(Number.isFinite) ? ends : null;
    });
    if (!fields.length || values.includes(null)) continue;
    if (held.length === 1 && JSON.stringify(held[0].values) === JSON.stringify(values)) continue;
    // A clamped pixel span can leave no tuple; the bound parameter still supplies the unit for the exact filter tuple.
    await view.change(`${name}_store`, vega.changeset().remove(() => true).insert({ unit: held[0]?.unit ?? view.featherbi[link.role].unit, fields, values })).runAsync();
  }
}
const vegaPixel = (scale, value, edge) => {
  const [a, b] = scale.range();
  const at = value === null || !Number.isFinite(value) ? (edge ? Math.max(a, b) : Math.min(a, b)) : scale(value);
  return Math.min(Math.max(at, Math.min(a, b)), Math.max(a, b));
};
// Moves the view's selection to the filter state, only where it differs.
async function vegaWrite(view, link, param, data) {
  const target = link.target;
  const set = (name, value) => view.signal(name, value);
  if (brushKind(target) === "dim") {
    const wanted = selected(state.dims, target);
    const held = (vegaRead(view, link, param) ?? []).map(v => optionOf(target, asOption(target, v)));
    const sameKeys = JSON.stringify(inOptionOrder(held, filters.options[target])) === JSON.stringify(wanted);
    const fields = view.signal(`${param.name}_tuple_fields`) ?? [];
    const rowsOf = data.filter(r => wanted.includes(optionOf(target, asOption(target, r[link.field]))));
    const values = [...new Set(rowsOf.map(r => r[link.field]))];
    const store = tuple => view.change(`${param.name}_store`, vega.changeset().remove(() => true).insert(tuple));
    if (param.kind === "point") {
      // One complete tuple per distinct plotted projection of the selected rows, in the projection's order.
      const tuples = new Map(rowsOf.map(row => { const v = fields.map(f => row[f.field]); return [JSON.stringify(v), v]; }));
      const held = new Set((view.data(`${param.name}_store`) ?? []).map(t => JSON.stringify(t.values)));
      if (sameKeys && held.size === tuples.size && [...tuples.keys()].every(k => held.has(k))) return;
      const change = vega.changeset().remove(() => true);
      for (const v of tuples.values()) change.insert({ unit: param.unit, fields, values: v });
      view.change(`${param.name}_store`, change);
    } else {
      if (sameKeys) return;
      // A span over the selected bands of the real category domain; a set with a gap in it has no span to draw,
      // so the brush is cleared and the selection store holds exactly the set.
      const scale = view.scale(link.role);
      const domain = scale.domain();
      const at = values.map(v => domain.indexOf(v)).filter(i => i >= 0).sort((a, b) => a - b);
      const contiguous = at.every((i, k) => k === 0 || i === at[k - 1] + 1);
      const edges = at.flatMap(i => [scale(domain[i]), scale(domain[i]) + scale.bandwidth()]);
      view.signal(param.span, edges.length && contiguous ? [Math.min(...edges) + 1, Math.max(...edges) - 1] : []);
      if (!contiguous) {
        await view.runAsync();
        store({ unit: param.unit, fields, values: [at.map(i => domain[i])] });
      }
    }
    return void (await view.runAsync());
  }
  const brushed = isBrushed(target);
  const held = vegaRead(view, link, param);
  if (brushKind(target) === "date" ? (held ? held.from === state.from && held.to === state.to : !brushed) : JSON.stringify(held) === JSON.stringify(brushed ? { min: rangeOf(state.ranges, target).min, max: rangeOf(state.ranges, target).max } : null)) return;
  const scale = view.scale(link.role);
  let span = [];
  if (brushed) {
    const [low, high] = brushKind(target) === "date" ? [Date.parse(state.from), Date.parse(state.to) + DAY_MS - 1] : [rangeOf(state.ranges, target).min, rangeOf(state.ranges, target).max].map(v => (v == null ? null : Number(v)));
    span = [vegaPixel(scale, low, false), vegaPixel(scale, high, true)].sort((a, b) => a - b);
  }
  set(param.span, span); // run by the caller, with the other axis' span
}

// Pivot totals arrive from SQL as r_total/c_total markers; the renderer only lays them out. A header sorts the rows that
// are not totals (spec 0021 §7): ascending, descending, then the SQL's order again; totals stay last and at the right.
const PIVOT_CORNER = Symbol("row label");
// Two values of one column by their exact size: numbers as they are; exact digits (a DECIMAL, an integer beyond a
// double) and the safe integers next to them as integers on the longer fraction's scale. Other texts in code-unit order.
const exactCompare = (a, b) => {
  const digits = v => /^-?\d+(\.\d+)?$/.exec(String(v))?.[0].split(".");
  const [x, y] = [digits(a), digits(b)];
  if ((typeof a === "number" && typeof b === "number") || !x || !y) return (a > b) - (a < b);
  const scale = Math.max(x[1]?.length ?? 0, y[1]?.length ?? 0);
  const [p, q] = [x, y].map(([whole, fraction = ""]) => BigInt(whole + fraction.padEnd(scale, "0")));
  return (p > q) - (p < q);
};
function mountPivot(tile, handle) {
  const body = handle.host;
  downloadButton(handle, tile);
  const format = formatter(tile.format);
  let sort = null; // { by: a column's value or PIVOT_CORNER, direction: "asc" | "desc" }
  let data = null; // { columns, entries } of the last rows, in the SQL's order
  const sorted = () => {
    if (!sort) return data.entries;
    const key = ([label, entry]) => (sort.by === PIVOT_CORNER ? label : entry.cells.get(sort.by));
    const way = sort.direction === "asc" ? 1 : -1;
    // An empty cell sorts last in both directions; a label compares as the page's language does.
    const compare = (a, b) => (a == null || b == null ? (a == null) - (b == null) : way * (sort.by === PIVOT_CORNER ? String(a).localeCompare(String(b), config.locale, { numeric: true }) : exactCompare(a, b)));
    return [...data.entries.filter(([, entry]) => !entry.total).sort((a, b) => compare(key(a), key(b))), ...data.entries.filter(([, entry]) => entry.total)];
  };
  function draw() {
    const { columns } = data;
    // The header that sorted keeps the focus through the redraw.
    const focused = body.contains(document.activeElement) ? document.activeElement.closest("thead th") : null;
    const focusAt = focused ? [...focused.parentElement.children].indexOf(focused) : -1;
    const table = el("table", "table w-full");
    const header = table.appendChild(el("thead", "")).appendChild(el("tr", ""));
    const head = (by, label, className, name) => {
      // The table's own header colour (tools/app.css): DaisyUI's 60 % is under 4.5:1 on the surface and on a total's tint.
      const cell = header.appendChild(el("th", `cursor-pointer font-semibold text-base-content ${className}`));
      cell.scope = "col";
      const direction = sort?.by === by ? sort.direction : false;
      if (direction) cell.setAttribute("aria-sort", direction === "asc" ? "ascending" : "descending");
      const button = cell.appendChild(el("button", "inline-flex min-h-6 min-w-6 cursor-pointer items-center gap-1"));
      button.type = "button";
      button.append(el("span", "", label));
      if (direction) button.append(tableSortMark(direction));
      if (name) button.setAttribute("aria-label", name);
      // The whole header cell is the pointer target; the button is the keyboard one, and its click bubbles here.
      cell.onclick = () => {
        sort = !direction ? { by, direction: "asc" } : direction === "asc" ? { by, direction: "desc" } : null;
        draw();
      };
      return cell;
    };
    head(PIVOT_CORNER, tile.click ?? "", "", tile.click ? null : say("pivotRowLabels"));
    for (const [i, column] of columns.entries()) {
      // A column of NULL or of blank text still names its sort button (WCAG 4.1.2): the empty value, or the column's place.
      const cell = head(column.value, column.value == null ? say("emptyValue") : String(column.value).trim() ? column.value : say("tableColumnN", { n: i + 1 }), column.total ? "bg-base-200" : "");
      cell.style.textAlign = "right";
      cell.style.whiteSpace = "nowrap";
    }
    // Heatmap (spec 0021 §7): each cell that is no total is tinted by its place between the least and the greatest of them.
    const plain = tile.heatmap ? data.entries.filter(([, entry]) => !entry.total).flatMap(([, entry]) => columns.filter(c => !c.total).map(c => entry.cells.get(c.value))).filter(v => v != null).map(Number) : [];
    const [low, high] = [Math.min(...plain), Math.max(...plain)];
    const tbody = table.appendChild(el("tbody", ""));
    for (const [label, entry] of sorted()) {
      const tr = tbody.appendChild(el("tr", entry.total ? "font-semibold bg-base-200" : ""));
      const th = el("th", entry.total ? "font-semibold" : "font-medium");
      th.scope = "row";
      if (tile.click && !entry.total) {
        const button = el("button", "link cursor-pointer", label);
        button.type = "button";
        const activate = event => pick([tile.click], [asOption(tile.click, label)], event.ctrlKey || event.metaKey);
        button.onclick = activate;
        button.onkeydown = event => {
          if (event.key !== "Enter" || !(event.ctrlKey || event.metaKey)) return;
          event.preventDefault(); // the native click would otherwise activate the row a second time
          activate(event);
        };
        th.append(button);
      } else th.textContent = label;
      tr.append(th);
      for (const column of columns) {
        const value = entry.cells.get(column.value);
        const td = el("td", column.total ? "font-semibold bg-base-200" : "", value == null ? "–" : format.format(value));
        td.style.textAlign = "right";
        td.style.whiteSpace = "nowrap";
        if (plain.length && !entry.total && !column.total && value != null) td.style.backgroundColor = tableHeat(high > low ? (Number(value) - low) / (high - low) : 1);
        tr.append(td);
      }
    }
    body.replaceChildren(table);
    if (focusAt >= 0) header.children[focusAt]?.querySelector("button").focus();
  }
  return async (engine, current) => {
    try {
      if (!engine) return;
      const rows = await run(engine, tile, tile.sql);
      if (!current()) return;
      handle.update({ empty: rows.length ? null : NO_DATA });
      if (!rows.length) return void body.replaceChildren();
      const columns = [];
      const seenColumns = new Set();
      const byRow = new Map();
      // A number as the engine holds it (a DECIMAL, an integer beyond a double: its digits), so the cells sort and read exactly.
      const numeric = Object.hasOwn(rows.numbers, "v");
      for (const [i, row] of rows.entries()) {
        if (!byRow.has(row.r)) byRow.set(row.r, { total: false, cells: new Map() });
        const entry = byRow.get(row.r);
        entry.total ||= Boolean(row.r_total);
        entry.cells.set(row.c, numeric ? rows.exact(i, "v") : row.v);
        if (!seenColumns.has(row.c)) {
          seenColumns.add(row.c);
          columns.push({ value: row.c, total: Boolean(row.c_total) });
        }
      }
      columns.sort((a, b) => Number(a.total) - Number(b.total));
      // A sort by a column the new rows no longer have goes back to the SQL's order.
      if (sort && sort.by !== PIVOT_CORNER && !seenColumns.has(sort.by)) sort = null;
      data = { columns, entries: [...byRow.entries()].sort((a, b) => Number(a[1].total) - Number(b[1].total)) };
      draw();
    } finally {
      if (current()) handle.update({ busy: false });
    }
  };
}

// Text tiles take a small Markdown subset: #, ## and ### headings, paragraphs, "- " lists, **bold**, *italic* and [label](http(s) link).
// Everything else stays literal text; every node is built from text, never from HTML.
const INLINE = /\*\*(.+?)\*\*|\*(.+?)\*|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g;
// Spec 0018 §3: `{{value:<name>}}` in a text tile becomes a node whose text the tile's query sets, never Markdown or HTML.
const VALUE = /\{\{\s*value:\s*([^{}\s]+)\s*\}\}/g;
function placeValues(parent, text, slots) {
  let at = 0;
  for (const m of slots ? text.matchAll(VALUE) : []) {
    const node = el("span", "tabular-nums", "…");
    (slots[m[1]] ??= []).push(node);
    parent.append(text.slice(at, m.index), node);
    at = m.index + m[0].length;
  }
  parent.append(text.slice(at));
}
function inline(parent, text, slots) {
  let at = 0;
  for (const m of text.matchAll(INLINE)) {
    const node = m[1] != null ? el("strong", "font-semibold") : m[2] != null ? el("em", "") : Object.assign(el("a", "link"), { href: m[4], target: "_blank", rel: "noopener" });
    placeValues(node, m[1] ?? m[2] ?? m[3], slots);
    placeValues(parent, text.slice(at, m.index), slots);
    parent.append(node);
    at = m.index + m[0].length;
  }
  placeValues(parent, text.slice(at), slots);
}
function mountText(tile, handle) {
  const body = handle.host;
  const flat = s => s.trim().replace(/\s*\n\s*/g, " ");
  const values = Object.entries(tile.values ?? {});
  const slots = values.length ? {} : null; // without `values` the text is as it always was
  for (const block of String(tile.markdown ?? "").trim().split(/\n\s*\n/)) {
    const heading = block.match(/^(#{1,3}) +(.*)$/s);
    if (heading) inline(body.appendChild(el(`h${heading[1].length + LEVEL}`, "text-base font-semibold text-base-content")), flat(heading[2]), slots);
    else if (block.startsWith("- ")) {
      const list = body.appendChild(el("ul", "list-disc space-y-1 pl-5"));
      for (const item of block.split(/^- /m).slice(1)) inline(list.appendChild(el("li", "")), flat(item), slots);
    } else inline(body.appendChild(el("p", "")), flat(block), slots);
  }
  if (!values.length) return async () => {};
  const formats = Object.fromEntries(values.map(([name, spec]) => [name, formatter(spec.format)]));
  const paint = (name, text) => (slots[name] ?? []).forEach(node => (node.textContent = text));
  // Each value as a KPI's: one row, `value` formatted, NULL as –; a query that fails leaves – and fails the tile.
  return async (engine, current) => {
    if (!engine) return;
    for (const [name] of values) paint(name, "…");
    handle.update({ busy: true });
    const results = await Promise.allSettled(values.map(([name, spec]) => run(engine, tile, spec.sql, name)));
    if (!current()) return; // an older state's result is never painted
    for (const [k, [name]] of values.entries()) {
      const value = results[k].status === "fulfilled" ? results[k].value[0]?.value : null;
      paint(name, value == null ? "–" : typeof value === "number" || typeof value === "bigint" ? formats[name].format(value) : String(value));
    }
    handle.update({ busy: false });
    const failed = results.find(result => result.status === "rejected");
    if (failed) throw failed.reason;
  };
}

// A custom tile owns its host's contents, but not filter validation, query generations or the shell's error chrome.
function mountCustom(tile, handle) {
  let instance = null;
  let failed = false;
  let seq = 0;
  const revoke = owner => {
    owner.live = false;
    owner.controller?.abort();
    owner.observer?.disconnect();
  };
  const invoke = (owner, callback, argument, generation) => {
    try {
      Promise.resolve(callback(argument)).catch(error => {
        if (instance === owner && owner.live && generation === seq) tileFailed(tile, handle, error);
      });
    } catch (error) {
      if (instance === owner && owner.live && generation === seq) tileFailed(tile, handle, error);
    }
  };
  const fill = async (engine, current) => {
    const mine = ++seq;
    instance?.controller?.abort();
    if (instance) instance.reported = false;
    if (!engine || !current() || failed) return;
    if (!instance) {
      try {
        const module = await import(tile.entry);
        if (!current() || mine !== seq) return;
        if (module.manifest?.customTile !== 1) throw new Error("the custom tile does not export manifest = { customTile: 1 }");
        if (typeof module.mount !== "function") throw new Error("the custom tile does not export mount()");
        const owner = { live: true, controller: null, callbacks: null, observer: null, reported: false };
        instance = owner;
        const live = () => instance === owner && owner.live;
        const api = Object.freeze({
          id: tile.id ?? tile.title ?? "custom",
          asset(name) {
            if (!live()) return "";
            if (typeof name === "string" && Object.hasOwn(tile.assets ?? {}, name)) return tile.assets[name];
            const error = new Error(`custom tile asset “${name}” is not declared`);
            owner.reported = true;
            tileFailed(tile, handle, error);
            throw error;
          },
          dim(name, values) { if (live()) actions.dim(name, Array.isArray(values) ? values.map(value => asOption(name, value, true)) : values); },
          toggle(name, value) { if (live()) actions.toggle(name, asOption(name, value, true)); },
          date(key, value) { if (live()) actions.date(key, value); },
          range(name, min, max) { if (live()) actions.range(name, min, max); },
          reportError(error) { if (live()) { owner.reported = true; tileFailed(tile, handle, error); } },
        });
        owner.callbacks = module.mount(handle.host, api);
        if (typeof owner.callbacks?.update !== "function") throw new Error("custom tile mount() must return update()");
        if (typeof owner.callbacks.resize === "function") {
          let size = null;
          owner.observer = new ResizeObserver(entries => {
            const { width, height } = entries.at(-1).contentRect;
            if (!width || !height || (size && size.width === width && size.height === height)) return;
            size = { width, height };
            invoke(owner, owner.callbacks.resize, size, seq);
          });
          owner.observer.observe(handle.host);
        }
      } catch (error) {
        if (instance) revoke(instance);
        instance = null;
        handle.host.replaceChildren();
        failed = true;
        throw error;
      }
    }
    const owner = instance;
    const controller = new AbortController();
    owner.controller = controller;
    const pairs = await Promise.all(Object.entries(tile.queries).map(async ([name, sql]) => {
      try {
        const x = filtered(sql, excluded(tile));
        noteSql(tile, name, x);
        return [name, await engine.custom(x.sql, x.params, tile.queryTypes[name])];
      } catch (error) {
        throw Object.assign(new Error("named custom query failed", { cause: error }), { queryName: name });
      }
    }));
    if (!current() || mine !== seq || !owner.live) return;
    handle.update({ busy: false, ...(owner.reported ? {} : { error: null }) });
    invoke(owner, owner.callbacks.update, { results: Object.fromEntries(pairs), filters: filterSnapshot(), theme: { dark }, signal: controller.signal }, mine);
  };
  fill.invalidate = () => {
    seq++;
    instance?.controller?.abort();
  };
  fill.hide = () => {
    const owner = instance;
    instance = null;
    failed = false;
    seq++;
    if (!owner) return;
    revoke(owner);
    if (typeof owner.callbacks.destroy === "function") {
      try { Promise.resolve(owner.callbacks.destroy()).catch(() => {}); } catch {} // teardown errors belong to code already removed
    }
    handle.host.replaceChildren();
  };
  fill.theme = () => {
    const owner = instance;
    if (owner?.live && typeof owner.callbacks.themeChanged === "function") invoke(owner, owner.callbacks.themeChanged, { dark }, seq);
  };
  return fill;
}

// A page failure is the shell's alert; a tile failure is that tile's error, which the default shell shows in the same place.
function fail(message, error) {
  console.error(error);
  view.alert("error", message);
}
// The whole error goes to the console; the tile gets its first line (#437), which the shell shows as text. A reader who
// cannot change the statement can change the filters, reload, or pass that line on to the author.
function tileFailed(tile, handle, error) {
  const query = error?.queryName;
  const name = [tile.title, tile.id].find(value => typeof value === "string" && value.trim()) ?? say("tileNumber", { n: config.tiles.indexOf(tile) + 1 });
  const cause = query == null ? error : error.cause;
  console.error(cause);
  // The engine's line follows the page's text, also one an author wrote without a place for it.
  handle.update({ error: `${query == null ? say("tileFailed", { name }) : say("tileQueryFailed", { name, query })} ${engineLine(cause)}` });
}

// Remote snapshot (spec 0002): every table is downloaded whole, in parallel, under one progress bar.
// -> { <table>: Uint8Array } without the tables that failed (each reported by name), or null when a 403 says the links have expired.
async function download(remote, until) {
  const total = Object.values(remote.tables).reduce((sum, t) => sum + t.bytes, 0);
  let done = 0;
  let expired = false;
  const show = () => view.remote(until, { loaded: done, total });
  show();
  const tables = {};
  await Promise.all(Object.entries(remote.tables).map(async ([table, { url }]) => {
    let status = "network or CORS error";
    try {
      const response = await fetch(url);
      status = `HTTP ${response.status}`;
      if (response.status === 403) expired = true; // S3 answers an expired signature with 403
      if (!response.ok) throw new Error(status);
      const chunks = [];
      const reader = response.body.getReader();
      for (let part = await reader.read(); !part.done; part = await reader.read()) {
        chunks.push(part.value);
        done += part.value.length;
        show();
      }
      tables[table] = new Uint8Array(await new Blob(chunks).arrayBuffer());
    } catch (error) {
      if (!expired) fail(say("tableFailed", { table, status }), error);
    }
  }));
  view.remote(until, null);
  return expired ? null : tables;
}

// Filter state: a set of values per dimension (an array in option order; no entry means All) plus the date range; the
// default range is anchored on the snapshot (spec 0007 §1).
const filters = config.filters;
// `tab` is the open tab of a page with tabs, 1-based (spec 0005 §5).
// `ranges` holds an entry per range filter that has an endpoint: {min, max}, each a number, the digits of an integer beyond
// a double (a string), or null (spec 0008 §1, revision 3).
// `zoom` holds the linked zoom windows, {key: {start, end}}, apart from every filter (spec 0013 §6).
const state = { dims: {}, ranges: {}, zoom: {}, params: {}, ...filters.range, tab: 1 };
// A change of the state goes to the URL at once (no history entry per change); until the engine is up that is all `refresh` does.
const sync = () => history.replaceState(null, "", serializeHash(state, filters) || location.pathname + location.search);
let refresh = sync;
let barReady = false; // the filter bar is drawn once the engine has had its turn
const drawFilters = () => {
  for (const fit of brushTools) fit();
  if (barReady) drawBar();
};
const filterSnapshot = () => ({ dims: Object.fromEntries(Object.entries(state.dims).map(([name, values]) => [name, [...values]])), from: state.from ?? null, to: state.to ?? null, ranges: Object.fromEntries(Object.entries(state.ranges).map(([name, { min, max }]) => [name, { min, max }])), params: paramValues() });
// Every parameter's current value (spec 0018 §1): its own entry, else its default.
const paramValues = () => Object.fromEntries(Object.entries(filters.params ?? {}).map(([name, spec]) => [name, Object.hasOwn(state.params, name) ? state.params[name] : spec.default]));
const drawBar = () => view.filters(filterSnapshot());
// After a change of the filter state: repaint the filters, then query.
const changed = () => {
  drawFilters();
  return refresh();
};
// Every change of a dimension's set ends here: options only, in option order; an empty set is no entry.
const setDim = (name, values) => {
  const kept = inOptionOrder(values, filters.options[name]);
  if (kept.length) state.dims[name] = kept;
  else delete state.dims[name];
};
const toggled = (name, value) => (selected(state.dims, name).includes(value) ? selected(state.dims, name).filter(v => v !== value) : [...selected(state.dims, name), value]);
// A value a tile shows as the dimension's own option, undefined without one.
const optionOf = (dim, value) => {
  const options = filters.options[dim] ?? [];
  return options.includes(value) ? value : options.find(o => String(o) === String(value));
};
// A click on a tile's element (spec 0007 §3): a plain click replaces each dimension's set with the clicked value, and
// clears it when that value is already the only selection; a toggle click adds or removes the value, the others stay.
// The clicked value becomes the dimension's own option, also when the tile wrote it as text (`id::VARCHAR AS x` over a
// numeric dimension): the state holds options only, so the shell's chip and checkbox act on it. No such option: no click.
// A shift click adds the value to the set (a toggle wins over it). `keep` (a legend entry) replaces also a sole selection: only marks clear.
function pick(dims, clicked, toggle = false, add = false, keep = false) {
  settleClick(true); // the waiting click itself is settled before it comes here
  const values = dims.map((dim, i) => optionOf(dim, clicked[i]));
  if (values.includes(undefined)) return;
  const only = dims.every((dim, i) => selected(state.dims, dim).length === 1 && selected(state.dims, dim)[0] === values[i]);
  dims.forEach((dim, i) => setDim(dim, toggle ? toggled(dim, values[i]) : add ? [...new Set([...selected(state.dims, dim), values[i]])] : only && !keep ? [] : [values[i]]));
  changed();
}

// The shell's inputs (references/shell.md): plain text and values, never SQL, source paths or library objects.
const tabbed = config.layout === "tabs";
const day = iso => DAY.format(new Date(iso));
// Header line (spec 0005 §4): the snapshot's first and last date, which the build carried, and the source label.
// Spec 0016 §1: the same parts as label-value pairs, for a shell that sets them apart.
// `opened` is what the viewer opened (a file name or "<n> files"): the pair after the build's own (spec 0015 §3).
const liveStatus = [];
const failedLive = new Set();
const statusOf = (period, opened) => [...liveStatus, ...(period ? [{ label: say("dataAsOf"), value: day(period.max) }, { label: say("period"), value: `${day(period.min)} – ${day(period.max)}` }] : []), ...(boot.source != null ? [{ label: say("source"), value: boot.source }] : []), ...(opened != null ? [{ label: say("opened"), value: opened }] : [])];
const lineOf = pairs => pairs.map(({ label, value }) => `${label} ${value}`).join(" · ") || null;
const status = statusOf(boot.period, null);
const headerLine = lineOf(status);
const page = {
  // Spec 0018 §5, shell v7: the page's language tag and its words by key (the shell's own chrome reads them).
  lang: boot.lang ?? "en",
  labels: { ...(boot.labels ?? {}) },
  title: boot.title,
  logo: boot.logo,
  subtitle: boot.subtitle,
  headerLine,
  status,
  header: { title: boot.header?.title ?? "large", status: boot.header?.status ?? "row" },
  panels: { sections: boot.panels?.sections ?? "open", filters: boot.panels?.filters ?? "open" },
  canToggleTheme: boot.canToggleTheme,
  hasDate: Boolean(filters.date),
  open: Object.entries(config.open ?? {}).map(([name, o]) => ({ name, label: o.label ?? name, accept: o.accept, multiple: true })),
  query: Boolean(config.query),
  queryPlacement: config.query?.placement,
  defaultDates: filters.date ? { ...filters.range } : null,
  dimensions: Object.keys(filters.dims).map(name => ({ name, options: [...filters.options[name]] })),
  ranges: Object.keys(filters.ranges ?? {}).map(name => ({ name, ...filters.limits[name] })),
  // Spec 0018 §1, shell v7: each parameter as declared, with its label (the name without one).
  params: Object.entries(filters.params ?? {}).map(([name, spec]) => ({ name, type: spec.type, label: spec.label ?? name, default: spec.default, min: spec.min ?? null, max: spec.max ?? null, step: spec.step ?? null, options: spec.options ? [...spec.options] : null })),
  layout: config.layout ?? "flat",
  design: boot.design,
  groups: [],
};
// Spec 0018 §2, shell v7: what a control tile's entry names (the build checked that it names one of them).
const controlKind = name => (Object.hasOwn(filters.params ?? {}, name) ? "param" : Object.hasOwn(filters.dims, name) ? "dim" : Object.hasOwn(filters.ranges ?? {}, name) ? "range" : "date");
{
  let from = 0;
  for (const section of config.sections ?? [{ title: null, tiles: config.tiles.length }]) {
    const tiles = config.tiles.slice(from, from + section.tiles);
    page.groups.push({ title: section.title, tiles: tiles.map(t => ({ type: t.type, title: t.title ?? "", note: t.note || null, hasSpark: Boolean(t.spark), size: t.size ?? (t.type === "kpi" ? "small" : "medium"), ...(t.type === "control" ? { controls: t.controls.map(name => ({ kind: controlKind(name), name })) } : {}), showSql: showsSql(t) })) });
    from += section.tiles;
  }
}

// The colour scheme: set on the document before first paint (the template), switched only by the viewer, never saved.
let dark = document.documentElement.dataset.theme === "night";
function setTheme(value) {
  dark = value;
  document.documentElement.dataset.theme = dark ? "night" : "winter";
  view.theme(dark);
  const theme = chartTheme();
  for (const chart of charts) chart.setTheme(theme);
  for (const members of zoomViews.values()) for (const member of members) member.redraw?.(); // the chart library drops the page's windows with the theme
  for (const tiles of groups) for (const [, , fill] of tiles) fill.theme?.();
}
const hideOtherTabs = n => {
  for (const [s, tiles] of groups.entries()) if (s !== n - 1) for (const [, , fill] of tiles) fill.hide?.();
};
// User gestures from the shell. Each is checked: only declared dimensions and their options, declared ranges with numbers, dates, in-range tabs.
let openQuery = () => {};
let closeQuery = () => {};
let queryPanel = null; // the Query panel once it is built
const actions = Object.freeze({
  // Replaces the dimension's set; an empty array is All.
  dim(name, values) {
    if (!Object.hasOwn(filters.dims, name) || !Array.isArray(values) || !values.every(value => filters.options[name].includes(value))) return;
    settleClick(true);
    setDim(name, values);
    changed();
  },
  // Adds one option to the dimension's set, or removes it.
  toggle(name, value) {
    if (!Object.hasOwn(filters.dims, name) || !filters.options[name].includes(value)) return;
    // A chip or a checkbox said what it does when it was drawn (#450): removing a value never adds it, and the reverse,
    // also when a waiting click, applied first, has already taken the value out or put it in.
    const remove = selected(state.dims, name).includes(value);
    settleClick(true);
    const now = selected(state.dims, name);
    setDim(name, remove ? now.filter(v => v !== value) : [...new Set([...now, value])]);
    changed();
  },
  date(key, value) {
    if (!filters.date || (key !== "from" && key !== "to")) return;
    // Only the build's own default can bypass ISO-day validation (for example DuckDB's infinity).
    if (value !== filters.range[key] && value !== null && !(typeof value === "string" && isoDate(value))) return;
    settleClick(true);
    state[key] = value;
    changed();
  },
  // Sets a range filter's endpoints, each a finite number, exact integer digits or null (open); both null clears it.
  // Inclusive (spec 0008 §1).
  range(name, low, high) {
    const [min, max] = [low, high].map(asEndpoint);
    if (!Object.hasOwn(filters.ranges ?? {}, name) || !isRange(min, max)) return;
    settleClick(true);
    if (min === null && max === null) delete state.ranges[name];
    else put(state.ranges, name, { min, max });
    changed();
  },
  // Sets a parameter (spec 0018 §1). An invalid value changes nothing; the shell says why at its input. Only the tiles whose
  // SQL names the parameter run again.
  param(name, value) {
    if (!Object.hasOwn(filters.params ?? {}, name) || !isParamValue(filters.params[name], value)) return;
    if (Object.is(value, filters.params[name].default)) delete state.params[name];
    else put(state.params, name, value);
    drawFilters();
    return refresh(tile => naming(tile, name));
  },
  // The global defaults; the open tab stays.
  reset() {
    settleClick(false); // a Reset after a row click that waits leaves no filter
    state.dims = {};
    state.ranges = {};
    state.params = {};
    Object.assign(state, filters.range);
    zoomResets.forEach(reset => reset());
    tableResets.forEach(reset => reset()); // local table filters are not filter state either (spec 0021 §2)
    queryPanel?.reload(); // its table is no tile of a pass: it shows its run again, without the local filters
    state.zoom = {};
    zoomForget();
    changed();
  },
  // Opens tab `n` and queries its tiles for the current state; a closed tab does not query.
  tab(n) {
    if (!tabbed || !Number.isInteger(n) || n < 1 || n > page.groups.length) return;
    state.tab = n;
    hideOtherTabs(n);
    view.tab(n, true);
    for (const fit of brushTools) fit(); // a held edit of a tile the change hid ends (spec 0022 §2)
    refresh();
  },
  theme(value) {
    if (boot.canToggleTheme && typeof value === "boolean") setTheme(value);
  },
  openQuery: () => openQuery(),
  closeQuery: () => closeQuery(),
  // The viewer chose files for an openable source (spec 0015 §3): only a declared source and real files count.
  openData(name, files) {
    const list = Array.from(files ?? []).filter(file => file instanceof File);
    if (!Object.hasOwn(config.open ?? {}, name) || !list.length || !engine || openBusy) return;
    openData(name, list);
  },
});

// Open data (spec 0015 §3, ADR 0010): the viewer's files are read by the page's own engine with the source's `read`, stacked,
// combined, checked against the source's contract and swapped in for its snapshot table. Nothing leaves the browser.
const NOT_OPENED = say("notOpened");
const sourceName = name => new RegExp(`(?:\\b(?:from|join)\\s+"?${name}"?(?![\\w"])|\\{\\{\\s*filters:\\s*${name}\\b)`, "i");
// Sources that start empty and have not been opened: the tiles that read one show NOT_OPENED, not an empty chart.
const unopened = new Set(Object.entries(config.open ?? {}).filter(([, o]) => o.start === "empty").map(([name]) => name));
// Without their comments: what a comment names, the tile does not read.
const reads = tile => [tile.sql, tile.compare, tile.spark, ...Object.values(tile.queries ?? {}), ...Object.values(tile.values ?? {}).map(value => value.sql)].filter(sql => typeof sql === "string").map(uncommented);
// Spec 0018 §1: a tile runs again for a parameter only when one of its queries names it.
const naming = (tile, name) => reads(tile).some(sql => namesParam(sql, name));
// The table references of every FROM clause, split at its top-level commas (`FROM a, b` reads both), ending at the clause's
// own keyword or closing parenthesis.
const fromItems = sql => {
  const items = [];
  for (const start of sql.matchAll(/\bfrom\b/gi)) {
    let [depth, item] = [0, ""];
    for (const token of sql.slice(start.index + 4).split(/(\(|\)|,|\b(?:where|group|order|having|limit|qualify|union|intersect|except|window)\b)/i)) {
      if (token === "(") depth++;
      else if (token === ")" && --depth < 0) break;
      else if (depth === 0 && token === ",") {
        items.push(item);
        item = "";
      } else if (depth === 0 && /^(where|group|order|having|limit|qualify|union|intersect|except|window)$/i.test(token)) break;
      else if (depth === 0) item += token;
    }
    items.push(item);
  }
  return items.map(item => item.trim());
};
const dependsOn = (tile, sources) => [...sources].some(name => tile.source === name || reads(tile).some(sql => sourceName(name).test(sql) || fromItems(sql).some(item => new RegExp(`^"?${name}"?(?![\\w"])`, "i").test(item))));
const notes = new WeakMap();
function showNotOpened(tile, handle) {
  const message = dependsOn(tile, failedLive) ? say("notRead") : NOT_OPENED;
  if (tile.type === "kpi") return handle.update({ kpi: { value: "–", delta: message, points: "" }, busy: false });
  handle.update({ busy: false, empty: message });
  if (!notes.has(handle) && handle.host && !["echarts", "vega", "pivot"].includes(tile.type)) {
    notes.set(handle, handle.host.appendChild(el("p", "p-2 text-sm text-base-content/80", message)));
  }
}
function clearNotOpened(handle) {
  notes.get(handle)?.remove();
  notes.delete(handle);
}
let openBusy = false;
let excel = null;
const quoted = text => `'${text.replaceAll("'", "''")}'`;
const named = (files, reason) => new Error(`${files.length > 2 ? say("nFiles", { n: files.length }) : files.map(f => f.name).join(", ")}: ${reason}`);
// The engine's own first line, to tell one failure from another: never shown. What a page shows is `engineLine` (#437).
const firstLine = error => String(error?.message ?? error).split("\n")[0];

// The opened rows as the contract's table, or an Error that names the file and the reason. Stages live in temporary tables.
async function stageOpened(name, spec, files) {
  const registered = files.map((_file, i) => `featherbi-open-${name}-${i}${spec.accept}`);
  const [raw, stack] = [files.map((_, i) => `__fb_open_${i}`), "__fb_open_stage"];
  // pi-lens-ignore: no-sql-in-code-js
  const dropRaw = () => Promise.all(raw.map(table => engine.query(`DROP TABLE IF EXISTS ${ident(table)}`)));
  try {
    // The bad extension first, then the engine's reader for each file in turn: its error is that file's.
    for (const file of files) if (!file.name.toLowerCase().endsWith(spec.accept.toLowerCase())) throw named([file], say("notAFile", { accept: spec.accept }));
    if (spec.accept === ".xlsx") await (excel ??= engine.extension("excel").catch(error => ((excel = null), Promise.reject(error))));
    for (const [i, file] of files.entries()) {
      await engine.register(registered[i], file);
      try {
        // pi-lens-ignore: no-sql-in-code-js
        await engine.query(`CREATE OR REPLACE TEMP TABLE ${ident(raw[i])} AS SELECT * FROM ${spec.read.replaceAll("{{file}}", quoted(registered[i]))}`);
      } catch (error) {
        throw named([file], engineLine(error).replaceAll(registered[i], file.name));
      }
    }
    const rows = `(${raw.map(table => `SELECT * FROM ${ident(table)}`).join(" UNION ALL BY NAME ")})`;
    try {
      // pi-lens-ignore: no-sql-in-code-js
      await engine.query(`CREATE OR REPLACE TEMP TABLE ${ident(stack)} AS ${spec.combine ? spec.combine.replaceAll("{{rows}}", rows) : `SELECT * FROM ${rows}`}`);
    } catch (error) {
      throw named(files, engineLine(error));
    }
    return await checkContract(spec, files, raw, stack);
  } finally {
    await dropRaw().catch(() => {});
    await Promise.all(registered.map(file => engine.unregister(file)));
  }
}

// Every contract column present with its type (or a numeric type that casts both ways without a change), at least one row.
// Returns the SELECT list that makes the table; extra columns are left out.
async function checkContract(spec, files, raw, stack) {
  // pi-lens-ignore: no-sql-in-code-js
  const typesOf = async table => new Map((await engine.query(`SELECT column_name, column_type FROM (DESCRIBE ${ident(table)})`)).map(r => [r.column_name, r.column_type]));
  const [have, perFile] = [await typesOf(stack), await Promise.all(raw.map(typesOf))];
  const select = [];
  for (const { name, type } of spec.contract) {
    // One file without a column the others have is that file's mistake, which the stacked table would hide as NULLs.
    const lacking = perFile.findIndex(types => !types.has(name));
    if (lacking >= 0 && perFile.some(types => types.has(name))) throw named([files[lacking]], say("columnMissing", { name }));
    if (!have.has(name)) throw named(files, say("columnMissing", { name }));
    const actual = have.get(name);
    if (actual !== type) {
      // Lossless: every value casts to the contract type and back to the same value (DATE → TIMESTAMP, INTEGER → BIGINT).
      // pi-lens-ignore: no-sql-in-code-js
      const lossless = await engine.query(`SELECT count(*) AS n FROM ${ident(stack)} WHERE ${ident(name)} IS NOT NULL AND (TRY_CAST(${ident(name)} AS ${type}) IS NULL OR TRY_CAST(TRY_CAST(${ident(name)} AS ${type}) AS ${actual}) IS DISTINCT FROM ${ident(name)})`).then(rows => rows[0].n === 0, () => false);
      if (!lossless) {
        const at = perFile.findIndex(types => types.get(name) !== type);
        throw named(at >= 0 && perFile.length > 1 ? [files[at]] : files, say("columnType", { name, actual, type }));
      }
      select.push(`CAST(${ident(name)} AS ${type}) AS ${ident(name)}`);
    } else select.push(ident(name));
  }
  // pi-lens-ignore: no-sql-in-code-js
  if (!(await engine.query(`SELECT count(*) AS n FROM ${ident(stack)}`))[0].n) throw named(files, say("noRows"));
  return select.join(", ");
}

// The model's data-derived parts over the tables now in the engine, as the build computes them (filters.py build_model).
async function derive(table = t => t, columns = filters.tableColumns) {
  const tablesOf = spec => Object.keys(columns).filter(t => !failedLive.has(t) && columns[t].includes(colOf(spec, t)));
  const options = {};
  for (const [name, spec] of Object.entries(filters.dims)) {
    const parts = tablesOf(spec).map(t => `SELECT ${ident(colOf(spec, t))} AS v FROM ${ident(table(t))}`);
    // An integer beyond a double stays its exact digits, a DECIMAL is a number, anything else but a boolean its text.
    const value = r => (/^(U?(TINYINT|SMALLINT|INTEGER|BIGINT|HUGEINT)|FLOAT|DOUBLE|BOOLEAN)$/.test(r.t) ? (typeof r.v === "bigint" ? r.s : r.v) : r.t.startsWith("DECIMAL") ? Number(r.s) : r.s);
    // pi-lens-ignore: no-sql-in-code-js
    options[name] = parts.length ? (await engine.query(`SELECT v, v::VARCHAR AS s, typeof(v) AS t FROM (SELECT DISTINCT v FROM (${parts.join(" UNION ALL ")}) WHERE v IS NOT NULL) ORDER BY v`, [], true)).map(value) : [];
  }
  const bounds = [];
  for (const t of filters.date ? tablesOf(filters.date) : []) {
    const d = `CAST(${ident(colOf(filters.date, t))} AS DATE)`;
    // pi-lens-ignore: no-sql-in-code-js
    const [row] = await engine.query(`SELECT min(${d})::VARCHAR AS min, max(${d})::VARCHAR AS max, (min(${d}) FILTER (WHERE isfinite(${d})))::VARCHAR AS first, (max(${d}) FILTER (WHERE isfinite(${d})))::VARCHAR AS last FROM ${ident(table(t))}`);
    if (row.min) bounds.push(row);
  }
  const limits = {};
  for (const [name, spec] of Object.entries(filters.ranges ?? {})) {
    const found = [];
    for (const t of tablesOf(spec)) {
      const c = ident(colOf(spec, t));
      const float = /^(FLOAT|DOUBLE)$/.test(spec.types?.[t] ?? "");
      const x = float ? `CAST(${c} AS DOUBLE)` : c;
      // pi-lens-ignore: no-sql-in-code-js
      const [row] = await engine.query(`SELECT min(${x})::VARCHAR AS min, max(${x})::VARCHAR AS max FROM ${ident(table(t))} WHERE isfinite(CAST(${x} AS DOUBLE))`);
      const bound = text => (float ? (Math.abs(Number(text)) < 2 ** 53 ? Number(text) : BigInt(Number(text)).toString()) : numeral(text));
      if (row.min != null) found.push({ min: bound(row.min), max: bound(row.max) });
    }
    const pick = (key, wins) => found.reduce((best, b) => (best === undefined || wins(exact(b[key]), exact(best)) ? b[key] : best), undefined) ?? null;
    limits[name] = { min: pick("min", (b, a) => b < a), max: pick("max", (b, a) => b > a) };
  }
  const real = bounds.filter(b => b.first);
  return { options, limits, range: defaultRange(filters.date, bounds), period: real.length ? { min: real.map(b => b.first).sort()[0], max: real.map(b => b.last).sort().at(-1) } : null };
}

function updateData(next, opened, message) {
  const before = { ...filters.range };
  Object.assign(filters.options, next.options);
  Object.assign(filters.limits ?? {}, next.limits);
  Object.assign(filters.range, next.range);
  // A date range the viewer did not change follows the new default; a chosen one stays.
  if (filters.date && state.from === before.from && state.to === before.to) Object.assign(state, next.range);
  // A selected value the new data does not hold leaves the selection.
  for (const dim of Object.keys(state.dims)) setDim(dim, selected(state.dims, dim).filter(v => filters.options[dim].some(o => Object.is(o, v))));
  Object.assign(page, { status: statusOf(next.period, opened), defaultDates: filters.date ? { ...filters.range } : null, dimensions: Object.keys(filters.dims).map(dim => ({ name: dim, options: [...filters.options[dim]] })), ranges: Object.keys(filters.ranges ?? {}).map(range => ({ name: range, ...filters.limits[range] })) });
  page.headerLine = lineOf(page.status);
  publishData(message);
}

function publishData(message) {
  view.data({ dimensions: page.dimensions, ranges: page.ranges, defaultDates: page.defaultDates, status: page.status, headerLine: page.headerLine, message });
}

// WASM file probes can mask an HTTP 403 as a missing file. Fetch raw log documents in a
// worker (the 404 at the end is normal); only DuckDB parses the checkpoint and actions.
async function deltaScan(root) {
  const script = `onmessage = async ({ data: { url, method } }) => {
    try {
      const r = await fetch(url, { method, credentials: "omit" });
      postMessage({ status: r.status, body: r.ok ? await r.text() : "" });
    } catch { postMessage({ status: 0 }); }
  };`;
  const workerUrl = URL.createObjectURL(new Blob([script], { type: "text/javascript" }));
  const worker = new Worker(workerUrl);
  const location = path => {
    const url = new URL(root);
    url.pathname = url.pathname.replace(/\/+$/, "") + "/" + path;
    return url.href;
  };
  const get = async (url, method = "GET") => {
    const { status, body } = await new Promise((resolve, reject) => {
      worker.onmessage = e => resolve(e.data);
      worker.onerror = reject;
      worker.postMessage({ url, method });
    });
    if (method === "GET" && status === 404) return null;
    if (status !== 200 || (method === "GET" && !body.trim())) throw new Error(`HTTP ${status}`);
    return body;
  };
  let sql = config.delta;
  const params = [];
  const commits = [];
  const pad = (number, width = 20) => String(number).padStart(width, "0");
  try {
    let version = -1;
    const marker = await get(location("_delta_log/_last_checkpoint"));
    if (marker !== null) {
      const [info] = await engine.query("SELECT (j->>'version')::BIGINT AS version, (j->>'parts')::INT AS parts, (j->>'v2Checkpoint') IS NOT NULL AS v2 FROM (SELECT ?::JSON AS j)", [marker]);
      if (info.v2) return { feature: "v2Checkpoint" };
      version = info.version;
      if (!Number.isSafeInteger(version) || version < 0 || (info.parts != null && info.parts < 1)) throw new Error("invalid _last_checkpoint");
      const prefix = `_delta_log/${pad(version)}.checkpoint`;
      const paths = [];
      for (let i = 1; i <= (info.parts ?? 1); i++) {
        const part = info.parts ? `.${pad(i, 10)}.${pad(info.parts, 10)}` : "";
        const path = location(prefix + part + ".parquet");
        await get(path, "HEAD");
        paths.push(path);
      }
      params.push(JSON.stringify(paths));
      sql = sql.replace("/*checkpoint*/", "SELECT 0 AS version, to_json(t) AS action FROM read_parquet(?::JSON::VARCHAR[]) t UNION ALL");
    }
    for (;;) {
      const body = await get(location(`_delta_log/${pad(++version)}.json`));
      if (body === null) break;
      commits.push(body);
    }
    if (!commits.length && !params.length) throw new Error("HTTP 404");
  } finally {
    worker.terminate();
    URL.revokeObjectURL(workerUrl);
  }
  const rows = await engine.query(sql, [...params, JSON.stringify(commits)]);
  const features = rows.map(r => r.feature).filter(Boolean);
  if (features.length) return { feature: features.join(", ") };
  const columns = rows.filter(r => r.col != null);
  if (!columns.length) throw new Error("missing Delta schema");
  const paths = rows.filter(r => r.path != null).map(r => quoted(location(r.path)));
  const empty = columns.map(r => `NULL AS ${ident(r.col)}`);
  const projection = columns.map(r => `CAST(${ident(r.col)} AS ${r.sql_type}) AS ${ident(r.col)}`);
  const scan = paths.length ? ` UNION ALL BY NAME FROM read_parquet([${paths.join(", ")}], union_by_name = true)` : "";
  return { source: `(SELECT ${projection.join(", ")} FROM (SELECT ${empty.join(", ")} WHERE false${scan}))` };
}

async function liveView(name, spec) {
  const { format, url } = spec;
  let source;
  if (format === "ducklake") {
    const catalog = ident(`__fb_lake_${name}`);
    await engine.query(`ATTACH ${quoted(`ducklake:${url}`)} AS ${catalog} (READ_ONLY)`);
    source = `${catalog}.main.${ident(spec.table)}`;
  } else if (format === "delta") {
    const scan = await deltaScan(url);
    if (scan.feature) return say("liveDelta", { name, feature: scan.feature });
    source = scan.source;
  } else if (format === "iceberg") {
    source = `iceberg_scan(${quoted(url)}, allow_moved_paths = true)`;
  } else {
    source = `read_parquet(${quoted(url)}, hive_partitioning = ${spec.hive ?? false})`;
  }
  // Check before publishing the name to tiles or Query. A view keeps predicates on the scan.
  // pi-lens-ignore: no-sql-in-code-js
  const columns = await engine.query(`DESCRIBE SELECT * FROM ${source}`);
  const have = new Map(columns.map(c => [c.column_name, c.column_type]));
  for (const { name: col, type } of spec.contract) {
    const actual = have.get(col);
    if (actual !== type) {
      const reason = say(have.has(col) ? "columnType" : "columnMissing", { name: col, actual, type });
      return say("liveContract", { name, reason });
    }
  }
  // pi-lens-ignore: no-sql-in-code-js
  await engine.query(`CREATE VIEW ${ident(name)} AS SELECT * FROM ${source}`);
}

async function liveError(name, error) {
  // DuckDB can hide a 403 as "No files found", or report a blocked HEAD as 404 after DuckLake attaches.
  const detail = firstLine(error);
  const { url, format } = config.live[name];
  let target = format === "iceberg" ? `${url.replace(/\/$/, "")}/metadata/version-hint.text` : url;
  if (format === "delta") {
    const file = detail.match(/No files found that match the pattern "([^"]+)"/)?.[1];
    target = file?.startsWith(new URL(url).origin + "/") ? file : null;
  }
  let status = Number(detail.match(/(?:HTTP|status|code)\D{0,12}(403|404)\b/i)?.[1]);
  if (target && (!status || status === 404)) {
    const response = await fetch(target, { method: "HEAD", credentials: "omit" }).catch(() => null);
    if (!response) return say("liveNetwork", { name });
    if (!response.ok) status = response.status;
  }
  if (status === 403) return say("liveDenied", { name });
  if (status === 404 || /does not exist|not found/i.test(detail)) return say("liveMissing", { name });
  return say("liveNetwork", { name });
}

function livePair(name, value) {
  return { label: say("live"), value: Object.keys(config.live).length === 1 ? value : `${name}: ${value}` };
}

// A lazy view can first touch a protected data file during a tile scan, after the catalog succeeded.
async function failedScan(tile, error) {
  const cause = error?.cause ?? error;
  if (!config.live || !/\b(?:HTTP|IO) Error:/i.test(firstLine(cause))) return false;
  const names = Object.keys(config.live).filter(name => dependsOn(tile, [name]));
  const name = names.length === 1 ? names[0] : names.find(key => firstLine(cause).includes(config.live[key].url));
  if (!name) return false;
  if (!failedLive.has(name)) {
    failedLive.add(name);
    Object.assign(liveStatus[Object.keys(config.live).indexOf(name)], livePair(name, say("notRead")));
    page.headerLine = lineOf(page.status);
    publishData();
    drawFilters();
    for (const [other, handle] of groups.flat()) if (dependsOn(other, [name])) showNotOpened(other, handle);
    view.alert("error", await liveError(name, cause));
  }
  return true;
}

async function openLive() {
  const entries = Object.entries(config.live);
  const failed = (name, message) => {
    failedLive.add(name);
    view.alert("error", message);
  };
  for (const [name, spec] of entries) {
    try {
      const reason = await liveView(name, spec);
      if (reason) failed(name, reason);
    } catch (error) {
      failed(name, await liveError(name, error));
    }
  }
  let next;
  try {
    next = await derive();
  } catch (error) {
    // Metadata may be readable even though a referenced data file is not. Isolate that scan.
    const before = failedLive.size;
    for (const [name] of entries) {
      if (failedLive.has(name)) continue;
      try {
        await derive(undefined, { [name]: filters.tableColumns[name] });
      } catch (cause) {
        failed(name, await liveError(name, cause));
      }
    }
    if (failedLive.size === before) throw error;
    next = await derive();
  }
  for (const [name] of entries) {
    const value = failedLive.has(name) ? say("notRead") : new Date().toLocaleTimeString(config.locale);
    liveStatus.push(livePair(name, value));
  }
  updateData(next, null);
  // A dimension in a shared link can only be resolved once the live options exist.
  Object.assign(state, parseHash(location.hash, filters));
}

async function openData(name, files) {
  const spec = config.open[name];
  const label = spec.label ?? name;
  openBusy = true;
  view.opening(name, true);
  try {
    const select = await stageOpened(name, spec, files);
    // pi-lens-ignore: no-sql-in-code-js
    const rows = Number((await engine.query(`SELECT count(*) AS n FROM ${ident("__fb_open_stage")}`))[0].n);
    // The same __row as the build's snapshot: the row number after ORDER BY ALL. Built beside the live table, which is
    // replaced only once the model derived from it too: a failure anywhere keeps the old table.
    const staged = "__fb_open_next";
    let next;
    try {
      // pi-lens-ignore: no-sql-in-code-js
      await engine.query(`CREATE OR REPLACE TEMP TABLE ${ident(staged)} AS SELECT *, row_number() OVER () AS __row FROM (SELECT ${select} FROM ${ident("__fb_open_stage")} ORDER BY ALL) ORDER BY __row`);
      next = await derive(t => (t === name ? staged : t));
      // pi-lens-ignore: no-sql-in-code-js
      await engine.query(`CREATE OR REPLACE TABLE ${ident(name)} AS SELECT * FROM ${ident(staged)} ORDER BY __row`);
    } catch (error) {
      throw named(files, engineLine(error));
    }
    unopened.delete(name);
    // Other rows under statements that did not change: a table's selection of them ends, and the Query panel learns
    // the source and shows its last run over the new rows.
    for (const [tile, , fill] of groups.flat()) if (dependsOn(tile, [name])) fill.replaced?.();
    queryPanel?.replaced();
    const opened = files.length === 1 ? files[0].name : say("nFiles", { n: files.length });
    updateData(next, opened, files.length === 1 ? say("openedOne", { label, rows }) : say("openedMany", { n: files.length, label, rows }));
    await changed();
  } catch (error) {
    console.error(error);
    view.alert("error", engineLine(error));
  } finally {
    // pi-lens-ignore: no-sql-in-code-js
    for (const table of ["__fb_open_stage", "__fb_open_next"]) await engine.query(`DROP TABLE IF EXISTS ${ident(table)}`).catch(() => {});
    openBusy = false;
    view.opening(name, false);
  }
}

// Mount once, before any SQL. A shell that cannot be imported or breaks the contract stops the page with a diagnostic.
const frame = document.getElementById("featherbi");
let view;
try {
  const shell = await import(boot.shell);
  if (shell.manifest?.shell !== 7) throw new Error("it does not export manifest = { shell: 7 }");
  if (typeof shell.mount !== "function") throw new Error("it does not export a mount function");
  // The hash as it is now, after the import: a navigation while the shell loaded counts.
  Object.assign(state, parseHash(location.hash, filters)); // untrusted: only the valid parts apply
  view = shell.mount(frame, page, actions);
  const missing = ["filters", "tab", "theme", "query", "remote", "alert", "data", "opening"].filter(name => typeof view?.[name] !== "function");
  if (missing.length) throw new Error(`mount() returned no ${missing.join(", ")} function`);
  if (!Array.isArray(view.tiles) || view.tiles.length !== config.tiles.length) throw new Error(`mount() returned ${Array.isArray(view.tiles) ? view.tiles.length : "no"} tile handles for ${config.tiles.length} tiles`);
  // Every index, so a hole in the array is caught here, not at the first patch.
  for (const [i, tile] of config.tiles.entries()) {
    const handle = view.tiles[i];
    const host = tile.type === "kpi" ? handle?.host === null : handle?.host instanceof HTMLElement;
    if (typeof handle?.update !== "function" || !host) throw new Error(`tile ${i + 1} (${tile.type}) needs a handle with an update function and ${tile.type === "kpi" ? "host: null" : "a host element"}`);
  }
  if (page.query ? !(view.queryHost instanceof HTMLElement) : view.queryHost !== null) throw new Error(`mount() must return queryHost as ${page.query ? "an element" : "null (the query panel is off)"}`);
} catch (error) {
  frame.replaceChildren(say("shellContract", { reason: error.message }));
  throw error;
}
view.theme(dark);
view.query("hidden");
if (tabbed) view.tab(state.tab, false);
// Tiles first, so the layout stands while the engine loads; a text or control tile is never busy.
const MOUNT = { kpi: mountKpi, vega: mountVega, echarts: (tile, handle) => (tile.preset === undefined ? mountFreeChart : mountChart)(tile, handle), pivot: mountPivot, table: mountTable, text: mountText, custom: mountCustom };
let at = 0;
const groups = page.groups.map(group =>
  group.tiles.map(() => {
    const tile = config.tiles[at];
    const handle = view.tiles[at++];
    if (!(tile.type === "text" && !tile.values) && tile.type !== "control") handle.update({ busy: true }); // neither runs a query
    return [tile, handle, MOUNT[tile.type]?.(tile, handle) ?? (async () => {})];
  }),
);
addEventListener("pagehide", () => {
  for (const tiles of groups) for (const [, , fill] of tiles) fill.hide?.();
});
// From here on, so a fragment navigation while the engine starts applies too.
addEventListener("hashchange", () => {
  const before = canon([state.dims, state.ranges, state.params, state.from, state.to, state.tab]);
  state.dims = {};
  state.ranges = {};
  state.params = {};
  const was = new Map([...zoomViews.keys()].map(key => [key, canon(zoomNow(key))]));
  state.zoom = {};
  Object.assign(state, filters.range, { tab: 1 }, parseHash(location.hash, filters));
  for (const [key, members] of zoomViews) for (const member of members) member.apply(Object.hasOwn(state.zoom, key) ? state.zoom[key] : null);
  // Spec 0022 §3: a window that came with the link starts with nothing to undo; a slot whose window the link left alone keeps its steps.
  for (const key of zoomViews.keys()) if (canon(zoomNow(key)) !== was.get(key)) zoomForget(key);
  // A link that moves only a viewport changes no filter: the views follow it and no tile queries.
  if (canon([state.dims, state.ranges, state.params, state.from, state.to, state.tab]) === before) return sync();
  drawFilters();
  if (tabbed) {
    hideOtherTabs(state.tab);
    view.tab(state.tab, false);
  }
  refresh();
});
const library = config.tiles.some(t => t.type === "echarts") ? import(config.charts.url) : null; // integrity: the page's import map
const tableLibrary = config.tiles.some(t => t.type === "table") ? loadTableCore() : null;
const vegaLibrary = config.vega ? loadVega(config.vega) : null;
library?.catch(() => {}); // reported below, once the engine has had its turn
tableLibrary?.catch(() => {});
vegaLibrary?.catch(() => {});
// A remote page past its expiry (the viewer's clock) loads nothing; otherwise its download runs while the engine starts.
const EXPIRED = say("expired");
const remote = config.remote;
let expired = remote && Date.now() >= Date.parse(remote.expiresAt);
const until = remote && !expired ? say("availableUntil", { date: new Date(remote.expiresAt).toLocaleString(config.locale, { dateStyle: "medium", timeStyle: "short" }) }) : null;
const downloaded = until && download(remote, until);
let engine;
try {
  if (!expired) engine = await startEngine(config.engine);
} catch (error) {
  fail(say("engineFailed"), error);
}
const remoteTables = await downloaded;
if (remote && !remoteTables) {
  // Expired: the layout and the filter bar stay, and without an engine no tile runs a query.
  expired = true;
  engine = undefined;
  view.remote(null, null);
  view.alert("warning", EXPIRED);
}
// Each snapshot is a data: URL (embedded), a Parquet file next to the page (--split) or a downloaded remote table.
const tables = { ...remoteTables };
try {
  for (const [table, url] of Object.entries(config.snapshots ?? {})) tables[table] = new Uint8Array(await (await fetch(url)).arrayBuffer());
  await engine?.open(tables);
} catch (error) {
  fail(say("snapshotFailed"), error);
}
if (engine && config.live) await openLive();
try {
  echarts = await library;
} catch (error) {
  fail(say("chartsFailed"), error);
}
try {
  tableCore = await tableLibrary;
} catch (error) {
  fail(say("tablesFailed"), error);
}
try {
  vegaEmbed = await vegaLibrary;
} catch (error) {
  fail(say("vegaFailed"), error);
}
// Latest state wins: every change is a new pass; passes paint only while they are the newest, and changes during a pass coalesce.
// Each group has its own passes, so with tabs the rule holds per tab; only the open tab's tiles run. That is checked when
// a pass starts, not when it was asked for: a pass queued behind a running one is dropped if its tab has closed since.
const isOpen = s => !tabbed || s === state.tab - 1;
// A pass stays current only while its tab is open: closing the tab ends it without starting anything there, and reopening
// starts a new pass, so a late result or error of the closed tab never paints.
// The tiles a pass runs: every tile, or for a parameter change only the tiles whose SQL names it (spec 0018 §1). The scope
// lives per group (`scopedPass`): a group's pending full refresh stays full whatever another group's pass or a later
// parameter change does (review of #353).
// Spec 0018 §4, shell v7: the handle's `sql` slot, filled after each pass with the statements as they ran.
const paintSql = (tile, handle) => showsSql(tile) && handle.sql?.(Object.entries(shownSql.get(tile) ?? {}).map(([label, sql]) => ({ label, sql })));
const passes = groups.map((tiles, s) => scopedPass(async (newest, which) => {
  const current = () => newest() && isOpen(s);
  return isOpen(s) && Promise.all(tiles.filter(([tile]) => !which || which(tile)).map(([tile, handle, fill]) =>
      // Only the current state's outcome sets or clears a tile's error.
      (dependsOn(tile, failedLive) || dependsOn(tile, unopened) ? Promise.resolve(showNotOpened(tile, handle)) : (clearNotOpened(handle), fill.invalidate?.(), fill(engine, current))).then(
        () => {
          if (!current()) return;
          if (dependsOn(tile, failedLive)) return showNotOpened(tile, handle);
          if (tile.type !== "custom") handle.update({ error: null });
          paintSql(tile, handle);
        },
        async error => {
          if (!current()) return;
          if (await failedScan(tile, error)) return showNotOpened(tile, handle);
          if (!current()) return;
          handle.update({ busy: false });
          paintSql(tile, handle);
          tileFailed(tile, handle, error);
        },
      ),
    ),
  );
}));
refresh = which => {
  sync();
  for (const [s, tiles] of groups.entries()) {
    if (!isOpen(s)) continue;
    // Every tile the next pass will run, not only those asked for now: it carries the unfinished pass' tiles along (#459).
    const scope = passes[s].widen(which ?? null);
    for (const [tile, , fill] of tiles) if (!scope || scope(tile)) fill.invalidate?.(); // again where a pass really runs a tile
  }
  return Promise.all(passes.filter((_, s) => isOpen(s)).map(pass => pass.change()));
};
barReady = true;
drawFilters();
// Install before the first query so a change during it is seen. Only the latest settled generation signals; the first
// invocation itself stays silent, and an alternate shell may omit the optional method (spec 0011 §3).
const settled = refresh;
let generation = 0;
refresh = which => {
  const mine = ++generation;
  return settled(which).then(() => {
    if (mine === generation && mine > 1) view.round?.();
  });
};
await refresh();

// The query panel (spec 0012 §2): the shell's launcher opens a panel in the shell's host. The editor and the result table
// load on the first open only. A statement runs over the snapshot tables; with a {{filters:<table>}} placeholder it runs
// under the page's filters.
if (config.query && !expired) {
  let panel; // built on the first open
  let opening;
  openQuery = async (focus = true) => {
    if (!panel) {
      try {
        panel = queryPanel = await (opening ??= buildQueryPanel());
      } catch (error) {
        opening = undefined;
        return fail(say("queryPanelFailed"), error);
      }
    } else panel.refresh();
    view.query("open");
    if (focus) panel.focus();
  };
  closeQuery = () => view.query("closed");
  view.query("closed");
  // Spec 0017 §3: `explorer` docks Query open on load from `lg`, without taking the focus from the page. Only in the
  // installed shell: another shell decides about its own Query (§1), and its actions are for gestures only.
  if (boot.defaultShell && boot.design === "explorer" && config.query.placement === "dock" && matchMedia("(min-width: 64rem)").matches) openQuery(false);
}

// A script with the hash the lock names; an offline page has none left to check.
function loadScript({ js }, global) {
  return new Promise((resolve, reject) => {
    const tag = (node, entry, attrs) => Object.assign(node, attrs, entry.integrity ? { integrity: entry.integrity, crossOrigin: "anonymous" } : {});
    document.head.append(tag(el("script", ""), js, { src: js.url, onload: () => resolve(window[global]), onerror: () => reject(new Error(`${global} failed to load`)) }));
  });
}

// Vega, Vega-Lite and vega-embed, one UMD file after the other in the order the lock names (each needs the earlier ones
// on `window`); the last one lands on `window.vegaEmbed`.
function loadVega(files) {
  return files.reduce((loaded, js, i) => loaded.then(() => loadScript({ js }, ["vega", "vegaLite", "vegaEmbed"][i])), Promise.resolve());
}

async function buildQueryPanel() {
  const [cm, core, charts] = await Promise.all([
    import(`data:text/javascript;charset=utf-8,${encodeURIComponent(config.query.editor)}`),
    tableCore ?? loadTableCore(),
    echarts ?? import(config.charts.url),
  ]);
  tableCore ??= core;
  echarts ??= charts;
  const tableNames = () => [...Object.keys(tables).filter(name => !unopened.has(name)), ...Object.keys(config.live ?? {}).filter(name => !failedLive.has(name))];
  const names = tableNames();
  // Each table's columns with their DuckDB types, without a snapshot table's internal __row. A table the engine cannot
  // describe now is left out.
  const describe = async () => {
    const found = [];
    for (const table of tableNames()) {
      try {
        // pi-lens-ignore: no-sql-in-code-js
        const columns = await engine.query(`SELECT column_name AS name, column_type AS type FROM (DESCRIBE ${ident(table)})`);
        found.push({ table, columns: columns.filter(c => !(Object.hasOwn(tables, table) && c.name === "__row")).map(c => ({ name: String(c.name), type: String(c.type) })) });
      } catch (error) {
        console.error(error);
      }
    }
    return found;
  };
  const described = await describe();
  const escapePattern = text => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const concealRow = text => Object.keys(tables).reduce((sql, name) => [name, ident(name)].reduce((part, tableName) => {
    const table = escapePattern(tableName);
    return part.replace(new RegExp(`(SELECT\\s+\\*)\\s+(FROM\\s+${table})(?=\\s|$|;)`, "gi"), "$1 EXCLUDE (__row) $2");
  }, sql), text);
  const firstTable = config.live ? ident(names[0]) : names[0];
  const schema = Object.fromEntries(described.map(({ table, columns }) => [table, columns.map(c => c.name)]));

  // The schema browser (spec 0021 §6) is a strip beside the statement in a wide pane and a block above it in the dock.
  const frame = view.queryHost.appendChild(el("div", "@container h-full min-h-0"));
  const layout = frame.appendChild(el("div", "flex h-full min-h-0 flex-col gap-2 p-3 @3xl:flex-row @3xl:gap-3"));
  const browser = layout.appendChild(el("details", "min-w-0 shrink-0 text-sm @3xl:flex @3xl:max-h-full @3xl:w-60 @3xl:flex-col"));
  browser.hidden = !described.length;
  browser.open = matchMedia("(min-width: 64rem)").matches; // collapsed on a narrow screen
  const browserTitle = browser.appendChild(el("summary", "btn btn-ghost btn-sm w-full justify-start gap-1 px-1"));
  const browserMark = browserTitle.appendChild(el("span", "flex")); // open or closed by shape
  browserTitle.append(say("schema"));
  const schemaList = browser.appendChild(el("ul", "mt-1 flex max-h-40 min-h-0 flex-col gap-1 overflow-auto p-0.5 @3xl:max-h-none"));
  schemaList.setAttribute("aria-label", say("schema"));
  const root = layout.appendChild(el("div", "flex min-h-0 min-w-0 flex-1 flex-col gap-2"));
  const editorNode = root.appendChild(el("div", "rounded-box border border-base-300"));
  const bar = root.appendChild(el("div", "flex flex-wrap items-center gap-2"));
  const runButton = bar.appendChild(el("button", "btn btn-sm btn-primary", say("run")));
  runButton.title = "Ctrl+Enter";
  const modes = bar.appendChild(el("div", "join"));
  const tableMode = modes.appendChild(el("button", "btn btn-sm join-item btn-active", say("table")));
  const chartMode = modes.appendChild(el("button", "btn btn-sm join-item", say("chart")));
  const controls = bar.appendChild(el("div", "flex flex-wrap items-center gap-2"));
  const toolbar = bar.appendChild(el("div", "ml-auto flex min-w-0 flex-wrap items-center gap-2"));
  const keepButton = toolbar.appendChild(el("button", "btn btn-sm", say("keepAsTile")));
  const info = root.appendChild(el("p", "text-xs text-base-content/80"));
  const problem = root.appendChild(el("p", "text-sm text-error"));
  problem.setAttribute("role", "alert");
  problem.hidden = true;
  const result = root.appendChild(el("div", "min-h-0 flex-1 overflow-auto max-lg:min-h-64"));
  const chartHost = result.appendChild(el("div", "h-full"));

  // The last successful run: its statement as bound (`x`), the chart's rows, its mounted table with that table's host
  // and Download. They are replaced together, when a newer run has its first page and count, or not at all (#441).
  let last = null;
  let shown = "table";
  let runs = 0;
  let chart = null;

  const field = (label, options) => {
    const wrap = controls.appendChild(el("label", "flex items-center gap-1 text-xs"));
    wrap.append(label);
    const node = wrap.appendChild(el("select", "select select-xs"));
    node.setAttribute("aria-label", label);
    for (const o of options) node.append(new Option(o, o));
    node.onchange = draw;
    return { wrap, node };
  };
  const kind = field(say("chart"), ["bar", "line", "area", "scatter", "pie"]);
  const category = field(say("category"), []);
  const value = field(say("value"), []);
  const series = field(say("series"), []);
  const fields = [kind, category, value, series];

  const editor = new cm.EditorView({
    parent: editorNode,
    state: cm.EditorState.create({
      doc: names.length ? `SELECT * FROM ${firstTable} LIMIT 100` : "SELECT 1",
      extensions: [
        cm.history(),
        cm.closeBrackets(),
        cm.bracketMatching(),
        cm.syntaxHighlighting(cm.defaultHighlightStyle),
        cm.autocompletion(),
        cm.sql({ dialect: cm.StandardSQL, schema, upperCaseKeywords: true }),
        cm.EditorView.lineWrapping,
        cm.keymap.of([{ key: "Mod-Enter", run: () => (run(), true) }, ...cm.completionKeymap, ...cm.defaultKeymap, ...cm.historyKeymap]),
        cm.EditorView.theme({ "&": { maxHeight: "40vh", fontSize: "0.875rem" }, ".cm-scroller": { overflow: "auto" } }),
      ],
    }),
  });
  editor.contentDOM.setAttribute("aria-label", say("sqlStatement"));

  // A table or column name goes into the statement as a quoted identifier, at the cursor; the editor takes the focus.
  const insert = name => {
    editor.dispatch(editor.state.replaceSelection(ident(name)));
    editor.focus();
  };
  const expanded = new Set(names.slice(0, 1)); // the first table shows its columns
  const SCHEMA_ITEM = "btn btn-ghost btn-xs text-sm h-auto min-h-6 min-w-0 justify-start py-0.5 text-left font-normal wrap-anywhere";
  function drawSchema(list) {
    browser.hidden = !list.length;
    schemaList.replaceChildren(...list.map(({ table, columns }) => {
      const item = el("li", "flex min-w-0 flex-col gap-0.5");
      const row = item.appendChild(el("div", "flex min-w-0 items-start gap-1"));
      const toggle = row.appendChild(el("button", "btn btn-ghost btn-xs btn-square shrink-0"));
      toggle.type = "button";
      toggle.setAttribute("aria-label", say("schemaColumnsOf", { table }));
      toggle.title = say("schemaColumnsOf", { table });
      const name = row.appendChild(el("button", `${SCHEMA_ITEM} flex-1 font-medium`, table));
      name.type = "button";
      name.title = say("schemaInsert", { name: table });
      name.onclick = () => insert(table);
      const preview = row.appendChild(el("button", "btn btn-xs shrink-0", say("preview")));
      preview.type = "button";
      preview.setAttribute("aria-label", say("schemaPreviewOf", { table }));
      preview.onclick = () => {
        editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: `SELECT * FROM ${ident(table)} LIMIT 100` } });
        run();
      };
      const fields = item.appendChild(el("ul", "ml-7 flex min-w-0 flex-col gap-0.5"));
      fields.setAttribute("aria-label", say("schemaColumnsOf", { table }));
      for (const column of columns) {
        // The type stands beside the button, so the button's name is the column's alone.
        const line = fields.appendChild(el("li", "flex min-w-0 flex-wrap items-baseline justify-between gap-x-2"));
        const field = line.appendChild(el("button", SCHEMA_ITEM, column.name));
        field.type = "button";
        field.title = say("schemaInsert", { name: column.name });
        field.onclick = () => insert(column.name);
        line.append(el("span", "min-w-0 px-1 text-xs text-base-content/80 wrap-anywhere", column.type));
      }
      const set = open => {
        expanded[open ? "add" : "delete"](table);
        fields.hidden = !open;
        toggle.setAttribute("aria-expanded", String(open));
        toggle.replaceChildren(toolIcon(open ? "M6 9l6 6 6-6" : "M9 6l6 6-6 6"));
      };
      toggle.onclick = () => set(fields.hidden);
      set(expanded.has(table));
      return item;
    }));
  }
  drawSchema(described);
  // A source opened since (spec 0015) is listed the next time the panel or the browser opens.
  let schemaAsked = 0;
  const refreshSchema = async () => {
    const mine = ++schemaAsked;
    const list = await describe();
    if (mine !== schemaAsked) return; // a later look at the tables answers
    // A redraw replaces the list: the focus inside it moves to the browser's own title, which stays.
    if (schemaList.contains(document.activeElement)) browserTitle.focus();
    drawSchema(list);
  };
  const markBrowser = () => browserMark.replaceChildren(toolIcon(browser.open ? "M6 9l6 6 6-6" : "M9 6l6 6-6 6"));
  markBrowser();
  browser.addEventListener("toggle", () => {
    markBrowser();
    if (browser.open) refreshSchema();
  });

  async function run() {
    const typed = editor.state.doc.toString();
    const text = statementBody(typed); // another statement wraps it: no trailing comment or semicolon
    if (!text) return;
    const internalSql = concealRow(text);
    const x = filtered(internalSql, []);
    const mine = ++runs; // only the newest run's result is shown
    let next = null;
    try {
      // The text as typed, whole and alone: a syntax error names the author's text, and the engine, not the scan above,
      // says whether it is one finished statement. What is left open fails here and nothing runs (#447).
      const whole = filtered(concealRow(typed), []);
      // pi-lens-ignore: no-sql-in-code-js
      await engine.arrow(`EXPLAIN ${whole.sql}`, whole.params);
      // The chart's rows and the columns its controls offer; the table pages through the whole result on its own.
      // On its own lines: a `--` comment the scan left in cannot take the bracket with it.
      // pi-lens-ignore: no-sql-in-code-js
      const rows = await engine.query(`SELECT * FROM (\n${x.sql}\n) LIMIT 1001`, x.params, true);
      if (mine !== runs) return;
      // The table keeps its columns' settings by name in plain objects, where this name is the prototype's.
      if (rows.columns.includes("__proto__")) throw new Error(say("queryColumnName", { name: "__proto__" }));
      // The result table is the page's own table (spec 0021 §6): summaries on, every row paged by the engine, under the
      // filters this run had. It is mounted out of sight, beside the last result, which stays until this one has its
      // first page and count. A statement that fails later (a page, a sort) says so in the panel's alert.
      const host = result.appendChild(el("div", "h-full min-h-0"));
      host.hidden = true;
      const tools = el("span", "flex items-center gap-2"); // the result table's Download
      const tile = { type: "table", title: say("query"), sql: internalSql, bound: x, summaries: "charts" };
      const table = mountTable(tile, { host, toolbar: tools, update: ({ error }) => error && last === next && showProblem(error) });
      next = { sql: internalSql, x, rows, table, host, tools };
      await table(engine, () => mine === runs);
      if (mine !== runs) return;
      release(last);
      last = next;
      toolbar.append(tools);
      problem.hidden = true;
      const source = (uncommented(text).match(/\{\{filters:([^}]+)\}\}/) ?? [])[1];
      info.textContent = source ? say("runsFiltered", { table: source }) : say("runsUnfiltered");
      const numeric = rows.columns.filter(c => Object.hasOwn(rows.numbers, c));
      const fill = (f, options) => f.node.replaceChildren(...options.map(o => new Option(o || say("noneOption"), o)));
      fill(category, rows.columns);
      fill(value, numeric);
      fill(series, ["", ...rows.columns]);
      category.node.value = rows.columns.find(c => !numeric.includes(c)) ?? rows.columns[0];
      chartMode.disabled = numeric.length === 0;
      if (chartMode.disabled) shown = "table";
      show(shown);
    } catch (error) {
      // The engine's first line names the problem; the last result stays.
      if (mine === runs) showProblem(engineLine(error));
    } finally {
      if (next !== last) release(next); // it failed or a newer run overtook it
    }
  }
  // A run's table leaves the page with everything it holds.
  function release(run) {
    run?.table.dispose();
    run?.host.remove();
    run?.tools.remove();
  }
  // The last run again, as bound: its table from the first page, and with `rows` (the source's rows were replaced) the
  // chart's rows too. A page Reset has cleared the table's local filters and an opened file its selection.
  async function reload(rows = false) {
    const run = last;
    if (!run) return;
    try {
      // pi-lens-ignore: no-sql-in-code-js
      const [fresh] = await Promise.all([rows ? engine.query(`SELECT * FROM (\n${run.x.sql}\n) LIMIT 1001`, run.x.params, true) : run.rows, run.table(engine, () => run === last)]);
      if (run !== last) return;
      run.rows = fresh;
      if (rows) draw();
    } catch (error) {
      if (run === last) showProblem(engineLine(error));
    }
  }
  function showProblem(text) {
    problem.hidden = false;
    problem.textContent = text;
  }

  function show(mode) {
    shown = mode;
    for (const [button, on] of [[tableMode, mode === "table"], [chartMode, mode === "chart"]]) {
      button.classList.toggle("btn-active", on);
      button.setAttribute("aria-pressed", String(on)); // the shown view is said, not only tinted
    }
    for (const f of fields) f.wrap.hidden = mode !== "chart";
    draw();
  }

  function draw() {
    if (!last) return;
    chart?.dispose();
    chart = null;
    chartHost.replaceChildren();
    last.host.hidden = shown !== "table"; // the table keeps its page, sort and filters under the chart
    chartHost.hidden = shown === "table";
    if (shown === "chart") {
      chart = echarts.init(chartHost.appendChild(el("div", "h-full min-h-64 w-full")), chartTheme());
      chart.setOption(chartOption(last.rows));
    }
  }

  function chartOption(rows) {
    const [cat, val, ser, type] = [category.node.value, value.node.value, series.node.value, kind.node.value];
    if (type === "pie") return { tooltip: {}, series: [{ type: "pie", data: rows.map(r => ({ name: String(r[cat]), value: Number(r[val]) })) }] };
    const groups = ser ? [...new Set(rows.map(r => String(r[ser])))] : [null];
    const cats = [...new Set(rows.map(r => String(r[cat])))];
    const numeric = rows.every(r => Number.isFinite(Number(r[cat])));
    const data = group =>
      type === "scatter"
        ? rows.filter(r => group == null || String(r[ser]) === group).map(r => [numeric ? Number(r[cat]) : String(r[cat]), Number(r[val])])
        : cats.map(c => Number(rows.find(r => String(r[cat]) === c && (group == null || String(r[ser]) === group))?.[val] ?? 0));
    return {
      tooltip: { trigger: type === "scatter" ? "item" : "axis" },
      legend: groups.length > 1 ? {} : undefined,
      xAxis: type === "scatter" && numeric ? { type: "value" } : { type: "category", data: cats },
      yAxis: { type: "value" },
      series: groups.map(group => ({ name: group ?? val, type: type === "area" ? "line" : type, ...(type === "area" && { areaStyle: {} }), data: data(group) })),
    };
  }

  // Keep as tile (spec 0012 §2): the preview server writes the last successful run into the config and the page reloads.
  // From a file there is no server to write: the button says so and does nothing.
  const kept = new Set(config.tiles.map(t => t.title));
  keepButton.onclick = async () => {
    if (!last) return;
    if (!window.__fbPreview) {
      problem.hidden = false;
      problem.textContent = say("keepNeedsServe");
      return;
    }
    let n = 1;
    while (kept.has(say("queryNumber", { n }))) n++;
    const title = say("queryNumber", { n });
    // The chart as a free ECharts tile (never a preset): the shown chart's kind, bound to its columns.
    const asChart = shown === "chart";
    const [cat, val, ser, type] = [category.node.value, value.node.value, series.node.value, kind.node.value];
    const tile = asChart
      ? { type: "echarts", title, sql: last.sql, option: { series: [type === "area" ? { type: "line", areaStyle: {} } : { type }] }, bind: type === "pie" ? { name: cat, value: val } : { x: cat, y: val, ...(ser ? { color: ser } : {}) } }
      : { type: "table", title, sql: last.sql };
    try {
      const res = await fetch("/__featherbi/tile", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ config: window.__fbPreview.config, tile, ...(tabbed ? { tab: state.tab } : {}) }) });
      if (!res.ok) throw new Error((await res.json()).error);
      problem.hidden = true;
      info.textContent = say("keptAs", { title });
    } catch (error) {
      problem.hidden = false;
      problem.textContent = say("keepFailed", { error: error.message ?? error });
    }
  };
  runButton.onclick = run;
  tableMode.onclick = () => show("table");
  chartMode.onclick = () => show("chart");
  new ResizeObserver(() => chart?.resize()).observe(result);
  await run();
  return {
    focus: () => editor.focus(),
    refresh: refreshSchema,
    reload: () => reload(),
    replaced() {
      if (browser.open) refreshSchema();
      last?.table.replaced();
      return reload(true);
    },
  };
}
