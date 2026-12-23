// DuckDB query generation for interactive tables (spec 0021 §1, ADR 0011): every table pages its base statement as a CTE.
// Named apart from filters.mjs's `ident`: the build inlines both modules into one script.
const tableIdent = s => `"${String(s).replaceAll('"', '""')}"`;

// The base statement without its trailing semicolon, on its own lines so a trailing `--` comment cannot swallow the `)`.
const tableBase = sql => `WITH __fb_base AS (\n${String(sql).trim().replace(/;\s*$/, "")}\n)`;

// A typed statement as another statement can wrap it: without the comments, blanks and semicolons after its last token.
// Strings, quoted identifiers, dollar-quoted text and comments are skipped as the engine reads them.
// A text with anything left open (a block comment, a string, a quoted name, a dollar quote) is returned whole: the scanner
// decides nothing about it, the engine reports it (#447).
// shortcut: an E'...' string's backslash-escaped quote is read as the string's end, teach the scanner when one is reported.
// Harmless meanwhile: what is cut is a comment to the engine as well, or the cut lies inside that string, which the engine rejects.
export function statementBody(text) {
  const sql = String(text);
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
  }
  return open ? sql : sql.slice(0, end);
}

// Table filters (spec 0021 §2): a local search and typed column filters, every value bound and every column quoted.
// The operators each column type offers; `in` is the multi-value picker.
const NULL_OPS = ["is null", "is not null"];
export const TABLE_OPS = {
  text: ["contains", "equals", "starts with", "not contains", "in", ...NULL_OPS],
  numeric: ["between", "=", ">", ">=", "<", "<=", ...NULL_OPS],
  date: ["between", "before", "after", ...NULL_OPS],
  timestamp: ["between", "before", "after", ...NULL_OPS],
  boolean: ["is true", "is false", "is null"],
};
// An operator's label key; a comparison sign is its own text in every language.
export const TABLE_OP_LABELS = { contains: "tableOpContains", equals: "tableOpEquals", "starts with": "tableOpStartsWith", "not contains": "tableOpNotContains", in: "tableOpIn", between: "tableOpBetween", before: "tableOpBefore", after: "tableOpAfter", "is true": "tableOpTrue", "is false": "tableOpFalse", "is null": "tableOpNull", "is not null": "tableOpNotNull" };
// What an operator asks of the viewer: no value, one, two endpoints (either may be open) or a set of picked values.
export const tableOpInput = op => (op === "between" ? "range" : op === "in" ? "set" : /^is /.test(op) ? "none" : "one");

// A text as a LIKE pattern that matches it literally.
const tableLike = text => String(text).replace(/[\\%_]/g, "\\$&");
const TABLE_ESCAPE = "ESCAPE '\\'";

// The next double towards +infinity (up) or -infinity; d is a nonzero finite double.
const tableNextDouble = (d, up) => {
  const b = new DataView(new ArrayBuffer(8));
  b.setFloat64(0, d);
  b.setBigUint64(0, b.getBigUint64(0) + (d > 0 === up ? 1n : -1n));
  return b.getFloat64(0);
};
// An exact integer endpoint on a FLOAT column: the nearest double, moved one step inwards when it rounded outwards.
const tableToDouble = (v, lower) => {
  const d = Number(v);
  const off = BigInt(d) - BigInt(v);
  return (lower ? off < 0n : off > 0n) ? tableNextDouble(d, lower) : d;
};

function tablePredicate({ column, type, op, value, float, exact }, bind) {
  if (!TABLE_OPS[type]?.includes(op)) throw new Error(`unknown table filter: ${type} ${op}`);
  const col = tableIdent(column);
  const text = `CAST(${col} AS VARCHAR)`;
  // An integer beyond a double arrives as its exact digits (spec 0008 revision 3). FLOAT uses an inward double, as global ranges do.
  // Only a fractional FLOAT value is cast: integer bounds compare exactly and finite values beyond FLOAT's range stay valid.
  const number = (v, lower) => {
    const n = float && typeof v === "string" ? tableToDouble(v, lower) : v;
    const bound = float && Number.isInteger(n) && !Number.isSafeInteger(n) ? `CAST(${bind(String(BigInt(n)))} AS DOUBLE)` : bind(n);
    // Typed digits with a fraction that a double would round are a DECIMAL of exactly those digits.
    const typed = typeof n !== "string" ? (float && !Number.isInteger(n) ? "::FLOAT" : "") : n.includes(".") ? `::DECIMAL(38, ${n.length - n.indexOf(".") - 1})` : "::HUGEINT";
    return `${bound}${typed}`;
  };
  if (op === "is null" || op === "is not null") return `${col} ${op.toUpperCase()}`;
  if (type === "boolean") return `${col} ${op.toUpperCase()}`;
  if (type === "text") {
    if (op === "equals") return `${text} = ${bind(String(value))}`;
    if (op === "in") return value.length ? `${text} IN (${value.map(v => bind(String(v))).join(", ")})` : "FALSE";
    return `${text} ${op === "not contains" ? "NOT " : ""}ILIKE ${bind(`${op === "starts with" ? "" : "%"}${tableLike(value)}%`)} ${TABLE_ESCAPE}`;
  }
  // A histogram bin's endpoints are the column's own values, as the engine's text where a double or a Date would round
  // them. An uncast parameter takes the column's type, so they compare at its full precision (nanoseconds, a time zone
  // offset, every digit of a DECIMAL or a BIGINT) instead of a TIMESTAMP's microseconds or a double's 53 bits.
  if (op === "between" && type === "timestamp" && exact) return `${col} >= ${bind(value[0])} AND ${col} <= ${bind(value[1])}`;
  // A date-only form maximum includes its whole day; timestamp histogram maxima still compare as exact instants.
  if (op === "between" && type === "timestamp" && /^\d{4}-\d{2}-\d{2}$/.test(value[1])) {
    const [min, max] = value;
    return [min != null && `${col} >= ${bind(min)}::TIMESTAMP`, `${col} < (CAST(${bind(max)} AS DATE) + INTERVAL 1 DAY)`].filter(Boolean).join(" AND ");
  }
  if (op === "between") {
    // Dates keep whole-day semantics; timestamp bins compare the exact instants their endpoints name.
    const [left, end] = type === "numeric" ? [col, (v, lower) => (exact && typeof v === "string" ? bind(v) : number(v, lower))] : type === "timestamp" ? [col, v => `${bind(v)}::TIMESTAMP`] : [`CAST(${col} AS DATE)`, v => `CAST(${bind(v)}::TIMESTAMP AS DATE)`];
    const [min, max] = value;
    // Two comparisons, not BETWEEN: that would bring an exact integer endpoint and a double one to one type, a double.
    return [min != null && `${left} >= ${end(min, true)}`, max != null && `${left} <= ${end(max, false)}`].filter(Boolean).join(" AND ") || "TRUE";
  }
  if (type === "numeric") {
    // Two inward endpoints keep equality exact: an integer between doubles gives an empty range, not a rounded FLOAT match.
    if (float && typeof value === "string" && op === "=") return `${col} BETWEEN ${number(value, true)} AND ${number(value, false)}`;
    return `${col} ${op} ${number(value, op === "<" || op === ">=")}`;
  }
  return `${col} ${op === "before" ? "<" : ">"} ${bind(value)}::TIMESTAMP`;
}

// The local predicates over the base statement, bound after its own parameters: `search` is {text, columns} (any of the
// visible columns matches, whatever its type), `filters` a list of {column, type, op, value}.
function tableWhere({ search, filters = [] }, all) {
  const bind = v => `$${all.push(v)}`;
  const preds = filters.map(filter => tablePredicate(filter, bind));
  if (search?.text && search.columns?.length) {
    const p = bind(`%${tableLike(search.text)}%`);
    preds.unshift(`(${search.columns.map(c => `CAST(${tableIdent(c)} AS VARCHAR) ILIKE ${p} ${TABLE_ESCAPE}`).join(" OR ")})`);
  }
  return preds.join(" AND ");
}
// A row's place among the rows under the filters, in the base statement's own order: the same in every sort and on every
// page, as far as the statement returns its rows in one order (which paging without a sort needs as well). No name
// stands for it: it is written out wherever it is read, so no column of the result can be taken for it (#447).
const TABLE_ROW_PLACE = "row_number() OVER ()";
// A selected row's key (spec 0021 §5): its place with the whole row as the engine's text. The place tells rows apart that
// are equal in every column. The text keeps a key from naming another row when a live source's rows changed under it: it
// then names none. Never a named column: a result may hold any name, so a page carries the key as its last column, read
// by position. The row is its columns, never the statement's name, which a column of that name would answer for (#447):
// all of them by `*` in a page's SELECT list, and by `names` in QUALIFY, where the engine takes no `*`.
const tableRowKey = names => {
  if (names && new Set(names.map(name => String(name).toLowerCase())).size !== names.length) throw new Error("rows cannot be selected in a result with two columns of one name");
  return `(CAST(${TABLE_ROW_PLACE} AS VARCHAR) || ':' || CAST(row(${names ? names.map(tableIdent).join(", ") : "*COLUMNS(*)"}) AS VARCHAR))`;
};
// The one rule of a `click:` table (spec 0021 §5, #449): every value has a name, and a row stands for the option of the
// same name, or for none. Its checkbox is enabled when it stands for an option; it is checked, counted and copied when
// that option is in the dimension's set; a click writes that option. The name is what the build writes for an option of
// the value's type: the engine's text, except that a FLOAT or DOUBLE is the double it holds (an integral one as its
// digits) and a TIMESTAMP WITH TIME ZONE is its instant in UTC, whatever offset it is written with. Names are compared
// character by character, never as the column's type or under its collation: '01' is not 1, 'eu' is not 'EU', 3.00 is not
// 3 and a day is not its midnight. The engine names the rows by the column's own type, the page names the options.
// shortcut: an integral double beyond a HUGEINT has no name, so no option; name it when a dimension holds one.
const tableRowName = column => {
  const col = tableIdent(column);
  const double = `TRY_CAST(${col} AS DOUBLE)`;
  const number = `CASE WHEN ${double} = trunc(${double}) THEN CAST(TRY_CAST(${double} AS HUGEINT) AS VARCHAR) ELSE CAST(${double} AS VARCHAR) END`;
  const instant = `CAST(make_timestamp(epoch_us(TRY_CAST(${col} AS TIMESTAMPTZ))) AS VARCHAR) || '+00'`;
  return `(CASE WHEN typeof(${col}) IN ('FLOAT', 'DOUBLE') THEN ${number} WHEN typeof(${col}) = 'TIMESTAMP WITH TIME ZONE' THEN ${instant} ELSE CAST(${col} AS VARCHAR) END) COLLATE "binary"`;
};
// A TIMESTAMP WITH TIME ZONE text (`2025-01-05 13:00:00.5+01`) as the name of its instant (`2025-01-05 12:00:00.5+00`),
// null for any other text. The options of such a dimension carry the offset of the machine that built the page.
export const tableInstant = text => {
  const m = /^(\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d)(\.\d+)?([+-])(\d\d)(?::(\d\d))?(?::(\d\d))?$/.exec(text);
  const at = m && new Date(Date.parse(`${m[1]}T${m[2]}Z`) - Number(`${m[4]}1`) * (m[5] * 3600 + (m[6] ?? 0) * 60 + Number(m[7] ?? 0)) * 1000);
  return at && !Number.isNaN(at.getTime()) && at.getUTCFullYear() >= 0 && at.getUTCFullYear() <= 9999 ? `${at.toISOString().slice(0, 19).replace("T", " ")}${m[3] ?? ""}+00` : null;
};
// A dimension's options by their names; `zoned` when it holds instants (the build's `zoned`). Of two options with one
// name the first stands for it. A double is named as the engine writes it: an exponent below 1e-4, of two digits.
export const tableOptionNames = (options, zoned = false) => {
  const byName = new Map();
  for (const option of options) {
    const name = typeof option !== "number" ? (zoned && tableInstant(String(option))) || String(option) : Number.isInteger(option) ? String(BigInt(option)) : Math.abs(option) < 1e-4 ? option.toExponential().replace(/e-(\d)$/, "e-0$1") : String(option);
    if (!byName.has(name)) byName.set(name, option);
  }
  return byName;
};
// The rows that stand for one of the named options. A subquery, not a list: the engine hashes it, where it would compare
// a list of thousands name by name for every row.
const tableChosen = ({ column, names }, bind) => (names.length ? `${tableRowName(column)} IN (SELECT unnest([${names.map(bind).join(", ")}]))` : "FALSE");
// One total order for a table's pages, its download and its copy (#447): the reader's sort, then for equal values a
// snapshot's hidden "__row", else the row's place. Without a sort a table without "__row" keeps the statement's own
// order unsorted: LIMIT takes the rows as they arrive, which is their place, and need not read them all to sort them.
const tableOrder = (sorting, snapshot) => {
  const order = sorting.map(({ id, desc }) => `${tableIdent(id)} ${desc ? "DESC" : "ASC"} NULLS LAST`);
  if (snapshot) order.push(`${tableIdent("__row")} ASC`);
  else if (order.length) order.push(TABLE_ROW_PLACE);
  return order.length ? ` ORDER BY ${order.join(", ")}` : "";
};

// One page: `sorting` is TanStack's [{id, desc}]; a snapshot `source:` table breaks ties by its hidden "__row".
// `params` are the base statement's bound values; the local filters bind after them, then LIMIT and OFFSET.
// Without `limit` it is every matching row of `columns` in that order: the tile's download (spec 0021 §5).
// Row selection (spec 0021 §5): `key` adds each row's key as the last column, `keys` keeps the rows with those keys (taken
// under the same search and filters; `names` are then all the statement's columns, in its order), `chosen` ({column,
// names}) the rows that stand for one of the named options, and `option` (a column) adds each row's name as the last column.
export function buildTableQuery({ sql, params = [], sorting = [], snapshot = false, search, filters, columns, limit, offset, key = false, keys, names, chosen, option }) {
  const all = [...params];
  const bind = v => `$${all.push(v)}`;
  const where = [tableWhere({ search, filters }, all), chosen && tableChosen(chosen, bind), keys?.length === 0 && "FALSE"].filter(Boolean).join(" AND ");
  if (keys?.length && !names) throw new Error("selected rows need the statement's column names");
  // QUALIFY, not WHERE: a key counts the rows that WHERE leaves.
  const keyed = keys?.length ? ` QUALIFY ${tableRowKey(names)} IN (${keys.map(bind).join(", ")})` : "";
  const last = key ? `, ${tableRowKey()}` : option != null ? `, ${tableRowName(option)}` : "";
  const paged = limit === undefined ? "" : ` LIMIT ${bind(limit)} OFFSET ${bind(offset)}`;
  return {
    sql: `${tableBase(sql)} SELECT ${columns ? columns.map(tableIdent).join(", ") : "*"}${last} FROM __fb_base${where ? ` WHERE ${where}` : ""}${keyed}${tableOrder(sorting, snapshot)}${paged}`,
    params: all,
  };
}

// Rows as tab-separated text for the clipboard (spec 0021 §5), as a spreadsheet pastes it: a field with a tab, a line
// break or a quote is quoted, its quotes doubled.
export const tableTsv = lines => lines.map(line => line.map(field => (/[\t\n\r"]/.test(field) ? `"${String(field).replaceAll('"', '""')}"` : String(field))).join("\t")).join("\n");

// The row counts of the same base statement: `n` under the local filters, `total` without them, and with `chosen`
// ({column, names}) the rows that stand for one of the named options under the local filters as `chosen`.
export function buildCountQuery({ sql, params = [], search, filters, chosen }) {
  const all = [...params];
  const where = tableWhere({ search, filters }, all);
  const checked = chosen ? `, COUNT(*) FILTER (WHERE ${[where, tableChosen(chosen, v => `$${all.push(v)}`)].filter(Boolean).join(" AND ")}) AS chosen` : "";
  return { sql: `${tableBase(sql)} SELECT COUNT(*)${where ? ` FILTER (WHERE ${where})` : ""} AS n, COUNT(*) AS total${checked} FROM __fb_base`, params: all };
}

// The footer (spec 0021 §4): every declared aggregation in one statement over all rows under the local filters, as f0, f1, …
// in the order of `footer` ({column: sum | avg | min | max | count}); `spans` adds each data-bar or heatmap column's
// extent as lo<i>, hi<i>.
const TABLE_AGGREGATES = { sum: "SUM", avg: "AVG", min: "MIN", max: "MAX", count: "COUNT" };
export function buildFooterQuery({ sql, params = [], search, filters, footer = {}, spans = [] }) {
  const all = [...params];
  const where = tableWhere({ search, filters }, all);
  const fields = Object.entries(footer).map(([column, aggregate], i) => {
    if (!Object.hasOwn(TABLE_AGGREGATES, aggregate)) throw new Error(`unknown footer aggregation: ${aggregate}`);
    return `${TABLE_AGGREGATES[aggregate]}(${tableIdent(column)}) AS f${i}`;
  });
  spans.forEach((column, i) => fields.push(`CAST(MIN(${tableIdent(column)}) AS DOUBLE) AS lo${i}`, `CAST(MAX(${tableIdent(column)}) AS DOUBLE) AS hi${i}`));
  return { sql: `${tableBase(sql)} SELECT ${fields.join(", ")} FROM __fb_base${where ? ` WHERE ${where}` : ""}`, params: all };
}

// The one place a cell's text becomes a link target (spec 0021 §4): an absolute http:// or https:// URL, as written.
// Everything else (javascript:, data:, file:, a relative path, a URL after a space or a control character) is null: plain text.
export const tableLink = text => {
  if (typeof text !== "string" || !/^https?:\/\/\S+$/i.test(text)) return null;
  try {
    const url = new URL(text);
    return (url.protocol === "http:" || url.protocol === "https:") && url.hostname ? text : null;
  } catch {
    return null;
  }
};

// The multi-value picker's choices: a column's most frequent values as text with their row counts, narrowed by `search`.
export function buildValuesQuery({ sql, params = [], column, search = "", limit = 50 }) {
  const all = [...params];
  const text = `CAST(${tableIdent(column)} AS VARCHAR)`;
  const like = search ? ` AND ${text} ILIKE $${all.push(`%${tableLike(search)}%`)} ${TABLE_ESCAPE}` : "";
  return { sql: `${tableBase(sql)} SELECT ${text} AS value, COUNT(*) AS n FROM __fb_base WHERE ${tableIdent(column)} IS NOT NULL${like} GROUP BY 1 ORDER BY 2 DESC, 1 ASC LIMIT $${all.push(limit)}`, params: all };
}

// Column summaries use the same global + local predicates as the page and its count. Sampling is a separate CTE so a
// filtered result over 100,000 rows contributes exactly 50,000 deterministic rows, rather than filtering a sample again.
function tableSummarySource({ sql, params = [], search, filters, count = 0 }) {
  const all = [...params];
  const where = tableWhere({ search, filters }, all);
  const sample = count > 100000 ? " USING SAMPLE 50000 ROWS (reservoir, 42)" : "";
  return {
    sql: `${tableBase(sql)}, __fb_filtered AS (SELECT * FROM __fb_base${where ? ` WHERE ${where}` : ""}), __fb_summary AS (SELECT * FROM __fb_filtered${sample})`,
    params: all,
  };
}

// One column's compact statistics. `kind` is numeric/date/timestamp/time/text/boolean/nested, from the Arrow column type.
export function buildSummaryQuery(options) {
  const { column, kind } = options;
  const source = tableSummarySource(options);
  const col = tableIdent(column);
  // COUNT(boolean) counts TRUE, not every non-null value, so use an explicit validity predicate for every type.
  const fields = [`COUNT(*) AS total`, `COUNT(*) FILTER (WHERE ${col} IS NOT NULL) AS non_null`, `COUNT(*) FILTER (WHERE ${col} IS NULL) AS null_count`];
  if (kind !== "nested") fields.push(`COUNT(DISTINCT ${col}) AS distinct_count`);
  if (["numeric", "date", "timestamp", "time"].includes(kind)) fields.push(`MIN(${col}) AS min`, `MAX(${col}) AS max`);
  if (kind === "numeric") fields.push(`AVG(CAST(${col} AS DOUBLE)) AS avg`);
  if (kind === "date") fields.push(`AVG(CAST(epoch_ms(${col}) AS DOUBLE)) AS avg`);
  // DuckDB 2.0 has no epoch_ms for TIMESTAMP_S, TIMESTAMP_MS and TIMESTAMP_NS; epoch_us reads every timestamp type.
  if (kind === "timestamp") fields.push(`AVG(CAST(epoch_us(${col}) AS DOUBLE) / 1000) AS avg`);
  if (kind === "boolean") fields.push(`COUNT(*) FILTER (WHERE ${col} IS TRUE) AS true_count`, `COUNT(*) FILTER (WHERE ${col} IS FALSE) AS false_count`);
  return { sql: `${source.sql} SELECT ${fields.join(", ")} FROM __fb_summary`, params: source.params };
}

// A 12-bin histogram, returning only occupied bins and their actual endpoints: an inclusive local between pill made from
// those endpoints selects exactly the rows in the bin, including decimal and large-integer columns. Equal extrema use bin 0.
// `fixed` places an integer or DECIMAL column's values by their exact distance from the least one, which a double holds
// where it cannot hold the values themselves: "HUGEINT" for an integer of up to 64 bits (no difference overflows it),
// true for a DECIMAL of fewer than 38 digits (its difference has a digit more). Other columns are placed as doubles.
export function buildSummaryHistogramQuery(options) {
  const { column, kind, fixed } = options;
  const source = tableSummarySource(options);
  const col = tableIdent(column);
  const wide = fixed === "HUGEINT" ? `CAST(${col} AS HUGEINT)` : col;
  const at = fixed ? `CAST(${wide} - MIN(${wide}) OVER () AS DOUBLE)` : kind === "numeric" ? `CAST(${col} AS DOUBLE)` : `CAST(epoch_${kind === "timestamp" ? "us" : "ms"}(${col}) AS DOUBLE)`;
  // A timestamp bin also returns its endpoints as text: a JavaScript Date keeps milliseconds only, the filter needs every digit.
  const texts = kind === "timestamp" ? ", CAST(MIN(value) AS VARCHAR) AS lo_text, CAST(MAX(value) AS VARCHAR) AS hi_text" : "";
  return {
    sql: `${source.sql}, __fb_values AS (SELECT ${col} AS value, ${at} AS axis_value FROM __fb_summary WHERE ${col} IS NOT NULL), __fb_bounds AS (SELECT MIN(axis_value) AS lo, MAX(axis_value) AS hi FROM __fb_values), __fb_bins AS (SELECT value, CASE WHEN hi = lo THEN 0 ELSE LEAST(11, CAST(FLOOR((axis_value - lo) / (hi - lo) * 12) AS INTEGER)) END AS bin FROM __fb_values CROSS JOIN __fb_bounds) SELECT bin, COUNT(*) AS n, MIN(value) AS lo, MAX(value) AS hi${texts} FROM __fb_bins GROUP BY bin ORDER BY bin`,
    params: source.params,
  };
}

// Text summaries need at most seven values: six clickable bars and whether an "other" remainder exists.
export function buildSummaryValuesQuery(options) {
  const source = tableSummarySource(options);
  const col = tableIdent(options.column);
  const all = [...source.params];
  return {
    sql: `${source.sql} SELECT CAST(${col} AS VARCHAR) AS value, COUNT(*) AS n FROM __fb_summary WHERE ${col} IS NOT NULL GROUP BY 1 ORDER BY 2 DESC, 1 ASC LIMIT $${all.push(7)}`,
    params: all,
  };
}

// A JSON object or array as indented text for the row viewer (spec 0021 §5), token by token and never through a parsed
// value: a number keeps every digit it was written with. Null for any other text.
export function tablePrettyJson(text) {
  if (typeof text !== "string" || !/^\s*[[{]/.test(text)) return null;
  try {
    JSON.parse(text);
  } catch {
    return null;
  }
  let out = "";
  let depth = 0;
  const line = () => `\n${"  ".repeat(depth)}`;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      const end = /^"(?:[^"\\]|\\.)*"/.exec(text.slice(i))[0].length;
      out += text.slice(i, i + end);
      i += end - 1;
    } else if (c === "{" || c === "[") {
      const empty = /^\s*[}\]]/.exec(text.slice(i + 1));
      if (empty) {
        out += c + empty[0].trim();
        i += empty[0].length;
      } else {
        depth++;
        out += c + line();
      }
    } else if (c === "}" || c === "]") {
      depth--;
      out += line() + c;
    } else if (c === ",") out += c + line();
    else if (c === ":") out += ": ";
    else if (!/\s/.test(c)) out += c;
  }
  return out;
}
