// Filter model of the page (render inlines this file, minus `export`); the build's half is filters.py. Spec 0001 §Filters.
const ident = s => `"${String(s).replaceAll('"', '""')}"`;
const PLACEHOLDER = /\{\{\s*filters:\s*([A-Za-z_]\w*)(?:\s+AS\s+([A-Za-z_]\w*))?\s*\}\}/gi;
// Spec 0018 §1: a parameter's place in SQL, always a bound value.
const PARAM = /\{\{\s*param:\s*([A-Za-z_]\w*)\s*\}\}/g;
const colOf = (spec, table) => spec.cols?.[table] ?? spec.col;
// The line of an engine error that a page shows or announces (#437): its first line, without any address and without
// anything that looks like a credential. A live or remote source is read through a signed URL, the engine quotes it, and
// a reader is asked to pass the message on. Every such line comes through here; the console keeps the whole error.
// An address is `scheme://…` (also percent-encoded), up to its closing quote when it stands in quotes, else up to the
// next space; a credential is a parameter whose name says so, and a bearer token.
const ADDRESS = "[a-z][a-z0-9+.-]*(?::|%3a)(?:/|%2f){2}";
const QUOTED_ADDRESS = new RegExp("([\"'`])" + ADDRESS + ".*?(?:\\1(?![\\w%/?&=-])|$)", "gi");
const BARE_ADDRESS = new RegExp(ADDRESS + "\\S*?(?=[\"'`)\\].,;:!?]*(?:\\s|$))", "gi");
const CREDENTIAL = /([\w.-]*(?:(?<![a-z])sig(?![a-z])|signature|token|secret|passw(?:or)?d|pwd|credential|key)[\w.-]*(?:=|%3d))(?:'[^']*'|"[^"]*"|[^\s&'",;)]+)/gi;
export const engineLine = error =>
  String(error?.message ?? error)
    .split("\n")[0]
    .replace(QUOTED_ADDRESS, (whole, quote) => `${quote}…${whole.length > 1 && whole.endsWith(quote) ? quote : ""}`)
    .replace(BARE_ADDRESS, "…")
    .replace(CREDENTIAL, "$1…")
    .replace(/\b(Bearer|Basic)\s+\S+/gi, "$1 …");
// Tile `option` keys that bind chart data; rejected at build time and ignored at render time. filters.py keeps the build's copy.
export const DATA_KEYS = ["data", "dataset", "datasetIndex", "encode", "links", "nodes", "source"];

// A dimension's selected values in the order of its options, each once (spec 0007). A set holds options only.
export const inOptionOrder = (values, options = []) => {
  const chosen = new Set(values);
  return options.filter(o => chosen.has(o));
};
// A dimension's set in a `dims` state object: its own entry only, as a dimension may be named `constructor`.
export const selected = (dims, name) => (dims && Object.hasOwn(dims, name) ? dims[name] : []);

// What a tile's placeholders leave out: its `exclude`, and its own `select` targets, so a selecting chart keeps the full
// context around what it marks (spec 0008 §2, spec 0013 §1). A target `date` leaves out the date range; `exclude` never does.
// A tile with `click` keeps filtering itself unless it excludes: `click` is the legacy key, its normalized `select` leaves nothing out.
export const excluded = tile => [...(tile.exclude ?? []).filter(name => name !== "date"), ...(tile.click == null ? Object.values(tile.select ?? {}) : []), ...(tile.lasso ? [tile.lasso] : [])];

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

// The one scanner of SQL text (#447, #449; filters.py keeps the build's copy): where its comments are, where its last
// token ends, and whether anything is left open. Strings, quoted identifiers, dollar-quoted text and comments are
// skipped as the engine reads them.
// shortcut: an E'...' string's backslash-escaped quote is read as the string's end, teach the scanner when one is reported.
// Harmless meanwhile: what follows is a comment to the engine as well, or lies inside that string, which the engine rejects.
function scanSql(sql) {
  const comments = []; // [start, end) of each
  let end = 0; // after the last token
  let i = 0;
  let open = false;
  const skipTo = (close, from) => {
    const at = sql.indexOf(close, from);
    if (at < 0) open = true;
    return at < 0 ? sql.length : at + close.length;
  };
  while (i < sql.length && !open) {
    const two = sql.slice(i, i + 2);
    const start = i;
    if (two === "--") i = sql.indexOf("\n", i) < 0 ? sql.length : sql.indexOf("\n", i) + 1; // the text's end closes a line comment
    else if (two === "/*") {
      // Block comments nest.
      let depth = 1;
      i += 2;
      while (i < sql.length && depth) {
        const pair = sql.slice(i, i + 2);
        depth += pair === "/*" ? 1 : pair === "*/" ? -1 : 0;
        i += pair === "/*" || pair === "*/" ? 2 : 1;
      }
      open = depth > 0;
    } else if (/[;\s]/.test(sql[i])) i++; // a semicolon between statements stays: only a token moves the end
    else {
      const quote = sql[i] === "'" || sql[i] === '"' ? sql[i] : /^\$(?:[A-Za-z_][A-Za-z0-9_]*)?\$/.exec(sql.slice(i, i + 66))?.[0];
      if (!quote) i++;
      else if (quote.length > 1) i = skipTo(quote, i + quote.length);
      else {
        // A doubled quote is a quote inside.
        for (i = skipTo(quote, i + 1); sql[i] === quote; i = skipTo(quote, i + 1));
      }
      end = i;
    }
    if (two === "--" || two === "/*") comments.push([start, i]);
  }
  return { comments, end, open };
}
// A typed statement as another statement can wrap it: without the comments, blanks and semicolons after its last token.
// A text with anything left open (a block comment, a string, a quoted name, a dollar quote) is returned whole: the scanner
// decides nothing about it, the engine reports it (#447).
export function statementBody(text) {
  const { end, open } = scanSql(String(text));
  return open ? String(text) : String(text).slice(0, end);
}
// SQL with `code` applied to each stretch outside its comments and `comment` to each comment (#449): a placeholder
// inside a comment is the comment's text.
const outsideComments = (sql, code, comment = text => text) => {
  let [out, at] = ["", 0];
  for (const [start, end] of scanSql(sql).comments) {
    out += code(sql.slice(at, start)) + comment(sql.slice(start, end));
    at = end;
  }
  return out + code(sql.slice(at));
};
// SQL without its comments, for a look at what it names: a table, a filter or a parameter.
export const uncommented = sql => outsideComments(String(sql), text => text, () => " ");

// Pure: (sql, state, dims, date, tableColumns, exclude, ranges) -> {sql, params}. state = {dims: {name: [value, …]}, from, to}:
// a dimension holds a set of values, and an empty or missing set is All (spec 0007 §1).
// Every value is a numbered parameter ($1, $2, ...) in text order: one value is `col = $n`, several are `col IN ($n, $m, …)`.
// state.ranges = {name: {min, max}} (spec 0008 §1): both endpoints are `col BETWEEN $n AND $m`, a minimum alone is
// `col >= $n`, a maximum alone `col <= $n`; `exclude` drops a range by its name, as it drops a dimension. An exact integer
// endpoint is bound as its digits and cast, so the engine compares integers, not doubles.
// Spec 0018 §1: a parameter value is valid for its declaration. A number: finite, within `min` and `max`, and on the grid
// `min` (or 0) + n × `step`, up to the rounding of doubles. A choice: one of its options, by type and value.
// The tolerance is the rounding of doubles at the values' own scale (a few ulps of the larger of v, base and step), so
// 0.1 + 0.2 is on a 0.1 grid while 1000000000.5 is not on a grid of 1 (review of #353).
export const onStep = (v, base, step) => {
  const n = Math.round((v - base) / step);
  return Math.abs(v - (base + n * step)) <= 4 * Number.EPSILON * Math.max(Math.abs(v), Math.abs(base), Math.abs(step), 1);
};
export const isParamValue = (spec, v) =>
  spec?.type === "number"
    ? typeof v === "number" && Number.isFinite(v) && !(spec.min != null && v < spec.min) && !(spec.max != null && v > spec.max) && (spec.step == null || onStep(v, spec.min ?? 0, spec.step))
    : spec?.type === "choice" && spec.options.some(o => Object.is(o, v));
// A parameter value from its text in the link: a plain decimal number, or the option that prints as the text.
const paramFromText = (spec, text) => (spec.type === "number" ? (/^-?\d+(\.\d+)?(e[+-]?\d+)?$/i.test(text) ? Number(text) : undefined) : spec.options.find(o => String(o) === text));

// Spec 0018 §1: whether SQL names a parameter, matched as `expand` matches it (the keyword in any case, the name exactly).
export const namesParam = (sql, name) => [...uncommented(sql).matchAll(new RegExp(PARAM.source, "gi"))].some(m => m[1] === name);

// A group's passes with a scope (spec 0018 §1): `widen(which)` asks for the tiles `which` selects, `widen(null)` for all, and returns the scope so far,
// before `change()`. Requests add up until a pass that saw them ends as the newest; only then is the scope cleared. So a
// full refresh stays full however other groups' passes end and whatever narrow request follows it.
export function scopedPass(run) {
  let scope = undefined; // undefined: nothing asked; null: every tile; a function: those tiles
  const passes = latestWins(async newest => {
    const which = scope;
    await run(newest, which ?? null);
    if (newest()) scope = undefined;
  });
  return {
    widen(which) {
      scope = scope === null || which === null ? null : scope === undefined ? which : (prev => tile => which(tile) || prev(tile))(scope);
      return scope; // what the next pass runs: null for every tile
    },
    change: () => passes.change(),
  };
}

// Spec 0018 §4: an expanded statement for reading, each `$n` written in as its bound value's SQL literal. Quoted strings and
// identifiers are the author's text and stay as they are. The statement that runs keeps its values bound.
const literal = v => (v == null ? "NULL" : typeof v === "boolean" ? (v ? "TRUE" : "FALSE") : typeof v === "number" || typeof v === "bigint" ? String(v) : `'${String(v).replaceAll("'", "''")}'`);
export const readable = (sql, params) => sql.replace(/'(?:[^']|'')*'|"(?:[^"]|"")*"|\$(\d+)/g, (whole, n) => (n === undefined || Number(n) > params.length || Number(n) < 1 ? whole : literal(params[Number(n) - 1])));

// `parameters` (spec 0018 §1) = {params: the config's `params`, values: {name: value}}: `{{param:<name>}}` binds the value, or the
// parameter's default when `values` has none; filters and parameters share one numbering, in text order.
export function expand(sql, state, dims, date, tableColumns, exclude = [], ranges = {}, parameters = { params: {}, values: {} }) {
  const params = [];
  const bind = v => `$${params.push(v)}`;
  const each = text => text.replace(new RegExp(`${PARAM.source}|${PLACEHOLDER.source}`, "gi"), (whole, param, table, alias) => {
    if (param !== undefined) {
      const declared = parameters.params ?? {};
      if (!Object.hasOwn(declared, param)) throw new Error(`unknown placeholder ${whole}: no parameter "${param}" in \`params\``);
      return bind(Object.hasOwn(parameters.values ?? {}, param) ? parameters.values[param] : declared[param].default);
    }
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
      // Only a fractional FLOAT endpoint is cast: its stored 1.2 is not the DOUBLE 1.2 the viewer typed. Integer endpoints
      // stay DOUBLE, where every binary32 value is exact, including finite endpoints beyond FLOAT's range.
      const float = d => {
        const bound = Number.isSafeInteger(d) || !Number.isInteger(d) ? bind(d) : `CAST(${bind(String(BigInt(d)))} AS DOUBLE)`;
        return type === "FLOAT" && !Number.isInteger(d) ? `CAST(${bound} AS FLOAT)` : bound;
      };
      const end = (v, lower) => (fixed ? grid(v, lower) : type ? float(toDouble(v, lower)) : typeof v === "string" ? `CAST(${bind(v)} AS HUGEINT)` : bind(v));
      preds.push(min != null && max != null ? `${col} BETWEEN ${end(min, true)} AND ${end(max, false)}` : min != null ? `${col} >= ${end(min, true)}` : `${col} <= ${end(max, false)}`);
    }
    return preds.length ? preds.join(" AND ") : "TRUE";
  });
  const out = outsideComments(sql, text => {
    const code = each(text);
    const left = code.match(/\{\{[^}]*\}\}/);
    if (left) throw new Error(`unknown placeholder ${left[0]}`);
    return code;
  });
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

// A dimension's set goes into the link only up to this many values (spec 0013 §4); the page keeps a larger one.
export const LINK_CAP = 200;
// URL hash (spec 0001 §Filters, spec 0007 §6): `#<dim>=<value>&…&date=<from>..<to>`, dims in config order, one part per selected
// value in option order, date only when it differs from the default.
// A range filter follows the dimensions as `<range>=<min>..<max>`, an open endpoint empty: `temperature=10..` (spec 0008 §5).
// A page with tabs (`model.tabs`, their number) adds the open tab as `tab=<n>`, 1-based, when it is not the first (spec 0005 §5).
export function serializeHash(state, model) {
  const parts = Object.keys(model.dims).flatMap(n => inOptionOrder(selected(state.dims, n), model.options[n]).slice(0, selected(state.dims, n).length > LINK_CAP ? 0 : undefined).map(v => `${encodeURIComponent(n)}=${encodeURIComponent(v)}`));
  for (const name of Object.keys(model.ranges ?? {})) {
    const { min, max } = rangeOf(state.ranges, name);
    if (min != null || max != null) parts.push(`${encodeURIComponent(name)}=${min ?? ""}..${max ?? ""}`);
  }
  if (model.date && (state.from !== model.range.from || state.to !== model.range.to)) parts.push(`date=${state.from}..${state.to}`);
  // Spec 0018 §1: a parameter that differs from its default, `p.<name>=<value>`, in config order.
  for (const [name, spec] of Object.entries(model.params ?? {})) {
    const v = state.params && Object.hasOwn(state.params, name) ? state.params[name] : spec.default;
    if (!Object.is(v, spec.default)) parts.push(`p.${name}=${encodeURIComponent(String(v))}`);
  }
  if (model.tabs && state.tab > 1) parts.push(`tab=${state.tab}`);
  // Zoom windows (spec 0013 §6) are view metadata, never a filter: one part per declared key and kind with a window, `zoom=<key>:<start>..<end>`.
  for (const key of Object.keys(model.zooms ?? {})) {
    for (const kind of [].concat(model.zooms[key])) {
      const slot = zoomSlot(model, key, kind);
      const w = state.zoom && Object.hasOwn(state.zoom, slot) ? state.zoom[slot] : null;
      if (w) parts.push(`zoom=${encodeURIComponent(key)}:${w.start}..${w.end}`);
    }
  }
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

// Where a key's window of one kind lives in `state.zoom`: the key itself, or key + kind when the group holds both a date and a number window.
const zoomSlot = (model, key, kind) => (Array.isArray(model.zooms?.[key]) ? `${key}\0${kind}` : key);

// A zoom window's endpoint of its key's kind: a real calendar day, or a plain decimal number; undefined when it is neither.
const zoomEnd = (kind, text) => (kind === "date" ? (isoDate(text) ? text : undefined) : /^-?\d+(\.\d+)?(e[+-]?\d+)?$/i.test(text) && Number.isFinite(Number(text)) ? Number(text) : undefined);

// The hash is untrusted: a dimension must be declared and its value one of the embedded options; date needs two valid ISO dates, from <= to;
// zoom needs a declared key and two valid endpoints of its kind, start <= end; tab needs the plain digits of one of the page's tab numbers; a range must be declared and have at least one endpoint, every
// endpoint a finite number, min <= max.
// Every part is checked on its own and ignored when it fails; a dimension's parts add up to its set, a repeated value counts once.
// Returns the full state (defaults where the hash says nothing).
export function parseHash(hash, model) {
  const out = { dims: {}, ...model.range, ...(model.ranges && { ranges: {} }), ...(model.params && { params: {} }) };
  // Per dimension named in the hash: its options by their text (the first of two that print alike) and the ones chosen.
  // One lookup per part and one pass over the options at the end, so a link with every option selected stays linear.
  const seen = new Map();
  for (const part of hash.replace(/^#/, "").split("&")) {
    try {
      const at = part.indexOf("=");
      if (at < 1) continue;
      const [name, value] = [decodeURIComponent(part.slice(0, at)), decodeURIComponent(part.slice(at + 1))];
      // A viewport is `zoom=<key>:<start>..<end>` with a literal colon in the raw part and a declared key; an escaped colon, or a part
      // that is no valid viewport, is an ordinary filter value of a dimension or range that happens to be named `zoom`.
      const raw = part.slice(at + 1);
      let viewport = false;
      if (name === "zoom" && raw.includes(":") && model.zooms) {
        const colon = raw.indexOf(":");
        const key = decodeURIComponent(raw.slice(0, colon));
        if (colon > 0 && Object.hasOwn(model.zooms, key)) {
          for (const kind of [].concat(model.zooms[key])) {
            const [start, end, ...rest] = decodeURIComponent(raw.slice(colon + 1)).split("..").map(text => zoomEnd(kind, text));
            if (start !== undefined && end !== undefined && !rest.length && start <= end) {
              put((out.zoom ??= {}), zoomSlot(model, key, kind), { start, end });
              viewport = true;
              break;
            }
          }
        }
      }
      if (viewport) continue;
      if (name === "date") {
        const [from, to, ...rest] = value.split("..");
        if (model.date && !rest.length && isoDate(from) && isoDate(to) && from <= to) Object.assign(out, { from, to });
      } else if (name === "tab") {
        if (/^[1-9]\d*$/.test(value) && Number(value) <= model.tabs) out.tab = Number(value); // no tabs: never true
      } else if (name.startsWith("p.") && model.params && Object.hasOwn(model.params, name.slice(2))) {
        const spec = model.params[name.slice(2)];
        const v = paramFromText(spec, value);
        if (isParamValue(spec, v) && !Object.is(v, spec.default)) put(out.params, name.slice(2), v);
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
