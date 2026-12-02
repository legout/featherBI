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

// What a tile's placeholders leave out: its `exclude`, and its own brush targets, so a brushing chart keeps the full
// context around the span it marks (spec 0008 §2). A brush on `date` leaves out the date range; `exclude` never does.
export const excluded = tile => [...(tile.exclude ?? []).filter(name => name !== "date"), ...[].concat(tile.brush ?? [])];

// A range filter's endpoints (spec 0008 §1, revision 3): each null (open), a finite number, or the decimal digits of an
// integer a double cannot hold (a string), the minimum not above the maximum by their exact values.
const INTEGER = /^-?\d+$/;
const NUMBER = /^(-?)(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/i;
// A number's text as an endpoint: an integer a double cannot hold keeps its exact digits however it is written
// (`9007199254740993.0`, `9.007199254740993e15`); any other finite value is a number; NaN when it is none. Parsed from the
// text, before a double rounds it. Text work only: a finite double beyond 2^53 has 16 to 309 integer digits.
export const numeral = text => {
  const m = NUMBER.exec(text);
  const n = Number(text);
  if (!m || !Number.isFinite(n)) return NaN;
  if (Math.abs(n) < 2 ** 53) return n; // spec 0008 r3: a non-integer stays a number
  const [, sign, int, frac = "", exp = "0"] = m;
  const digits = (int + frac).replace(/^0+/, "");
  const point = digits.length - frac.length + Number(exp); // integer digits
  return /^0*$/.test(digits.slice(point)) ? `${sign}${digits.slice(0, point).padEnd(point, "0")}` : n;
};
// A value from a shell or the build as an endpoint; NaN when it is none.
export const asEndpoint = v => (v === null ? null : typeof v === "number" ? v : typeof v === "string" && INTEGER.test(v) ? numeral(v) : NaN);
const exact = v => (typeof v === "string" ? BigInt(v) : v); // a BigInt and a number compare by value
export const isRange = (min, max) => [min, max].every(v => v === null || typeof v === "string" || Number.isFinite(v)) && (min === null || max === null || exact(min) <= exact(max));
// Sets an own entry, also under a name every object has (`__proto__`).
export const put = (object, name, value) => Object.defineProperty(object, name, { value, enumerable: true, writable: true, configurable: true });
// A range's {min, max} in a `ranges` state object: its own entry only; no entry is open at both ends.
export const rangeOf = (ranges, name) => (ranges && Object.hasOwn(ranges, name) ? ranges[name] : { min: null, max: null });

// A range column's type as the build read it: an integer or DECIMAL compares on its own grid, a float as a double.
const FIXED = /^(?:U?(?:TINY|SMALL|BIG|HUGE)INT|U?INTEGER|DECIMAL\(\d+,(\d+)\))$/;
// An endpoint on a fixed-point column's grid (scale digits after the point): the minimum rounds up, the maximum down, in
// decimal digits, not doubles. Returns its text and its sign.
const onGrid = (v, scale, lower) => {
  const [, sign, int, frac = "", exp = "0"] = NUMBER.exec(String(v));
  let q = BigInt(int + frac) * (sign ? -1n : 1n);
  const shift = Number(exp) - frac.length + scale;
  if (shift >= 0) q *= 10n ** BigInt(shift);
  else {
    const p = 10n ** BigInt(-shift);
    const rest = q % p;
    q = q / p + (lower && rest > 0n ? 1n : !lower && rest < 0n ? -1n : 0n);
  }
  const digits = String(q < 0n ? -q : q).padStart(scale + 1, "0");
  return { text: `${q < 0n ? "-" : ""}${scale ? `${digits.slice(0, -scale)}.${digits.slice(-scale)}` : digits}`, negative: q < 0n };
};
// The next double towards +infinity (up) or -infinity; d is a nonzero finite double.
const nextDouble = (d, up) => {
  const b = new DataView(new ArrayBuffer(8));
  b.setFloat64(0, d);
  b.setBigUint64(0, b.getBigUint64(0) + (d > 0 === up ? 1n : -1n));
  return b.getFloat64(0);
};
// An exact integer endpoint on a float column: the nearest double, moved one step inwards when it rounded outwards.
const toDouble = (v, lower) => {
  if (typeof v === "number") return v;
  const d = Number(v); // finite: `numeral` takes no integer beyond a double's range
  const off = BigInt(d) - BigInt(v);
  return (lower ? off < 0n : off > 0n) ? nextDouble(d, lower) : d;
};

// Pure: (sql, state, dims, date, tableColumns, exclude, ranges) -> {sql, params}. state = {dims: {name: [value, …]}, from, to}:
// a dimension holds a set of values, and an empty or missing set is All (spec 0007 §1).
// Every value is a numbered parameter ($1, $2, ...) in text order: one value is `col = $n`, several are `col IN ($n, $m, …)`.
// state.ranges = {name: {min, max}} (spec 0008 §1): both endpoints are `col BETWEEN $n AND $m`, a minimum alone is
// `col >= $n`, a maximum alone `col <= $n`; `exclude` drops a range by its name, as it drops a dimension. An exact integer
// endpoint is bound as its digits and cast, so the engine compares integers, not doubles.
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
    if (date && state.from && state.to && !exclude.includes("date") && has(colOf(date, table))) {
      preds.push(`CAST(${q}${ident(colOf(date, table))} AS DATE) BETWEEN CAST(${bind(state.from)} AS DATE) AND CAST(${bind(state.to)} AS DATE)`);
    }
    for (const [name, spec] of Object.entries(ranges ?? {})) {
      const { min, max } = rangeOf(state.ranges, name);
      if ((min == null && max == null) || exclude.includes(name) || !has(colOf(spec, table))) continue;
      const col = `${q}${ident(colOf(spec, table))}`;
      const type = spec.types?.[table];
      const fixed = FIXED.exec(type ?? "");
      // An integer or DECIMAL column: each endpoint on the column's grid, as text cast to the column's type, so both sides
      // of the comparison are that type. An endpoint the type cannot hold is NULL (no row), or on its open side the column itself (every row).
      const grid = (v, lower) => {
        const { text, negative } = onGrid(v, Number(fixed[1] ?? 0), lower);
        const b = `TRY_CAST(${bind(text)} AS ${type})`;
        return negative === lower ? `COALESCE(${b}, ${col})` : b;
      };
      // A double beyond 2^53 is bound as its exact digits and cast: as a JSON number Firefox's engine rejects some of them.
      const float = d => (Number.isSafeInteger(d) || !Number.isInteger(d) ? bind(d) : `CAST(${bind(String(BigInt(d)))} AS DOUBLE)`);
      const end = (v, lower) => (fixed ? grid(v, lower) : type ? float(toDouble(v, lower)) : typeof v === "string" ? `CAST(${bind(v)} AS HUGEINT)` : bind(v));
      preds.push(min != null && max != null ? `${col} BETWEEN ${end(min, true)} AND ${end(max, false)}` : min != null ? `${col} >= ${end(min, true)}` : `${col} <= ${end(max, false)}`);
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

// Each range with the type of its column per table, for `expand`; own entries, as a range may be named `__proto__`.
const typed = (ranges, tableColumns, types) =>
  Object.fromEntries(Object.entries(ranges).map(([name, spec]) => [name, { ...spec, types: Object.fromEntries(Object.keys(tableColumns).filter(t => types[t]?.[colOf(spec, t)]).map(t => [t, types[t][colOf(spec, t)]])) }]));

// Build side: select options and the default range. query(sql) -> rows; the snapshot is only read.
export function buildModel(config, tableColumns, query, types = {}) {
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
  // without a value. Read table by table as text, in the column's own type, so an integer keeps every digit.
  // shortcut: a value with a fraction beyond 2^53 (a wide DECIMAL) is rounded to a double; upgrade when one needs exact decimals.
  // A FLOAT or DOUBLE prints as its shortest spelling (`1.0000000000000001e+18`), not its digits: read as the double it
  // stores, which beyond 2^53 is an integer whose exact digits BigInt gives.
  const float = text => {
    const d = Number(text);
    return Math.abs(d) < 2 ** 53 ? d : String(BigInt(d));
  };
  const limits = Object.fromEntries(Object.entries(config.ranges ?? {}).map(([name, spec]) => {
    const found = Object.keys(tableColumns).filter(t => tableColumns[t].includes(colOf(spec, t))).flatMap(t => {
      const isFloat = /^(FLOAT|DOUBLE)$/.test(types[t]?.[colOf(spec, t)] ?? "");
      const c = isFloat ? `CAST(${ident(colOf(spec, t))} AS DOUBLE)` : ident(colOf(spec, t));
      const [row] = query(`SELECT min(${c})::VARCHAR AS min, max(${c})::VARCHAR AS max FROM ${ident(t)} WHERE isfinite(CAST(${c} AS DOUBLE))`);
      const bound = isFloat ? float : numeral;
      return row?.min == null ? [] : [{ min: bound(row.min), max: bound(row.max) }];
    });
    const pick = (key, wins) => found.map(b => b[key]).reduce((a, b) => (a === null || wins(exact(b), exact(a)) ? b : a), null);
    return [name, { min: pick("min", (b, a) => b < a), max: pick("max", (b, a) => b > a) }];
  }));
  // `ranges` and `limits` only with range filters: a config without them embeds the model it always did.
  const model = { dims: config.dims ?? {}, date: config.date ?? null, tableColumns, options, range: defaultRange(config.date, bounds), ...(config.layout === "tabs" && { tabs: config.sections.length }), ...(config.ranges && { ranges: typed(config.ranges, tableColumns, types), limits }) };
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

// A range endpoint in the hash: empty (open), or a plain decimal number as the state writes it (`10`, `-2.5`, `1e+21`); an
// integer keeps its exact digits.
const endpointOf = text => (text === "" ? null : numeral(text));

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
        if (max !== undefined && !rest.length && (min !== null || max !== null) && isRange(min, max)) put(out.ranges, name, { min, max });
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
