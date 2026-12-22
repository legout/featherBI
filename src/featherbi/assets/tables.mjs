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
const tableResets = []; // each table's local search and filter pills, cleared by page Reset (spec 0021 §2)
const CROSS = ["M6 6l12 12", "M18 6L6 18"];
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

// A `source:` table pages the source's rows under the filters (snapshot rows keep "__row" as their hidden tie-breaker; a live
// view has none); a `sql:` table pages the tile's result in its own column order. Every sort or page change is one query.
export function mountTable(tile, handle) {
  const isSource = tile.sql == null;
  const snapshot = isSource && !Object.hasOwn(config.live ?? {}, tile.source);
  const where = isSource ? ` FROM ${ident(tile.source)} WHERE {{filters:${tile.source}}}` : "";
  const base = isSource ? `SELECT ${[...(snapshot ? ["__row"] : []), ...tile.columns].map(ident).join(", ")}${where}` : tile.sql;
  // The download is every row the table pages through, under its local filters and in its sort (spec 0021 §5).
  downloadButton(handle, { ...tile, statement: () => buildTableQuery({ ...filtered(base, excluded(tile)), sorting: want.sorting, snapshot, ...localQuery(), columns: columnIds ?? undefined }) });
  const dateColumn = isSource && filters.date && (filters.date.cols?.[tile.source] ?? filters.date.col);
  const defaultSize = tile.page_size ?? (boot.design === "explorer" ? 50 : 25);

  // The scroll viewport is a tab stop; its ring is drawn by the frame over the sticky header (tools/app.css).
  const root = handle.host.appendChild(el("div", "flex h-full min-h-0 min-w-0 flex-col gap-2"));
  // Table filters (spec 0021 §2): a search and typed column filters over this table only, until a pill is promoted.
  let local = { search: "", pills: [] };
  const localQuery = () => ({ search: { text: local.search, columns: columnIds ?? [] }, filters: local.pills });
  const top = tile.search !== false || tile.filters !== false ? root.appendChild(el("div", "@container flex min-w-0 shrink-0 flex-col gap-2 text-sm")) : null;
  const bar = top?.appendChild(el("div", "flex min-w-0 flex-wrap items-center gap-2 print:hidden"));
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
    handle.host.style.setProperty("--fb-table-min", `calc(${pager.offsetHeight + (top ? top.offsetHeight + 8 : 0)}px + 8.5rem)`);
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
  const pageText = nav.appendChild(el("span", "tabular-nums"));
  const next = nav.appendChild(pagerButton(say("tableNext"), "next"));
  const jumpLabel = pager.appendChild(el("label", "flex min-w-0 flex-wrap items-center gap-1 print:hidden"));
  jumpLabel.append(el("span", "", say("tableJump")));
  const jump = jumpLabel.appendChild(el("input", "input input-xs w-16 tabular-nums"));
  jump.type = "number";
  jump.min = "1";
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

  // A change of the local filters: the first page and a new count, for this table alone.
  const localChanged = () => {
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

  let searchTimer;
  let clearSearch = () => {};
  if (tile.search !== false) {
    const box = bar.appendChild(el("div", `input input-sm w-56 max-w-full min-w-0 ${EDGE}`));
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
  const pillText = ({ column, op, value }) => [column, opText(op), ...(value === undefined ? [] : [op === "between" ? value.map(v => v ?? "…").join(" – ") : [].concat(value).join(", ")])].join(" ");
  // What a pill would set on the dashboard, or null: an equality or a set of a declared dimension's options, endpoints of a
  // declared range, two days of the date range (spec 0021 §2). A `sql:` table matches by column name.
  const promotion = pill => {
    const named = specs => Object.keys(specs ?? {}).find(name => colOf(specs[name], tile.source) === pill.column);
    if (["equals", "=", "in"].includes(pill.op)) {
      const dim = named(filters.dims);
      const values = [].concat(pill.value).map(v => optionOf(dim, v));
      return dim !== undefined && values.length && !values.includes(undefined) ? () => setDim(dim, values) : null;
    }
    const ends = pill.op === "between" ? pill.value : pill.op === ">=" ? [pill.value, null] : pill.op === "<=" ? [null, pill.value] : null;
    if (!ends) return null;
    const [min, max] = ends;
    if (pill.type === "numeric") {
      const range = named(filters.ranges);
      return range !== undefined && isRange(min, max) ? () => put(state.ranges, range, { min, max }) : null;
    }
    return filters.date && colOf(filters.date, tile.source) === pill.column && min && max && min <= max ? () => Object.assign(state, { from: min, to: max }) : null;
  };

  const addButton = tile.filters === false ? null : bar.appendChild(el("button", "btn btn-sm", say("tableAddFilter")));
  const pillList = addButton && top.appendChild(el("ul", "flex min-w-0 flex-wrap items-center gap-1"));
  let form = null;
  let reload = null; // asks the open value picker's choices again: a pass changed the rows they are counted over
  // `focus`: where the focus goes when the control that held it is gone: an element, or the index of the removed pill.
  function drawPills(focus) {
    if (!pillList) return;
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
    if (typeof focus === "number") ([...pillList.querySelectorAll("[data-remove]")].at(Math.min(focus, local.pills.length - 1)) ?? addButton).focus();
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
  function openForm() {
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
    for (const id of columnIds) columnSelect.append(new Option(id, id));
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
      return numeral(text.replace(",", ".")); // from the text, as written: `9007199254740993.0` keeps its digits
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
        const q = buildValuesQuery({ ...filtered(base, excluded(tile)), column: columnSelect.value, search: find.value });
        let found;
        try {
          found = await live.engine.query(q.sql, q.params);
        } catch (error) {
          found = error;
        }
        if (mine !== asked || !list.isConnected) return;
        if (!Array.isArray(found) || !found.length) return list.replaceChildren(el("p", "text-base-content/80", Array.isArray(found) ? say("tableNoValues") : firstLine(found)));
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
    pillList.setAttribute("aria-label", say("tableFilters"));
    pillList.hidden = true;
  }
  if (top) {
    tableResets.push(() => {
      clearSearch();
      local = { search: "", pills: [] };
      closeForm(false);
      drawPills();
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
        td.appendChild(el("div", "max-w-[min(32rem,calc(100cqw-2rem))] truncate")).append(...tableMarks(text, shown.term));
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
    range.textContent = say(shown.narrowed ? "tableRangeLocal" : "tableRange", { from: PLAIN.format(from), to: PLAIN.format(Math.min(count, (pageIndex + 1) * pageSize)), n: PLAIN.format(count), total: PLAIN.format(baseCount) });
    if (addButton) addButton.disabled = false;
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
    const lq = localQuery();
    const narrowed = Boolean((lq.search.text && lq.search.columns.length) || lq.filters.length);
    const first = columnIds == null; // a `sql:` table learns its columns from its first page
    const q = buildTableQuery({ sql: x.sql, params: x.params, sorting: want.sorting, snapshot, ...lq, limit: pageSize, offset: pageIndex * pageSize });
    table.setAttribute("aria-busy", "true");
    let beyond = false;
    try {
      // pi-lens-ignore: no-sql-in-code-js
      const [rows, total] = await Promise.all([engine.query(q.sql, q.params, true), counting ? engine.query(...Object.values(buildCountQuery({ ...x, ...lq }))) : null]);
      if (mine !== seq || !current()) return;
      if (counting) {
        count = Number(total[0].n);
        baseCount = Number(total[0].total);
        countPending = false;
        handle.update({ title: `${tile.title} · ${isSource || narrowed ? say("rowsFiltered", { n: count }) : say("rows", { n: count })}` });
        // A page asked for under the old count may lie past the new one: fetch the last page instead of painting none.
        beyond = want.pagination.pageIndex >= pages();
      }
      if (!beyond) {
        if (!isSource) columnIds = rows.columns;
        // A search typed before the columns were known, also while this page was on its way, runs now.
        if (first && local.search) {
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
      noteSql(tile, "", filtered(base, excluded(tile)));
      countPending = true;
      want = { ...want, pagination: { ...want.pagination, pageIndex: 0 } };
      reload?.();
      await request(engine, current);
    } finally {
      if (current()) handle.update({ busy: false });
    }
  };
  fill.invalidate = fill.hide = () => void generation++;
  return fill;
}
