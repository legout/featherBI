// Build-time validation: schema, then every tile SQL run natively and sandboxed against the snapshot only.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildModel, DATA_KEYS, excluded, expand } from "./filters.mjs";

const asset = file => new URL(`../../${file}`, import.meta.url);
const quote = s => `'${String(s).replaceAll("'", "''")}'`;
const ident = s => `"${String(s).replaceAll('"', '""')}"`;

// Small JSON-Schema subset: only the keywords dashboard.schema.json uses.
function check(value, schema, at, errors, root = schema) {
  if (schema.$ref) schema = schema.$ref.slice(2).split("/").reduce((node, key) => node[key], root); // "#/properties/tiles"
  const kind = v => (Array.isArray(v) ? "array" : v === null ? "null" : typeof v);
  const types = [].concat(schema.type ?? []);
  if (types.length && !types.includes(kind(value))) return errors.push(`${at}: must be ${types.join(" or ")}`);
  if (schema.enum && !schema.enum.includes(value)) errors.push(`${at}: must be one of ${schema.enum.join(", ")}`);
  if (typeof value === "string") {
    if (schema.minLength && value.length < schema.minLength) errors.push(`${at}: must not be empty`);
    if (schema.maxLength && [...value].length > schema.maxLength) errors.push(`${at}: must be at most ${schema.maxLength} characters`);
    if (schema.pattern && !new RegExp(schema.pattern).test(value)) errors.push(`${at}: must match ${schema.pattern}`);
  }
  if (Array.isArray(value)) {
    if (schema.minItems && value.length < schema.minItems) errors.push(`${at}: needs at least ${schema.minItems} item(s)`);
    value.forEach((v, i) => schema.items && check(v, schema.items, `${at}[${i}]`, errors, root));
  }
  if (kind(value) === "object") {
    const keys = Object.keys(value).filter(k => value[k] !== undefined);
    if (schema.minProperties && keys.length < schema.minProperties) errors.push(`${at}: needs at least ${schema.minProperties} entry`);
    for (const r of schema.required ?? []) if (!(r in value)) errors.push(`${at}: \`${r}\` is required`);
    for (const k of keys) {
      const sub = schema.properties?.[k] ?? (typeof schema.additionalProperties === "object" ? schema.additionalProperties : undefined);
      if (sub) check(value[k], sub, `${at}.${k}`, errors, root);
      else if (schema.additionalProperties === false) errors.push(`${at}: unknown key \`${k}\``);
    }
  }
}

// An integer a double cannot hold keeps its digits as text, so a filter option for a BIGINT id stays exact.
const exact = (_, value, context) => (typeof value === "number" && !Number.isSafeInteger(value) && /^-?\d+$/.test(context.source) ? context.source : value);

// Native DuckDB over one read-only database of the snapshot tables, with the sandbox settings locked.
function session(db) {
  return (sql, { sandbox = true, csv = false } = {}) => {
    const lock = "SET autoload_known_extensions=false; SET autoinstall_known_extensions=false; SET enable_external_access=false; SET lock_configuration=true;";
    const r = spawnSync("duckdb", ["-no-agent", "-readonly", csv ? "-csv" : "-json", db, "-c", `${sandbox ? lock : ""} ${sql}`], { encoding: "utf8", maxBuffer: 1 << 28 });
    if (r.error) throw new Error(r.error.code === "ENOENT" ? "the DuckDB CLI (>= 2.0) was not found on PATH" : r.error.message);
    if (r.status !== 0) return { error: (r.stderr.trim().split("\n")[0] || "DuckDB failed").replace(/^[A-Za-z ]*Error: /, "") };
    return csv ? { header: r.stdout.split("\n")[0].split(",").map(c => c.replace(/^"|"$/g, "")) } : { rows: JSON.parse(r.stdout || "[]", exact) };
  };
}

const lit = v => (typeof v === "number" ? String(v) : quote(v));

// The shared expansion, then the query is prepared with the sample values bound; returns the result's column names.
function columnsOf(q, sql, params) {
  const r = q(`PREPARE r AS SELECT * FROM (${sql}); EXECUTE r(${params.map(lit).join(", ")});`, { csv: true });
  return r.error ? r : { have: r.header };
}

// A scalar number type, as a range filter and a brushed value axis need it: `INTEGER[]` is not one.
const NUMERIC = /^(U?(TINY|SMALL|BIG|HUGE)INT|U?INTEGER|FLOAT|DOUBLE|DECIMAL\(\d+,\d+\))$/;

export function validate(config, snapshots) {
  const errors = [];
  check(config, JSON.parse(fs.readFileSync(asset("schema/dashboard.schema.json"), "utf8")), "config", errors);
  if (Object.hasOwn(config.dims ?? {}, "date")) errors.push("dims: `date` is reserved for the date range in the URL hash; name the dimension differently");
  if (Object.hasOwn(config.dims ?? {}, "tab")) errors.push("dims: `tab` is reserved for the open tab in the URL hash; name the dimension differently");
  // Spec 0008 §1: a range filter shares the URL hash's names with the dimensions, the date range and the open tab.
  for (const name of Object.keys(config.ranges ?? {})) {
    if (Object.hasOwn(config.dims ?? {}, name)) errors.push(`ranges: \`${name}\` is also a dimension; name the range filter differently`);
    if (name === "date" || name === "tab") errors.push(`ranges: \`${name}\` is reserved for the ${name === "date" ? "date range" : "open tab"} in the URL hash; name the range filter differently`);
  }
  // Spec 0005 §5: the tiles are one list or grouped in sections; `layout` says how the sections are shown.
  if ((config.tiles === undefined) === (config.sections === undefined)) errors.push(config.tiles === undefined ? "give `tiles` or `sections`" : "give either `tiles` or `sections`, not both");
  if (config.layout !== undefined && config.sections === undefined) errors.push("`layout` is only allowed with `sections`");
  // Spec 0005 §2: the page formats with the viewer's `Intl`; the build's `Intl` stands in for it.
  const supported = tag => {
    try {
      return Intl.NumberFormat.supportedLocalesOf(tag).length > 0;
    } catch {
      return false; // not a BCP 47 tag
    }
  };
  if (typeof config.locale === "string" && !supported(config.locale)) errors.push(`locale: "${config.locale}" is not a locale this build's Intl supports (a BCP 47 tag such as de-DE)`);
  // A tile is named as the tile checks below name it: its `id`, otherwise its 1-based number (within its section), after
  // its section's title (the section's number while it has no title).
  const tileName = (tiles, i) => `tile "${typeof tiles?.[i]?.id === "string" ? tiles[i].id : `tile ${Number(i) + 1}`}"`;
  const sectionName = s => (typeof config.sections[s]?.title === "string" && config.sections[s].title ? `section "${config.sections[s].title}"` : `section ${Number(s) + 1}`);
  const named = e =>
    e
      .replace(/^config\.tiles\[(\d+)\]\.?/, (_, i) => `${tileName(config.tiles, i)}: `)
      .replace(/^config\.sections\[(\d+)\]\.tiles\[(\d+)\]\.?/, (_, s, i) => `${sectionName(s)}, ${tileName(config.sections[s]?.tiles, i)}: `)
      .replace(/^config\.sections\[(\d+)\](?:\.|: )?/, (_, s) => `${sectionName(s)}: `);
  if (errors.length) throw new Error(`invalid config: ${errors.map(named).join("; ")}`);
  // Every tile with the name its errors carry. Section titles are unique, and so are tile ids across all sections.
  const tiles = (config.tiles ?? []).map((tile, i) => [tile, tileName(config.tiles, i)]);
  const titles = new Set();
  const ids = new Set();
  for (const [s, section] of (config.sections ?? []).entries()) {
    if (titles.has(section.title)) throw new Error(`${sectionName(s)}: the title is used by more than one section`);
    titles.add(section.title);
    section.tiles.forEach((tile, i) => {
      const name = `${sectionName(s)}, ${tileName(section.tiles, i)}`;
      if (ids.has(tile.id)) throw new Error(`${name}: the id is used by more than one tile`);
      if (tile.id !== undefined) ids.add(tile.id);
      tiles.push([tile, name]);
    });
  }

  const presets = Object.fromEntries(
    fs.readdirSync(asset("assets/presets")).map(f => [path.basename(f, ".json"), JSON.parse(fs.readFileSync(asset(`assets/presets/${f}`), "utf8"))]),
  );
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "featherbi-validate-"));
  try {
    // A fresh database holds only the snapshot tables; it is opened read-only afterwards.
    const db = path.join(tmp, "snapshot.duckdb");
    const create = Object.entries(snapshots).map(([name, bytes]) => {
      const f = path.join(tmp, `${name}.parquet`);
      fs.writeFileSync(f, bytes);
      return `CREATE TABLE ${ident(name)} AS SELECT * FROM read_parquet(${quote(f)});`;
    });
    const made = spawnSync("duckdb", ["-no-agent", db, "-c", create.join(" ")], { encoding: "utf8" });
    if (made.status !== 0) throw new Error(`could not load the snapshot: ${made.stderr.trim()}`);
    const q = session(db);
    const must = r => (r.error ? (() => { throw new Error(r.error); })() : r.rows);

    const columns = {};
    for (const { table_name: t, column_name: c } of must(q("SELECT table_name, column_name FROM information_schema.columns ORDER BY ordinal_position", { sandbox: false }))) (columns[t] ??= []).push(c);

    // Spec 0008 §1: a range filter's column is in at least one source, and numeric wherever it is: the whole type is a
    // scalar number type, so `INTEGER[]` is not one.
    const types = {};
    for (const { table_name: t, column_name: c, data_type: type } of must(q("SELECT table_name, column_name, data_type FROM information_schema.columns", { sandbox: false }))) (types[t] ??= {})[c] = type;
    for (const [name, spec] of Object.entries(config.ranges ?? {})) {
      const found = Object.keys(columns).map(t => [t, spec.cols?.[t] ?? spec.col]).filter(([t, c]) => columns[t].includes(c));
      if (!found.length) throw new Error(`ranges: \`${name}\`: column ${[...new Set([spec.col, ...Object.values(spec.cols ?? {})].filter(c => c !== undefined))].map(c => `"${c}"`).join(", ")} is not in any source`);
      for (const [t, c] of found) if (!NUMERIC.test(types[t][c])) throw new Error(`ranges: \`${name}\`: column "${c}" of source "${t}" is ${types[t][c]}, not numeric; a range filter needs a number column`);
    }

    // Select options and the default date range, computed once; the first option of each dimension is the sample value.
    const model = buildModel(config, columns, sql => must(q(sql)), types);
    const noop = { dims: {}, from: null, to: null };
    const sample = { dims: Object.fromEntries(Object.entries(model.options).filter(([, v]) => v.length).map(([k, v]) => [k, [v[0]]])), ...model.range, ranges: model.limits };

    tiles.forEach(([tile, name]) => {
      const fail = msg => { throw new Error(`${name}: ${msg}`); };
      const preset = tile.type === "echarts" ? presets[tile.preset] : null;
      if (!["kpi", "echarts", "pivot", "table", "text"].includes(tile.type)) fail(`unknown type "${tile.type}"`);
      if (tile.type === "echarts" && !preset) fail(`unknown preset "${tile.preset}"`);
      if (typeof tile.format === "string" && !["number", "currency", "percent"].includes(tile.format)) fail(`unknown format "${tile.format}"; use number, currency, percent or { style, decimals, currency, unit }`);
      const decimals = tile.format?.decimals;
      if (decimals !== undefined && !(Number.isInteger(decimals) && decimals >= 0 && decimals <= 6)) fail("format `decimals` must be a whole number from 0 to 6");
      for (const k of Object.keys(tile.option ?? {})) if (DATA_KEYS.includes(k)) fail(`option key "${k}" binds data; data comes from the preset`);
      for (const dim of [].concat(tile.click ?? [])) if (!Object.hasOwn(config.dims ?? {}, dim)) fail(`click on "${dim}", which is not declared in \`dims\``);

      // Spec 0008 §2: `brush` names one target along x (`date`, a range filter or a dimension), on a scatter also two (x, y).
      const brush = tile.brush === undefined ? [] : [].concat(tile.brush);
      const isRange = target => Object.hasOwn(config.ranges ?? {}, target);
      if (brush.length) {
        if (!["line", "area", "scatter"].includes(preset && tile.preset)) fail("`brush` is only for the line, area and scatter presets");
        if (tile.click !== undefined) fail("`brush` and `click` cannot be on the same tile");
        if (brush.length > 2) fail("`brush` takes one target, or two on a scatter (x, y)");
        if (brush.length === 2 && tile.preset !== "scatter") fail("a `brush` with two targets needs the scatter preset");
        for (const target of brush) {
          if (target === "date" ? !config.date : !isRange(target) && !Object.hasOwn(config.dims ?? {}, target)) fail(target === "date" ? "brush on `date`, but the config has no `date`" : `brush on "${target}", which is not \`date\`, a range filter in \`ranges\` or a dimension in \`dims\``);
        }
        if (brush.length === 2 && !isRange(brush[1])) fail(`brush on "${brush[1]}" for y: the y target must be a range filter`);
        if (tile.preset === "scatter" && brush[0] !== "date" && !isRange(brush[0])) fail(`brush on the dimension "${brush[0]}": a scatter has no category x; use line or area, or brush \`date\` or a range filter`);
      }

      // A table shows either a source (paged by the renderer) or a tile SQL result (spec 0005 §1).
      if (tile.type === "table" && tile.source !== undefined && tile.sql !== undefined) fail("a table takes `source` or `sql`, not both");
      if (tile.type === "table" && tile.source === undefined && tile.sql === undefined) fail("a table needs `source` or `sql`");
      if (tile.type === "table" && tile.sql !== undefined) {
        if (tile.columns !== undefined) fail("`columns` is not allowed with `sql`: the columns are the result's columns");
        if (tile.click !== undefined && typeof tile.click !== "string") fail("`click` on a table names one dimension");
      } else if (tile.type === "table") {
        if (!(tile.source in columns)) fail(`source "${tile.source}" is not a source`);
        if (!Array.isArray(tile.columns) || !tile.columns.length) fail("a table needs `columns`");
        for (const c of tile.columns) if (!columns[tile.source].includes(c)) fail(`column "${c}" is not in source "${tile.source}"`);
        return;
      }
      if (tile.type === "text") return;
      if (typeof tile.sql !== "string") fail("`sql` is required");

      const queries = [[tile.sql, preset ? preset.columns : tile.type === "kpi" ? ["value"] : tile.type === "table" ? [] : ["r", "c", "v"]]];
      if (tile.compare) queries.push([tile.compare, ["value"]]);
      if (tile.spark) queries.push([tile.spark, ["x", "y"]]);
      for (const [sql, required] of queries) {
        for (const mode of ["noop", "sample"]) {
          let x;
          try {
            x = expand(sql, mode === "noop" ? noop : sample, model.dims, model.date, columns, excluded(tile), model.ranges);
          } catch (e) {
            fail(e.message);
          }
          const r = columnsOf(q, x.sql, x.params);
          if (r.error) fail(`SQL failed${mode === "sample" ? " with sample filter values" : ""}: ${r.error}`);
          const have = r.have;
          const missing = required.filter(c => !have.includes(c));
          if (missing.length) fail(`missing result column${missing.length > 1 ? "s" : ""} ${missing.map(c => `"${c}"`).join(", ")} (got ${have.join(", ") || "none"})`);
        }
      }
      // A brushed axis has the type its target filters by: a date or timestamp for `date`, a number for a range filter.
      // Read from the result's own column types, so a result without rows is checked too.
      if (brush.length) {
        const x = expand(tile.sql, noop, model.dims, model.date, columns, excluded(tile), model.ranges);
        const r = q(`PREPARE r AS SELECT typeof(any_value(x)) AS x, typeof(any_value(y)) AS y FROM (${x.sql}); EXECUTE r(${x.params.map(lit).join(", ")});`);
        if (r.error) fail(`SQL failed: ${r.error}`);
        brush.forEach((target, i) => {
          const axis = "xy"[i];
          const type = r.rows[0][axis];
          if (target === "date" && !/^(DATE|TIMESTAMP(_S|_MS|_NS| WITH TIME ZONE)?)$/.test(type)) fail(`brush on \`date\`: ${axis} is ${type}, not a DATE or TIMESTAMP`);
          if (isRange(target) && !NUMERIC.test(type)) fail(`brush on the range filter "${target}": ${axis} is ${type}, not numeric`);
        });
      }
    });
    return model;
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}
