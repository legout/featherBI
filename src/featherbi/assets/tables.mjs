// Interactive table rendering and state (spec 0021 §1, ADR 0011): one semantic <table> for every `table` tile and the Query panel's result, its sort and
// page state kept by @tanstack/table-core and every page run by DuckDB. Inlined before renderer.js, whose helpers it uses.

let tableCore; // @tanstack/table-core, loaded once: with the page when it has a table tile, else when the Query panel first opens

export function loadTableCore() {
  // shortcut: the pinned ESM build reads `process.env.NODE_ENV` at run time; a page has no `process`. Drop when the pin stops reading it.
  globalThis.process ??= { env: { NODE_ENV: "production" } };
  return import("@tanstack/table-core"); // integrity: the page's import map
}

// A table column's narrowest width: 100 px at a 16 px root, more with larger text, so a header or a day stays readable
// at 200 % text (#340); the rows scroll sideways inside the table when the columns are wider than the tile.
const columnMin = () => Math.round(6.25 * (parseFloat(getComputedStyle(document.documentElement).fontSize) || 16));

const PAGE_SIZES = [10, 25, 50, 100];
const tableResets = []; // each table's local search and filter pills, cleared by page Reset (spec 0021 §2)
// A row click that waits for its second click (see the rows' onclick): { timer, root, rows, index, column, apply }. One
// for the page (#450): a reader makes one click at a time, in whichever table. It is one action in their order (#447):
// whatever changes the filters next applies it first (`settleClick(true)`, at the start of every such action here and
// in renderer.js, before it reads the state), except the second click of a double click on the same cell and a page
// Reset, which leave nothing of it.
let waitingClick = null;
const settleClick = apply => {
  const click = waitingClick;
  if (!click) return;
  waitingClick = null;
  clearTimeout(click.timer);
  if (apply) click.apply();
};
const CROSS = ["M6 6l12 12", "M18 6L6 18"];
const COPY_ICON = ["M9 9h11v11H9z", "M5 15V5h10"];
// A filter control's boundary: 3:1 against the surface it stands on (WCAG 1.4.11), which DaisyUI's 20 % line is not.
const EDGE = "border-base-content/70";

// DuckDB folds U+0130 directly to i; JavaScript expands it to i + U+0307.
const tableFold = text => [...text].map(letter => letter === "\u0130" ? "i" : letter.toLowerCase()).join("");

// A cell's text with every match of the search term in a <mark>, built from text nodes only: cell data is never markup.
function tableMarks(text, term) {
  const needle = tableFold(term);
  if (!needle) return [text];
  let hay = tableFold(text);
  // A letter whose folded form has another length moves the offsets: such a text is folded letter by letter, `from`
  // keeping where in the text each unit came from. A match is marked with the whole letters it touches.
  let from = null;
  if (hay.length !== text.length) {
    hay = "";
    from = [];
    let start = 0;
    for (const letter of text) {
      const low = tableFold(letter);
      for (let k = 0; k < low.length; k++) from.push(start);
      hay += low;
      start += letter.length;
    }
    from.push(start);
  }
  const source = i => (from ? from[i] : i);
  const parts = [];
  let at = 0;
  for (let i = hay.indexOf(needle); i >= 0; i = hay.indexOf(needle, at)) {
    let end = i + needle.length;
    while (from && from[end] === from[end - 1]) end++;
    parts.push(text.slice(source(at), source(i)), el("mark", "", text.slice(source(i), source(end))));
    at = end;
  }
  return [...parts, text.slice(source(at))];
}
const CHEVRON = { previous: "M15 6l-6 6 6 6", next: "M9 6l6 6-6 6" };

function pagerButton(label, direction) {
  const button = el("button", "btn btn-ghost btn-sm btn-square");
  button.type = "button";
  button.setAttribute("aria-label", label);
  button.title = label;
  const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  icon.setAttribute("viewBox", "0 0 24 24");
  icon.setAttribute("class", "size-4");
  icon.setAttribute("aria-hidden", "true");
  const path = icon.appendChild(document.createElementNS("http://www.w3.org/2000/svg", "path"));
  Object.entries({ d: CHEVRON[direction], fill: "none", stroke: "currentColor", "stroke-width": 2, "stroke-linecap": "round", "stroke-linejoin": "round" }).forEach(([k, v]) => path.setAttribute(k, v));
  button.append(icon);
  return button;
}

// Arrow's type names, rather than SQL text, stay available even when a page has no rows. The eight badges are stable,
// language-neutral codes; the kind selects statistics and the local filter operator family.
function tableSummaryType(type) {
  if (/^(Int\d|Uint)/.test(type)) return { code: "INT", kind: "numeric" }; // with its width: an INTERVAL is no integer
  if (/^Decimal/.test(type)) return { code: "DEC", kind: "numeric" };
  if (/^Float/.test(type)) return { code: "NUM", kind: "numeric" };
  if (/^Date/.test(type)) return { code: "DATE", kind: "date" };
  if (/^Timestamp/.test(type)) return { code: "TIME", kind: "timestamp" };
  if (/^(Time|Interval)/.test(type)) return { code: "TIME", kind: "time" };
  if (/^Bool/.test(type)) return { code: "BOOL", kind: "boolean" };
  if (/^(List|FixedSizeList|Struct|Map)/.test(type)) return { code: "LIST/STRUCT", kind: "nested" };
  return { code: "TEXT", kind: "text" };
}

// A summary's value in the table's own number and date forms. `value` is the engine's exact value (digits of a DECIMAL,
// the text of a TIME or INTERVAL); a TIMESTAMP and an average come as numbers.
function tableSummaryValue(rows, column, value) {
  if (value == null) return "—";
  if (Object.hasOwn(rows.stamps, column)) {
    const date = new Date(value);
    if (!Number.isNaN(date.getTime())) return config.locale ? new Intl.DateTimeFormat(config.locale, { dateStyle: "short", timeStyle: "medium", timeZone: "UTC" }).format(date) : date.toISOString().replace("T", " ").replace(/Z$/, "");
  }
  return String(cellText(rows, column, value));
}

// One native button (or a display-only span) with its own inline SVG. Theme tokens paint both track and value; there is
// no animation, and the text/accessible name carries the value and count independently of colour or bar geometry.
function tableSummaryVisual({ label, ratio, horizontal = false, text, key, activate }) {
  const node = el(activate ? "button" : "span", `fb-summary-bar relative block ${activate ? "min-h-6 min-w-6" : "min-w-0"} flex-1 rounded-sm`);
  if (activate) node.type = "button";
  else node.setAttribute("role", "img");
  node.setAttribute("aria-label", label);
  node.title = label;
  if (key) node.dataset.summaryKey = key;
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 100 100");
  svg.setAttribute("preserveAspectRatio", "none");
  svg.setAttribute("class", text ? "block h-5 w-full" : "block h-7 w-full");
  svg.setAttribute("aria-hidden", "true");
  const track = svg.appendChild(document.createElementNS("http://www.w3.org/2000/svg", "rect"));
  Object.entries({ x: 0, y: 0, width: 100, height: 100, fill: "var(--color-base-200)" }).forEach(([k, v]) => track.setAttribute(k, v));
  const share = Math.max(0, Math.min(1, Number.isFinite(ratio) ? ratio : 0));
  const bar = svg.appendChild(document.createElementNS("http://www.w3.org/2000/svg", "rect"));
  const attrs = horizontal ? { x: 0, y: 0, width: share * 100, height: 100 } : { x: 0, y: 100 - share * 100, width: 100, height: share * 100 };
  Object.entries({ ...attrs, fill: "var(--color-primary)" }).forEach(([k, v]) => bar.setAttribute(k, v));
  node.append(svg);
  if (text != null) node.append(el("span", "block truncate px-0.5 text-left text-[0.625rem] leading-4", text));
  if (activate) node.onclick = event => {
    event.stopPropagation();
    activate();
  };
  return node;
}

function tableSummaryDrawStats(node, { rows, column, kind, stats, sampled }) {
  const total = Number(stats.total);
  const nonNull = Number(stats.non_null);
  const nulls = Number(stats.null_count);
  const distinct = stats.distinct_count == null ? null : Number(stats.distinct_count);
  const percent = (n, d) => PLAIN.format(d ? 100 * n / d : 0);
  const parts = [];
  if (["numeric", "date", "timestamp", "time"].includes(kind)) {
    parts.push(nonNull ? say("tableSummaryRange", { min: tableSummaryValue(rows, column, stats.min), max: tableSummaryValue(rows, column, stats.max) }) : say("noRows"));
  } else if (kind === "text") parts.push(say("tableSummaryUnique", { n: PLAIN.format(distinct) }));
  else if (kind === "boolean") parts.push(say("tableSummaryTrue", { n: percent(Number(stats.true_count), nonNull) }));
  else parts.push(say("tableSummaryNonNull", { n: percent(nonNull, total) }));
  if (nulls > 0) parts.push(say("tableSummaryNull", { n: percent(nulls, total) }));
  node.textContent = parts.join(" · ");
  const tooltip = [];
  if (["numeric", "date", "timestamp"].includes(kind)) tooltip.push(say("tableSummaryAvg", { value: tableSummaryValue(rows, column, stats.avg) }));
  if (distinct != null) tooltip.push(say("tableSummaryDistinct", { n: PLAIN.format(distinct) }));
  tooltip.push(say("tableSummaryNulls", { n: PLAIN.format(nulls), pct: percent(nulls, total) }));
  if (kind === "boolean") tooltip.push(say("tableSummaryTrueBar", { n: PLAIN.format(Number(stats.true_count)) }), say("tableSummaryFalseBar", { n: PLAIN.format(Number(stats.false_count)) }));
  if (kind === "nested") tooltip.push(say("tableSummaryNonNullBar", { n: PLAIN.format(nonNull) }));
  if (sampled) tooltip.push(say("tableSummarySampled", { n: PLAIN.format(50000) }));
  node.title = tooltip.join("\n");
}

function tableSummaryMergeValues(previous = [], current = []) {
  const active = new Set(current.map(value => value.value));
  const merged = [...current];
  for (const value of previous) if (!active.has(value.value) && merged.length < 7) merged.push({ ...value, n: 0 });
  return merged;
}

function tableSummaryDrawChart(host, { rows, column, kind, stats, bins, values, onFilter }) {
  host._chart?.remove();
  const chart = el("div", `fb-table-summary-chart mt-1 flex min-w-0 items-end gap-px ${["numeric", "date", "timestamp"].includes(kind) ? "min-w-[19rem]" : ""}`);
  chart.setAttribute("role", "group");
  chart.setAttribute("aria-label", say("tableSummaryChartFor", { column }));
  host._chart = chart;
  host.append(chart);
  const nonNull = Number(stats.non_null);
  const total = Number(stats.total);
  if (["numeric", "date", "timestamp"].includes(kind)) {
    const occupied = new Map(bins.map(bin => [Number(bin.bin), bin]));
    const peak = Math.max(1, ...bins.map(bin => Number(bin.n)));
    for (let i = 0; i < 12; i++) {
      const bin = occupied.get(i);
      const n = bin ? Number(bin.n) : 0;
      // A timestamp bin announces the exact text it filters by: a JavaScript Date would round both ends to a millisecond.
      const [min, max] = !bin ? [] : kind === "timestamp" ? [bin.lo_text, bin.hi_text] : [tableSummaryValue(rows, column, bin.lo), tableSummaryValue(rows, column, bin.hi)];
      const label = bin ? say("tableSummaryBin", { min, max, n: PLAIN.format(n) }) : say("tableSummaryEmptyBin", { bin: i + 1 });
      chart.append(tableSummaryVisual({ label, ratio: n / peak, key: `${column}:bin:${i}`, activate: bin ? () => onFilter("between", kind === "timestamp" ? [bin.lo_text, bin.hi_text] : [bin.lo, bin.hi]) : null }));
    }
  } else if (kind === "text") {
    const distinct = Number(stats.distinct_count);
    if (distinct > 12) {
      const top = values[0];
      const n = top ? Number(top.n) : 0;
      chart.append(tableSummaryVisual({ label: say("tableSummaryTopShare", { value: top?.value ?? say("emptyValue"), pct: PLAIN.format(nonNull ? 100 * n / nonNull : 0) }), ratio: nonNull ? n / nonNull : 0, horizontal: true }));
    } else {
      const top = values.slice(0, 6);
      const other = values.length > 6 ? Math.max(0, nonNull - top.reduce((sum, value) => sum + Number(value.n), 0)) : 0;
      const peak = Math.max(1, ...top.map(value => Number(value.n)), other);
      for (const value of top) {
        const n = Number(value.n);
        chart.append(tableSummaryVisual({ label: say("tableSummaryValue", { value: value.value, n: PLAIN.format(n) }), ratio: n / peak, text: value.value, key: `${column}:value:${value.value}`, activate: () => onFilter("equals", value.value) }));
      }
      if (other) chart.append(tableSummaryVisual({ label: say("tableSummaryValue", { value: say("tableSummaryOther"), n: PLAIN.format(other) }), ratio: other / peak, text: say("tableSummaryOther") }));
    }
  } else if (kind === "boolean") {
    for (const [op, field, labelKey, shortKey] of [[TABLE_OPS.boolean[0], "true_count", "tableSummaryTrueBar", "tableSummaryTrueShort"], [TABLE_OPS.boolean[1], "false_count", "tableSummaryFalseBar", "tableSummaryFalseShort"]]) {
      const n = Number(stats[field]);
      chart.append(tableSummaryVisual({ label: say(labelKey, { n: PLAIN.format(n) }), ratio: nonNull ? n / nonNull : 0, horizontal: true, text: say(shortKey), key: `${column}:${op}`, activate: () => onFilter(op) }));
    }
  } else if (kind === "nested") {
    for (const [n, labelKey, shortKey] of [[nonNull, "tableSummaryNonNullBar", "tableSummaryNonNullShort"], [Number(stats.null_count), "tableSummaryNullBar", "tableSummaryNullShort"]]) {
      chart.append(tableSummaryVisual({ label: say(labelKey, { n: PLAIN.format(n) }), ratio: total ? n / total : 0, horizontal: true, text: say(shortKey) }));
    }
  }
}

// A heatmap cell's background (spec 0021 §4 and §7), for a table column and a pivot: primary over the surface, a quarter
// at the most, so the text on it keeps 4.5:1 in the light and the dark scheme.
export const tableHeat = ratio => `color-mix(in oklab, var(--color-primary) ${Math.round(Math.max(0, Math.min(1, ratio)) * 25)}%, var(--color-base-100))`;
// A sorted header's direction, by shape; its cell carries aria-sort.
export const tableSortMark = direction => Object.assign(el("span", "text-xs", direction === "asc" ? "▲" : direction === "desc" ? "▼" : ""), { ariaHidden: "true" });

// A `source:` table pages the source's rows under the filters (snapshot rows keep "__row" as their hidden tie-breaker; a live
// view has none); a `sql:` table pages the tile's result in its own column order. Every sort or page change is one query.
export function mountTable(tile, handle) {
  const isSource = tile.sql == null;
  const snapshot = isSource && !Object.hasOwn(config.live ?? {}, tile.source);
  const where = isSource ? ` FROM ${ident(tile.source)} WHERE {{filters:${tile.source}}}` : "";
  const base = isSource ? `SELECT ${[...(snapshot ? ["__row"] : []), ...tile.columns].map(ident).join(", ")}${where}` : tile.sql;
  // The statement under the page's filters now; the Query panel hands over its own, bound as its run had it (`tile.bound`).
  const source = () => tile.bound ?? filtered(base, excluded(tile));
  // The download is every row the table pages through, under its local filters and in its sort (spec 0021 §5).
  // `names`: every column of the statement, in its order: what a selected row's key is made of.
  const tableStatement = extra => buildTableQuery({ ...source(), sorting: want.sorting, snapshot, ...localQuery(), columns: columnIds ?? undefined, names: isSource ? [...(snapshot ? ["__row"] : []), ...tile.columns] : columnIds ?? undefined, ...extra });
  const offerSelected = downloadButton(handle, { ...tile, statement: () => tableStatement(), selectedStatement: () => tableStatement({ keys: [...picked] }) });
  // Row selection (spec 0021 §5). With `click` the checked rows are the dimension's filter set, as every tile sees it;
  // without, they are this table's own: keys of rows, kept while the rows under the filters stay the same.
  const selecting = tile.selection === "single" || tile.selection === "multi";
  const ownKeys = selecting && tile.click == null; // each page then carries its rows' keys as its last column
  let picked = new Set();
  let checkedCount = 0; // a `click:` table's checked rows on every page, as its count query found them
  const dateColumn = isSource && filters.date && (filters.date.cols?.[tile.source] ?? filters.date.col);
  const defaultSize = tile.page_size ?? (boot.design === "explorer" ? 50 : 25);
  const initialSummaries = tile.summaries ?? (boot.design === "explorer" ? "charts" : false);
  const summaryKind = initialSummaries === "stats" ? "stats" : "charts";
  let summariesVisible = initialSummaries !== false;
  let summaryObserver = null;
  let summaryEpoch = 0;
  const summaryValueMemory = new Map();
  // The author's column settings (spec 0021 §4): a label, a format, an alignment, a data bar or heatmap, links.
  const fieldOf = id => (Object.hasOwn(tile.fields ?? {}, id) ? tile.fields[id] : {});
  // A column's name on its controls: the author's label, else the field's name, else its place. Never blank (WCAG 4.1.2).
  const labelOf = id => [fieldOf(id).label, id].find(text => text?.trim()) ?? say("tableColumnN", { n: columnIds.indexOf(id) + 1 });
  const formats = new Map();
  const formatOf = id => (fieldOf(id).format == null ? null : formats.get(id) ?? formats.set(id, formatter(fieldOf(id).format)).get(id));
  const footer = Object.entries(tile.footer ?? {});
  const spanColumns = Object.keys(tile.fields ?? {}).filter(id => tile.fields[id].bar || tile.fields[id].heatmap);
  let totals = null; // the footer's values and the bar columns' extents, over every row under the filters

  // The scroll viewport is a tab stop; its ring is drawn by the frame over the sticky header (tools/app.css).
  const root = handle.host.appendChild(el("div", "flex h-full min-h-0 min-w-0 flex-col gap-2"));
  // Table filters (spec 0021 §2): a search and typed column filters over this table only, until a pill is promoted.
  let local = { search: "", pills: [] };
  const localQuery = () => ({ search: { text: local.search, columns: visibleIds() }, filters: local.pills });
  // Every table has a top bar because Summaries remains available even with search and filters disabled.
  const top = root.appendChild(el("div", "@container flex min-w-0 shrink-0 flex-col gap-2 text-sm"));
  const bar = top.appendChild(el("div", "flex min-w-0 flex-wrap items-center gap-2 print:hidden"));
  const frame = root.appendChild(el("div", "fb-table relative min-h-0 min-w-0 flex-1 rounded-box border border-base-300 bg-base-100"));
  const view = frame.appendChild(el("div", "fb-table-view @container size-full overflow-auto rounded-box"));
  view.tabIndex = 0;
  const table = view.appendChild(el("table", "table table-pin-rows"));
  const thead = table.appendChild(el("thead", ""));
  const tbody = table.appendChild(el("tbody", ""));
  const tfoot = table.appendChild(el("tfoot", ""));
  // The focus rule (#442): after any redraw, refit or popover the focus is on a control the reader can see, unless the
  // reader scrolled it away. "Can see" is `miss` finding nothing: the control lies in the table's viewport, clear of the
  // strips the sticky header, the footer and the pinned columns cover. `reveal` scrolls the least that gets it there and
  // into the window. `settle` runs after everything that moves the table's parts, and reveals the focused control while
  // the reader has it in sight (`kept`): a scroll of theirs that takes it away holds until they focus or use a control.
  // A scroll is the reader's when it alone moved the control: `note` keeps the control's box and the scroll positions the
  // rule last saw, and `look` compares. A box that moved otherwise was moved by the layout (a pill, a summary, larger
  // text), with or without a scroll that the page or the browser made of it: that gives nothing up, whenever its scroll
  // event arrives. Known limit: a scroll of the reader's in the same frame as such a change is not told apart from it.
  // A pointer is the exception (`pointing`): what the reader presses they see, and a scroll under the pointer would take
  // the click away from it. That focus scrolls nothing; once the click is through, the control counts as used.
  let pinCells = new Map(); // pinned column -> its header, body and footer cells
  let pins = { left: 0, right: 0 }; // the widths the pinned columns cover now, by `place`
  let kept = true;
  let drawing = false; // a redraw places the focus itself and settles once, at its end
  let pointing = false; // from a pointer's press to the focus it gives, or its release
  const held = () => (view.contains(document.activeElement) && document.activeElement !== view ? document.activeElement : null);
  // How far the viewport has to scroll for a control to be in sight: [0, 0] when it is.
  const miss = node => {
    const [box, frame] = [node.getBoundingClientRect(), view.getBoundingClientRect()];
    const [x, y] = [frame.left + view.clientLeft, frame.top + view.clientTop];
    // A span outside [min, max] comes inside; one longer than that shows its start.
    const off = (lo, hi, min, max) => (lo < min - 1 ? lo - min : hi > max + 1 ? Math.max(0, Math.min(hi - max, lo - min)) : 0);
    const stuck = table.classList.contains("table-pin-rows") && tbody.contains(node); // the rows pass under the header and the footer
    const over = pinCells.has(node.closest("[data-column]")?.dataset.column); // a pinned cell lies over the others
    // The row controls' column stands before the left pins: they cover it as soon as the table is scrolled sideways.
    const dx = pins.left && node.closest(".fb-row-tools") ? -view.scrollLeft : off(box.left, box.right, x + (over ? 0 : pins.left), x + view.clientWidth - (over ? 0 : pins.right));
    return [dx, off(box.top, box.bottom, y + (stuck ? thead.offsetHeight : 0), y + view.clientHeight - (stuck ? tfoot.offsetHeight : 0))];
  };
  // The part of a control that the viewport shows lies in the window: a cell wider than the viewport is cut by it anyway.
  const inWindow = node => {
    const [box, frame] = [node.getBoundingClientRect(), view.getBoundingClientRect()];
    return Math.max(box.left, frame.left) >= -1 && Math.max(box.top, frame.top) >= -1 && Math.min(box.right, frame.right) <= innerWidth + 1 && Math.min(box.bottom, frame.bottom) <= innerHeight + 1;
  };
  const seen = node => miss(node).every(d => !d) && inWindow(node);
  const reveal = node => {
    const [dx, dy] = miss(node);
    if (dx) view.scrollLeft += dx;
    if (dy) view.scrollTop += dy;
    if (inWindow(node)) return;
    // The page and whatever else scrolls around the table bring it into the window; the viewport stays as it was set.
    const [scrollLeft, scrollTop] = [view.scrollLeft, view.scrollTop];
    node.scrollIntoView({ block: "nearest", inline: "nearest" });
    Object.assign(view, { scrollLeft, scrollTop });
  };
  let noted = {}; // the focused control, its box and the scroll positions of the viewport and the window
  const note = () => {
    const node = held();
    noted = { node, box: node?.getBoundingClientRect(), at: [view.scrollLeft, view.scrollTop, scrollX, scrollY] };
  };
  const look = () => {
    const node = held();
    if (node && node === noted.node) {
      const [vx, vy, wx, wy] = [view.scrollLeft, view.scrollTop, scrollX, scrollY].map((to, i) => to - noted.at[i]);
      const box = node.getBoundingClientRect();
      // Moved by the scrolls alone; a pinned header, footer or column stays where it is under the viewport's scroll.
      const scrolled = (moved, page, viewport) => Math.abs(moved + page) < 2 || Math.abs(moved + page + viewport) < 2;
      if ((vx || vy || wx || wy) && scrolled(box.left - noted.box.left, wx, vx) && scrolled(box.top - noted.box.top, wy, vy)) kept = seen(node);
    }
    note();
  };
  // The reader's columns (#454): a change that widens the columns before the first one that starts in the viewport, or
  // the one that fills it, leaves that column where it is, measured from the left pins. Taken before the change, after a
  // `look`; the function it returns runs after it and after `place`, before `settle`. Its scroll is the layout's, not the
  // reader's: `look` does not count it. A table at its start stays there and one at its end stays at its end, so its last
  // column does. Pinned columns that scroll with the others (see `place`) are columns like them.
  const hold = () => {
    const at = view.scrollLeft;
    const end = at >= view.scrollWidth - view.clientWidth - 1;
    const fixed = id => pinCells.has(id) && !table.classList.contains("fb-pins-off");
    const lo = view.getBoundingClientRect().left + view.clientLeft + pins.left;
    const lefts = [...heads].filter(([id]) => !fixed(id)).map(([id, th]) => [th, th.getBoundingClientRect().left, id]);
    const [th, left, id] = lefts.find(([, at]) => at >= lo - 1 && at < lo - pins.left + view.clientWidth - pins.right) ?? lefts.findLast(([, at]) => at < lo) ?? [];
    const pinned = pins.left;
    return () => {
      if (at < 1) return;
      const dx = end ? view.scrollWidth : th && !fixed(id) ? th.getBoundingClientRect().left - left - (pinned && pins.left ? pins.left - pinned : 0) : 0;
      if (Math.abs(dx) < 1) return;
      const from = view.scrollLeft;
      view.scrollLeft += dx;
      noted.at[0] += view.scrollLeft - from;
    };
  };
  const settle = () => {
    if (drawing) return;
    look(); // a scroll whose event is still on its way
    const node = held();
    if (node && (kept ||= seen(node))) reveal(node);
    note();
  };
  view.addEventListener("focusin", event => {
    const pressed = pointing;
    pointing = false;
    if (drawing || event.target === view) return;
    if (pressed) kept = seen(event.target);
    else {
      reveal(event.target);
      kept = true;
    }
    note();
  });
  view.addEventListener("pointerdown", () => void (pointing = true), true);
  // A touch gives its focus after its pointerup; every other pointer has given it by then. A press may end outside the table.
  const released = event => void (pointing &&= event.type === "pointerup" && event.pointerType === "touch");
  addEventListener("pointerup", released, true);
  addEventListener("pointercancel", released, true);
  // Using a control brings it back; the click of a summary bar or a checkbox never bubbles this far, so on the way down.
  const used = event => {
    pointing = false;
    if (event.type === "click" || event.key === "Enter" || event.key === " ") kept = true;
  };
  view.addEventListener("keydown", used, true);
  view.addEventListener("click", used, true);
  view.addEventListener("scroll", look, { passive: true });
  addEventListener("scroll", look, { passive: true });
  addEventListener("resize", settle);
  const empty = view.appendChild(el("p", "p-3 text-sm text-base-content/80", say("noRows")));
  empty.hidden = true;
  // A pinned header and footer taller than half the viewport (a wrapped pager at large text) would cover every row: it scrolls then.
  const pin = () => void table.classList.toggle("table-pin-rows", view.clientHeight >= 2 * (thead.offsetHeight + tfoot.offsetHeight));

  // Hidden until the first page paints: before data is open there is nothing to page. The printed page has no pager.
  const pager = root.appendChild(el("div", "flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 text-sm print:hidden"));
  pager.hidden = true;
  // On screen the tile grows past its design height when the pager wraps (narrow tile, large text), keeping 8rem of rows.
  handle.host.classList.add("not-print:min-h-(--fb-table-min)");
  const resized = new ResizeObserver(() => {
    handle.host.style.setProperty("--fb-table-min", `calc(${pager.offsetHeight + (top ? top.offsetHeight + 8 : 0)}px + 8.5rem)`);
    pin();
    settle();
    placeMenu(); // the column's button moved with the table (#443)
    if (columnsPanel.matches(":popover-open")) placeAt(columnsPanel, columnsButton, at => at.left);
  });
  resized.observe(view);
  const range = pager.appendChild(el("span", "tabular-nums"));
  range.setAttribute("aria-live", "polite");
  const sizeLabel = pager.appendChild(el("label", "flex min-w-0 flex-wrap items-center gap-1"));
  sizeLabel.append(el("span", "", say("tablePageSize")));
  const sizeSelect = sizeLabel.appendChild(el("select", "select select-ghost select-xs w-auto"));
  for (const n of [...new Set([...PAGE_SIZES, defaultSize])].sort((a, b) => a - b)) sizeSelect.append(new Option(String(n), String(n)));
  const nav = pager.appendChild(el("div", "flex min-w-0 flex-wrap items-center gap-1"));
  const previous = nav.appendChild(pagerButton(say("tablePrevious"), "previous"));
  const pageText = nav.appendChild(el("span", "tabular-nums"));
  const next = nav.appendChild(pagerButton(say("tableNext"), "next"));
  const jumpLabel = pager.appendChild(el("label", "flex min-w-0 flex-wrap items-center gap-1 print:hidden"));
  jumpLabel.append(el("span", "", say("tableJump")));
  const jump = jumpLabel.appendChild(el("input", "input input-xs w-16 tabular-nums"));
  jump.type = "number";
  jump.min = "1";
  // What a copy or a resize did, said to everyone: the pager row's status line. A live region without the status role,
  // which is the page's own announcement of its filters.
  const status = pager.appendChild(el("span", "min-w-0 basis-full text-base-content/80 wrap-anywhere"));
  status.setAttribute("aria-live", "polite");
  resized.observe(pager);
  if (top) resized.observe(top);

  // `want`: the newest intent; `shown`: what the DOM shows. Only the newest request's result is ever painted (latest wins).
  let want = { sorting: [], pagination: { pageIndex: 0, pageSize: defaultSize } };
  let shown = null; // { rows, count }
  let count = 0;
  let baseCount = 0; // the rows without the local filters
  let countPending = true; // a filter change asks for a new count with its first page
  let seq = 0;
  let live = { engine: null, current: () => false };
  let generation = 0; // bumped when a pass that includes this table starts or its tab closes; a pass of other tiles leaves it
  let core = null;
  let statementStamp = null; // the statement and bound values of the last pass
  let columnIds = isSource ? [...tile.columns] : null;
  // The column view (spec 0021 §4), never in the URL: pinned sides, hidden and wrapped columns, set widths.
  let pinning = { left: [], right: [] };
  let visibility = {};
  const wrapped = new Set();
  const sizing = {};
  let measured = {}; // each header's laid-out width: @tanstack/table-core computes the pinned offsets from these
  let heads = new Map(); // column -> its header cell, as last painted
  let inners = new Map(); // column -> the content boxes of its body cells
  let columnsReady = false;
  // The author's initial view, once the columns are known (a `sql:` table learns them from its first page).
  const initColumns = () => {
    if (columnsReady || !columnIds) return;
    columnsReady = true;
    for (const id of columnIds) {
      const field = fieldOf(id);
      if (field.hidden) visibility[id] = false;
      if (field.freeze) pinning[field.freeze].push(id);
      if (field.wrap) wrapped.add(id);
    }
  };
  initColumns();
  const visibleIds = () => (columnIds ?? []).filter(id => visibility[id] !== false);

  const pages = () => Math.max(1, Math.ceil(count / want.pagination.pageSize));
  const syncCore = () => core.setOptions(prev => ({
    ...prev,
    data: shown?.rows ?? [],
    columns: columnIds.map(id => ({ id, header: id, accessorFn: row => row[id] })),
    pageCount: pages(),
    state: { ...core.initialState, sorting: want.sorting, pagination: want.pagination, columnPinning: pinning, columnVisibility: visibility, columnSizing: measured },
  }));
  const intend = patch => {
    settleClick(true); // a click that waits came before this sort or page change
    want = { ...want, ...patch };
    syncCore();
    const { current } = live;
    // Outside a pass the tile reports its own failure.
    return request(live.engine, current).catch(error => {
      if (current() && current === live.current) tileFailed(tile, handle, error);
    });
  };

  function ensureCore() {
    if (core) return;
    core = tableCore.createTable({
      data: [],
      columns: [],
      state: {},
      onStateChange: () => {},
      renderFallbackValue: null,
      getCoreRowModel: tableCore.getCoreRowModel(),
      manualSorting: true,
      manualPagination: true,
      enableMultiSort: true,
      sortDescFirst: false,
      isMultiSortEvent: event => Boolean(event?.shiftKey),
      onSortingChange: updater => intend({ sorting: tableCore.functionalUpdate(updater, want.sorting), pagination: { ...want.pagination, pageIndex: 0 } }),
      onPaginationChange: updater => intend({ pagination: tableCore.functionalUpdate(updater, want.pagination) }),
    });
  }

  // A change of the local filters: the first page and a new count, for this table alone.
  const localChanged = ({ preserveSummaries = false } = {}) => {
    if (!preserveSummaries) summaryValueMemory.clear();
    picked = new Set(); // other rows now: a selection would name rows that are no longer shown
    if (!core || !columnIds) return; // before a `sql:` table's first page, which then asks again under the search
    countPending = true;
    return intend({ pagination: { ...want.pagination, pageIndex: 0 } });
  };

  const iconButton = (label, paths) => {
    const button = el("button", "btn btn-ghost btn-xs btn-square shrink-0 print:hidden");
    button.type = "button";
    button.setAttribute("aria-label", label);
    button.title = label;
    button.append(toolIcon(...paths));
    return button;
  };

  // Copy (spec 0021 §5): the selected rows, else the cell that last held the focus.
  const copyButton = el("button", "btn btn-sm h-auto min-h-8 max-w-full gap-1 px-2 whitespace-normal print:hidden");
  copyButton.type = "button";
  copyButton.title = say("tableCopyTsv");
  copyButton.append(toolIcon(...COPY_ICON), el("span", "sr-only", say("tableCopyTsv")));
  const selectedBadge = copyButton.appendChild(el("span", "badge badge-sm badge-neutral"));
  selectedBadge.hidden = true;
  let lastCell = null;

  let searchTimer;
  let clearSearch = () => {};
  if (tile.search !== false) {
    const box = bar.appendChild(el("div", `input input-sm w-44 max-w-full min-w-0 ${EDGE}`));
    box.append(toolIcon("M11 4a7 7 0 1 0 0 14a7 7 0 0 0 0-14z", "M20 20l-4-4"));
    const input = box.appendChild(el("input", "fb-table-search min-w-0 grow"));
    input.type = "search";
    input.placeholder = say("search");
    input.setAttribute("aria-label", say("searchIn", { name: tile.title }));
    const clear = box.appendChild(iconButton(say("tableClearSearch"), CROSS));
    clear.hidden = true;
    const setSearch = text => {
      clearTimeout(searchTimer);
      input.value = text;
      clear.hidden = !text;
      if (text === local.search) return;
      local.search = text;
      localChanged();
    };
    input.oninput = () => {
      clear.hidden = !input.value;
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => setSearch(input.value), 250);
    };
    input.onkeydown = event => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      setSearch("");
      input.blur();
    };
    clear.onclick = () => {
      setSearch("");
      input.focus();
    };
    clearSearch = () => {
      clearTimeout(searchTimer);
      input.value = "";
      clear.hidden = true;
    };
  }

  const opText = op => (TABLE_OP_LABELS[op] ? say(TABLE_OP_LABELS[op]) : op);
  // Exact digits as a dashboard range holds them (spec 0008 §1): a number, or the digits of an integer beyond a double.
  // Undefined for a DECIMAL that is neither: a range would round it. The number must be the typed digits as the link
  // writes it, not only the double nearest to them: the range is read back from that text (#449).
  const asRangeEnd = v => {
    if (typeof v !== "string") return v;
    const n = numeral(v);
    const scale = v.split(".")[1]?.length ?? 0;
    return typeof n === "string" || (Math.abs(n) < 2 ** 53 && onGrid(n, scale, true).text === onGrid(v, scale, true).text) ? n : undefined;
  };
  const pillText = ({ column, op, value }) => [labelOf(column), opText(op), ...(value === undefined ? [] : [op === "between" ? value.map(v => v ?? "…").join(" – ") : [].concat(value).join(", ")])].join(" ");
  // What a pill would set on the dashboard, or null: an equality or a set of a declared dimension's options, endpoints of a
  // declared range, two days of the date range (spec 0021 §2). A `sql:` table matches by column name.
  const promotion = pill => {
    const named = specs => Object.keys(specs ?? {}).find(name => colOf(specs[name], tile.source) === pill.column);
    if (["equals", "=", "in"].includes(pill.op)) {
      const dim = named(filters.dims);
      // Typed DECIMAL digits are the option they print as a number (`5.0` is 5).
      const values = [].concat(pill.value).map(v => optionOf(dim, pill.type === "numeric" ? asRangeEnd(v) ?? v : v));
      return dim !== undefined && values.length && !values.includes(undefined) ? () => setDim(dim, values) : null;
    }
    const ends = pill.op === "between" ? pill.value : pill.op === ">=" ? [pill.value, null] : pill.op === "<=" ? [null, pill.value] : null;
    if (!ends) return null;
    if (pill.type === "numeric") {
      const range = named(filters.ranges);
      const [min, max] = ends.map(asRangeEnd);
      return range !== undefined && min !== undefined && max !== undefined && isRange(min, max) ? () => put(state.ranges, range, { min, max }) : null;
    }
    const [min, max] = ends;
    // The dashboard's date range means whole days: a timestamp pill fits it only when both endpoints are plain days.
    if (pill.type === "timestamp" && ![min, max].every(v => /^\d{4}-\d{2}-\d{2}$/.test(v))) return null;
    return filters.date && colOf(filters.date, tile.source) === pill.column && min && max && min <= max ? () => Object.assign(state, { from: min, to: max }) : null;
  };

  const addButton = tile.filters === false ? null : bar.appendChild(el("button", "btn btn-sm", say("tableAddFilter")));
  const summaryToggle = bar.appendChild(el("button", "btn btn-sm h-auto min-h-8 max-w-full whitespace-normal print:hidden", say("tableSummaries")));
  summaryToggle.type = "button";
  summaryToggle.setAttribute("aria-pressed", String(summariesVisible));
  summaryToggle.onclick = () => {
    summariesVisible = !summariesVisible;
    summaryEpoch++;
    summaryObserver?.disconnect();
    summaryToggle.setAttribute("aria-pressed", String(summariesVisible));
    if (shown) repaint();
  };
  const announce = text => void (status.textContent = text);
  const copyText = async (text, done) => {
    try {
      await navigator.clipboard.writeText(text);
      announce(done);
    } catch {
      announce(say("copyFailed"));
    }
  };
  // A top-layer panel at its button, once it is open (a hidden one has no size), inside the window: under the button
  // where it fits, else above it, else from the window's top, and never above the window's top or below its end (its button
  // can lie there after a resize, #443); its classes keep it no taller and no wider than the window.
  const placeAt = (panel, button, left) => {
    const at = button.getBoundingClientRect();
    const [width, height] = [panel.offsetWidth, panel.offsetHeight];
    const below = at.bottom + 4;
    Object.assign(panel.style, { inset: "auto", left: `${Math.max(8, Math.min(left(at, width), innerWidth - width - 8))}px`, top: `${Math.max(8, Math.min(below + height <= innerHeight - 8 ? below : at.top - 4 - height, innerHeight - height - 8))}px` });
    if (panel.contains(document.activeElement)) document.activeElement.scrollIntoView({ block: "nearest" }); // in a list taller than the window
  };
  // Column visibility (spec 0021 §4): a checkbox per column in a top-layer list, the count of hidden ones on its button.
  const columnsButton = bar.appendChild(el("button", "btn btn-sm h-auto min-h-8 max-w-full gap-1 px-2 whitespace-normal print:hidden"));
  columnsButton.type = "button";
  columnsButton.title = say("tableColumns");
  columnsButton.append(toolIcon("M4 5h16v14H4z", "M9.5 5v14", "M14.5 5v14"), el("span", "sr-only", say("tableColumns")));
  const hiddenBadge = columnsButton.appendChild(el("span", "badge badge-sm badge-neutral"));
  hiddenBadge.hidden = true;
  bar.append(copyButton);
  const columnsPanel = bar.appendChild(el("div", "m-0 max-h-[min(24rem,calc(100vh-1rem))] w-max max-w-[min(20rem,calc(100vw-1rem))] flex-col gap-2 overflow-auto rounded-box border border-base-300 bg-base-100 p-2 text-sm text-base-content shadow-md open:flex"));
  columnsPanel.popover = "auto";
  columnsPanel.setAttribute("role", "group");
  columnsPanel.setAttribute("aria-label", say("tableColumns"));
  columnsButton.popoverTargetElement = columnsPanel;
  columnsButton.setAttribute("aria-expanded", "false");
  const columnsList = columnsPanel.appendChild(el("div", "flex flex-col gap-1"));
  const showAll = columnsPanel.appendChild(el("button", "btn btn-sm shrink-0", say("tableShowAll")));
  showAll.type = "button";
  const setVisible = patch => {
    visibility = { ...visibility, ...patch };
    if (!shown) return;
    // The search reads the visible columns: under a term the rows are asked again.
    if (local.search) localChanged();
    else repaint();
  };
  const drawColumns = () => columnsList.replaceChildren(...(columnIds ?? []).map(id => {
    const row = el("label", "flex min-h-6 min-w-0 cursor-pointer items-center gap-2");
    const box = row.appendChild(el("input", `checkbox checkbox-sm ${EDGE}`));
    box.type = "checkbox";
    box.checked = visibility[id] !== false;
    box.onchange = () => setVisible({ [id]: box.checked });
    row.append(el("span", "min-w-0 wrap-anywhere", labelOf(id)));
    return row;
  }));
  const showAllColumns = () => {
    setVisible(Object.fromEntries(columnIds.map(id => [id, true])));
    drawColumns();
  };
  showAll.onclick = showAllColumns;
  columnsPanel.addEventListener("toggle", event => {
    columnsButton.setAttribute("aria-expanded", String(event.newState === "open"));
    if (event.newState !== "open") return;
    // Reopened after its tile was moved (#443), a reader may be on one of its checkboxes: the same one of the new list.
    const boxes = () => [...columnsList.querySelectorAll("input")];
    const at = boxes().indexOf(document.activeElement);
    drawColumns();
    boxes()[at]?.focus();
    placeAt(columnsPanel, columnsButton, at => at.left);
  });
  columnsPanel.onkeydown = event => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    columnsPanel.hidePopover();
    columnsButton.focus();
  };
  // Hiding the last column leaves this, never a blank table.
  const allHidden = view.appendChild(el("div", "flex flex-wrap items-center gap-2 p-3 text-sm"));
  allHidden.hidden = true;
  allHidden.append(el("p", "", say("tableAllHidden")));
  const restore = allHidden.appendChild(el("button", "btn btn-sm", say("tableShowAllColumns")));
  restore.type = "button";
  restore.onclick = () => {
    showAllColumns();
    columnsButton.focus();
  };

  // A column's set width: its header carries it and its cells fill what the layout grants (a box that asks for nothing
  // itself), so the column can also be narrower than its longest value. Without one the column has its natural width.
  const applySize = id => {
    const th = heads.get(id);
    if (!th) return;
    const width = sizing[id] ? Math.max(sizing[id], columnMin()) : null;
    th.style.minWidth = `${width ?? columnMin()}px`;
    th.style.width = width ? `${width}px` : "";
    for (const inner of inners.get(id) ?? []) Object.assign(inner.style, width ? { width: "0", minWidth: "100%", maxWidth: "none" } : { width: "", minWidth: "", maxWidth: "" });
    // Columns without a width take up the table's spare room; when every column has one, the table is as wide as they are.
    table.classList.toggle("w-auto", heads.size > 0 && [...heads.keys()].every(column => sizing[column]));
  };
  // `width` in px, or null for the natural width. Never narrower than a readable header, never wider than the table's viewport.
  const resizeTo = (id, width) => {
    const th = heads.get(id);
    if (!th) return;
    if (width == null) delete sizing[id];
    else sizing[id] = Math.round(Math.max(columnMin(), Math.min(width, Math.max(columnMin(), view.clientWidth - 32))));
    const summary = th.querySelector("[data-summary-column]");
    if (summary) summary.style.minWidth = "";
    applySize(id);
    if (width != null) sizing[id] = Math.round(th.getBoundingClientRect().width); // what the layout granted: a header is never cut
  };
  // Pinned cells stick at the offsets @tanstack/table-core computes from the headers' laid-out widths. When the pinned
  // columns would leave under a third of the viewport to the others, they scroll with them instead of covering them.
  const place = () => {
    if (!core) return;
    pins = { left: 0, right: 0 };
    if (!pinCells.size) return;
    measured = Object.fromEntries([...heads].map(([id, th]) => [id, th.getBoundingClientRect().width]));
    syncCore();
    const taken = { left: 0, right: 0 };
    for (const id of pinCells.keys()) taken[core.getColumn(id).getIsPinned()] += measured[id];
    const off = table.classList.toggle("fb-pins-off", taken.left + taken.right > view.clientWidth * 0.67);
    // Scrolling with the others, a cell has no offset: it would be moved by it, over its neighbour.
    for (const [id, cells] of pinCells) {
      const column = core.getColumn(id);
      const side = column.getIsPinned();
      const offset = off ? "" : `${side === "left" ? column.getStart("left") : column.getAfter("right")}px`;
      for (const cell of cells) Object.assign(cell.style, { left: "", right: "", [side]: offset });
    }
    if (!off) pins = taken;
  };
  const placer = new ResizeObserver(() => {
    place();
    settle();
  });
  const pinColumn = (id, side) => {
    pinning = { left: pinning.left.filter(c => c !== id), right: pinning.right.filter(c => c !== id) };
    if (side) pinning[side] = [...pinning[side], id];
    repaint();
  };
  const wrapColumn = id => {
    const on = !wrapped.has(id);
    wrapped[on ? "add" : "delete"](id);
    for (const inner of inners.get(id) ?? []) {
      inner.classList.toggle("truncate", !on);
      inner.classList.toggle("whitespace-normal", on);
      inner.classList.toggle("wrap-anywhere", on);
    }
  };
  // The column menu (spec 0021 §4): one top-layer menu for the table, filled for the column whose button opens it.
  const columnMenu = root.appendChild(el("div", "m-0 max-h-[calc(100vh-1rem)] w-max max-w-[min(18rem,calc(100vw-1rem))] flex-col overflow-auto rounded-box border border-base-300 bg-base-100 p-1 text-sm text-base-content shadow-md open:flex"));
  columnMenu.setAttribute("role", "menu");
  columnMenu.popover = "manual";
  let menuColumn = null;
  const menuButtonOf = id => [...thead.querySelectorAll("[data-column-menu]")].find(button => button.dataset.columnMenu === id);
  const closeMenu = focus => {
    if (menuColumn == null) return;
    const button = menuButtonOf(menuColumn);
    menuColumn = null;
    columnMenu.hidePopover();
    button?.setAttribute("aria-expanded", "false");
    if (focus) button?.focus();
  };
  // The open menu at its column's button: when it opens, and when the table's viewport changes size under it.
  const placeMenu = () => {
    const button = menuColumn != null && columnMenu.matches(":popover-open") && menuButtonOf(menuColumn);
    if (button) placeAt(columnMenu, button, (at, width) => at.right - width);
  };
  const openMenu = id => {
    closeMenu(false);
    const column = core.getColumn(id);
    const name = labelOf(id);
    const side = column.getIsPinned();
    // An action closes the menu first, the focus back on the column's button: the redraw that follows keeps it there.
    const item = (label, run, { checked, keep = false } = {}) => {
      const node = el("button", "btn btn-sm btn-ghost h-auto min-h-8 justify-start gap-2 py-1 text-left font-normal whitespace-normal wrap-anywhere", label);
      node.type = "button";
      node.tabIndex = -1;
      node.setAttribute("role", checked === undefined ? "menuitem" : "menuitemcheckbox");
      if (checked !== undefined) node.setAttribute("aria-checked", String(checked));
      if (checked) node.append(toolIcon("M5 12l5 5L20 7"));
      node.onclick = () => {
        if (!keep) closeMenu(true);
        run();
      };
      return node;
    };
    const rule = () => {
      const node = el("div", "my-1 border-t border-base-300");
      node.setAttribute("role", "separator");
      return node;
    };
    const step = direction => {
      resizeTo(id, heads.get(id).getBoundingClientRect().width + direction * Math.round(columnMin() / 3));
      announce(say("tableColumnWidth", { column: name, px: sizing[id] }));
    };
    columnMenu.setAttribute("aria-label", say("tableColumnMenu", { column: name }));
    columnMenu.replaceChildren(
      item(say("tableSortAsc"), () => column.toggleSorting(false, false)),
      item(say("tableSortDesc"), () => column.toggleSorting(true, false)),
      ...(column.getIsSorted() ? [item(say("tableSortClear"), () => column.clearSorting())] : []),
      ...(addButton ? [item(say("tableFilterColumn"), () => openForm(id))] : []),
      rule(),
      ...(side === "left" ? [] : [item(say("tablePinLeft"), () => pinColumn(id, "left"))]),
      ...(side === "right" ? [] : [item(say("tablePinRight"), () => pinColumn(id, "right"))]),
      ...(side ? [item(say("tableUnpin"), () => pinColumn(id, false))] : []),
      item(say("tableWrap"), () => wrapColumn(id), { checked: wrapped.has(id) }),
      rule(),
      // Resizing keeps the menu open: several steps are one visit.
      item(say("tableWider"), () => step(1), { keep: true }),
      item(say("tableNarrower"), () => step(-1), { keep: true }),
      item(say("tableAutoFit"), () => {
        resizeTo(id, null);
        announce(say("tableColumnAuto", { column: name }));
      }, { keep: true }),
      rule(),
      item(say("tableCopyColumn"), () => copyText(tableTsv(shown.rows.map((_, index) => [exactText(shown.rows, index, id)])), say("tableCopiedValues", { n: shown.rows.length }))),
      item(say("tableHideColumn"), () => setVisible({ [id]: false })),
    );
    menuColumn = id;
    const button = menuButtonOf(id);
    button.setAttribute("aria-expanded", "true");
    columnMenu.showPopover();
    placeMenu();
    columnMenu.querySelector("button").focus();
  };
  // Arrow keys move, Home and End jump, Escape or Tab closes with the focus back on the column's button.
  columnMenu.onkeydown = event => {
    if (event.key === "Escape" || event.key === "Tab") {
      if (event.key === "Escape") event.preventDefault();
      return closeMenu(true);
    }
    const items = [...columnMenu.querySelectorAll("button")];
    const at = items.indexOf(document.activeElement);
    const to = { ArrowDown: (at + 1) % items.length, ArrowUp: (at - 1 + items.length) % items.length, Home: 0, End: items.length - 1 }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    items[to].focus();
  };
  const closeMenuOutside = event => {
    if (menuColumn != null && !columnMenu.contains(event.target) && !event.target.closest?.("[data-column-menu]")) closeMenu(false);
  };
  document.addEventListener("pointerdown", closeMenuOutside);
  // A value as the engine holds it, as text: what a cell shows and a copy carries. NULL is empty, a list or struct is JSON.
  const exactText = (rows, index, id) => rows.text(index, id) ?? "";

  // The row viewer (spec 0021 §5): a drawer at the window's end, over nothing it changes. A modal dialog: the browser
  // keeps the focus and the pointer inside it until it closes, and Escape closes it. Every column of one row of the
  // page as `label: full value`, hidden columns too; a value is the engine's exact text.
  const viewer = root.appendChild(el("dialog", "fb-row-viewer m-0 flex-col gap-3 overflow-auto border-l border-base-300 bg-base-100 p-4 text-sm text-base-content shadow-xl open:flex"));
  viewer.setAttribute("aria-label", say("tableRowViewer"));
  const viewerHead = viewer.appendChild(el("div", "flex min-w-0 flex-wrap items-center gap-1"));
  const viewerTitle = viewerHead.appendChild(el("h3", "min-w-0 grow font-semibold wrap-anywhere"));
  const rowStep = (label, direction) => {
    const button = viewerHead.appendChild(pagerButton(label, direction));
    // At an end the button stays focusable and says so: a disabled one would drop the focus it holds.
    button.onclick = () => {
      if (button.getAttribute("aria-disabled") === "true") return;
      viewing = { index: viewing.index + (direction === "next" ? 1 : -1) };
      fillViewer();
    };
    return button;
  };
  const viewerPrevious = rowStep(say("tablePreviousRow"), "previous");
  const viewerNext = rowStep(say("tableNextRow"), "next");
  const viewerClose = viewerHead.appendChild(iconButton(say("close"), CROSS));
  viewerClose.classList.replace("btn-xs", "btn-sm");
  const copyJson = viewer.appendChild(el("button", "btn btn-sm shrink-0 self-start", say("tableCopyRowJson")));
  copyJson.type = "button";
  const viewerStatus = viewer.appendChild(el("p", "min-h-5 text-base-content/80"));
  viewerStatus.setAttribute("aria-live", "polite");
  const viewerList = viewer.appendChild(el("dl", "flex min-w-0 flex-col"));
  let viewing = null; // { index, column? }: the page row shown, and the cell it was opened from
  const viewerCopy = async (text, done) => {
    try {
      await navigator.clipboard.writeText(text);
      viewerStatus.textContent = done;
    } catch {
      viewerStatus.textContent = say("copyFailed");
    }
  };
  // What the viewer shows for a value: JSON text and a list or struct indented, anything else as it is; null for NULL.
  const viewerText = (rows, index, id) => {
    const text = rows.text(index, id);
    return text == null ? null : tablePrettyJson(text) ?? text;
  };
  function fillViewer(focusColumn) {
    const rows = shown.rows;
    const { index } = viewing;
    const { pageIndex, pageSize } = want.pagination;
    viewerTitle.textContent = say("tableRowOf", { n: PLAIN.format(pageIndex * pageSize + index + 1), total: PLAIN.format(count) });
    viewerPrevious.setAttribute("aria-disabled", String(index === 0));
    viewerNext.setAttribute("aria-disabled", String(index >= rows.length - 1));
    viewerStatus.textContent = "";
    let focus = null;
    viewerList.replaceChildren(...columnIds.map(id => {
      const item = el("div", "flex min-w-0 flex-col gap-1 border-t border-base-300 py-2");
      const head = item.appendChild(el("dt", "flex min-w-0 items-center gap-2 text-xs text-base-content/80"));
      head.append(el("span", "min-w-0 grow wrap-anywhere", labelOf(id)));
      const text = viewerText(rows, index, id);
      const copy = head.appendChild(iconButton(say("copyLabel", { label: labelOf(id) }), COPY_ICON));
      copy.onclick = () => viewerCopy(text ?? "", say("tableCopiedField", { label: labelOf(id) }));
      if (id === focusColumn) focus = copy;
      const value = item.appendChild(el("dd", "m-0 min-w-0"));
      // A value is text in a text node, whatever it holds.
      if (text == null) value.append(el("span", "text-base-content/80", say("emptyValue")));
      else value.append(el("pre", "m-0 font-mono text-xs whitespace-pre-wrap wrap-anywhere", text));
      return item;
    }));
    return focus;
  }
  copyJson.onclick = () => {
    const rows = shown.rows;
    const row = Object.fromEntries(columnIds.map(id => [id, rows.exact(viewing.index, id)]));
    viewerCopy(JSON.stringify(row, (_, value) => (typeof value === "bigint" ? String(value) : value), 2), say("tableCopiedRowJson"));
  };
  // Closing returns the focus to where the viewer was opened from, or to the row it moved to.
  const closeViewer = focus => {
    if (!viewing) return;
    const { index, column } = viewing;
    viewing = null;
    viewer.close();
    if (!focus) return;
    const tr = tbody.rows[index];
    ((column !== undefined && [...(tr?.cells ?? [])].find(cell => cell.dataset.column === column)) || tr?.querySelector("[data-inspect]") || view).focus();
  };
  const openViewer = (index, column) => {
    settleClick(true);
    viewing = { index, column };
    const field = fillViewer(column);
    viewer.showModal();
    (field ?? viewerClose).focus();
    field?.scrollIntoView({ block: "nearest" });
  };
  viewerClose.onclick = () => closeViewer(true);
  // Escape closes the dialog itself: the focus then goes where Close would send it.
  viewer.addEventListener("close", () => closeViewer(true));
  viewer.onkeydown = event => {
    if (event.key === "Escape") event.stopPropagation(); // the viewer's alone, not the Query pane's or a filter's
  };
  // Cells (spec 0021 §5): a clicked cell holds the focus, the arrow keys move it, and the table body is one stop in the Tab
  // order. Enter or a double click on a cut-off, JSON or nested cell opens the row viewer at that field.
  const inspectable = (rows, td) => {
    const inner = td.firstElementChild;
    if (inner.scrollWidth > inner.clientWidth) return true;
    return tablePrettyJson(rows.text(td.parentElement.sectionRowIndex, td.dataset.column)) != null;
  };
  const inspectCell = event => {
    const td = event.target.closest("td");
    if (!td || (event.type === "keydown" && event.target !== td) || !inspectable(shown.rows, td)) return false;
    event.preventDefault();
    event.stopPropagation(); // not also a click on the row
    openViewer(td.parentElement.sectionRowIndex, td.dataset.column);
    return true;
  };
  tbody.addEventListener("dblclick", inspectCell);
  tbody.addEventListener("focusin", event => {
    if (event.target.tagName !== "TD") return;
    lastCell = event.target;
    for (const stop of tbody.querySelectorAll('td[tabindex="0"]')) stop.tabIndex = -1;
    event.target.tabIndex = 0;
  });
  tbody.addEventListener("keydown", event => {
    const td = event.target;
    if (td.tagName !== "TD") return;
    if (event.key === "Enter") return void inspectCell(event);
    const row = td.parentElement;
    const cellsOf = tr => [...tr.cells].filter(cell => cell.tagName === "TD");
    const at = cellsOf(row).indexOf(td);
    const to = { ArrowLeft: () => cellsOf(row)[at - 1], ArrowRight: () => cellsOf(row)[at + 1], ArrowUp: () => row.previousElementSibling && cellsOf(row.previousElementSibling)[at], ArrowDown: () => row.nextElementSibling && cellsOf(row.nextElementSibling)[at] }[event.key]?.();
    if (!to) return;
    event.preventDefault();
    to.focus();
  });
  // Ctrl/Cmd+C copies the selected rows, else the focused cell's exact value. A text selection and a text field are the browser's.
  root.addEventListener("keydown", event => {
    if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== "c" || String(getSelection()) || !shown) return;
    if (event.target.matches("input:not([type=checkbox]), textarea, select")) return;
    const td = event.target.tagName === "TD" && tbody.contains(event.target) ? event.target : null;
    if (!td && !selection()) return;
    event.preventDefault();
    copySelection(td);
  });

  // A redrawn summary keeps its predecessor's size (see paint) while this table is as wide and its text as large (the
  // toggle is sized by the text) as when that was drawn; after a change the columns take their natural size again,
  // which the next redraw keeps like any other.
  const summaryFit = () => `${view.offsetWidth} ${summaryToggle.offsetWidth} ${summaryToggle.offsetHeight}`;
  let keptFit = "";
  const refit = new ResizeObserver(() => {
    const fit = summaryFit();
    if (fit === keptFit) return;
    keptFit = fit;
    for (const host of thead.querySelectorAll("[data-summary-column]")) host.style.minWidth = host.style.minHeight = "";
    for (const id of heads.keys()) applySize(id);
    place();
    settle();
  });
  refit.observe(view);
  refit.observe(summaryToggle);
  // Summary-created pills stay visible and removable even when the form's + Filter control is disabled by the author.
  const pillList = top.appendChild(el("ul", "fb-table-pills flex min-w-0 flex-wrap items-center gap-1"));
  pillList.setAttribute("aria-label", say("tableFilters"));
  pillList.hidden = true;
  let form = null;
  let reload = null; // asks the open value picker's choices again: a pass changed the rows they are counted over
  // `focus`: where the focus goes when the control that held it is gone: an element, or the index of the removed pill.
  function drawPills(focus) {
    const drop = pill => void (local.pills = local.pills.filter(p => p !== pill));
    const items = local.pills.map((pill, i) => {
      const text = pillText(pill);
      const item = el("li", "flex max-w-full min-w-0 flex-wrap items-center justify-end gap-1 rounded-field border border-base-300 bg-base-200 py-0.5 pr-0.5 pl-2");
      // The buttons wrap under the text before a narrow tile squeezes it to a letter per line.
      item.append(el("span", "min-w-0 grow basis-32 wrap-anywhere", text));
      const apply = promotion(pill);
      if (apply) {
        const promote = item.appendChild(el("button", "btn btn-xs h-auto min-h-6 shrink whitespace-normal print:hidden", say("tableApplyToDashboard")));
        promote.type = "button";
        promote.setAttribute("aria-label", say("tableApplyPill", { text }));
        // The dashboard filter replaces the pill; every tile, the chips and the URL hash follow it.
        promote.onclick = () => {
          settleClick(true);
          drop(pill);
          drawPills(addButton);
          apply();
          changed();
        };
      }
      const remove = item.appendChild(iconButton(say("remove", { text }), CROSS));
      remove.dataset.remove = "";
      remove.onclick = () => {
        drop(pill);
        drawPills(i);
        localChanged();
      };
      return item;
    });
    if (items.length) {
      const clear = el("button", "btn btn-ghost btn-xs", say("tableClearFilters"));
      clear.type = "button";
      clear.onclick = () => {
        local.pills = [];
        drawPills(addButton);
        localChanged();
      };
      items.push(el("li", "print:hidden"));
      items.at(-1).append(clear);
    }
    pillList.replaceChildren(...items);
    pillList.hidden = !items.length;
    if (typeof focus === "number") ([...pillList.querySelectorAll("[data-remove]")].at(Math.min(focus, local.pills.length - 1)) ?? addButton ?? summaryToggle)?.focus();
    else focus?.focus();
  }
  function closeForm(focus = true) {
    if (!form) return;
    form.remove();
    form = null;
    reload = null;
    addButton.setAttribute("aria-expanded", "false");
    if (focus) addButton.focus();
  }
  // The new filter's form: column, then the operators of its type, then the fields the operator needs. Enter or Add commits.
  function openForm(preset) {
    closeForm(false);
    const rows = shown.rows;
    const typeOf = id => (Object.hasOwn(rows.numbers, id) ? "numeric" : rows.dates.includes(id) ? "date" : Object.hasOwn(rows.stamps, id) ? "timestamp" : rows.types[id] === "Bool" ? "boolean" : "text");
    // In a tile narrower than 16rem (320 px at doubled text) the frame and the paddings give their room to the fields: a date shows its year.
    form = el("form", "flex min-w-0 flex-wrap items-end gap-2 rounded-box border-base-300 bg-base-100 @3xs:border @3xs:p-2 print:hidden");
    form.setAttribute("aria-label", say("tableNewFilter"));
    const field = (label, control) => {
      const wrap = el("label", "flex max-w-full min-w-0 flex-col gap-0.5 text-xs");
      wrap.append(el("span", "", label), control);
      return wrap;
    };
    const columnSelect = el("select", `select select-sm w-auto max-w-full ${EDGE}`);
    for (const id of columnIds) columnSelect.append(new Option(labelOf(id), id));
    const opSelect = el("select", `select select-sm w-auto max-w-full ${EDGE}`);
    const values = el("div", "flex max-w-full min-w-0 flex-wrap items-end gap-2");
    const submit = el("button", "btn btn-sm btn-primary", say("tableAdd"));
    const cancel = el("button", "btn btn-sm btn-ghost", say("tableCancel"));
    cancel.type = "button";
    cancel.onclick = () => closeForm();
    form.append(field(say("tableColumn"), columnSelect), field(say("tableOperator"), opSelect), values, submit, cancel);

    let read = () => undefined; // the value the fields hold, in the pill's form
    let check = () => {}; // says at a field what is missing, in the page's language
    const NUMBER = /^-?\d+(?:[.,]\d+)?$/;
    const input = (label, type) => {
      const node = el("input", `input input-sm w-36 max-w-full px-0.5 @3xs:px-3 ${EDGE}`);
      node.type = type === "date" || type === "timestamp" ? "date" : "text";
      if (type === "numeric") node.inputMode = "decimal";
      values.append(field(label, node));
      return node;
    };
    // A number as the range filters hold it: an integer beyond a double as its exact digits (spec 0008 revision 3).
    const parse = (type, text) => {
      if (text === "") return null;
      if (type !== "numeric") return text;
      const written = text.replace(",", ".");
      const n = numeral(written); // from the text, as written: `9007199254740993.0` keeps its digits
      // On a DECIMAL column the digits stay text and compare as exactly that DECIMAL: bound as a double, even one that
      // holds the typed value, the comparison would round the column's values to doubles too (#447).
      return !Number.isNaN(n) && /^Decimal/.test(rows.types[columnSelect.value]) ? written : n;
    };
    const wrong = (type, node, needed) => (node.value === "" ? (needed ? say("tableNeedsValue") : "") : type === "numeric" && (!NUMBER.test(node.value) || Number.isNaN(parse(type, node.value))) ? say("tableNeedsNumber") : "");
    // The multi-value picker: the column's 50 most frequent values with their row counts, from DuckDB; the search asks again.
    const picker = () => {
      const chosen = new Set();
      const find = input(say("tableFindValues"), "text");
      const list = values.appendChild(el("div", `flex max-h-40 w-56 max-w-full flex-col gap-1 overflow-auto rounded-field border ${EDGE} p-2 text-sm`));
      list.setAttribute("role", "group");
      list.setAttribute("aria-label", say("tableValues"));
      let asked = 0;
      let timer;
      const load = async () => {
        const mine = ++asked;
        const q = buildValuesQuery({ ...source(), column: columnSelect.value, search: find.value });
        let found;
        try {
          found = await live.engine.query(q.sql, q.params);
        } catch (error) {
          found = error;
        }
        if (mine !== asked || !list.isConnected) return;
        if (!Array.isArray(found) || !found.length) return list.replaceChildren(el("p", "text-base-content/80", Array.isArray(found) ? say("tableNoValues") : engineLine(found)));
        list.replaceChildren(...found.map(({ value, n }) => {
          const row = el("label", "flex min-w-0 cursor-pointer items-center gap-2");
          const box = row.appendChild(el("input", `checkbox checkbox-sm ${EDGE}`));
          box.type = "checkbox";
          box.checked = chosen.has(value);
          box.onchange = () => (box.checked ? chosen.add(value) : chosen.delete(value));
          row.append(el("span", "min-w-0 wrap-anywhere", value), el("span", "ml-auto tabular-nums text-base-content/80", PLAIN.format(n)));
          return row;
        }));
      };
      find.oninput = () => {
        clearTimeout(timer);
        timer = setTimeout(load, 250);
      };
      // Enter in the search asks at once and adds nothing: the picked values are added with the Add button.
      find.onkeydown = event => {
        if (event.key !== "Enter") return;
        event.preventDefault();
        clearTimeout(timer);
        load();
      };
      check = () => find.setCustomValidity(chosen.size ? "" : say("tableNeedsValue"));
      read = () => [...chosen];
      reload = load;
      load();
    };
    const drawValues = () => {
      const type = typeOf(columnSelect.value);
      const kind = tableOpInput(opSelect.value);
      values.replaceChildren();
      reload = null;
      read = () => undefined;
      check = () => {};
      if (kind === "one") {
        const one = input(say("tableValue"), type);
        check = () => one.setCustomValidity(wrong(type, one, true));
        read = () => parse(type, one.value);
      } else if (kind === "range") {
        const numeric = type === "numeric";
        const low = input(say(numeric ? "tableMinimum" : "tableFrom"), type);
        const high = input(say(numeric ? "tableMaximum" : "tableTo"), type);
        // Either end may stay open, not both.
        check = () => {
          low.setCustomValidity(wrong(type, low, high.value === ""));
          high.setCustomValidity(wrong(type, high, false));
        };
        read = () => [parse(type, low.value), parse(type, high.value)];
      } else if (kind === "set") picker();
      check();
    };
    const drawOps = () => {
      opSelect.replaceChildren(...TABLE_OPS[typeOf(columnSelect.value)].map(op => new Option(opText(op), op)));
      drawValues();
    };
    columnSelect.onchange = drawOps;
    opSelect.onchange = drawValues;
    form.oninput = form.onchange = () => check();
    form.onkeydown = event => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      closeForm();
    };
    // The browser stops a submit with a field that `check` marked, and shows that field's text.
    form.onsubmit = event => {
      event.preventDefault();
      const column = columnSelect.value;
      const value = read();
      // A FLOAT column compares as FLOAT: as a double the 1.2 it shows is no 1.2.
      local.pills = [...local.pills, { column, type: typeOf(column), op: opSelect.value, ...(value === undefined ? {} : { value }), ...(rows.types[column] === "Float32" ? { float: true } : {}) }];
      closeForm();
      drawPills();
      localChanged();
    };
    if (preset !== undefined) columnSelect.value = preset;
    drawOps();
    bar.after(form);
    addButton.setAttribute("aria-expanded", "true");
    columnSelect.focus();
  }
  if (addButton) {
    addButton.type = "button";
    addButton.disabled = true; // until the first page names the columns and their types
    addButton.setAttribute("aria-expanded", "false");
    addButton.onclick = () => (form ? closeForm() : openForm());
  }
  const resetLocal = () => {
    settleClick(false); // a Reset after the click leaves no filter
    statementStamp = null; // the first page again, whatever the pass that follows changes
    picked = new Set();
    clearSearch();
    local = { search: "", pills: [] };
    closeForm(false);
    drawPills();
  };
  tableResets.push(resetLocal);

  const summaryFilter = (column, kind, op, value) => {
    const rows = shown.rows;
    const active = local.pills.filter(pill => pill.column === column && pill.op === op);
    const same = op !== "between" && active.some(pill => op !== "equals" || String(pill.value) === String(value));
    const rest = local.pills.filter(pill => !(pill.column === column && (TABLE_OPS.boolean.includes(op) ? TABLE_OPS.boolean.includes(pill.op) : pill.op === op)));
    // A bin's endpoints are the column's own values: they compare as its type, digit for digit.
    const pill = { column, type: kind, op, ...(value === undefined ? {} : { value }), ...(rows.types[column] === "Float32" ? { float: true } : {}), ...(op === "between" ? { exact: true } : {}) };
    local.pills = same ? rest : [...rest, pill];
    drawPills();
    localChanged({ preserveSummaries: op === "between" || op === "equals" });
  };

  async function loadSummary(host) {
    const { column, kind, statsNode } = host._summary;
    const engine = live.engine;
    const current = live.current;
    if (!engine) return;
    const mine = seq;
    const epoch = summaryEpoch;
    // An integer or DECIMAL column's bins lie on its exact values, where its type leaves room for their difference.
    const type = shown.rows.types[column];
    const fixed = /^(Int\d|Uint)/.test(type) ? "HUGEINT" : /^Decimal/.test(type) && Number(/\d+/.exec(type)?.[0]) < 38;
    const options = { ...source(), ...localQuery(), column, kind, count, fixed };
    const statsQuery = buildSummaryQuery(options);
    const chartQuery = summaryKind === "charts" && ["numeric", "date", "timestamp"].includes(kind) ? buildSummaryHistogramQuery(options) : summaryKind === "charts" && kind === "text" ? buildSummaryValuesQuery(options) : null;
    try {
      const [summaryRows, chartRows] = await Promise.all([engine.query(statsQuery.sql, statsQuery.params, true), chartQuery ? engine.query(chartQuery.sql, chartQuery.params, true) : null]);
      if (mine !== seq || epoch !== summaryEpoch || !current() || !host.isConnected) return;
      look(); // a scroll on its way is the reader's
      const stay = hold();
      // The extremes and a number bin's endpoints as the engine holds them: a double would round a DECIMAL or a BIGINT,
      // and a TIME or an INTERVAL is no number. A TIMESTAMP is formatted from its instant; its bins carry their own text.
      const stats = { ...summaryRows[0] };
      if (kind !== "timestamp") for (const end of ["min", "max"]) if (end in stats) stats[end] = summaryRows.exact(0, end);
      tableSummaryDrawStats(statsNode, { rows: shown.rows, column, kind, stats, sampled: count > 100000 });
      const bins = !chartQuery || kind === "text" ? [] : kind === "numeric" ? chartRows.map((bin, i) => ({ ...bin, lo: chartRows.exact(i, "lo"), hi: chartRows.exact(i, "hi") })) : kind === "date" ? chartRows.map((bin, i) => ({ ...bin, lo: chartRows.text(i, "lo"), hi: chartRows.text(i, "hi") })) : chartRows;
      let values = chartQuery && kind === "text" ? chartRows : [];
      if (chartQuery && kind === "text" && Number(stats.distinct_count) <= 12) {
        values = tableSummaryMergeValues(summaryValueMemory.get(column), values);
        summaryValueMemory.set(column, values);
      } else if (chartQuery && kind === "text") summaryValueMemory.delete(column);
      if (summaryKind === "charts" && kind !== "time") {
        tableSummaryDrawChart(host, {
          rows: shown.rows, column, kind, stats, bins, values,
          onFilter: (op, value) => summaryFilter(column, kind, op, value),
        });
      }
      pin();
      place();
      stay(); // the bars widen their column and move the others
      settle();
    } catch (error) {
      if (mine !== seq || epoch !== summaryEpoch || !current() || !host.isConnected) return;
      statsNode.textContent = engineLine(error);
      statsNode.title = engineLine(error);
    }
  }

  function observeSummaries() {
    if (!summariesVisible || !live.engine) return;
    summaryObserver ??= new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        summaryObserver.unobserve(entry.target);
        loadSummary(entry.target);
      }
    }, { root: view, rootMargin: "0px 200px 0px 200px" });
    for (const host of thead.querySelectorAll("[data-summary-column]")) summaryObserver.observe(host);
  }

  // The column `click` reads: on a `source:` table the dimension's column, on a `sql:` table the result column named like
  // the dimension or its `col`, else the first (spec 0021 §5).
  const clickColumn = rows => (isSource ? colOf(filters.dims[tile.click], tile.source) : [tile.click, filters.dims[tile.click]?.col].find(name => rows.columns.includes(name)) ?? rows.columns[0]);
  // The dimension's options by their names (see tableRowName), made once for each list of options.
  let named = null;
  const optionNames = () => {
    const options = filters.options[tile.click] ?? [];
    if (named?.options !== options) named = { options, byName: tableOptionNames(options, filters.zoned?.includes(tile.click)) };
    return named.byName;
  };
  // The option a row stands for, undefined for none (NULL, or a value the filter does not offer): the one of the name
  // the engine gave the row. Every answer about a `click:` row follows from it (#449).
  const rowOption = (rows, row) => optionNames().get(rows.names?.[rows.indexOf(row)]);
  // A row of a table with `click` and no checkboxes sets the dimension to its value; the same value again clears it.
  const pickRow = (rows, row, event) => {
    const value = rowOption(rows, row);
    if (value !== undefined) pick([tile.click], [value], Boolean(event?.ctrlKey || event?.metaKey));
  };
  const clickable = tile.click != null && !selecting;
  const keyOf = (rows, row) => rows.keys[rows.indexOf(row)];
  // A `click:` table's row is checked when its option is in the dimension's set.
  const isChecked = (rows, row) => (tile.click == null ? picked.has(keyOf(rows, row)) : selected(state.dims, tile.click).includes(rowOption(rows, row)));
  // Checking rows: with `click` the dimension's set becomes the checked rows' values and every tile follows; without, the
  // table's own selection changes. `single` keeps one.
  const checkRows = (rows, list, on) => {
    if (tile.click == null) {
      if (tile.selection === "single") picked = new Set(on ? [keyOf(rows, list[0])] : []);
      else for (const row of list) picked[on ? "add" : "delete"](keyOf(rows, row));
      return syncSelection();
    }
    settleClick(true); // a row click that waits came first; unchecking takes out the rows' values only, whatever that left
    const values = list.map(row => rowOption(rows, row)).filter(value => value !== undefined);
    const now = selected(state.dims, tile.click);
    setDim(tile.click, tile.selection === "single" && on ? values.slice(0, 1) : on ? [...new Set([...now, ...values])] : now.filter(value => !values.includes(value)));
    changed();
  };
  // The checkboxes as the state has them, the count on the Copy button, and Download selected while this table has its own selection.
  function syncSelection() {
    if (!selecting || !shown) return;
    const rows = shown.rows;
    let [on, possible] = [0, 0];
    [...tbody.rows].forEach((tr, i) => {
      const box = tr.querySelector('[data-row-control="select"]');
      const checked = isChecked(rows, rows[i]);
      box.checked = checked;
      tr.toggleAttribute("data-selected", checked);
      if (!box.disabled) possible++;
      if (checked) on++;
    });
    const all = thead.querySelector("[data-select-page]");
    if (all) Object.assign(all, { checked: possible > 0 && on === possible, indeterminate: on > 0 && on < possible });
    const n = tile.click == null ? picked.size : checkedCount; // on every page, not only this one
    selectedBadge.hidden = !n;
    selectedBadge.textContent = say("tableSelected", { n: PLAIN.format(n) });
    offerSelected?.(tile.click == null && picked.size > 0);
  }
  // The rows a `click:` table shows as checked, for the engine: those named like an option of the dimension's set.
  const chosen = () => {
    if (!selecting || tile.click == null || !columnIds) return undefined;
    const set = new Set(selected(state.dims, tile.click));
    return { column: clickColumn({ columns: columnIds }), names: [...optionNames()].filter(([, option]) => set.has(option)).map(([name]) => name) };
  };
  // What is checked, on every page, as the statement that finds it again; null for nothing.
  const selection = () => (!selecting || !shown ? null : tile.click == null ? (picked.size ? { keys: [...picked] } : null) : checkedCount ? { chosen: chosen() } : null);
  // The selected rows from the engine, in the table's sort: exact values under the visible columns' names, tab-separated.
  const copyRows = async which => {
    const ids = visibleIds();
    // Without a column there is nothing to write, and no statement: say how to get one.
    if (!ids.length) return announce(say("tableCopyNoColumns"));
    try {
      const q = tableStatement({ columns: ids, ...which });
      const rows = await live.engine.query(q.sql, q.params, true);
      await copyText(tableTsv([ids, ...rows.map((_, index) => ids.map(id => exactText(rows, index, id)))]), say("tableCopiedRows", { n: PLAIN.format(rows.length) }));
    } catch (error) {
      announce(engineLine(error));
    }
  };
  const copySelection = cell => {
    const which = selection();
    if (which) return copyRows(which);
    // One cell is one field: quoted like a row's when it holds a tab, a line break or a quote.
    if (cell?.isConnected) return copyText(tableTsv([[exactText(shown.rows, cell.parentElement.sectionRowIndex, cell.dataset.column)]]), say("tableCopiedCell"));
    announce(say("tableNothingToCopy"));
  };
  copyButton.onclick = () => copySelection(lastCell);

  const ALIGN = { left: "text-left", center: "text-center", right: "text-right" };
  const alignOf = (rows, id) => fieldOf(id).align ?? (Object.hasOwn(rows.numbers, id) ? "right" : "left");
  // A cell's text: the column's `format`, else the table's own number and date forms. A DECIMAL or an integer the engine
  // hands over as exact text is formatted from those digits, and a TIMESTAMP is that text: a double or a Date would round them.
  // Everything else is the engine's own text: a TIME, an INTERVAL, a list or struct with every digit of its numbers.
  const cellString = (rows, index, id, value) => {
    if (value == null) return "";
    if (Object.hasOwn(rows.stamps, id)) return exactText(rows, index, id);
    if (rows.dates.includes(id) || id === dateColumn) return String(cellText(rows, id, value, true));
    if (!Object.hasOwn(rows.numbers, id)) return exactText(rows, index, id);
    const exact = rows.exact(index, id);
    const scale = rows.numbers[id];
    if (typeof exact !== "string" && !formatOf(id)) return String(cellText(rows, id, value));
    return (formatOf(id) ?? (scale == null ? PLAIN : number(fixed(scale)))).format(typeof exact === "string" ? exact : value);
  };
  const spanOf = id => {
    const [lo, hi] = [totals[`lo${spanColumns.indexOf(id)}`], totals[`hi${spanColumns.indexOf(id)}`]];
    return lo == null || hi == null ? null : { lo, hi };
  };
  const FOOTER_LABELS = { sum: "tableFooterSum", avg: "tableFooterAvg", min: "tableFooterMin", max: "tableFooterMax", count: "tableFooterCount" };
  // A footer value in its column's format; exact text from the engine (a DECIMAL sum, a BIGINT beyond a double) is formatted
  // digit for digit, a count is a plain integer whatever the column shows.
  const footerText = (rows, id, aggregate, value) => {
    if (value == null) return "—";
    if (aggregate === "count") return PLAIN.format(value);
    if (Object.hasOwn(rows.numbers, id)) {
      const scale = rows.numbers[id];
      return (formatOf(id) ?? (scale == null ? PLAIN : number(fixed(scale)))).format(value);
    }
    if (rows.dates.includes(id)) return String(cellText(rows, id, value, true));
    return String(value);
  };

  // A checkbox in a 24 px target of its own (WCAG 2.5.8); a click on it is not a click on the row.
  const checkbox = label => {
    const target = el("label", "flex size-6 shrink-0 cursor-pointer items-center justify-center");
    const box = target.appendChild(el("input", `checkbox checkbox-sm ${EDGE}`));
    box.type = "checkbox";
    box.setAttribute("aria-label", label);
    target.onclick = event => event.stopPropagation();
    return box;
  };

  const bounds = () => {
    previous.disabled = !core.getCanPreviousPage();
    next.disabled = !core.getCanNextPage();
  };

  // Where the focus is in the table, in what a redraw keeps: the page's checkbox, a column and whether its menu button,
  // or a row with its control or cell; the open viewer's focus goes to the table's viewport.
  const focusMark = () => {
    const active = document.activeElement;
    if (viewing && viewer.contains(active)) return { row: -1 };
    if (thead.contains(active)) return active.dataset.selectPage === undefined ? { column: active.closest("th").dataset.column, menu: active.dataset.columnMenu !== undefined } : { page: true };
    return tbody.contains(active) ? { row: active.closest("tr").sectionRowIndex, cell: active.closest("td")?.dataset.column, control: active.dataset.rowControl } : null;
  };
  // The same place in the new table. A header's focus is on its title button, also when a summary bar held it: the bars
  // are drawn after their lazy query, one Tab on. A column that is gone (hidden) hands it to the Columns button, where
  // it comes back; a row beyond the new last one hands it to that.
  const focusTarget = mark => {
    if (mark.page) return thead.querySelector("[data-select-page]") ?? view;
    if (mark.row === undefined) return heads.has(mark.column) ? (mark.menu ? menuButtonOf(mark.column) : heads.get(mark.column).querySelector("button")) : columnsButton;
    const tr = mark.row < 0 ? null : tbody.rows[Math.min(mark.row, tbody.rows.length - 1)];
    return (mark.control && tr?.querySelector(`[data-row-control="${mark.control}"]`)) || (mark.cell !== undefined && [...(tr?.cells ?? [])].find(cell => cell.dataset.column === mark.cell)) || (tr?.tabIndex === 0 && tr) || view;
  };

  // `keep`: a redraw of what is shown (a column pinned, hidden or shown again, the summaries switched): the reader's
  // scroll position stays. The focus rule decides where the focus is seen, once, when everything is in place.
  function paint(keep) {
    drawing = true;
    try {
      draw(keep);
    } finally {
      drawing = false;
    }
    settle();
  }
  function draw(keep) {
    const rows = shown.rows;
    syncCore();
    const sorted = want.sorting.length;
    summaryObserver?.disconnect();
    const [scrollTop, scrollLeft] = [keep ? view.scrollTop : 0, view.scrollLeft];
    // The rows are replaced: the viewer of one of them closes, and the focus returns to the same place below.
    const mark = focusMark();
    closeViewer(false);
    // Each summary is emptied here and drawn again after its lazy query: until then it keeps the size it had, so the
    // header neither narrows nor grows back, and a focused title or the reader's scroll position stays where it is.
    const fit = summaryFit();
    const sizes = new Map(fit === keptFit ? [...thead.querySelectorAll("[data-summary-column]")].map(host => [host.dataset.summaryColumn, host.getBoundingClientRect()]) : []);
    keptFit = fit;
    const headers = core.getHeaderGroups()[0]?.headers ?? [];
    const headRow = el("tr", "");
    // The row controls' column: row headers, so the data cells stay the row's cells in their order.
    const corner = headRow.appendChild(el("th", "fb-row-tools w-px px-1 print:hidden"));
    corner.scope = "row";
    const cornerBox = corner.appendChild(el("div", "flex items-center gap-1"));
    cornerBox.append(el("span", "sr-only", say("tableRowActions")));
    if (tile.selection === "multi") {
      const all = checkbox(say("tableSelectPage"));
      all.dataset.selectPage = "";
      all.onchange = () => checkRows(rows, rows.filter((_, i) => !tbody.rows[i].querySelector('[data-row-control="select"]').disabled), all.checked);
      cornerBox.append(all.parentElement);
    }
    heads = new Map();
    inners = new Map(headers.map(header => [header.column.id, []]));
    pinCells = new Map();
    pins = { left: 0, right: 0 };
    // A pinned column's cell: solid, with a hairline towards the columns that scroll under it; `place` sets its offset.
    const pinned = (id, cell) => {
      const side = core.getColumn(id).getIsPinned();
      if (!side) return cell;
      cell.classList.add("fb-pin", `fb-pin-${side}`);
      pinCells.set(id, [...(pinCells.get(id) ?? []), cell]);
      return cell;
    };
    if (menuColumn != null && !headers.some(header => header.column.id === menuColumn)) closeMenu(false);
    for (const header of headers) {
      const column = header.column;
      const th = pinned(column.id, el("th", "align-bottom whitespace-normal"));
      th.scope = "col";
      th.dataset.column = column.id;
      heads.set(column.id, th);
      const align = alignOf(rows, column.id);
      if (align !== "left") th.classList.add(ALIGN[align]);
      const direction = column.getIsSorted();
      if (direction) th.setAttribute("aria-sort", direction === "asc" ? "ascending" : "descending");
      const button = th.appendChild(el("button", `inline-flex max-w-full cursor-pointer flex-wrap items-center gap-1 wrap-anywhere ${align === "right" ? "justify-end text-right" : align === "center" ? "justify-center text-center" : "text-left"}`));
      button.type = "button";
      button.append(el("span", "", labelOf(column.id)));
      // Direction by shape, order by number: never by colour alone.
      button.append(tableSortMark(direction));
      if (direction && sorted > 1) {
        const n = column.getSortIndex() + 1;
        button.append(Object.assign(el("span", "badge badge-ghost badge-xs tabular-nums", String(n)), { ariaHidden: "true" }), el("span", "sr-only", say("tableSortOrder", { n })));
      }
      // The whole header cell is the pointer target; the button is the keyboard one, and its click bubbles here. Firefox
      // drops Shift from the click a key generates (detail 0), so Shift on that key adds the column too.
      let keyShift = false;
      button.onkeydown = event => { keyShift = event.shiftKey; };
      th.classList.add("cursor-pointer");
      const toggle = column.getToggleSortingHandler();
      th.onclick = event => {
        const shiftKey = event.shiftKey || (event.detail === 0 && keyShift);
        keyShift = false;
        toggle({ shiftKey });
      };
      // After the title, on its last line, in the cell's end padding (tools/app.css). Its click is not a sort.
      const tools = th.appendChild(el("span", "fb-th-tools print:hidden"));
      const menuButton = tools.appendChild(iconButton(say("tableColumnMenu", { column: labelOf(column.id) }), ["M6 9l6 6 6-6"]));
      menuButton.dataset.columnMenu = column.id;
      menuButton.setAttribute("aria-haspopup", "menu");
      menuButton.setAttribute("aria-expanded", String(menuColumn === column.id));
      menuButton.onclick = event => {
        event.stopPropagation();
        if (menuColumn === column.id) closeMenu(true);
        else openMenu(column.id);
      };
      if (summariesVisible) {
        const { code, kind } = tableSummaryType(rows.types[column.id]);
        const summary = th.appendChild(el("div", "fb-table-summary mt-1 min-w-0 max-w-full cursor-default text-left text-xs font-normal"));
        summary.dataset.summaryColumn = column.id;
        const size = sizes.get(column.id);
        if (size) Object.assign(summary.style, { minWidth: `${size.width}px`, minHeight: `${size.height}px` });
        summary.setAttribute("role", "group");
        summary.setAttribute("aria-label", say("tableSummaryFor", { column: labelOf(column.id) }));
        summary.append(el("span", "badge badge-ghost badge-xs max-w-full", code));
        const statsNode = summary.appendChild(el("div", "fb-table-summary-stats mt-0.5 min-w-0 whitespace-normal tabular-nums"));
        summary._summary = { column: column.id, kind, statsNode };
        summary.onclick = event => event.stopPropagation();
      }
      // The pointer's way to a width; the keyboard's and the single-pointer one are the menu's Wider and Narrower.
      const grip = th.appendChild(el("span", "fb-col-resize print:hidden"));
      grip.title = say("tableResizeDrag");
      grip.setAttribute("aria-hidden", "true");
      grip.onclick = event => event.stopPropagation();
      grip.onpointerdown = event => {
        event.preventDefault();
        grip.setPointerCapture(event.pointerId);
        const [x, width] = [event.clientX, th.getBoundingClientRect().width];
        grip.onpointermove = move => resizeTo(column.id, width + move.clientX - x);
        grip.onpointerup = grip.onpointercancel = () => void (grip.onpointermove = null);
      };
      headRow.append(th);
    }
    thead.replaceChildren(headRow);
    const body = [];
    const { pageIndex: page, pageSize: size } = want.pagination;
    for (const row of core.getRowModel().rows) {
      const tr = el("tr", "");
      const lead = tr.appendChild(el("th", "fb-row-tools w-px px-1 font-normal print:hidden"));
      lead.scope = "row";
      const tools = lead.appendChild(el("div", "flex items-center gap-1"));
      if (selecting) {
        const box = checkbox(say("tableSelectRow", { n: PLAIN.format(page * size + row.index + 1) }));
        box.dataset.rowControl = "select";
        // A row that stands for no filter option cannot be part of the dimension's set.
        box.disabled = tile.click != null && rowOption(rows, row.original) === undefined;
        box.onchange = () => checkRows(rows, [row.original], box.checked);
        tools.append(box.parentElement);
      }
      const inspect = tools.appendChild(iconButton(say("tableInspectRow", { n: PLAIN.format(page * size + row.index + 1) }), ["M4 9V4h5", "M20 15v5h-5", "M4 4l6 6", "M20 20l-6-6"]));
      inspect.dataset.inspect = "";
      inspect.dataset.rowControl = "inspect";
      inspect.onclick = event => {
        event.stopPropagation(); // not also a click on the row
        openViewer(row.index);
      };
      for (const cell of row.getVisibleCells()) {
        const id = cell.column.id;
        const value = cell.getValue();
        const field = fieldOf(id);
        const numeric = Object.hasOwn(rows.numbers, id);
        const align = alignOf(rows, id);
        const text = cellString(rows, row.index, id, value);
        const td = pinned(id, el("td", `${align === "left" ? "" : ALIGN[align]} ${numeric ? "tabular-nums" : ""}`));
        td.title = text; // the browser's own tooltip, so a cut-off value stays readable
        td.dataset.column = id;
        td.tabIndex = body.length || tr.cells.length > 1 ? -1 : 0;
        // Never wider than the viewport: a long value is cut with its tooltip, not pushed out of reach.
        const inner = td.appendChild(el("div", `max-w-[min(32rem,calc(100cqw-2rem))] ${wrapped.has(id) ? "whitespace-normal wrap-anywhere" : "truncate"}`));
        inners.get(id).push(inner);
        const marks = tableMarks(text, shown.term);
        // A link is an http(s) URL only, and its text is the cell's own text nodes: a value is never markup or script.
        const href = field.link ? tableLink(text) : null;
        if (href) {
          const a = inner.appendChild(el("a", "link"));
          Object.assign(a, { href, target: "_blank", rel: "noopener noreferrer" });
          a.append(...marks);
        } else inner.append(...marks);
        const span = numeric && value != null && totals ? spanOf(id) : null;
        if (span && field.bar) {
          // From zero to the value on the column's scale [min(0, least), max(0, greatest)]; the numeral stays on top.
          const [low, high] = [Math.min(0, span.lo), Math.max(0, span.hi)];
          const at = v => (high > low ? (v - low) / (high - low) : 0);
          const [zero, end] = [at(0), Math.max(0, Math.min(1, at(Number(value))))];
          const bar = el("span", `fb-cell-bar ${Number(value) < 0 ? "fb-cell-bar-negative" : ""}`);
          bar.setAttribute("aria-hidden", "true");
          Object.assign(bar.style, { left: `${Math.min(zero, end) * 100}%`, width: `${Math.abs(end - zero) * 100}%` });
          inner.classList.add("fb-cell-barred");
          inner.prepend(bar);
        }
        // A solid tint, at most a quarter primary, so the text keeps its contrast and a pinned cell covers what scrolls under it.
        if (span && field.heatmap) td.style.backgroundColor = tableHeat(span.hi > span.lo ? (Number(value) - span.lo) / (span.hi - span.lo) : 1);
        tr.append(td);
      }
      if (clickable) {
        tr.tabIndex = 0;
        tr.classList.add("cursor-pointer", "hover:bg-base-200");
        // A cell that a double click inspects waits for the second click before the first one filters and redraws the
        // row under the pointer; every other cell, and the keyboard, act at once.
        // shortcut: a fixed 350 ms, a slower double click filters first; read the system's interval when a browser offers it.
        tr.onclick = event => {
          const td = event.target.closest("td");
          const again = event.detail > 1 && waitingClick?.rows === rows && waitingClick.index === row.index && waitingClick.column === td?.dataset.column;
          // The second click of a double click on the waiting cell: the viewer opens, nothing filters. Any other click is
          // an action of its own, after the waiting one.
          settleClick(!again);
          if (again) return;
          if (!td || !inspectable(rows, td)) return pickRow(rows, row.original, event);
          const { ctrlKey, metaKey } = event;
          const apply = () => pickRow(rows, row.original, { ctrlKey, metaKey });
          if (event.detail < 2) waitingClick = { root, rows, index: row.index, column: td.dataset.column, apply, timer: setTimeout(() => settleClick(true), 350) };
        };
        tr.onkeydown = event => {
          if (event.key !== "Enter" || event.target !== tr) return; // Enter in a cell is the cell's
          settleClick(true);
          pickRow(rows, row.original, event);
        };
      }
      body.push(tr);
    }
    tbody.replaceChildren(...body);
    // The footer (spec 0021 §4): each declared aggregation under its column, named, so a sum is not read as an average.
    const foot = el("tr", "");
    if (footer.length && totals) {
      foot.append(Object.assign(el("th", "fb-row-tools w-px px-1 print:hidden"), { scope: "row" }));
      for (const header of headers) {
        const id = header.column.id;
        const align = alignOf(rows, id);
        const td = foot.appendChild(pinned(id, el("td", `align-top font-semibold tabular-nums whitespace-normal ${align === "left" ? "" : ALIGN[align]}`)));
        footer.forEach(([column, aggregate], i) => {
          if (column !== id) return;
          td.append(el("span", "block text-xs font-normal text-base-content/80", say(FOOTER_LABELS[aggregate])), el("span", "block wrap-anywhere", footerText(rows, id, aggregate, totals[`f${i}`])));
        });
      }
    }
    tfoot.replaceChildren(...(foot.childElementCount ? [foot] : []));
    if (mark) focusTarget(mark).focus({ preventScroll: true });
    table.hidden = !headers.length;
    allHidden.hidden = headers.length > 0;
    empty.hidden = body.length > 0 || !headers.length;
    const hiddenCount = columnIds.length - headers.length;
    hiddenBadge.hidden = !hiddenCount;
    hiddenBadge.textContent = say("tableColumnsHidden", { n: hiddenCount });
    for (const id of heads.keys()) applySize(id);
    placer.disconnect();
    for (const id of pinCells.keys()) placer.observe(heads.get(id));
    table.classList.toggle("fb-pins-off", false);
    place();
    const { pageIndex, pageSize } = want.pagination;
    const from = count ? pageIndex * pageSize + 1 : 0;
    range.textContent = say(shown.narrowed ? "tableRangeLocal" : "tableRange", { from: PLAIN.format(from), to: PLAIN.format(Math.min(count, (pageIndex + 1) * pageSize)), n: PLAIN.format(count), total: PLAIN.format(baseCount) });
    if (addButton) addButton.disabled = false;
    pageText.textContent = say("tablePage", { page: pageIndex + 1, pages: pages() });
    bounds();
    sizeSelect.value = String(pageSize);
    jump.max = String(pages());
    jump.value = String(pageIndex + 1);
    pager.hidden = false;
    pin();
    Object.assign(view, { scrollTop, scrollLeft });
    lastCell = null;
    syncSelection();
    observeSummaries();
  }
  const repaint = () => paint(true);

  // One page (and with a filter change the count) for the newest intent; an older answer is dropped unpainted.
  async function request(engine, current) {
    if (!engine) return;
    const mine = ++seq;
    const counting = countPending;
    const x = source();
    const { pageIndex, pageSize } = want.pagination;
    const lq = localQuery();
    const narrowed = Boolean((lq.search.text && lq.search.columns.length) || lq.filters.length);
    const first = columnIds == null; // a `sql:` table learns its columns from its first page
    const option = tile.click != null && columnIds ? clickColumn({ columns: columnIds }) : undefined; // undefined until a page has named the columns
    const q = buildTableQuery({ sql: x.sql, params: x.params, sorting: want.sorting, snapshot, ...lq, limit: pageSize, offset: pageIndex * pageSize, key: ownKeys, option });
    table.setAttribute("aria-busy", "true");
    let beyond = false;
    try {
      // pi-lens-ignore: no-sql-in-code-js
      const fq = counting && (footer.length || spanColumns.length) ? buildFooterQuery({ ...x, ...lq, footer: tile.footer, spans: spanColumns }) : null;
      const [rows, total, sums] = await Promise.all([engine.query(q.sql, q.params, true), counting ? engine.query(...Object.values(buildCountQuery({ ...x, ...lq, chosen: chosen() }))) : null, fq ? engine.custom(fq.sql, fq.params) : null]);
      if (mine !== seq || !current()) return;
      if (counting) {
        if (sums) totals = sums.rows[0];
        count = Number(total[0].n);
        baseCount = Number(total[0].total);
        checkedCount = Number(total[0].chosen ?? 0);
        countPending = false;
        handle.update({ title: `${tile.title} · ${isSource || narrowed ? say("rowsFiltered", { n: count }) : say("rows", { n: count })}` });
        // A page asked for under the old count may lie past the new one: fetch the last page instead of painting none.
        beyond = want.pagination.pageIndex >= pages();
      }
      if (!beyond) {
        // The key, or the row's name among the options, is the page's last column, by position: a result column may have any name.
        if (ownKeys) rows.keys = rows.map((_, index) => rows.exact(index, rows.columns.length - 1));
        if (option !== undefined) rows.names = rows.map((_, index) => rows.exact(index, rows.columns.length - 1));
        if (!isSource) columnIds = ownKeys || option !== undefined ? rows.columns.slice(0, -1) : rows.columns;
        initColumns();
        // A search typed before the columns were known, also while this page was on its way, runs now; so do the rows'
        // names and the count of the checked ones, which need the column `click` reads.
        if (first && (local.search || tile.click != null)) {
          countPending = true;
          return request(engine, current);
        }
        shown = { rows, term: lq.search.text, narrowed };
        paint();
        table.removeAttribute("aria-busy");
        handle.update({ error: null });
      }
    } catch (error) {
      if (mine !== seq || !current()) return;
      table.removeAttribute("aria-busy");
      throw error;
    }
    if (beyond) {
      want = { ...want, pagination: { ...want.pagination, pageIndex: pages() - 1 } };
      // Paging bounds follow the new count now, so a Next before the corrected page paints cannot ask past it.
      syncCore();
      bounds();
      return request(engine, current);
    }
  }

  previous.onclick = () => core?.previousPage();
  next.onclick = () => core?.nextPage();
  sizeSelect.onchange = () => core && intend({ pagination: { pageIndex: 0, pageSize: Number(sizeSelect.value) } });
  const go = () => {
    const page = Math.trunc(Number(jump.value));
    if (!core || !Number.isFinite(page) || page < 1 || page > pages()) return void (jump.value = String(want.pagination.pageIndex + 1));
    if (page - 1 !== want.pagination.pageIndex) core.setPageIndex(page - 1);
  };
  jump.onchange = go;
  jump.onkeydown = event => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    go();
  };

  const fill = async (engine, current) => {
    try {
      if (!engine || !tableCore) return;
      ensureCore();
      const mine = generation;
      // A later page or sort runs under this pass's filters until a pass of this table or a tab change replaces it.
      live = { engine, current: () => mine === generation };
      // The statement shown is the one the table pages through (spec 0018 §4).
      noteSql(tile, "", source());
      summaryValueMemory.clear();
      countPending = true;
      // A pass that leaves this table's statement as it was (a filter the table excludes, such as the one its own
      // checkboxes set) keeps the page and the selection: the rows are the same.
      const x = source();
      const stamp = `${x.sql}\u0000${x.params.map(String).join("\u0001")}`;
      if (stamp !== statementStamp) {
        want = { ...want, pagination: { ...want.pagination, pageIndex: 0 } };
        picked = new Set();
      }
      statementStamp = stamp;
      reload?.();
      await request(engine, current);
    } finally {
      if (current()) handle.update({ busy: false });
    }
  };
  fill.invalidate = fill.hide = () => {
    generation++;
    summaryEpoch++;
    summaryObserver?.disconnect();
  };
  // The source's rows were replaced under an unchanged statement (an opened file): the next pass starts at the first
  // page, without a selection of the rows that are gone.
  fill.replaced = () => (statementStamp = null);
  // A table that leaves the page (the Query panel's, when a run replaces it or fails) stops observing, listening and
  // answering page Reset: nothing outside its own nodes holds it.
  fill.dispose = () => {
    fill.hide();
    resized.disconnect();
    placer.disconnect();
    refit.disconnect();
    document.removeEventListener("pointerdown", closeMenuOutside);
    removeEventListener("scroll", look);
    removeEventListener("pointerup", released, true);
    removeEventListener("pointercancel", released, true);
    removeEventListener("resize", settle);
    if (waitingClick?.root === root) settleClick(false);
    tableResets.splice(tableResets.indexOf(resetLocal), 1);
  };
  return fill;
}
