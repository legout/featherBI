export const manifest = { shell: 1 };
// featherBI default shell (contract v1, references/shell.md): the page chrome in DaisyUI markup. The renderer reaches it
// only through mount(); everything it paints arrives as plain values, every user gesture leaves as an action.
// Layout: one of the four designs of spec 0006 (`page.design`, DESIGNS below). classic-bi: header, section rail on the
// left when the config has sections, the tile canvas, and the filter panel docked on the right. Below `lg` every design
// stacks its tiles in config order and shows the filters as a disclosure above them.

const el = (tag, className, text) => {
  const node = document.createElement(tag);
  node.className = className;
  if (text != null) node.textContent = text;
  return node;
};
const svg = (tag, attributes, child) => {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  if (child) node.append(child);
  return node;
};
const NO_DATA_CLASS = "text-base-content/80";
const ICON = { class: "size-4", viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": "1.75", "stroke-linecap": "round" };
const sun = () => {
  const icon = svg("svg", { ...ICON, "aria-hidden": "true" }, svg("circle", { cx: 12, cy: 12, r: 4 }));
  icon.append(svg("path", { d: "M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" }));
  return icon;
};
const moon = () => svg("svg", { ...ICON, "stroke-linejoin": "round", "aria-hidden": "true" }, svg("path", { d: "M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z" }));
const chevron = () => svg("svg", { ...ICON, "stroke-linejoin": "round", "aria-hidden": "true" }, svg("path", { d: "M6 9l6 6 6-6" }));
// Tile size → columns of the canvas's 12-column grid, by the canvas's own width (it is narrower than the window by the
// rail and the panel; at least 34rem while they are docked). `large` is `wide` with a taller chart or grid.
// From `lg` (WIDE) a group's KPIs have their own row above its other tiles, one grid each. Below it the tiles lie in
// the group's column in config order and the grids are hidden: the document's order is the reading order at both widths.
const GRID = "grid grid-cols-12 gap-4";
const WIDE = "(min-width: 64rem)"; // Tailwind's `lg`
const STACK = "flex flex-col gap-4";
const SPAN = { small: "col-span-12 @md:col-span-6 @4xl:col-span-3", medium: "col-span-12 @lg:col-span-6", large: "col-span-12", wide: "col-span-12" };
const TILES = "@container min-w-0 flex-1";
const RAIL = "flex flex-wrap gap-1 px-4 pt-4 sm:px-6 lg:sticky lg:top-0 lg:w-44 lg:shrink-0 lg:flex-col lg:flex-nowrap lg:self-start lg:py-6 lg:pr-0";
const RAIL_ITEM = "btn btn-sm btn-ghost h-auto min-h-8 py-1 text-left lg:justify-start";

// A design is these class slots plus where its parts stand: `railTop` (the section rail is a strip under the header, not
// a column left of the tiles), `filtersTop` (the filters are a bar under the header, not a panel beside the tiles; the
// panel's side is in `side`), `context` (a second panel that takes the active filters and the header line) and `meta`
// (subtitle and header line sit beside the title, not under it). Colours, corners and the font of the three other
// designs are tokens in tools/app.css, which a `theme` overrides (spec 0006 §2).
const CLASSIC = {
  root: "flex min-h-screen flex-col", // the docked panel reaches the bottom of a short page
  header: "navbar flex-wrap bg-base-100 px-4 shadow-sm sm:px-6",
  title: "flex-1 text-lg font-semibold tracking-tight",
  frame: "flex flex-1 flex-col lg:flex-row",
  main: `${TILES} ${STACK} p-4 sm:p-6`,
  side: "border-base-300 bg-base-100 max-lg:order-first max-lg:border-b lg:w-64 lg:shrink-0 lg:border-l",
  sideBody: "flex flex-col gap-3 px-4 py-2 sm:px-6 lg:sticky lg:top-0 lg:max-h-screen lg:overflow-y-auto lg:px-4 lg:py-6",
  sideTitle: "text-sm font-semibold max-lg:hidden",
  bar: "grid grid-cols-2 gap-3 max-lg:hidden max-lg:pb-2 lg:grid-cols-1",
  field: "flex min-w-0 flex-col gap-1 text-xs",
  on: "", // added to the select of a dimension that has a value
  chips: "col-span-full flex flex-wrap items-center gap-2 empty:hidden",
  chip: "badge badge-neutral gap-1",
  reset: "btn btn-sm col-span-full",
  rail: RAIL,
  railItem: RAIL_ITEM,
  railOpen: " bg-base-100 shadow-sm",
  railClosed: " text-base-content/80",
  railJump: "",
  heading: "text-base font-semibold tracking-tight",
  panel: STACK, // a section: its title, its KPI row, its other tiles
  kpis: GRID,
  grid: GRID,
  span: SPAN,
  kpi: "stat rounded-box bg-base-100 shadow-sm",
  kpiValue: "stat-value tabular-nums",
  card: "card bg-base-100 shadow-sm",
  cardBody: "card-body gap-3 p-4",
  cardTitle: "card-title text-sm font-medium text-base-content/80",
  chart: "h-80",
  table: "h-80",
  tall: "h-80 @3xl:h-[28rem]",
};
const STRIP = "flex flex-wrap gap-x-5 gap-y-1 border-b border-base-300 px-4 sm:px-6";
const STRIP_ITEM = "-mb-px cursor-pointer border-b-2 py-2 text-sm";
const RULED = "rounded-box border-x-0 border-b-0 border-t-2 border-base-content aria-busy:border-dashed"; // also drops the stat's own divider
const CELL = "bg-base-100 ring-1 ring-base-300";
const DESIGNS = {
  "classic-bi": CLASSIC,
  // A market page: filters left, context right, ink-ruled blocks on paper. A rule says the state as well as the colour
  // does: solid for a settled tile, dashed while it loads, doubled around a filter that is set.
  "market-desk": {
    ...CLASSIC,
    header: "flex flex-wrap items-center gap-x-2 border-b-2 border-base-content px-4 py-3 sm:px-6",
    title: "flex-1 text-2xl font-bold tracking-tight",
    // From `lg` to `xl` two rails would leave the tiles one column: the context lies under the header there, across the
    // filter rail and the tiles (a grid: context in row 1, rail and tiles in row 2), so the tiles keep two columns.
    frame: "flex flex-1 flex-col lg:max-xl:grid lg:max-xl:grid-cols-[14rem_minmax(0,1fr)] lg:max-xl:grid-rows-[auto_1fr] xl:flex-row",
    main: `${CLASSIC.main} lg:max-xl:col-start-2 lg:max-xl:row-start-2`,
    side: "border-base-300 max-lg:order-first max-lg:border-b lg:order-first lg:w-56 lg:shrink-0 lg:border-r lg:max-xl:col-start-1 lg:max-xl:row-start-2",
    sideTitle: "text-sm font-bold max-lg:hidden",
    context: "border-base-300 max-xl:border-b max-lg:order-first max-lg:hidden lg:max-xl:col-span-2 lg:max-xl:row-start-1 xl:w-56 xl:shrink-0 xl:border-l", // narrow: opens with the filters
    reset: "btn btn-sm btn-outline col-span-full", // the panel has the page's colour: a filled button would not show
    on: " border-4 border-double border-base-content",
    chip: "badge h-auto gap-1 border-4 border-double border-base-content bg-transparent py-0.5",
    railTop: true,
    rail: STRIP,
    railItem: STRIP_ITEM,
    railOpen: " border-base-content font-bold",
    railClosed: " border-transparent text-base-content/80 hover:text-base-content",
    railJump: " border-transparent hover:border-base-content",
    heading: "text-xl font-bold tracking-tight",
    kpis: "grid grid-cols-12 gap-x-6 gap-y-4",
    grid: "grid grid-cols-12 gap-x-6 gap-y-5",
    span: { ...SPAN, small: "col-span-12 @md:col-span-6 @4xl:col-span-3", medium: "col-span-12 @2xl:col-span-6" }, // the canvas is narrow between two rails
    kpi: `stat px-0 py-2 ${RULED}`,
    kpiValue: "stat-value tabular-nums text-4xl",
    card: `card ${RULED}`,
    cardBody: "card-body gap-2 px-0 pb-2 pt-2",
    cardTitle: "card-title text-base font-bold",
    chart: "h-72",
    table: "h-64", // compact: a ranked table is read from its top
    tall: "h-80 @3xl:h-[30rem]",
    wideChart: "h-64 lg:max-xl:h-72", // compact as the tables; in the fold a wide chart has the height of a medium one and twice its width
  },
  // A timetable: one top bar of header and filters over a section rail and the board; the KPIs are its rows, label left,
  // figure right. The accent marks the title and nothing else.
  "timetable-board": {
    ...CLASSIC,
    header: "navbar flex-wrap border-b-4 border-base-content bg-base-100 px-4 sm:px-6",
    title: "flex-1 text-xl font-bold tracking-tight before:mr-3 before:inline-block before:size-3 before:bg-accent before:content-['']",
    filtersTop: true,
    side: "border-b border-base-300 bg-base-100",
    sideBody: "flex flex-col gap-3 px-4 py-2 sm:px-6 lg:py-3",
    sideTitle: "sr-only",
    bar: "grid grid-cols-2 gap-3 max-lg:hidden max-lg:pb-2 lg:flex lg:flex-wrap lg:items-end",
    field: "flex min-w-0 flex-col gap-1 text-xs lg:w-44",
    chips: "col-span-full flex flex-wrap items-center gap-2 empty:hidden lg:order-last lg:min-h-8",
    railItem: `${RAIL_ITEM} rounded-none`,
    railOpen: " bg-neutral text-neutral-content",
    heading: "text-lg font-bold tracking-tight",
    kpis: "grid grid-cols-12 gap-x-8 border-t-2 border-base-content bg-base-100 px-4",
    span: { ...SPAN, small: "col-span-12 @3xl:col-span-6" },
    kpi: "stat grid-cols-[1fr_auto] items-center rounded-box border-x-0 border-t-0 border-b border-solid border-base-300 bg-base-100 px-0 py-2 max-lg:px-4",
    kpiValue: "stat-value col-start-2 row-span-3 row-start-1 text-right text-4xl tabular-nums",
    card: "card border border-base-300 bg-base-100",
    cardTitle: "card-title border-b border-base-300 pb-2 text-sm font-bold",
  },
  // The layout grid drawn: every part is a cell with a hairline around it, flush with its neighbours; the title cell is
  // the one filled plane.
  "visible-grid": {
    ...CLASSIC,
    root: "flex min-h-screen flex-col gap-px",
    header: `flex flex-wrap items-center gap-x-2 pr-4 [&>.fb-logo]:ml-4 max-lg:[&>.fb-logo]:my-2 ${CELL}`, // a theme logo keeps off the cell's edges
    title: "flex items-end self-stretch bg-primary px-4 py-5 text-2xl font-bold tracking-tight text-primary-content max-lg:-mr-4 max-lg:w-[calc(100%+1rem)] sm:px-6 lg:w-64 lg:shrink-0", // narrow: over the header's right padding, edge to edge
    meta: "min-w-0 flex-1 px-4 py-2 max-lg:px-0 max-lg:pl-4 sm:max-lg:pl-6",
    frame: "flex flex-1 flex-col gap-px lg:flex-row",
    main: `${TILES} flex flex-col gap-px`,
    side: `max-lg:order-first lg:order-first lg:w-64 lg:shrink-0 ${CELL}`,
    sideTitle: "text-sm font-bold max-lg:hidden",
    railTop: true,
    rail: "flex flex-wrap gap-px",
    railItem: "cursor-pointer px-6 py-3 text-sm font-bold ring-1 ring-base-300",
    railOpen: " bg-base-content text-base-100",
    railClosed: " bg-base-100 hover:bg-base-200",
    railJump: " bg-base-100 hover:bg-base-200",
    heading: `px-4 py-3 text-lg font-bold tracking-tight ${CELL}`,
    panel: "flex flex-col gap-px",
    kpis: "fb-columns grid grid-cols-12 gap-px",
    grid: "fb-columns grid grid-cols-12 gap-px",
    span: { ...SPAN, small: "col-span-12 @md:col-span-6 @5xl:col-span-3" },
    kpi: `stat min-h-40 content-between rounded-box border-0 p-4 ${CELL}`,
    kpiValue: "stat-value text-4xl tabular-nums tracking-tight",
    card: `card ${CELL}`,
    cardTitle: "card-title text-sm font-bold",
  },
};

export function mount(root, page, actions) {
  const D = DESIGNS[page.design] ?? CLASSIC;
  if (D !== CLASSIC) document.documentElement.dataset.design = page.design; // the design's tokens (tools/app.css)
  root.className = D.root;
  // Header: logo, title, Explore, "Data available until", theme toggle, subtitle and header line.
  const header = root.appendChild(el("header", D.header));
  if (page.logo) header.append(Object.assign(el("img", "fb-logo"), { src: page.logo, alt: "" }));
  const h1 = header.appendChild(el("h1", D.title, page.title));
  const meta = D.meta ? header.appendChild(el("div", D.meta)) : null;
  const launcher = page.exploreTable == null ? null : header.appendChild(el("button", "btn btn-sm btn-ghost", "Explore"));
  if (launcher) {
    launcher.hidden = true;
    launcher.onclick = () => actions.openExplore();
  }
  const toggle = header.appendChild(el("label", "flex items-center gap-2"));
  const checkbox = Object.assign(el("input", "toggle toggle-sm theme-controller"), { type: "checkbox", id: "theme", value: "night" });
  checkbox.setAttribute("aria-label", "Dark theme");
  toggle.append(sun(), checkbox, moon());
  toggle.hidden = !page.canToggleTheme;
  checkbox.onchange = () => actions.theme(checkbox.checked);
  if (page.subtitle != null) (meta ?? header).append(el("p", `${meta ? "" : "w-full "}text-base-content/80 text-sm`, page.subtitle));
  if (page.headerLine != null && !D.context) (meta ?? header).append(el("p", `${meta ? "" : "w-full "}text-base-content/80 text-xs`, page.headerLine));

  // In the DOM as on a wide screen: rail, canvas, panel. Below `lg` the panel moves above them as a disclosure.
  const frame = root.appendChild(el("div", D.frame));
  const main = frame.appendChild(el("main", D.main));
  const side = el("aside", D.side);
  if (D.filtersTop) frame.before(side);
  else frame.append(side);
  side.setAttribute("aria-label", "Filters");
  const sideBody = side.appendChild(el("div", D.sideBody));
  const disclosure = sideBody.appendChild(el("button", "btn btn-sm btn-ghost w-full justify-between lg:hidden"));
  const disclosureLabel = disclosure.appendChild(el("span", "", "Filters"));
  const arrow = disclosure.appendChild(chevron());
  sideBody.append(el("h2", D.sideTitle, "Filters"));
  const bar = sideBody.appendChild(el("div", D.bar));
  bar.id = "filters";
  disclosure.type = "button";
  disclosure.setAttribute("aria-controls", D.context ? `${bar.id} context` : bar.id);
  disclosure.setAttribute("aria-expanded", "false");
  let context = null;
  disclosure.onclick = () => {
    const open = bar.classList.toggle("max-lg:hidden") === false;
    context?.classList.toggle("max-lg:hidden", !open);
    disclosure.setAttribute("aria-expanded", open);
    arrow.classList.toggle("rotate-180", open);
  };
  // The context panel: which filters are set, and the header line, one part a line.
  let activeFilters = null;
  if (D.context) {
    context = frame.appendChild(el("aside", D.context));
    context.id = "context";
    context.setAttribute("aria-label", "Context");
    // A column in the rail; from `lg` to `xl` one row under the header.
    const body = context.appendChild(el("div", "flex flex-col gap-4 px-4 py-2 text-xs sm:px-6 lg:max-xl:flex-row lg:max-xl:flex-wrap lg:max-xl:gap-x-10 lg:max-xl:gap-y-1 lg:max-xl:py-3 xl:sticky xl:top-0 xl:px-4 xl:py-6"));
    body.append(el("h2", `${D.sideTitle} lg:max-xl:sr-only`, "Context"));
    const block = (title, ...nodes) => {
      const section = body.appendChild(el("section", "flex flex-col items-start gap-1 lg:max-xl:flex-row lg:max-xl:flex-wrap lg:max-xl:items-center lg:max-xl:gap-x-3"));
      section.append(el("h3", "font-bold", title), ...nodes);
    };
    activeFilters = el("div", "contents");
    block("Active filters", activeFilters);
    if (page.headerLine != null) block("Data", ...page.headerLine.split(" · ").map(part => el("p", "text-base-content/80", part)));
  }
  const notice = (kind, message) => {
    const box = el("div", kind === "warning" ? "alert alert-warning" : "alert alert-error", message);
    box.setAttribute("role", "alert");
    main.prepend(box);
    return box;
  };

  // Groups: the page's two grids without sections; a titled group (stack) or a tab panel (tabs) per section.
  const tabbed = page.layout === "tabs";
  const level = page.layout === "stack" ? 3 : 2;
  const tabs = [];
  const panels = [];
  let openTab = 1;
  const slots = [];
  if (page.layout === "flat") {
    const kpis = main.appendChild(el("section", D.kpis));
    const tiles = main.appendChild(el("section", D.grid));
    [kpis.id, tiles.id] = ["kpis", "tiles"];
    kpis.setAttribute("aria-label", "Key figures");
    tiles.setAttribute("aria-label", "Charts and notes");
    slots.push({ kpis, tiles, boxes: [] });
  } else {
    // The section rail: the tab list (tabs), or buttons that jump to a section (stack).
    const rail = el(tabbed ? "div" : "nav", D.rail);
    rail.setAttribute("aria-label", "Sections");
    (D.railTop ? frame : main).before(rail);
    if (tabbed) {
      rail.setAttribute("role", "tablist");
      // Arrow keys move to the neighbouring tab (around the ends; the rail is a column or a row), Home and End to the first and last.
      rail.onkeydown = event => {
        const [back, on] = [openTab - 1 || tabs.length, (openTab % tabs.length) + 1];
        const to = { ArrowLeft: back, ArrowUp: back, ArrowRight: on, ArrowDown: on, Home: 1, End: tabs.length }[event.key];
        if (!to) return;
        event.preventDefault();
        actions.tab(to);
      };
    }
    for (const [s, group] of page.groups.entries()) {
      const panel = el("section", D.panel);
      const label = tabbed ? el("button", "", group.title) : el("h2", D.heading, group.title);
      label.id = `section-${s}-title`;
      panel.setAttribute("aria-labelledby", label.id);
      if (tabbed) {
        panel.id = `section-${s}`;
        panel.setAttribute("role", "tabpanel");
        label.type = "button";
        label.setAttribute("role", "tab");
        label.setAttribute("aria-controls", panel.id);
        label.onclick = () => actions.tab(s + 1);
        rail.append(label);
        tabs.push(label);
      } else {
        if (s) panel.style.marginTop = "2rem"; // more room above a section title than under it
        panel.append(label);
        label.tabIndex = -1;
        const jump = rail.appendChild(el("button", D.railItem + D.railJump, group.title));
        jump.type = "button";
        // Not a link: the URL hash is the filter state.
        jump.onclick = () => {
          label.focus({ preventScroll: true });
          panel.scrollIntoView();
        };
      }
      // A section's KPIs sit in their own row at its top, as on a page without sections.
      const has = kpi => group.tiles.some(tile => (tile.type === "kpi") === kpi);
      slots.push({ kpis: has(true) ? panel.appendChild(el("div", D.kpis)) : null, tiles: has(false) ? panel.appendChild(el("div", D.grid)) : null, boxes: [] });
      main.append(panel);
      panels.push(panel);
    }
  }

  // Tiles: a KPI card or a card around the renderer's host, each with one handle in config order.
  const handles = [];
  let index = 0;
  for (const [s, group] of page.groups.entries()) {
    for (const tile of group.tiles) {
      const i = index++;
      const kpi = tile.type === "kpi";
      const box = el("div", `${kpi ? D.kpi : D.card} ${D.span[tile.size] ?? D.span.medium}`);
      const height = tile.size === "large" ? D.tall : tile.type === "table" ? D.table : (tile.size === "wide" && D.wideChart) || D.chart;
      const title = el(kpi ? "div" : `h${level}`, kpi ? "stat-title text-base-content/80" : D.cardTitle, tile.title);
      title.id = `tile-${i}-title`;
      box.setAttribute("role", "group");
      box.setAttribute("aria-labelledby", title.id);
      let error = null; // one alert per tile, in today's place for a tile failure: the top of the page
      const common = patch => {
        if ("title" in patch) title.textContent = patch.title;
        if ("error" in patch) {
          if (patch.error == null) error = (error?.remove(), null);
          else if (error) error.textContent = patch.error;
          else error = notice("error", patch.error);
        }
        if (patch.busy === true) box.setAttribute("aria-busy", "true");
      };
      if (kpi) {
        const value = el("div", `${D.kpiValue} skeleton w-40 text-transparent`, "0");
        const delta = el("div", "stat-desc text-sm text-base-content/80 tabular-nums");
        box.append(title, value, delta);
        if (tile.note != null) box.append(el("div", "text-xs text-base-content/80", tile.note));
        const line = svg("polyline", { fill: "none", stroke: "currentColor", "stroke-width": 2, "stroke-linejoin": "round", "stroke-linecap": "round", "vector-effect": "non-scaling-stroke" });
        if (tile.hasSpark) box.append(svg("svg", { class: "mt-1 h-8 w-full text-primary", viewBox: "0 0 100 24", preserveAspectRatio: "none", "aria-hidden": "true" }, line));
        slots[s].boxes.push(box);
        handles.push({
          host: null,
          update(patch) {
            common(patch);
            if (patch.kpi) {
              value.className = D.kpiValue;
              value.textContent = patch.kpi.value;
              delta.textContent = patch.kpi.delta;
              line.setAttribute("points", patch.kpi.points);
            }
            if (patch.busy === false) box.removeAttribute("aria-busy");
          },
        });
        continue;
      }
      const inner = el("div", D.cardBody);
      const body = el("div", { echarts: `skeleton relative ${height}`, pivot: "w-full text-sm", table: `${height} w-full` }[tile.type] ?? "max-w-prose space-y-2 text-sm leading-relaxed");
      // The host is the renderer's: a chart and a pivot table get their own node, a grid and a text tile the body itself.
      let host = body;
      let empty = null;
      if (tile.type === "echarts") {
        host = body.appendChild(el("div", "size-full"));
        empty = body.appendChild(el("p", `absolute inset-0 grid place-items-center text-sm ${NO_DATA_CLASS}`));
      } else if (tile.type === "pivot") {
        body.style.overflowX = "auto";
        host = body.appendChild(el("div", ""));
        empty = body.appendChild(el("p", NO_DATA_CLASS));
      }
      if (empty) empty.hidden = true;
      inner.append(title, body);
      box.append(inner);
      slots[s].boxes.push(box);
      handles.push({
        host,
        update(patch) {
          common(patch);
          if (empty && "empty" in patch) {
            empty.hidden = patch.empty == null;
            empty.textContent = patch.empty ?? "";
          }
          if (patch.busy === false) {
            body.classList.remove("skeleton");
            box.removeAttribute("aria-busy");
          }
        },
      });
    }
  }

  // The same tile nodes are moved, never rebuilt: the renderer's hosts and the handles stay.
  const wide = matchMedia(WIDE);
  const place = () => {
    for (const { kpis, tiles, boxes } of slots) {
      const grids = [kpis, tiles].filter(Boolean);
      for (const grid of grids) grid.hidden = !wide.matches;
      if (wide.matches) for (const box of boxes) (box.classList.contains("stat") ? kpis : tiles).append(box);
      else grids[0].before(...boxes);
    }
  };
  wide.addEventListener("change", place);
  place();

  // Explore: the launcher in the header, a modal dialog with the renderer's viewer host.
  let dialog = null;
  let exploreHost = null;
  if (launcher) {
    dialog = root.appendChild(el("dialog", "rounded-box bg-base-100 shadow-sm"));
    dialog.setAttribute("aria-label", `Explore ${page.exploreTable}`);
    dialog.style.cssText = "width:95vw;height:90vh;max-width:none;max-height:none;margin:auto;padding:0"; // preflight drops the dialog's centring
    const close = el("button", "btn btn-sm btn-ghost", "Close");
    close.onclick = () => actions.closeExplore();
    dialog.oncancel = event => {
      event.preventDefault();
      actions.closeExplore();
    };
    const head = el("div", "flex items-center gap-3 px-4");
    head.append(el("h2", "flex-1 text-sm font-semibold", `Explore: ${page.exploreTable}`), close);
    exploreHost = el("div", "");
    exploreHost.style.height = "calc(100% - 3rem)";
    dialog.append(head, exploreHost);
  }

  let until = null;
  let progress = null;
  return {
    tiles: handles,
    exploreHost,
    filters({ dims, from, to }) {
      bar.replaceChildren();
      const active = Object.keys(dims).length;
      disclosureLabel.textContent = active ? `Filters (${active})` : "Filters"; // the closed panel still says that filters apply
      const field = (label, control) => {
        const wrap = el("label", D.field);
        wrap.append(el("span", "text-base-content/80", label), control);
        bar.append(wrap);
      };
      for (const { name, options } of page.dimensions) {
        const select = el("select", `select select-sm w-full${Object.hasOwn(dims, name) ? D.on : ""}`);
        select.append(new Option("All", ""));
        for (const v of options) select.append(new Option(v, v));
        // By position, not by DOM string: an option may be "" or print like another value.
        select.selectedIndex = Object.hasOwn(dims, name) ? options.findIndex(v => Object.is(v, dims[name])) + 1 : 0;
        select.onchange = () => actions.dim(name, select.selectedIndex === 0 ? null : options[select.selectedIndex - 1]);
        field(name, select);
      }
      if (page.hasDate) {
        for (const [key, value] of [["from", from], ["to", to]]) {
          const input = el("input", "input input-sm w-full");
          input.type = "date";
          input.value = value ?? "";
          input.onchange = () => actions.date(key, input.value || null);
          field(key === "from" ? "From" : "To", input);
        }
      }
      const chips = el("div", D.chips);
      chips.setAttribute("aria-label", "Active filters");
      for (const [name, value] of Object.entries(dims)) {
        const chip = el("span", D.chip, `${name}: ${value}`);
        const x = el("button", "cursor-pointer", "×");
        x.setAttribute("aria-label", `Clear ${name}`);
        x.onclick = () => actions.dim(name, null);
        chip.append(x);
        chips.append(chip);
      }
      const reset = el("button", D.reset, "Reset");
      reset.onclick = () => actions.reset();
      // The date range is a filter too: the rail never says "None" over a narrowed period.
      const dates = from ?? to ? el("p", "", `Dates ${from ?? "…"} – ${to ?? "…"}`) : null;
      if (activeFilters) activeFilters.replaceChildren(...(active || dates ? [chips, dates].filter(Boolean) : [el("p", "text-base-content/80", "None")]));
      else bar.append(chips);
      bar.append(reset);
    },
    tab(n, focus) {
      if (!tabbed) return;
      openTab = n;
      for (const [s, tab] of tabs.entries()) {
        const open = s === n - 1;
        panels[s].hidden = !open;
        tab.setAttribute("aria-selected", open);
        tab.tabIndex = open ? 0 : -1; // roving focus: the tab list is one stop in the page's Tab order
        tab.className = D.railItem + (open ? D.railOpen : D.railClosed);
      }
      if (focus === true) tabs[n - 1].focus();
    },
    theme(dark) {
      checkbox.checked = dark;
    },
    explore(phase) {
      if (!launcher) return;
      launcher.hidden = phase === "hidden";
      launcher.disabled = phase === "loading";
      if (phase === "loading" || phase === "open") {
        if (!dialog.open) dialog.showModal();
      } else if (dialog.open) dialog.close();
      // The previous open's rows stay hidden until this open's view is drawn; laid out, so the grid redraws.
      exploreHost.style.visibility = phase === "open" ? "visible" : "hidden";
    },
    remote(text, loading) {
      if (text == null) until = (until?.remove(), null);
      else {
        until ??= el("p", "px-3 text-right text-xs text-base-content/80");
        until.textContent = text;
        if (!until.isConnected) (launcher ?? h1).after(until);
      }
      if (loading == null) progress = (progress?.box.remove(), null);
      else {
        if (!progress) {
          progress = { box: el("div", "space-y-1"), label: el("p", "text-sm text-base-content/80 tabular-nums"), bar: el("progress", "progress progress-primary w-full") };
          progress.bar.setAttribute("aria-label", "Loading data");
          progress.box.append(progress.label, progress.bar);
          main.prepend(progress.box);
        }
        const mb = bytes => (bytes / 2 ** 20).toFixed(1);
        progress.label.textContent = `Loading data ${mb(loading.loaded)} / ${mb(loading.total)} MB`;
        progress.bar.max = loading.total;
        progress.bar.value = loading.loaded;
      }
    },
    alert(kind, message) {
      notice(kind, message);
    },
  };
}
