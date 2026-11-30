// Filter model, shared by build validation (Node) and the page (render inlines this file, minus `export`). Spec 0001 §Filters.
const ident = s => `"${String(s).replaceAll('"', '""')}"`;
const PLACEHOLDER = /\{\{\s*filters:\s*([A-Za-z_]\w*)(?:\s+AS\s+([A-Za-z_]\w*))?\s*\}\}/gi;
const colOf = (spec, table) => spec.cols?.[table] ?? spec.col;
// Tile `option` keys that bind chart data; rejected at build time and ignored at render time. Single source for both renderer.js and validate.mjs.
export const DATA_KEYS = ["data", "dataset", "datasetIndex", "encode", "links", "nodes", "source"];

// A dimension's selected values in the order of its options, each once (spec 0007). A set holds options only.
export const inOptionOrder = (values, options = []) => {
  const chosen = new Set(values);
  return options.filter(o => chosen.has(o));
};
// A dimension's set in a `dims` state object: its own entry only, as a dimension may be named `constructor`.
export const selected = (dims, name) => (dims && Object.hasOwn(dims, name) ? dims[name] : []);

// A range filter's endpoints (spec 0008 §1): each null (open) or a finite number, the minimum not above the maximum.
const endpoint = v => v === null || (typeof v === "number" && Number.isFinite(v));
export const isRange = (min, max) => endpoint(min) && endpoint(max) && (min === null || max === null || min <= max);
// A range's {min, max} in a `ranges` state object: its own entry only; no entry is open at both ends.
export const rangeOf = (ranges, name) => (ranges && Object.hasOwn(ranges, name) ? ranges[name] : { min: null, max: null });

// Pure: (sql, state, dims, date, tableColumns, exclude, ranges) -> {sql, params}. state = {dims: {name: [value, …]}, from, to}:
// a dimension holds a set of values, and an empty or missing set is All (spec 0007 §1).
// Every value is a numbered parameter ($1, $2, ...) in text order: one value is `col = $n`, several are `col IN ($n, $m, …)`.
// state.ranges = {name: {min, max}} (spec 0008 §1): both endpoints are `col BETWEEN $n AND $m`, a minimum alone is
// `col >= $n`, a maximum alone `col <= $n`; `exclude` drops a range by its name, as it drops a dimension.
export function expand(sql, state, dims, date, tableColumns, exclude = [], ranges = {}) {
  const params = [];
  const bind = v => `$${params.push(v)}`;
  const out = sql.replace(PLACEHOLDER, (_, table, alias) => {
    if (!(table in tableColumns)) throw new Error(`\`{{filters:${table}}}\` names a table that is not a source`);
    const q = alias ? `${ident(alias)}.` : "";
    const has = col => tableColumns[table].includes(col);
    const preds = [];
    for (const [name, spec] of Object.entries(dims ?? {})) {
      const values = selected(state.dims, name);
      if (!values.length || exclude.includes(name) || !has(colOf(spec, table))) continue;
      const col = `${q}${ident(colOf(spec, table))}`;
      // An integer beyond a double is an option as its exact digits (text) next to plain numbers. In one list the engine
      // would compare them all as doubles and lose those digits, so such a list is bound as text throughout.
      const text = values.some(v => typeof v === "string") && values.some(v => typeof v === "number");
      preds.push(values.length === 1 ? `${col} = ${bind(values[0])}` : `${col} IN (${values.map(v => bind(text ? String(v) : v)).join(", ")})`);
    }
    if (date && state.from && state.to && has(colOf(date, table))) {
      preds.push(`CAST(${q}${ident(colOf(date, table))} AS DATE) BETWEEN CAST(${bind(state.from)} AS DATE) AND CAST(${bind(state.to)} AS DATE)`);
    }
    for (const [name, spec] of Object.entries(ranges ?? {})) {
      const { min, max } = rangeOf(state.ranges, name);
      if ((min == null && max == null) || exclude.includes(name) || !has(colOf(spec, table))) continue;
      const col = `${q}${ident(colOf(spec, table))}`;
      preds.push(min != null && max != null ? `${col} BETWEEN ${bind(min)} AND ${bind(max)}` : min != null ? `${col} >= ${bind(min)}` : `${col} <= ${bind(max)}`);
    }
    return preds.length ? preds.join(" AND ") : "TRUE";
  });
  const left = out.match(/\{\{[^}]*\}\}/);
  if (left) throw new Error(`unknown placeholder ${left[0]}`);
  return { sql: out, params };
}

// Default range, anchored on the snapshot: bounds = [{min, max}] (ISO dates) of every dated table.
export function defaultRange(date, bounds) {
  const d = date?.default;
  if (d && typeof d === "object") return { from: d.from ?? null, to: d.to ?? null };
  if (!bounds.length) return { from: null, to: null };
  const min = bounds.map(b => b.min).sort()[0];
  const max = bounds.map(b => b.max).sort().at(-1);
  if (d === "all") return { from: min, to: max };
  const [y, m] = max.split("-").map(Number); // last_12_months: first day of the month 11 months before the latest date's month
  const first = new Date(Date.UTC(y, m - 12, 1));
  return { from: first.toISOString().slice(0, 10), to: max };
}

// Build side: select options and the default range. query(sql) -> rows; the snapshot is only read.
export function buildModel(config, tableColumns, query) {
  const options = {};
  for (const [name, spec] of Object.entries(config.dims ?? {})) {
    const parts = Object.keys(tableColumns).filter(t => tableColumns[t].includes(colOf(spec, t))).map(t => `SELECT ${ident(colOf(spec, t))} AS v FROM ${ident(t)}`);
    options[name] = parts.length ? query(`SELECT DISTINCT v FROM (${parts.join(" UNION ALL ")}) WHERE v IS NOT NULL ORDER BY v`).map(r => r.v) : [];
  }
  const bounds = [];
  for (const t of config.date ? Object.keys(tableColumns) : []) {
    const c = colOf(config.date, t);
    if (!tableColumns[t].includes(c)) continue;
    // `first`/`last` leave out DATE 'infinity' and '-infinity' (an open-ended validity date): they are the header line's dates.
    const d = `CAST(${ident(c)} AS DATE)`;
    const [row] = query(`SELECT min(${d})::VARCHAR AS min, max(${d})::VARCHAR AS max, (min(${d}) FILTER (WHERE isfinite(${d})))::VARCHAR AS first, (max(${d}) FILTER (WHERE isfinite(${d})))::VARCHAR AS last FROM ${ident(t)}`);
    if (row.min) bounds.push(row);
  }
  // Each range filter's smallest and largest finite value over its tables, for its inputs' bounds (spec 0008 §1); null
  // without a value. shortcut: read as doubles, so a bound beyond 2^53 is rounded; upgrade when a range needs exact BIGINT.
  const limits = {};
  for (const [name, spec] of Object.entries(config.ranges ?? {})) {
    const parts = Object.keys(tableColumns).filter(t => tableColumns[t].includes(colOf(spec, t))).map(t => `SELECT CAST(${ident(colOf(spec, t))} AS DOUBLE) AS v FROM ${ident(t)}`);
    const [row] = parts.length ? query(`SELECT min(v) AS min, max(v) AS max FROM (${parts.join(" UNION ALL ")}) WHERE isfinite(v)`) : [];
    limits[name] = { min: row?.min ?? null, max: row?.max ?? null };
  }
  // `ranges` and `limits` only with range filters: a config without them embeds the model it always did.
  const model = { dims: config.dims ?? {}, date: config.date ?? null, tableColumns, options, range: defaultRange(config.date, bounds), ...(config.layout === "tabs" && { tabs: config.sections.length }), ...(config.ranges && { ranges: config.ranges, limits }) };
  // The first and last real date of all dated tables, for the header line (spec 0005 §4). Not enumerable: the model is
  // embedded in the page as written, and the header line gets its dates from the template.
  const real = bounds.filter(b => b.first);
  return Object.defineProperty(model, "period", { value: real.length ? { min: real.map(b => b.first).sort()[0], max: real.map(b => b.last).sort().at(-1) } : null });
}

// URL hash (spec 0001 §Filters, spec 0007 §6): `#<dim>=<value>&…&date=<from>..<to>`, dims in config order, one part per selected
// value in option order, date only when it differs from the default.
// A range filter follows the dimensions as `<range>=<min>..<max>`, an open endpoint empty: `temperature=10..` (spec 0008 §5).
// A page with tabs (`model.tabs`, their number) adds the open tab as `tab=<n>`, 1-based, when it is not the first (spec 0005 §5).
export function serializeHash(state, model) {
  const parts = Object.keys(model.dims).flatMap(n => inOptionOrder(selected(state.dims, n), model.options[n]).map(v => `${encodeURIComponent(n)}=${encodeURIComponent(v)}`));
  for (const name of Object.keys(model.ranges ?? {})) {
    const { min, max } = rangeOf(state.ranges, name);
    if (min != null || max != null) parts.push(`${encodeURIComponent(name)}=${min ?? ""}..${max ?? ""}`);
  }
  if (model.date && (state.from !== model.range.from || state.to !== model.range.to)) parts.push(`date=${state.from}..${state.to}`);
  if (model.tabs && state.tab > 1) parts.push(`tab=${state.tab}`);
  return parts.length ? `#${parts.join("&")}` : "";
}

// A real calendar day: month 13 is no date at all (NaN), February 30 rolls over into March.
const isoDate = s => {
  const time = /^\d{4}-\d{2}-\d{2}$/.test(s) ? Date.parse(`${s}T00:00:00Z`) : NaN;
  return Number.isFinite(time) && new Date(time).toISOString().startsWith(s);
};

// A range endpoint in the hash: empty (open), or a plain decimal number as the state writes it (`10`, `-2.5`, `1e+21`).
const NUMBER = /^-?\d+(\.\d+)?(e[+-]?\d+)?$/i;
const endpointOf = text => (text === "" ? null : NUMBER.test(text) ? Number(text) : NaN);

// The hash is untrusted: a dimension must be declared and its value one of the embedded options; date needs two valid ISO dates, from <= to;
// tab needs the plain digits of one of the page's tab numbers; a range must be declared and have at least one endpoint, every
// endpoint a finite number, min <= max.
// Every part is checked on its own and ignored when it fails; a dimension's parts add up to its set, a repeated value counts once.
// Returns the full state (defaults where the hash says nothing).
export function parseHash(hash, model) {
  const out = { dims: {}, ...model.range, ...(model.ranges && { ranges: {} }) };
  // Per dimension named in the hash: its options by their text (the first of two that print alike) and the ones chosen.
  // One lookup per part and one pass over the options at the end, so a link with every option selected stays linear.
  const seen = new Map();
  for (const part of hash.replace(/^#/, "").split("&")) {
    try {
      const at = part.indexOf("=");
      if (at < 1) continue;
      const [name, value] = [decodeURIComponent(part.slice(0, at)), decodeURIComponent(part.slice(at + 1))];
      if (name === "date") {
        const [from, to, ...rest] = value.split("..");
        if (model.date && !rest.length && isoDate(from) && isoDate(to) && from <= to) Object.assign(out, { from, to });
      } else if (name === "tab") {
        if (/^[1-9]\d*$/.test(value) && Number(value) <= model.tabs) out.tab = Number(value); // no tabs: never true
      } else if (Object.hasOwn(model.dims, name)) {
        if (!seen.has(name)) {
          const byText = new Map();
          for (const option of model.options[name] ?? []) if (!byText.has(String(option))) byText.set(String(option), option);
          seen.set(name, { byText, chosen: [] });
        }
        const { byText, chosen } = seen.get(name);
        if (byText.has(value)) chosen.push(byText.get(value));
      } else if (model.ranges && Object.hasOwn(model.ranges, name)) {
        const [min, max, ...rest] = value.split("..").map(endpointOf);
        if (max !== undefined && !rest.length && (min !== null || max !== null) && isRange(min, max)) out.ranges[name] = { min, max };
      }
    } catch {} // malformed %-encoding: this part is ignored
  }
  for (const [name, { chosen }] of seen) if (chosen.length) out.dims[name] = inOptionOrder(chosen, model.options[name]);
  return out;
}

// Latest state wins: run(current) is the whole query-and-paint pass; it paints only while current() is true.
// A change during a run coalesces: when the run ends, one more run starts for the newest state only.
// change() returns a promise that settles when no newer state is left to paint.
export function latestWins(run) {
  let seq = 0;
  let loop = null;
  const drain = async () => {
    let failure;
    for (let ran = 0; ran !== seq; ) {
      const mine = (ran = seq);
      try {
        await run(() => mine === seq);
      } catch (error) {
        failure ??= error;
      }
    }
    loop = null;
    if (failure) throw failure;
  };
  return {
    change() {
      seq++;
      return (loop ??= drain());
    },
  };
}
