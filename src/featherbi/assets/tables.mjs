// Interactive table rendering and state (spec 0021 §1, ADR 0011): one semantic <table> for every `table` tile, its sort and
// page state kept by @tanstack/table-core and every page run by DuckDB. Inlined before renderer.js, whose helpers it uses.

let tableCore; // @tanstack/table-core, loaded once when the dashboard has a table tile

export function loadTableCore() {
  // shortcut: the pinned ESM build reads `process.env.NODE_ENV` at run time; a page has no `process`. Drop when the pin stops reading it.
  globalThis.process ??= { env: { NODE_ENV: "production" } };
  return import("@tanstack/table-core"); // integrity: the page's import map
}

// A table column's narrowest width: 100 px at a 16 px root, more with larger text, so a header or a day stays readable
// at 200 % text (#340); the rows scroll sideways inside the table when the columns are wider than the tile.
const columnMin = () => Math.round(6.25 * (parseFloat(getComputedStyle(document.documentElement).fontSize) || 16));

const PAGE_SIZES = [10, 25, 50, 100];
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

// A `source:` table pages the source's rows under the filters (snapshot rows keep "__row" as their hidden tie-breaker; a live
// view has none); a `sql:` table pages the tile's result in its own column order. Every sort or page change is one query.
export function mountTable(tile, handle) {
  const isSource = tile.sql == null;
  const snapshot = isSource && !Object.hasOwn(config.live ?? {}, tile.source);
  const where = isSource ? ` FROM ${ident(tile.source)} WHERE {{filters:${tile.source}}}` : "";
  const base = isSource ? `SELECT ${[...(snapshot ? ["__row"] : []), ...tile.columns].map(ident).join(", ")}${where}` : tile.sql;
  downloadButton(handle, isSource ? { ...tile, sql: `SELECT ${tile.columns.map(ident).join(", ")}${where}` } : tile);
  const dateColumn = isSource && filters.date && (filters.date.cols?.[tile.source] ?? filters.date.col);
  const defaultSize = tile.page_size ?? (boot.design === "explorer" ? 50 : 25);

  // The scroll viewport is a tab stop; its ring is drawn by the frame over the sticky header (tools/app.css).
  const root = handle.host.appendChild(el("div", "flex h-full min-h-0 min-w-0 flex-col gap-2"));
  const frame = root.appendChild(el("div", "fb-table relative min-h-0 min-w-0 flex-1 rounded-box border border-base-300 bg-base-100"));
  const view = frame.appendChild(el("div", "fb-table-view @container size-full overflow-auto rounded-box"));
  view.tabIndex = 0;
  const table = view.appendChild(el("table", "table table-pin-rows"));
  const thead = table.appendChild(el("thead", ""));
  const tbody = table.appendChild(el("tbody", ""));
  const empty = view.appendChild(el("p", "p-3 text-sm text-base-content/80", say("noRows")));
  empty.hidden = true;
  // A pinned header taller than half the viewport (a wrapped pager at large text) would cover every row: it scrolls then.
  const pin = () => table.classList.toggle("table-pin-rows", view.clientHeight >= 2 * thead.offsetHeight);

  // Hidden until the first page paints: before data is open there is nothing to page. The printed page has no pager.
  const pager = root.appendChild(el("div", "flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 text-sm print:hidden"));
  pager.hidden = true;
  // On screen the tile grows past its design height when the pager wraps (narrow tile, large text), keeping 8rem of rows.
  handle.host.classList.add("not-print:min-h-(--fb-table-min)");
  const resized = new ResizeObserver(() => {
    handle.host.style.setProperty("--fb-table-min", `calc(${pager.offsetHeight}px + 8.5rem)`);
    pin();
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
  const pageText = nav.appendChild(el("span", "tabular-nums whitespace-nowrap"));
  const next = nav.appendChild(pagerButton(say("tableNext"), "next"));
  const jumpLabel = pager.appendChild(el("label", "flex min-w-0 flex-wrap items-center gap-1 print:hidden"));
  jumpLabel.append(el("span", "", say("tableJump")));
  const jump = jumpLabel.appendChild(el("input", "input input-xs w-16 tabular-nums"));
  jump.type = "number";
  jump.min = "1";
  resized.observe(pager);

  // `want`: the newest intent; `shown`: what the DOM shows. Only the newest request's result is ever painted (latest wins).
  let want = { sorting: [], pagination: { pageIndex: 0, pageSize: defaultSize } };
  let shown = null; // { rows, count }
  let count = 0;
  let countPending = true; // a filter change asks for a new count with its first page
  let seq = 0;
  let live = { engine: null, current: () => false };
  let generation = 0; // bumped when a pass that includes this table starts or its tab closes; a pass of other tiles leaves it
  let core = null;
  let columnIds = isSource ? [...tile.columns] : null;

  const pages = () => Math.max(1, Math.ceil(count / want.pagination.pageSize));
  const syncCore = () => core.setOptions(prev => ({
    ...prev,
    data: shown?.rows ?? [],
    columns: columnIds.map(id => ({ id, header: id, accessorFn: row => row[id] })),
    pageCount: pages(),
    state: { ...core.initialState, sorting: want.sorting, pagination: want.pagination },
  }));
  const intend = patch => {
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

  // A row of a `sql:` table with `click` sets the dimension to its first column's value; the same value again clears it.
  const pickRow = (rows, row, event) => {
    let value = row?.[rows.columns[0]];
    if (value == null) return;
    // The form the filter options have: a DATE as the day the cell shows.
    if (rows.dates.includes(rows.columns[0])) value = new Date(value).toISOString().slice(0, 10);
    else value = asOption(tile.click, value);
    pick([tile.click], [value], Boolean(event?.ctrlKey || event?.metaKey));
  };
  const clickable = !isSource && tile.click != null;

  const bounds = () => {
    previous.disabled = !core.getCanPreviousPage();
    next.disabled = !core.getCanNextPage();
  };

  function paint() {
    const rows = shown.rows;
    syncCore();
    const sorted = want.sorting.length;
    // A header button that held focus keeps it in its new row (the old row is replaced below).
    const focused = thead.contains(document.activeElement) ? document.activeElement.closest("th")?.dataset.column : undefined;
    let refocus = null;
    const headers = core.getHeaderGroups()[0]?.headers ?? [];
    const headRow = el("tr", "");
    for (const header of headers) {
      const column = header.column;
      const th = el("th", "align-bottom whitespace-normal");
      th.scope = "col";
      th.dataset.column = column.id;
      th.style.minWidth = `${columnMin()}px`;
      const numeric = Object.hasOwn(rows.numbers, column.id);
      if (numeric) th.classList.add("text-right");
      const direction = column.getIsSorted();
      if (direction) th.setAttribute("aria-sort", direction === "asc" ? "ascending" : "descending");
      const button = th.appendChild(el("button", `inline-flex max-w-full cursor-pointer flex-wrap items-center gap-1 wrap-anywhere ${numeric ? "justify-end text-right" : "text-left"}`));
      button.type = "button";
      button.append(el("span", "", column.id));
      // Direction by shape, order by number: never by colour alone.
      button.append(Object.assign(el("span", "text-xs", direction === "asc" ? "▲" : direction === "desc" ? "▼" : ""), { ariaHidden: "true" }));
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
      if (column.id === focused) refocus = button;
      headRow.append(th);
    }
    thead.replaceChildren(headRow);
    refocus?.focus({ preventScroll: true });
    const body = [];
    for (const row of core.getRowModel().rows) {
      const tr = el("tr", "");
      for (const cell of row.getVisibleCells()) {
        const id = cell.column.id;
        const text = String(cellText(rows, id, cell.getValue(), id === dateColumn || undefined));
        const td = el("td", Object.hasOwn(rows.numbers, id) ? "text-right tabular-nums" : "");
        td.title = text; // the browser's own tooltip, so a cut-off value stays readable
        // Never wider than the viewport: a long value is cut with its tooltip, not pushed out of reach.
        td.append(el("div", "max-w-[min(32rem,calc(100cqw-2rem))] truncate", text));
        tr.append(td);
      }
      if (clickable) {
        tr.tabIndex = 0;
        tr.classList.add("cursor-pointer", "hover:bg-base-200");
        tr.onclick = event => pickRow(rows, row.original, event);
        tr.onkeydown = event => {
          if (event.key === "Enter") pickRow(rows, row.original, event);
        };
      }
      body.push(tr);
    }
    tbody.replaceChildren(...body);
    empty.hidden = body.length > 0;
    const { pageIndex, pageSize } = want.pagination;
    const from = count ? pageIndex * pageSize + 1 : 0;
    range.textContent = say("tableRange", { from: PLAIN.format(from), to: PLAIN.format(Math.min(count, (pageIndex + 1) * pageSize)), n: PLAIN.format(count) });
    pageText.textContent = say("tablePage", { page: pageIndex + 1, pages: pages() });
    bounds();
    sizeSelect.value = String(pageSize);
    jump.max = String(pages());
    jump.value = String(pageIndex + 1);
    view.scrollTop = 0;
    pager.hidden = false;
    pin();
  }

  // One page (and with a filter change the count) for the newest intent; an older answer is dropped unpainted.
  async function request(engine, current) {
    if (!engine) return;
    const mine = ++seq;
    const counting = countPending;
    const x = filtered(base, excluded(tile));
    const { pageIndex, pageSize } = want.pagination;
    const q = buildTableQuery({ sql: x.sql, params: x.params, sorting: want.sorting, snapshot, limit: pageSize, offset: pageIndex * pageSize });
    table.setAttribute("aria-busy", "true");
    let beyond = false;
    try {
      // pi-lens-ignore: no-sql-in-code-js
      const [rows, total] = await Promise.all([engine.query(q.sql, q.params, !isSource), counting ? engine.query(...Object.values(buildCountQuery(x))) : null]);
      if (mine !== seq || !current()) return;
      if (counting) {
        count = Number(total[0].n);
        countPending = false;
        handle.update({ title: `${tile.title} · ${isSource ? say("rowsFiltered", { n: count }) : say("rows", { n: count })}` });
        // A page asked for under the old count may lie past the new one: fetch the last page instead of painting none.
        beyond = want.pagination.pageIndex >= pages();
      }
      if (!beyond) {
        if (!isSource) columnIds = rows.columns;
        shown = { rows };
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
      noteSql(tile, "", filtered(base, excluded(tile)));
      countPending = true;
      want = { ...want, pagination: { ...want.pagination, pageIndex: 0 } };
      await request(engine, current);
    } finally {
      if (current()) handle.update({ busy: false });
    }
  };
  fill.invalidate = fill.hide = () => void generation++;
  return fill;
}
