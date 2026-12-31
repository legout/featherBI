export const manifest = { shell: 7 };
// featherBI default shell (contract v7, references/shell.md): the page chrome in DaisyUI markup. The renderer reaches it
// only through mount(); everything it paints arrives as plain values, every user gesture leaves as an action.
// Layout: one of the designs of specs 0006 and 0017 (`page.design`, DESIGNS below). classic-bi: header, section rail on the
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
// An option as the viewer reads it: an empty string still needs a name.
// Spec 0018 §5: the page's own words, by key, from `page.labels` (set in mount); `{slot}` filled from `slots`.
let labels = {};
const say = (key, slots = {}) => (labels[key] ?? key).replace(/\{(\w+)\}/g, (whole, name) => (Object.hasOwn(slots, name) ? String(slots[name]) : whole));
const optionText = value => (value === "" ? say("emptyValue") : String(value));
const ICON = { class: "size-4", viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": "1.75", "stroke-linecap": "round" };
const sun = () => {
  const icon = svg("svg", { ...ICON, "aria-hidden": "true" }, svg("circle", { cx: 12, cy: 12, r: 4 }));
  icon.append(svg("path", { d: "M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" }));
  return icon;
};
const moon = () => svg("svg", { ...ICON, "stroke-linejoin": "round", "aria-hidden": "true" }, svg("path", { d: "M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z" }));
const chevron = () => svg("svg", { ...ICON, "stroke-linejoin": "round", "aria-hidden": "true" }, svg("path", { d: "M6 9l6 6 6-6" }));
// A small icon button with an accessible name; `d` points the arrow (spec 0016 §2).
const iconButton = (name, d) => {
  const button = el("button", "btn btn-ghost btn-sm btn-square");
  button.type = "button";
  button.setAttribute("aria-label", name);
  button.append(svg("svg", { ...ICON, "stroke-linejoin": "round", "aria-hidden": "true" }, svg("path", { d })));
  return button;
};
const [LEFT, RIGHT] = ["M15 6l-6 6 6 6", "M9 6l6 6-6 6"];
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
  header: "flex flex-col gap-2 bg-base-100 px-4 py-4 shadow-sm sm:px-6 lg:py-5",
  title: "min-w-0 font-semibold tracking-tight wrap-break-word",
  frame: "flex flex-1 flex-col lg:flex-row",
  main: `${TILES} ${STACK} p-4 sm:p-6`,
  side: "border-base-300 bg-base-100 max-lg:order-first max-lg:border-b lg:w-64 lg:shrink-0 lg:border-l",
  sideBody: "flex flex-col gap-3 px-4 py-2 sm:px-6 lg:sticky lg:top-0 lg:max-h-screen lg:overflow-y-auto lg:px-4 lg:py-6",
  sideTitle: "text-sm font-semibold max-lg:hidden",
  bar: "grid grid-cols-2 gap-3 max-lg:hidden max-lg:pb-2 lg:grid-cols-1",
  field: "flex min-w-0 flex-col gap-1 text-xs",
  on: "", // added to the control of a dimension that has a value
  chips: "col-span-full flex flex-wrap items-center gap-2 empty:hidden",
  chip: "badge badge-neutral h-auto max-w-full min-w-0 gap-1 whitespace-normal wrap-anywhere",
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
  kpiValue: "stat-value min-w-0 whitespace-normal leading-tight tabular-nums wrap-anywhere",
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
// The title's size per `header.title` (spec 0016 §1); `medium` is the size before 0016.
const TITLE_SIZE = { medium: "text-lg", large: "text-2xl", "x-large": "text-3xl" };
const DESIGNS = {
  "classic-bi": CLASSIC,
  // A market page: filters left, context right, ink-ruled blocks on paper. A rule says the state as well as the colour
  // does: solid for a settled tile, dashed while it loads, doubled around a filter that is set.
  "market-desk": {
    ...CLASSIC,
    header: "flex flex-col gap-2 border-b-2 border-base-content px-4 py-4 sm:px-6 lg:py-5",
    title: "min-w-0 font-bold tracking-tight wrap-break-word",
    // From `lg` to `xl` two rails would leave the tiles one column: the context lies under the header there, across the
    // filter rail and the tiles (a grid: context in row 1, rail and tiles in row 2), so the tiles keep two columns.
    frame: "flex flex-1 flex-col lg:max-xl:grid lg:max-xl:grid-cols-[14rem_minmax(0,1fr)] lg:max-xl:grid-rows-[auto_1fr] xl:flex-row",
    main: `${CLASSIC.main} lg:max-xl:col-start-2 lg:max-xl:row-start-2`,
    side: "border-base-300 max-lg:order-first max-lg:border-b lg:order-first lg:w-56 lg:shrink-0 lg:border-r lg:max-xl:col-start-1 lg:max-xl:row-start-2",
    sideTitle: "text-sm font-bold max-lg:hidden",
    context: "border-base-300 max-xl:border-b max-lg:order-first max-lg:hidden lg:max-xl:col-span-2 lg:max-xl:row-start-1 xl:w-56 xl:shrink-0 xl:border-l", // narrow: opens with the filters
    reset: "btn btn-sm btn-outline col-span-full", // the panel has the page's colour: a filled button would not show
    on: " border-4 border-double border-base-content",
    chip: "badge h-auto max-w-full min-w-0 gap-1 border-4 border-double border-base-content bg-transparent py-0.5 whitespace-normal wrap-anywhere",
    railTop: true,
    rail: STRIP,
    railItem: STRIP_ITEM,
    railOpen: " border-base-content font-bold",
    railClosed: " border-transparent text-base-content/80 hover:text-base-content",
    railJump: " border-transparent hover:border-base-content",
    heading: "text-xl font-bold tracking-tight",
    kpis: "grid grid-cols-12 gap-x-6 gap-y-4 @max-md:gap-x-2",
    grid: "grid grid-cols-12 gap-x-6 gap-y-5 @max-md:gap-x-2",
    span: { ...SPAN, small: "col-span-12 @md:col-span-6 @4xl:col-span-3", medium: "col-span-12 @2xl:col-span-6" }, // the canvas is narrow between two rails
    kpi: `stat px-0 py-2 ${RULED}`,
    kpiValue: "stat-value min-w-0 whitespace-normal leading-tight text-4xl tabular-nums wrap-anywhere",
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
    header: "flex flex-col gap-2 border-b-4 border-base-content bg-base-100 px-4 py-4 sm:px-6 lg:py-5",
    title: "min-w-0 font-bold tracking-tight wrap-break-word before:mr-3 before:inline-block before:size-3 before:bg-accent before:align-middle before:content-['']",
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
    kpi: "stat grid-cols-[minmax(0,1fr)_auto] items-center rounded-box border-x-0 border-t-0 border-b border-solid border-base-300 bg-base-100 px-0 py-2 max-lg:px-4",
    kpiValue: "stat-value col-start-2 row-span-3 row-start-1 min-w-0 whitespace-normal leading-tight text-right text-4xl tabular-nums wrap-anywhere",
    card: "card border border-base-300 bg-base-100",
    cardTitle: "card-title border-b border-base-300 pb-2 text-sm font-bold",
  },
  // The layout grid drawn: every part is a cell with a hairline around it, flush with its neighbours; the title cell is
  // the one filled plane.
  "visible-grid": {
    ...CLASSIC,
    root: "flex min-h-screen flex-col gap-px",
    header: `flex flex-wrap items-stretch gap-x-2 pr-4 ${CELL}`,
    identity: "flex min-w-0 items-center gap-x-3 pl-4 max-lg:w-full max-lg:py-2 lg:contents", // a theme logo keeps off the cell's edges
    title: "flex items-end self-stretch bg-primary px-4 py-5 font-bold tracking-tight text-primary-content max-lg:-ml-4 max-lg:-mr-4 max-lg:w-[calc(100%+2rem)] sm:px-6 lg:w-64 lg:shrink-0", // narrow: edge to edge over the header's padding
    meta: "flex min-w-0 flex-1 flex-col justify-center gap-2 px-4 py-3 max-lg:px-0 max-lg:pl-4 sm:max-lg:pl-6",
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
    kpiValue: "stat-value min-w-0 whitespace-normal leading-tight text-4xl tabular-nums tracking-tight wrap-anywhere",
    card: `card ${CELL}`,
    cardTitle: "card-title text-sm font-bold",
  },
  // A document (spec 0017 §2): one reading column in config order on the tile surface, the filters one line under the
  // header. Text is body copy at reading size; figures stand without a card; a group's KPIs are one line of figures.
  report: {
    ...CLASSIC,
    root: "flex min-h-screen flex-col bg-base-100",
    header: "mx-auto flex w-full max-w-4xl flex-col gap-2 px-4 pt-8 pb-4 sm:px-6",
    title: "min-w-0 font-bold tracking-tight wrap-break-word",
    filtersTop: true,
    side: "fb-noprint-controls mx-auto w-full max-w-4xl border-y border-base-300",
    sideBody: "flex flex-col gap-3 px-4 py-2 sm:px-6 lg:py-3",
    sideTitle: "sr-only",
    bar: "grid grid-cols-2 gap-3 max-lg:hidden max-lg:pb-2 lg:flex lg:flex-wrap lg:items-end",
    field: "flex min-w-0 flex-col gap-1 text-xs lg:w-44",
    chips: "col-span-full flex flex-wrap items-center gap-2 empty:hidden lg:order-last lg:w-full",
    frame: "mx-auto flex w-full max-w-4xl flex-1 flex-col xl:flex-row",
    main: `${TILES} flex flex-col gap-8 px-4 py-8 sm:px-6`,
    column: true, // no KPI row and no grid on a desktop: the tiles stay in config order (spec 0017 §2)
    rail: "flex flex-col gap-1 px-4 pt-8 text-sm max-xl:hidden xl:sticky xl:top-0 xl:-ml-48 xl:w-48 xl:shrink-0 xl:self-start", // in the left margin: header, filters and column keep one left edge
    railItem: "cursor-pointer rounded-field px-2 py-1 text-left",
    railOpen: " font-semibold",
    railClosed: " text-base-content/80 hover:text-base-content",
    railJump: " text-base-content/80 hover:text-base-content",
    railTabs: "mx-auto flex w-full max-w-4xl flex-wrap gap-x-5 gap-y-1 border-b border-base-300 px-4 sm:px-6", // `layout: tabs`: a strip above the column
    heading: "text-2xl font-bold tracking-tight",
    panel: "flex flex-col gap-8",
    figures: "flex flex-wrap gap-x-10 gap-y-4 border-y border-base-300 py-4", // a run of KPIs
    kpi: "fb-keep flex min-w-0 flex-col gap-0.5",
    kpiValue: "min-w-0 text-3xl leading-tight font-semibold tabular-nums wrap-anywhere",
    card: "fb-keep",
    cardBody: "flex flex-col gap-3",
    cardTitle: "text-base font-semibold",
    text: "fb-prose max-w-[72ch] space-y-4 text-lg leading-relaxed wrap-anywhere",
    span: { small: "", medium: "", large: "", wide: "" },
  },
  // Looking things up (spec 0017 §3): the first table of a group is the main surface, full width and as tall as the
  // window allows; KPIs a compact row above it, other tiles below; filters on the left; Query docked beside it.
  explorer: {
    ...CLASSIC,
    side: "border-base-300 bg-base-100 max-lg:order-first max-lg:border-b lg:order-first lg:w-56 lg:shrink-0 lg:border-r",
    main: `${TILES} flex flex-col gap-3 p-4 sm:p-6`,
    lead: "flex flex-col empty:hidden", // the main table's slot, between the KPI row and the other tiles
    chipsTop: true, // the active filters stand above the tiles, not in the panel
    keepFilters: true, // the filter panel stays open beside an open Query dock
    kpis: "grid grid-cols-12 gap-3",
    grid: "grid grid-cols-12 gap-3",
    kpi: "stat rounded-box bg-base-100 px-4 py-2 shadow-sm",
    kpiValue: "stat-value min-w-0 whitespace-normal text-2xl leading-tight tabular-nums wrap-anywhere",
    cardBody: "card-body gap-2 p-3",
    leadTable: "h-[max(28rem,calc(100vh-17rem))] w-full",
  },
};

export function mount(root, page, actions) {
  labels = page.labels ?? {};
  const D = DESIGNS[page.design] ?? CLASSIC;
  const leads = new Set(D.lead ? page.groups.map(group => group.tiles.find(tile => tile.type === "table")).filter(Boolean) : []);
  // The data-derived parts of `page`: view.data() replaces them when the viewer opens data (contract v6).
  const live = { dimensions: page.dimensions, ranges: page.ranges, defaultDates: page.defaultDates, status: page.status, headerLine: page.headerLine };
  if (D !== CLASSIC) document.documentElement.dataset.design = page.design; // the design's tokens (tools/app.css)
  root.className = D.root;
  if (D.column) document.documentElement.dataset.print = "document"; // print rules in tools/app.css
  const status = root.appendChild(el("div", "sr-only"));
  status.setAttribute("role", "status");
  // Header (spec 0016 §1): three tiers. Identity: logo, title and the controls on one line; then the subtitle; then the data
  // status as label-value pairs. `visible-grid` puts the title on its plane and the two lower tiers beside it (`meta`).
  const header = root.appendChild(el("header", D.header));
  const identity = header.appendChild(el("div", D.identity ?? "flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2"));
  if (page.logo) identity.append(Object.assign(el("img", "fb-logo"), { src: page.logo, alt: "" }));
  identity.appendChild(el("h1", `${D.title} ${TITLE_SIZE[page.header?.title] ?? TITLE_SIZE.large}`, page.title));
  const meta = D.meta ? header.appendChild(el("div", D.meta)) : null;
  const headerControls = (D.meta ? header : identity).appendChild(el("div", "ml-auto flex max-w-full flex-wrap items-center justify-end gap-2 self-center"));
  // Open data (spec 0015 §3): one source opens its file chooser directly, several give a small menu named by label. The
  // file inputs are hidden; the buttons are the controls. `view.opening` disables a source while its files are read.
  const openers = new Map();
  if (page.open?.length) {
    const group = headerControls.appendChild(el("div", "relative"));
    const choose = page.open.map(({ name, label, accept, multiple }) => {
      const input = Object.assign(el("input", "hidden"), { type: "file", multiple, accept });
      input.setAttribute("aria-label", say("openDataFor", { label }));
      input.tabIndex = -1;
      input.onchange = () => {
        const files = [...input.files];
        input.value = ""; // the same file can be opened again
        if (files.length) actions.openData(name, files);
      };
      group.append(input);
      return input;
    });
    const many = page.open.length > 1;
    const button = group.appendChild(el("button", "btn btn-sm btn-ghost", say("openData")));
    button.type = "button";
    let menu = null;
    if (many) {
      button.setAttribute("aria-haspopup", "menu");
      button.setAttribute("aria-expanded", "false");
      menu = group.appendChild(el("div", "m-0 w-max flex-col gap-1 rounded-box border border-base-300 bg-base-100 p-2 text-sm text-base-content shadow-md open:flex"));
      menu.setAttribute("role", "menu");
      menu.setAttribute("aria-label", say("openData"));
      menu.popover = "auto";
      menu.style.maxWidth = "min(20rem, calc(100vw - 1rem))";
      button.popoverTargetElement = menu;
      menu.addEventListener("toggle", event => button.setAttribute("aria-expanded", event.newState === "open"));
      // Placed once it is open (a hidden popover has no size): under the button, inside the window, wrapping long labels.
      menu.addEventListener("toggle", event => {
        if (event.newState !== "open") return;
        const at = button.getBoundingClientRect();
        Object.assign(menu.style, { inset: "auto", top: `${at.bottom + 4}px`, left: `${Math.max(8, Math.min(at.left, innerWidth - menu.offsetWidth - 8))}px` });
      });
    }
    // A busy source ignores its control (aria-disabled, so a focused control keeps the focus).
    const busy = new Set();
    page.open.forEach(({ name, label }, i) => {
      const item = many ? menu.appendChild(el("button", "btn btn-sm btn-ghost h-auto min-h-8 justify-start py-1 text-left whitespace-normal wrap-anywhere", label)) : button;
      item.type = "button";
      if (many) item.setAttribute("role", "menuitem");
      item.onclick = () => {
        if (many) menu.hidePopover();
        if (!busy.has(name)) choose[i].click();
      };
      openers.set(name, { item, label, busy });
    });
    openers.button = button;
  }
  // Query: the launcher in the header (hidden until the renderer says the panel is ready), a pane with the renderer's panel host.
  const launcher = page.query ? headerControls.appendChild(el("button", "btn btn-sm btn-ghost", say("query"))) : null;
  if (launcher) {
    launcher.hidden = true;
    launcher.onclick = () => actions.openQuery();
  }
  const toggle = headerControls.appendChild(el("label", "flex items-center gap-2"));
  const checkbox = Object.assign(el("input", "toggle toggle-sm theme-controller"), { type: "checkbox", id: "theme", value: "night" });
  checkbox.setAttribute("aria-label", say("darkTheme"));
  toggle.append(sun(), checkbox, moon());
  toggle.hidden = !page.canToggleTheme;
  checkbox.onchange = () => actions.theme(checkbox.checked);
  const lower = meta ?? header;
  if (page.subtitle != null) lower.append(el("p", "text-sm text-base-content/80", page.subtitle));
  const statusMode = page.header?.status ?? "row";
  // The header's data status, painted again by view.data() after an open.
  const statusHost = lower.appendChild(el("div", "contents"));
  const paintStatus = () => {
    statusHost.replaceChildren();
    if (live.headerLine != null && !D.context && statusMode === "line") statusHost.append(el("p", "text-xs text-base-content/80", live.headerLine));
    if (live.status?.length && !D.context && statusMode === "row") {
      // One pair per item: the label small and muted, the value at text colour; a pair never breaks inside.
      const list = statusHost.appendChild(el("dl", "flex flex-wrap gap-x-6 gap-y-1"));
      list.setAttribute("aria-label", say("dataStatus"));
      for (const { label, value } of live.status) {
        const pair = list.appendChild(el("div", "flex min-w-0 items-baseline gap-1.5"));
        pair.append(el("dt", "shrink-0 text-xs whitespace-nowrap text-base-content/80", label), el("dd", "min-w-0 text-sm tabular-nums wrap-anywhere", value));
      }
    }
  };
  paintStatus();

  // In the DOM as on a wide screen: rail, canvas, panel. Below `lg` the panel moves above them as a disclosure.
  const frame = root.appendChild(el("div", D.frame));
  const main = frame.appendChild(el("main", D.main));
  const side = el("aside", D.side);
  if (D.filtersTop) frame.before(side);
  else frame.append(side);
  side.setAttribute("aria-label", say("filters"));
  const sideBody = side.appendChild(el("div", D.sideBody));
  const disclosure = sideBody.appendChild(el("button", "btn btn-sm btn-ghost w-full justify-between lg:hidden"));
  const disclosureLabel = disclosure.appendChild(el("span", "", say("filters")));
  const arrow = disclosure.appendChild(chevron());
  const sideHead = sideBody.appendChild(el("div", "flex items-center justify-between gap-2"));
  sideHead.append(el("h2", D.sideTitle, say("filters")));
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
  let paintContext = () => {};
  if (D.context) {
    context = frame.appendChild(el("aside", D.context));
    context.id = "context";
    context.setAttribute("aria-label", say("context"));
    // A column in the rail; from `lg` to `xl` one row under the header.
    const body = context.appendChild(el("div", "flex flex-col gap-4 px-4 py-2 text-xs sm:px-6 lg:max-xl:flex-row lg:max-xl:flex-wrap lg:max-xl:gap-x-10 lg:max-xl:gap-y-1 lg:max-xl:py-3 xl:sticky xl:top-0 xl:px-4 xl:py-6"));
    body.append(el("h2", `${D.sideTitle} lg:max-xl:sr-only`, say("context")));
    const block = (title, ...nodes) => {
      const section = body.appendChild(el("section", "flex flex-col items-start gap-1 lg:max-xl:flex-row lg:max-xl:flex-wrap lg:max-xl:items-center lg:max-xl:gap-x-3"));
      section.append(el("h3", "font-bold", title), ...nodes);
      return section;
    };
    activeFilters = el("div", "contents");
    block(say("activeFilters"), activeFilters);
    // `header.status` (spec 0016 §1) in the context rail: pairs, the one line, or nothing.
    const mode = page.header?.status ?? "row";
    let dataBlock = null;
    paintContext = () => {
      dataBlock?.remove();
      dataBlock = null;
      if (live.headerLine != null && mode === "line") dataBlock = block(say("data"), el("p", "text-base-content/80", live.headerLine));
      if (live.status?.length && mode === "row") dataBlock = block(say("data"), ...live.status.map(({ label, value }) => el("p", "text-base-content/80", `${label} ${value}`)));
    };
    paintContext();
  }
  // Spec 0016 §2: on a desktop width a side column collapses to a strip with the button that expands it again. A view
  // state like the open Query pane: not in the hash, not saved. Below `lg` nothing changes.
  const desktop = matchMedia(WIDE);
  const panelState = {};
  const collapsible = (name, { left, open: openParts, hide, head, strip: stripParent, width }) => {
    const mode = page.panels?.[name] ?? "open";
    if (mode === "fixed") return null;
    const collapse = iconButton(say(name === "filters" ? "collapseFilters" : "collapseSections"), left ? LEFT : RIGHT);
    collapse.classList.add("max-lg:hidden");
    head(collapse);
    const strip = stripParent(el("div", "flex flex-col items-center gap-2 px-1 py-4 lg:sticky lg:top-0 lg:self-start"));
    const [expandKey, activeKey] = name === "filters" ? ["expandFilters", "expandFiltersActive"] : ["expandSections", "expandSectionsActive"];
    const expand = strip.appendChild(iconButton(say(expandKey), left ? RIGHT : LEFT));
    const badge = strip.appendChild(el("span", "badge badge-sm badge-primary tabular-nums"));
    badge.setAttribute("aria-hidden", "true"); // the button's name says it
    const state = { collapsed: mode === "closed", count: 0 };
    const apply = () => {
      const shut = state.collapsed && desktop.matches;
      for (const part of openParts) part.hidden = shut;
      hide(shut);
      strip.hidden = !shut;
      width(shut);
      collapse.setAttribute("aria-expanded", "true");
      expand.setAttribute("aria-expanded", "false");
      expand.setAttribute("aria-label", state.count ? say(activeKey, { n: state.count }) : say(expandKey));
      badge.textContent = state.count;
      badge.hidden = !state.count;
    };
    state.set = (collapsed, focus = false) => {
      state.collapsed = collapsed;
      apply();
      if (focus) (collapsed ? expand : collapse).focus();
    };
    state.count_ = count => {
      state.count = count;
      apply();
    };
    collapse.onclick = () => ((state.byHand = true), state.set(true, true));
    expand.onclick = () => ((state.byHand = true), state.set(false, true));
    desktop.addEventListener("change", apply);
    apply();
    return state;
  };
  if (!D.filtersTop) {
    const left = /(^|\s)lg:order-first/.test(D.side);
    panelState.filters = collapsible("filters", {
      left,
      open: [sideBody],
      hide: shut => context && (context.hidden = shut),
      head: button => sideHead.append(button),
      strip: node => side.appendChild(node),
      width: shut => {
        side.style.width = shut ? "3rem" : "";
        if (D.context) frame.style.gridTemplateColumns = shut ? "3rem minmax(0,1fr)" : ""; // market-desk from lg to xl
      },
    });
  }

  const notice = (kind, message) => {
    // An alert changes the layout; do not leave a top-layer filter list covering its recovery controls.
    for (const panel of root.querySelectorAll("[popover]:popover-open")) panel.hidePopover();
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
  if (page.layout === "flat" && D.column) slots.push({ column: main, boxes: [] });
  else if (page.layout === "flat") {
    const kpis = main.appendChild(el("section", D.kpis));
    const lead = D.lead ? main.appendChild(el("section", D.lead)) : null;
    const tiles = main.appendChild(el("section", D.grid));
    [kpis.id, tiles.id] = ["kpis", "tiles"];
    kpis.setAttribute("aria-label", say("keyFigures"));
    tiles.setAttribute("aria-label", say("chartsAndNotes"));
    lead?.setAttribute("aria-label", say("mainTable"));
    slots.push({ kpis, lead, tiles, boxes: [] });
  } else {
    // The section rail: the tab list (tabs), or buttons that jump to a section (stack).
    const strip = tabbed && D.railTabs; // the tabs of a design whose rail is a contents list
    const rail = el(tabbed ? "div" : "nav", strip || D.rail);
    rail.setAttribute("aria-label", say("sections"));
    if (D.railTop || strip) frame.before(rail);
    else if (D.column) main.before(rail); // a contents list beside the column: nothing to collapse
    else {
      // A column for the rail and its collapse controls; on a narrow screen it is no box of its own.
      const column = el("div", "max-lg:contents lg:sticky lg:top-0 lg:flex lg:shrink-0 lg:flex-col lg:self-start");
      main.before(column);
      const head = column.appendChild(el("div", "flex justify-end px-1 pt-3 max-lg:hidden"));
      column.append(rail);
      // Collapsed, the rail is visually hidden but keeps its keyboard: focus on a tab shows it again until focus leaves.
      // Inline, because the design's `lg:` width and position classes would win over a hiding utility.
      const HIDDEN = "position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap";
      const conceal = on => (rail.style.cssText = on ? HIDDEN : "");
      let shut = false;
      panelState.sections = collapsible("sections", {
        left: true,
        open: [head],
        hide: value => {
          shut = value;
          conceal(value);
        },
        head: button => head.append(button),
        strip: node => column.insertBefore(node, rail), // above the rail: showing it on focus does not move the button
        width: () => {},
      });
      rail.addEventListener("focusin", () => shut && conceal(false));
      rail.addEventListener("focusout", event => shut && !rail.contains(event.relatedTarget) && conceal(true));
    }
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
      if (D.column) slots.push({ column: panel, boxes: [] });
      else {
        const kpis = has(true) ? panel.appendChild(el("div", D.kpis)) : null;
        const lead = group.tiles.some(tile => leads.has(tile)) ? panel.appendChild(el("div", D.lead)) : null;
        const tiles = group.tiles.some(tile => tile.type !== "kpi" && !leads.has(tile)) ? panel.appendChild(el("div", D.grid)) : null;
        slots.push({ kpis, lead, tiles, boxes: [] });
      }
      main.append(panel);
      panels.push(panel);
    }
  }

  // Spec 0018 §4: a tile's SQL entry and its panel. The entry toggles the panel under the title; the panel lists the statements
  // the renderer gave (`handle.sql`), each with Copy; Escape in it closes it and returns the focus to the entry.
  const sqlEntry = i => {
    const button = el("button", "btn btn-ghost btn-xs", say("sql"));
    const panel = el("div", "flex flex-col gap-2 rounded-field border border-base-300 bg-base-200 p-2 text-xs print:hidden");
    button.type = "button";
    panel.id = `tile-${i}-sql`;
    panel.hidden = true;
    panel.setAttribute("role", "region");
    panel.setAttribute("aria-label", say("sql"));
    button.setAttribute("aria-controls", panel.id);
    button.setAttribute("aria-expanded", "false");
    const show = open => {
      panel.hidden = !open;
      button.setAttribute("aria-expanded", String(open));
    };
    button.onclick = () => show(panel.hidden);
    // Escape in the panel or on the entry itself (just after opening it) closes the panel; the focus stays on the entry.
    const escape = event => {
      if (event.key !== "Escape" || panel.hidden) return;
      event.preventDefault();
      show(false);
      button.focus();
    };
    panel.addEventListener("keydown", escape);
    button.addEventListener("keydown", escape);
    let statements = [];
    const paint = () => {
      panel.replaceChildren(
        ...(statements.length ? statements : [{ label: "", sql: say("notRunYet") }]).map(({ label, sql }) => {
          const part = el("div", "flex flex-col gap-1");
          const head = part.appendChild(el("div", "flex items-center justify-between gap-2"));
          head.append(el("span", "font-semibold text-base-content/80", label));
          if (statements.length) {
            const copy = head.appendChild(el("button", "btn btn-ghost btn-xs", say("copy")));
            copy.type = "button";
            copy.setAttribute("aria-label", label ? say("copyLabel", { label }) : say("copySql"));
            copy.onclick = async () => {
              try {
                await navigator.clipboard.writeText(sql);
                copy.textContent = say("copied");
              } catch {
                copy.textContent = say("copyFailed");
              }
              setTimeout(() => (copy.textContent = say("copy")), 1500);
            };
          }
          const code = part.appendChild(el("pre", "overflow-x-auto whitespace-pre-wrap break-words font-mono", sql));
          code.tabIndex = 0; // reachable for keyboard scrolling and selection
          return part;
        }),
      );
    };
    paint();
    return {
      button,
      panel,
      sql(list) {
        statements = list;
        paint();
      },
    };
  };

  // Tiles: a KPI card or a card around the renderer's host, each with one handle in config order.
  const handles = [];
  const controlTiles = []; // spec 0018 §2: each control tile's body and the inputs it lists; filled at the first filters()
  const sizes = new WeakMap();
  let index = 0;
  for (const [s, group] of page.groups.entries()) {
    for (const tile of group.tiles) {
      const i = index++;
      const kpi = tile.type === "kpi";
      // A control tile keeps the height of its inputs instead of stretching to a chart beside it.
      const box = el("div", `min-w-0 ${kpi ? D.kpi : D.card} ${D.span[tile.size] ?? D.span.medium}${tile.type === "control" ? " self-start" : ""}`);
      sizes.set(box, tile.size);
      if (kpi) box.dataset.kpi = "";
      const lead = leads.has(tile);
      if (lead) box.dataset.lead = "";
      const height = lead ? D.leadTable : tile.size === "large" ? D.tall : tile.type === "table" ? D.table : (tile.size === "wide" && D.wideChart) || D.chart;
      const title = el(kpi ? "div" : `h${level}`, kpi ? "stat-title min-w-0 whitespace-normal wrap-anywhere text-base-content/80" : `${D.cardTitle} min-w-0 wrap-anywhere`, tile.title);
      title.id = `tile-${i}-title`;
      box.setAttribute("role", "group");
      box.setAttribute("aria-labelledby", title.id);
      // The tile's toolbar (shell contract v4): a place beside the title for the renderer's buttons, the download of spec 0012.
      // The title row wraps: on a narrow tile, or with large text, the toolbar goes under a long title instead of out of the tile (#340).
      const tools = kpi ? null : el("div", "flex min-w-0 flex-wrap items-start justify-between gap-2");
      // A Vega tile with Edit selection keeps its title's words whole (`fb-title-words` in tools/app.css, #459).
      const titleRow = tools ? el("div", `flex min-w-0 flex-1 items-center gap-1${tile.type === "vega" ? " fb-title-words" : ""}`) : null;
      if (titleRow) titleRow.append(title);
      // One row beside the title as before; the toolbar itself never wraps. On a narrow canvas it scrolls inside the tile.
      // A control tile (spec 0018 §2) has no toolbar: it runs no query, so it has nothing to download.
      const toolbar = tools && tile.type !== "control" ? el("div", "chart-toolbar flex max-w-full min-w-0 items-center gap-1 overflow-x-auto") : null;
      // One alert per tile, inside the tile under its title (#437): a reader looking at an empty tile finds the reason
      // there. Untrusted text, so a text node. The same message again changes nothing, so it is announced once.
      let error = null;
      let errorAfter = tools; // a KPI: its figures
      const common = patch => {
        if ("title" in patch) title.textContent = patch.title;
        if ("error" in patch) {
          if (patch.error == null) error = (error?.remove(), null);
          else if (!error) {
            error = el("div", "alert alert-error col-span-full text-sm wrap-anywhere", patch.error);
            error.setAttribute("role", "alert");
            errorAfter.after(error);
          } else if (error.textContent !== patch.error) error.textContent = patch.error;
        }
        if (patch.busy === true) box.setAttribute("aria-busy", "true");
      };
      const shown = tile.showSql ? sqlEntry(i) : null;
      if (kpi) {
        const value = el("div", `${D.kpiValue} skeleton w-40 max-w-full text-transparent`, "0");
        const delta = el("div", "stat-desc text-sm text-base-content/80 tabular-nums");
        box.append(title, value, delta);
        errorAfter = delta;
        if (tile.note != null) box.append(el("div", "text-xs text-base-content/80", tile.note));
        const line = svg("polyline", { fill: "none", stroke: "currentColor", "stroke-width": 2, "stroke-linejoin": "round", "stroke-linecap": "round", "vector-effect": "non-scaling-stroke" });
        if (tile.hasSpark) box.append(svg("svg", { class: "mt-1 h-8 w-full text-primary", viewBox: "0 0 100 24", preserveAspectRatio: "none", "aria-hidden": "true" }, line));
        // A KPI has no toolbar: its SQL entry and panel stand under the figures, across the card (a KPI's columns are narrow).
        if (shown) {
          shown.panel.classList.add("col-span-full");
          const entry = el("div", "col-span-full");
          entry.append(shown.button);
          box.append(entry, shown.panel);
        }
        slots[s].boxes.push(box);
        handles.push({
          host: null,
          ...(shown ? { sql: shown.sql } : {}),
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
      const body = el("div", { echarts: `skeleton relative ${height}`, vega: `skeleton relative ${height}`, pivot: "w-full text-sm", table: `${height} w-full`, custom: `${height} w-full`, control: "grid grid-cols-[repeat(auto-fill,minmax(min(100%,12rem),1fr))] items-start gap-3" }[tile.type] ?? D.text ?? "max-w-prose space-y-2 text-sm leading-relaxed wrap-anywhere");
      const collapse = iconButton(say("collapseTile", { title: tile.title }), "M6 15l6-6 6 6");
      collapse.classList.add("shrink-0");
      collapse.title = collapse.getAttribute("aria-label");
      collapse.setAttribute("aria-expanded", "true");
      let collapsed = false;
      let sqlPanelOpen = false;
      collapse.onclick = () => {
        collapsed = !collapsed;
        if (collapsed && shown) sqlPanelOpen = !shown.panel.hidden;
        body.hidden = collapsed;
        if (toolbar) toolbar.hidden = collapsed;
        if (shown) shown.panel.hidden = collapsed || !sqlPanelOpen;
        box.dataset.collapsed = String(collapsed);
        const label = say(collapsed ? "expandTile" : "collapseTile", { title: tile.title });
        collapse.setAttribute("aria-label", label);
        collapse.setAttribute("aria-expanded", String(!collapsed));
        collapse.title = label;
        collapse.querySelector("path").setAttribute("d", collapsed ? "M6 9l6 6 6-6" : "M6 15l6-6 6 6");
      };
      titleRow.append(collapse);
      tools.append(...[titleRow, toolbar].filter(Boolean));
      // The host is the renderer's: a chart and a Vega tile get their own node, a grid and a text tile the body itself.
      let host = body;
      let empty = null;
      if (tile.type === "echarts" || tile.type === "vega") {
        host = body.appendChild(el("div", "size-full"));
        empty = body.appendChild(el("p", `absolute inset-0 grid place-items-center text-sm ${NO_DATA_CLASS}`));
      } else if (tile.type === "pivot") {
        body.style.overflowX = "auto";
        host = body.appendChild(el("div", ""));
        empty = body.appendChild(el("p", NO_DATA_CLASS));
      }
      if (empty) empty.hidden = true;
      if (tile.type === "control") controlTiles.push({ at: i, body, list: tile.controls });
      if (shown) toolbar.prepend(shown.button); // before the renderer's Download
      inner.append(tools, ...(shown ? [shown.panel] : []), body);
      box.append(inner);
      slots[s].boxes.push(box);
      handles.push({
        host,
        toolbar,
        ...(shown ? { sql: shown.sql } : {}),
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
  const closeRow = grid => {
    const last = grid.lastElementChild;
    if (!wide.matches || grid.hidden || !grid.clientWidth || sizes.get(last) !== "medium") return;
    last.style.gridColumn = ""; // measure natural placement, not the span forced by an earlier width
    const top = last.getBoundingClientRect().top;
    const row = [...grid.children].filter(box => Math.abs(box.getBoundingClientRect().top - top) <= 1);
    if (row.length === 1) last.style.gridColumn = "1 / -1";
  };
  const closeRows = () => {
    for (const { tiles } of slots) if (tiles) closeRow(tiles);
  };
  const observer = new ResizeObserver(entries => entries.forEach(({ target }) => closeRow(target)));
  for (const { tiles } of slots) if (tiles) observer.observe(tiles);
  // A column design: the tiles in config order at every width, each run of KPIs in one line of figures.
  for (const { column, boxes } of slots) {
    if (!column) continue;
    let figures = null;
    for (const box of boxes) {
      const kpi = box.dataset.kpi != null;
      if (kpi && !figures) {
        figures = column.appendChild(el("div", D.figures));
        figures.setAttribute("role", "group");
        figures.setAttribute("aria-label", say("keyFigures"));
      }
      if (!kpi) figures = null;
      (kpi ? figures : column).append(box);
    }
  }
  // Moving a node takes the focus from it and closes its open popovers (#443): a reader on a control in a tile is on it
  // afterwards, with the menu they had open. `focus` scrolls it into the window; a table's own focus rule follows.
  const place = () => {
    const active = document.activeElement;
    const moving = slots.flatMap(({ column, boxes }) => (column ? [] : boxes));
    const home = moving.find(box => box.contains(active)); // the tile, not a list in it that is a group too
    const within = home ? active : null;
    const open = home ? [...home.querySelectorAll(":popover-open")] : [];
    // The browser stop after a modal's last control leaves no focused tile; the open viewer is still among the moving tiles.
    const modal = moving.map(box => box.querySelector("dialog:modal")).find(Boolean);
    // Commit an edited input before moving its tile: Firefox otherwise restores its text but never sends change on a later blur.
    within?.blur();
    for (const { kpis, lead, tiles, boxes, column } of slots) {
      if (column) continue;
      const grids = [kpis, lead, tiles].filter(Boolean);
      for (const grid of grids) grid.hidden = !wide.matches;
      if (wide.matches) for (const box of boxes) (box.dataset.kpi != null ? kpis : box.dataset.lead != null ? lead : tiles).append(box);
      else grids[0].before(...boxes);
    }
    closeRows();
    // Moving an open dialog drops its modality but leaves it open; showModal restores Escape, focus and pointer containment.
    if (modal) {
      modal.removeAttribute("open"); // showModal rejects an already-open non-modal dialog; removing the attribute emits no close event
      modal.showModal();
    }
    for (const popover of open) popover.showPopover();
    if (within && document.activeElement !== within) within.focus();
  };
  wide.addEventListener("change", place);
  place();

  // Query (spec 0014 §1): one pane in the page, never a modal. `dock`: beside the dashboard from `lg`, in place of it below;
  // `tab`: in place of the dashboard at every width. The dashboard parts are only hidden, so the section, the filters
  // and the hash stay as they were.
  let pane = null;
  let queryHost = null;
  let showQuery = () => {};
  if (launcher) {
    const dashboard = el("div", D.root.replace("min-h-screen", "min-w-0 flex-1"));
    const workspace = el("div", "flex flex-1 flex-col lg:flex-row");
    dashboard.append(...[...root.children].filter(node => node !== status && node !== header));
    pane = el("section", "flex flex-col border-base-300 bg-base-100");
    pane.dataset.pane = "query"; // off the paper, whatever the page's language (tools/app.css)
    pane.setAttribute("aria-label", say("query"));
    pane.hidden = true;
    const back = el("button", "btn btn-sm btn-ghost");
    back.type = "button";
    back.onclick = () => {
      actions.closeQuery();
      launcher.focus();
    };
    // Spec 0016 §3: the docked pane can take the page's full width; Escape gives the dock back.
    const maximize = iconButton(say("maximize"), "M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5");
    maximize.setAttribute("aria-pressed", "false");
    const head = el("div", "flex shrink-0 items-center gap-3 px-4 py-2");
    head.append(el("h2", "flex-1 text-sm font-semibold", say("query")), maximize, back);
    queryHost = el("div", "min-h-0 flex-1 overflow-auto");
    pane.append(head, queryHost);
    workspace.append(dashboard, pane);
    root.append(workspace);
    let isOpen = false;
    let maximized = false;
    // While the dock is beside the tiles an open filter panel steps aside, unless the viewer set it by hand (spec 0016 §3).
    let stepped = false;
    const filtersAside = on => {
      const filters = panelState.filters;
      if (!filters || filters.byHand || D.keepFilters) return;
      if (on && !filters.collapsed) {
        stepped = true;
        filters.set(true);
      } else if (!on && stepped) {
        stepped = false;
        filters.set(false);
      }
    };
    showQuery = open => {
      if (!open) maximized = false; // reopening starts docked
      isOpen = open;
      const beside = page.queryPlacement !== "tab" && wide.matches;
      const full = beside && maximized;
      pane.hidden = !open;
      const concealed = open && (!beside || full);
      const modal = concealed ? dashboard.querySelector("dialog:modal") : null;
      // A top-layer viewer still needs a visible ancestor. Once it closes, hide the dashboard and leave focus in Query.
      if (modal) modal.addEventListener("close", () => {
        showQuery(isOpen);
        requestAnimationFrame(() => {
          // Native dialog focus restoration runs after the close event; do not override it when the dashboard is visible.
          if (isOpen && (page.queryPlacement === "tab" || !wide.matches || maximized)) back.focus();
        });
      }, { once: true });
      else {
        // A document design hides its dashboard on the screen only, so the page still prints under a full-width Query pane.
        if (D.column) dashboard.classList.toggle("fb-screen-off", concealed);
        else dashboard.hidden = concealed;
        if (concealed && dashboard.contains(document.activeElement)) back.focus();
      }
      pane.className = `flex flex-col border-base-300 bg-base-100 ${beside && !full ? "lg:sticky lg:top-0 lg:h-screen lg:w-[min(28rem,40vw)] lg:shrink-0 lg:self-start lg:border-l" : "h-[85vh] min-h-96 w-full"}`;
      back.textContent = page.queryPlacement === "tab" ? say("dashboard") : beside ? say("close") : say("back");
      maximize.hidden = !beside;
      maximize.setAttribute("aria-pressed", String(full));
      maximize.setAttribute("aria-label", full ? say("restore") : say("maximize"));
      filtersAside(open && beside && !full);
    };
    maximize.onclick = () => {
      maximized = !maximized;
      showQuery(true);
      maximize.focus();
    };
    pane.addEventListener("keydown", event => {
      if (event.key !== "Escape" || !maximized || event.defaultPrevented) return;
      event.preventDefault();
      maximized = false;
      showQuery(true);
      maximize.focus();
    });
    wide.addEventListener("change", () => showQuery(isOpen));
  }

  // A dimension's control (spec 0007 §5): a button that says what is selected and opens a list with a checkbox per
  // option, a search field over more than 10 options, Select all and Clear. The list is a popover in the top layer, so
  // a scrolling panel does not clip it; the browser closes it on Escape and on a click outside.
  const dimensionControl = (i, { name, options }) => {
    const wrap = el("div", D.field);
    const caption = wrap.appendChild(el("span", "text-base-content/80", name));
    const button = wrap.appendChild(el("button", ""));
    const shown = button.appendChild(el("span", "min-w-0 truncate"));
    const panel = wrap.appendChild(el("div", "m-0 w-max max-w-[min(20rem,calc(100vw-1rem))] flex-col gap-2 overflow-hidden rounded-box border border-base-300 bg-base-100 p-2 text-sm text-base-content shadow-md open:flex"));
    const search = options.length > 10 ? panel.appendChild(el("input", "input input-sm w-full shrink-0")) : null;
    const list = panel.appendChild(el("div", "flex min-h-0 flex-col overflow-y-auto"));
    const none = panel.appendChild(el("p", "px-2 py-1 text-base-content/80", say("noMatches")));
    const foot = panel.appendChild(el("div", "flex shrink-0 justify-between gap-2 border-t border-base-300 pt-2"));
    [caption.id, button.id, list.id] = [`filter-${i}-label`, `filter-${i}-button`, `filter-${i}-list`];
    button.type = "button";
    button.setAttribute("aria-labelledby", `${caption.id} ${button.id}`); // "region EU, US"
    button.setAttribute("aria-haspopup", "listbox");
    button.setAttribute("aria-controls", list.id);
    button.setAttribute("aria-expanded", "false");
    panel.popover = "auto";
    button.popoverTargetElement = panel; // the browser toggles it, also when the click that closes it is on the button
    list.setAttribute("role", "listbox");
    list.setAttribute("aria-multiselectable", "true");
    list.setAttribute("aria-label", name);
    none.hidden = true;
    let chosen = []; // as last painted, for Select all over a search
    let current = null; // the list's one stop in the Tab order
    const go = row => {
      if (current) current.tabIndex = -1;
      current = row;
      row.tabIndex = 0;
      row.focus();
    };
    const boxes = [];
    const rows = options.map(value => {
      const row = list.appendChild(el("div", "flex cursor-pointer items-center gap-2 rounded-field px-2 py-1.5 outline-offset-[-2px] hover:bg-base-200 focus-visible:outline-2 focus-visible:outline-primary"));
      row.setAttribute("role", "option");
      row.tabIndex = -1;
      const box = row.appendChild(Object.assign(el("input", "checkbox checkbox-xs"), { type: "checkbox", inert: true })); // the mark only: the option is the control
      boxes.push(box);
      row.append(el("span", "min-w-0 break-words", optionText(value)));
      row.onclick = () => {
        go(row);
        actions.toggle(name, value);
      };
      return row;
    });
    const visible = () => rows.filter(row => !row.hidden);
    if (rows.length) (current = rows[0]).tabIndex = 0;
    if (search) {
      search.type = "search";
      search.placeholder = say("search");
      search.setAttribute("aria-label", say("searchIn", { name }));
      search.oninput = () => {
        const term = search.value.trim().toLowerCase();
        for (const [k, row] of rows.entries()) row.hidden = !optionText(options[k]).toLowerCase().includes(term);
        none.hidden = visible().length > 0;
        if (current?.hidden && visible().length) {
          current.tabIndex = -1;
          (current = visible()[0]).tabIndex = 0;
        }
      };
    }
    // Arrow keys move, Home and End jump, Space or Enter toggles; Up from the first option returns to the search field.
    panel.onkeydown = event => {
      if (event.key === "Escape") {
        event.preventDefault();
        panel.hidePopover();
        return button.focus();
      }
      const shownRows = visible();
      const at = shownRows.indexOf(document.activeElement);
      if (event.target === search ? event.key !== "ArrowDown" : at < 0) return;
      const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: shownRows.length - 1 }[event.key];
      if (to !== undefined) {
        event.preventDefault();
        if (to < 0 && search) search.focus();
        else if (shownRows.length) go(shownRows[Math.min(Math.max(to, 0), shownRows.length - 1)]);
      } else if (event.key === " " || event.key === "Enter") {
        event.preventDefault();
        document.activeElement.click();
      }
    };
    const all = foot.appendChild(el("button", "btn btn-xs btn-ghost", say("selectAll")));
    const clear = foot.appendChild(el("button", "btn btn-xs btn-ghost", say("clear")));
    all.type = clear.type = "button";
    // Select all adds the options the search shows; Clear empties the set.
    all.onclick = () => actions.dim(name, options.filter((value, k) => !rows[k].hidden || chosen.some(v => Object.is(v, value))));
    clear.onclick = () => actions.dim(name, []);
    // Under the button, or above it where the window has more room there; never wider or taller than the window.
    const place = () => {
      const at = button.getBoundingClientRect();
      const [above, below] = [at.top, innerHeight - at.bottom];
      const up = below < 256 && above > below;
      Object.assign(panel.style, {
        inset: "auto",
        left: `${Math.max(8, Math.min(at.left, innerWidth - panel.offsetWidth - 8))}px`,
        [up ? "bottom" : "top"]: `${(up ? innerHeight - at.top : at.bottom) + 4}px`,
        minWidth: `${at.width}px`,
        maxHeight: `${Math.max(up ? above : below, 168) - 12}px`,
      });
    };
    panel.addEventListener("beforetoggle", event => event.newState === "open" && place());
    panel.addEventListener("toggle", event => {
      const open = event.newState === "open";
      button.setAttribute("aria-expanded", open);
      for (const type of ["scroll", "resize"]) (open ? addEventListener : removeEventListener)(type, place, true);
      if (open) {
        place(); // now with its own width
        if (search) search.focus();
        else if (current) go(visible().find(row => row.getAttribute("aria-selected") === "true") ?? current);
      } else if (wrap.contains(document.activeElement) || document.activeElement === document.body) button.focus();
    });
    // Tab leaves the list: it closes behind the focus.
    panel.addEventListener("focusout", event => event.relatedTarget && !wrap.contains(event.relatedTarget) && panel.hidePopover());
    return {
      wrap,
      paint(values) {
        chosen = values;
        for (const [k, row] of rows.entries()) {
          // By identity, not by DOM string: an option may be "" or print like another value.
          const on = values.some(v => Object.is(v, options[k]));
          row.setAttribute("aria-selected", on);
          boxes[k].checked = on;
        }
        shown.textContent = !values.length ? say("all") : values.length <= 2 ? values.map(optionText).join(", ") : say("selected", { n: values.length });
        button.className = `select select-sm w-full cursor-pointer text-left${values.length ? D.on : ""}`;
      },
    };
  };
  // A range filter's control (spec 0008 §5): a minimum and a maximum number input with the build's bounds; empty is open.
  // A bound or an endpoint is a number, or the digits of an integer a number cannot hold (a string): `exact` compares both.
  const exact = value => (typeof value === "string" ? BigInt(value) : value);
  // Typed text as a range value: an integer a number cannot hold keeps its exact digits however it is written
  // (`9007199254740993.0`, `9.007199254740993e15`, `.9007199254740993e16`), as the input's own number would round them;
  // otherwise a number.
  const numeral = text => {
    const m = /^(-?)(\d*)(?:\.(\d+))?(?:e([+-]?\d+))?$/i.exec(text);
    const n = Number(text);
    if (!m || !Number.isFinite(n) || Math.abs(n) < 2 ** 53) return n;
    const [, sign, int, frac = "", exp = "0"] = m;
    const digits = (int + frac).replace(/^0+/, "");
    const point = digits.length - frac.length + Number(exp);
    return /^0*$/.test(digits.slice(point)) ? `${sign}${digits.slice(0, point).padEnd(point, "0")}` : n;
  };
  const rangeControl = ({ name, min, max }, i) => {
    const wrap = el("div", `${D.field} col-span-full`);
    wrap.setAttribute("role", "group");
    wrap.setAttribute("aria-label", name);
    wrap.append(el("span", "text-base-content/80", name));
    const row = wrap.appendChild(el("div", "flex flex-wrap gap-2"));
    const inputs = [["rangeMinimum", say("min"), min], ["rangeMaximum", say("max"), max]].map(([end, short, bound]) => {
      const input = row.appendChild(el("input", ""));
      input.type = "number";
      input.step = "any";
      if (min != null) input.min = min;
      if (max != null) input.max = max;
      input.placeholder = bound == null ? short : `${short} ${bound}`;
      input.setAttribute("aria-label", say(end, { name }));
      return input;
    });
    // Why an edit did not filter, and what to change; announced, and tied to the input that was edited. In the text
    // colour: the themes' error colour does not reach 4.5:1 on the panel, so the input's border carries it.
    const problem = wrap.appendChild(el("p", "text-base-content"));
    problem.id = `range-${i}-problem`;
    problem.setAttribute("role", "alert");
    const settle = (input, message) => {
      for (const other of inputs) {
        const bad = message != null && other === input;
        other.classList.toggle("input-error", bad);
        for (const attribute of ["aria-invalid", "aria-describedby"]) other.removeAttribute(attribute);
        if (!bad) continue;
        other.setAttribute("aria-invalid", "true");
        other.setAttribute("aria-describedby", problem.id);
      }
      problem.textContent = message ?? "";
      problem.hidden = message == null;
    };
    settle(null, null);
    let painted = { min: null, max: null };
    for (const [k, input] of inputs.entries()) {
      // An edit sets its own endpoint; the other is the one last painted. Only an empty field opens an endpoint: text that
      // is no number, a value outside the bounds and a minimum above the maximum say so at the input, and the filter stays.
      input.onchange = () => {
        const text = input.value.trim();
        let value = null;
        let message = null;
        if (text === "") {
          if (input.validity.badInput) message = say("enterNumberOrEmpty");
        } else {
          value = numeral(text);
          const [low, high] = k ? [painted.min, value] : [value, painted.max];
          if (!Number.isFinite(Number(value))) message = say("enterNumberOrEmpty");
          else if (min != null && (exact(value) < exact(min) || exact(value) > exact(max))) message = say("enterRange", { min, max });
          else if (low !== null && high !== null && exact(low) > exact(high)) message = say("minAboveMax");
        }
        settle(input, message);
        if (message == null) actions.range(name, ...(k ? [painted.min, value] : [value, painted.max]));
      };
    }
    return {
      wrap,
      paint(range) {
        painted = range;
        for (const [i, input] of inputs.entries()) {
          const value = i ? range.max : range.min;
          input.value = value ?? "";
          input.className = `input input-sm min-w-0 flex-1 basis-24 tabular-nums${value == null ? "" : D.on}`;
        }
        settle(null, null);
      },
    };
  };
  // A parameter's control (spec 0018 §1, shell v7): a number input with its bounds (and a slider beside it when both bounds
  // are set), or a select of its options. A value the parameter does not take is refused at the input, with the reason.
  const paramControl = ({ name, type, label, min, max, step, options }, i) => {
    // The whole row of a narrow filter grid, and its slider and input wrap, so neither shrinks to nothing at 320 px with
    // doubled text (review of #353).
    const wrap = el("div", `${D.field} col-span-full`);
    const caption = wrap.appendChild(el("label", "text-base-content/80", label));
    caption.htmlFor = `param-${i}`;
    const row = wrap.appendChild(el("div", "flex flex-wrap items-center gap-2"));
    let paint;
    if (type === "choice") {
      const select = row.appendChild(el("select", "select select-sm w-full min-w-0"));
      select.id = `param-${i}`;
      options.forEach((option, k) => select.append(Object.assign(el("option", "", String(option)), { value: String(k) })));
      select.onchange = () => actions.param(name, options[Number(select.value)]);
      paint = value => (select.value = String(options.findIndex(o => Object.is(o, value))));
      return { wrap, paint };
    }
    const input = row.appendChild(el("input", "input input-sm w-24 max-w-full min-w-0 shrink-0 tabular-nums"));
    input.id = `param-${i}`;
    input.type = "number";
    input.step = step ?? "any";
    if (min != null) input.min = min;
    if (max != null) input.max = max;
    const slider = min != null && max != null ? row.insertBefore(el("input", "range range-xs min-w-24 flex-1"), input) : null;
    if (slider) {
      Object.assign(slider, { type: "range", min, max, step: step ?? "any" });
      slider.setAttribute("aria-label", label);
      slider.onchange = () => actions.param(name, Number(slider.value));
    }
    const problem = wrap.appendChild(el("p", "text-base-content"));
    problem.id = `param-${i}-problem`;
    problem.setAttribute("role", "alert");
    const settle = message => {
      input.classList.toggle("input-error", message != null);
      if (message == null) for (const attribute of ["aria-invalid", "aria-describedby"]) input.removeAttribute(attribute);
      else {
        input.setAttribute("aria-invalid", "true");
        input.setAttribute("aria-describedby", problem.id);
      }
      problem.textContent = message ?? "";
      problem.hidden = message == null;
    };
    settle(null);
    const grid = step == null ? "" : min != null && min !== 0 ? say("stepGridFrom", { step, min }) : say("stepGrid", { step });
    input.onchange = () => {
      const value = input.value.trim() === "" || input.validity.badInput ? NaN : Number(input.value);
      // As filters.mjs onStep (the renderer's check): off the grid by more than the rounding of doubles at the values' scale.
      const base = min ?? 0;
      const off = step == null ? 0 : Math.abs(value - (base + Math.round((value - base) / step) * step));
      const message = !Number.isFinite(value)
        ? say("enterNumber")
        : (min != null && value < min) || (max != null && value > max)
          ? say("enterValueBetween", { min: min ?? say("anyBound"), max: max ?? say("anyBound"), grid })
          : off > 4 * Number.EPSILON * Math.max(Math.abs(value), Math.abs(base), Math.abs(step ?? 0), 1)
            ? say("enterValueOnGrid", { grid })
            : null;
      settle(message);
      if (message == null) actions.param(name, value);
    };
    paint = value => {
      input.value = String(value);
      if (slider) slider.value = String(value);
      settle(null);
    };
    return { wrap, paint };
  };
  // The date range's From and To inputs.
  const dateInputs = () =>
    [["from", say("from")], ["to", say("to")]].map(([key, label]) => {
      const input = el("input", "input input-sm w-full");
      input.type = "date";
      input.onchange = () => actions.date(key, input.value || null);
      const wrap = el("label", D.field);
      wrap.append(el("span", "text-base-content/80", label), input);
      return { key, input, wrap };
    });
  // A control tile's inputs (spec 0018 §2): the filter panel's controls again, each its own instance with its own ids,
  // painted from the same state, so either place changes the input and both show it.
  const tileControls = () =>
    controlTiles.flatMap(({ at, body, list }) => {
      const parts = list.flatMap(({ kind, name }, k) => {
        const id = `t${at}-${k}`;
        if (kind === "param") {
          const spec = page.params.find(param => param.name === name);
          return [{ kind, name, part: paramControl(spec, id), fallback: spec.default }];
        }
        const source = kind === "dim" ? live.dimensions : kind === "range" ? live.ranges : null;
        const found = source?.find(item => item.name === name);
        if (kind === "dim" && found) return [{ kind, name, part: dimensionControl(id, found) }];
        if (kind === "range" && found) return [{ kind, name, part: rangeControl(found, id) }];
        if (kind !== "date") return [];
        const inputs = dateInputs();
        const wrap = el("div", "col-span-full grid grid-cols-[repeat(auto-fill,minmax(min(100%,10rem),1fr))] gap-3");
        wrap.setAttribute("role", "group");
        wrap.setAttribute("aria-label", say("dateGroup"));
        wrap.append(...inputs.map(input => input.wrap));
        return [{ kind, name, part: { wrap, inputs } }];
      });
      body.replaceChildren(...parts.map(({ part }) => part.wrap));
      return parts;
    });
  // An active range as the viewer reads it: `10 – 20`, `≥ 10`, `≤ 20`.
  const rangeText = ({ min, max }) => (min != null && max != null ? `${min} – ${max}` : min != null ? `≥ ${min}` : `≤ ${max}`);
  let controls = null;
  let spans = [];
  let knobs = []; // the parameters' controls (spec 0018 §1)
  let paramGroup = null; // built once: the parameters do not depend on the data
  let tileParts = []; // the control tiles' inputs (spec 0018 §2)
  let dates = [];
  const chips = el("div", D.chips);
  const reset = el("button", D.reset, say("reset"));
  const note = el("p", "text-base-content/80");
  const filterSentence = () => {
    const active = new Map();
    for (const [name, value] of filterValues) active.set(name, [...(active.get(name) ?? []), value]);
    return active.size ? say("filtersApplied", { list: [...active].map(([name, values]) => `${name} ${values.join(", ")}`).join("; ") }) : say("filtersReset");
  };
  let filterValues = [];
  let announced;
  // One active-filter chip: `name: value` and a × that runs `remove`.
  const chip = (name, value, remove) => {
    filterValues.push([name, value]);
    const text = `${name}: ${value}`;
    const node = el("span", D.chip, text);
    const x = el("button", "shrink-0 cursor-pointer", "×");
    x.type = "button";
    x.setAttribute("aria-label", say("remove", { text }));
    x.onclick = remove;
    node.append(x);
    chips.append(node);
  };

  let until = null;
  let progress = null;
  return {
    tiles: handles,
    queryHost,
    filters({ dims, from, to, ranges = {}, params = {} }) {
      // The controls are built once and repainted, so an open list and the focus in it outlive a change.
      if (!controls) {
        controls = live.dimensions.map((dimension, i) => dimensionControl(i, dimension));
        spans = live.ranges.map(rangeControl);
        dates = page.hasDate ? dateInputs() : [];
        chips.setAttribute("aria-label", say("activeFilters"));
        reset.onclick = () => actions.reset();
        // The parameters under their own heading, after the filters (spec 0018 §1): inputs, not filters, so no chips. Built
        // once; after opened data the rebuilt filters go before it again.
        if (!paramGroup && page.params?.length) {
          knobs = page.params.map(paramControl);
          paramGroup = el("div", "contents");
          paramGroup.setAttribute("role", "group");
          paramGroup.setAttribute("aria-label", say("parameters"));
          paramGroup.append(el("h3", "col-span-full mt-1 text-xs font-semibold text-base-content/80 lg:w-full", say("parameters")), ...knobs.map(knob => knob.wrap));
        }
        const group = paramGroup;
        tileParts = tileControls();
        bar.append(...controls.map(control => control.wrap), ...spans.map(span => span.wrap), ...dates.map(date => date.wrap), ...(group ? [group] : []), ...(activeFilters || D.chipsTop ? [] : [chips, note]), reset);
        if (D.chipsTop) main.prepend(chips, note);
      }
      const sets = live.dimensions.map(({ name }) => (Object.hasOwn(dims, name) ? dims[name] : [])); // a missing name and an empty set are All; own entries only (a dimension may be named `constructor`)
      // A missing name is open at both ends; own entries only, as for a dimension.
      const bands = live.ranges.map(({ name }) => (Object.hasOwn(ranges, name) ? ranges[name] : { min: null, max: null }));
      // The dates count as a filter, with a chip, once they differ from the page's default range.
      const dated = live.defaultDates != null && (from !== live.defaultDates.from || to !== live.defaultDates.to);
      const active = sets.filter(values => values.length).length + bands.filter(({ min, max }) => min != null || max != null).length + dated;
      disclosureLabel.textContent = active ? say("filtersCount", { n: active }) : say("filters"); // the closed panel still says that filters apply
      // Spec 0016 §2: the collapsed panel counts what its chips would show, one per selected value, range and date range.
      panelState.filters?.count_(sets.reduce((n, values) => n + values.length, 0) + bands.filter(({ min, max }) => min != null || max != null).length + dated);
      for (const [i, control] of controls.entries()) control.paint(sets[i]);
      for (const [i, span] of spans.entries()) span.paint(bands[i]);
      for (const [i, knob] of knobs.entries()) knob.paint(Object.hasOwn(params, page.params[i].name) ? params[page.params[i].name] : page.params[i].default);
      for (const { key, input } of dates) input.value = (key === "from" ? from : to) ?? "";
      for (const { kind, name, part, fallback } of tileParts) {
        if (kind === "dim") part.paint(sets[live.dimensions.findIndex(dimension => dimension.name === name)]);
        else if (kind === "range") part.paint(bands[live.ranges.findIndex(range => range.name === name)]);
        else if (kind === "param") part.paint(Object.hasOwn(params, name) ? params[name] : fallback);
        else for (const { key, input } of part.inputs) input.value = (key === "from" ? from : to) ?? "";
      }
      // One chip per selected value; its × removes that value only. The keyboard's place among the chips survives a removal.
      const focused = [...chips.querySelectorAll("button")].indexOf(document.activeElement);
      chips.replaceChildren();
      filterValues = [];
      for (const [i, { name }] of live.dimensions.entries()) {
        for (const value of sets[i]) chip(name, optionText(value), () => actions.toggle(name, value));
      }
      // Past 200 values the link does not carry a dimension's set (spec 0013 §4); the chips stay, and this says so.
      const unlinked = live.dimensions.flatMap(({ name }, i) => (sets[i].length > 200 ? [say("unlinkedDim", { name, n: sets[i].length })] : []));
      note.textContent = unlinked.length ? say("notInLink", { list: unlinked.join(", ") }) : "";
      note.hidden = !unlinked.length;
      // One chip per active range; its × opens both ends.
      for (const [i, { name }] of live.ranges.entries()) {
        if (bands[i].min != null || bands[i].max != null) chip(name, rangeText(bands[i]), () => actions.range(name, null, null));
      }
      // One chip for dates other than the default; its × restores the default range and leaves the other filters.
      if (dated) {
        chip(say("dateGroup"), `${from ?? "…"} – ${to ?? "…"}`, () => {
          actions.date("from", live.defaultDates.from);
          actions.date("to", live.defaultDates.to);
        });
      }
      // The date range is a filter too: the rail never says "None" over a narrowed period.
      const range = !dated && (from ?? to) ? el("p", "", say("dates", { from: from ?? "…", to: to ?? "…" })) : null; // other dates are the chip
      if (activeFilters) activeFilters.replaceChildren(...(active || range ? [chips, range, note].filter(Boolean) : [el("p", "text-base-content/80", say("none"))]));
      if (focused >= 0) ([...chips.querySelectorAll("button")].at(Math.min(focused, chips.childElementCount - 1)) ?? reset).focus();
      announced ??= filterSentence(); // the first load is silent, including one opened from a filtered link
    },
    // After the viewer opened data (contract v6): the data-derived values again. The controls are rebuilt from them at the
    // next filters() call, which the renderer makes at once.
    data({ dimensions, ranges, defaultDates, status: pairs, headerLine, message }) {
      Object.assign(live, { dimensions, ranges, defaultDates, status: pairs, headerLine });
      for (const part of [...(controls ?? []), ...spans, ...dates]) part.wrap.remove();
      controls = null;
      paintStatus();
      paintContext();
      if (message) status.textContent = message;
    },
    opening(name, busy) {
      const opener = openers.get(name);
      if (!opener) return;
      opener.busy[busy ? "add" : "delete"](name);
      opener.item.setAttribute("aria-disabled", String(opener.busy.size > 0));
      opener.item.classList.toggle("btn-disabled", busy);
      openers.button.setAttribute("aria-busy", String(opener.busy.size > 0));
      openers.button.textContent = opener.busy.size ? say("opening") : say("openData");
    },
    round() {
      const sentence = filterSentence();
      if (sentence === announced) return;
      announced = sentence;
      status.textContent = sentence;
    },
    tab(n, focus) {
      if (!tabbed) return;
      openTab = n;
      for (const [s, tab] of tabs.entries()) {
        const open = s === n - 1;
        panels[s].hidden = !open;
        tab.setAttribute("aria-selected", open);
        tab.tabIndex = open ? 0 : -1; // roving focus: the tab list is one stop in the page's Tab order
        tab.className = D.railTabs ? STRIP_ITEM + (open ? " border-base-content font-bold" : " border-transparent text-base-content/80 hover:text-base-content") : D.railItem + (open ? D.railOpen : D.railClosed);
      }
      closeRows();
      if (focus === true) tabs[n - 1].focus();
    },
    theme(dark) {
      checkbox.checked = dark;
    },
    query(phase) {
      if (!launcher) return;
      launcher.hidden = phase === "hidden";
      showQuery(phase === "open");
    },
    remote(text, loading) {
      if (text == null) until = (until?.remove(), null);
      else {
        until ??= el("p", "px-3 text-right text-xs text-base-content/80");
        until.textContent = text;
        if (!until.isConnected) headerControls.prepend(until);
      }
      if (loading == null) progress = (progress?.box.remove(), null);
      else {
        if (!progress) {
          progress = { box: el("div", "space-y-1"), label: el("p", "text-sm text-base-content/80 tabular-nums"), bar: el("progress", "progress progress-primary w-full") };
          progress.bar.setAttribute("aria-label", say("loadingData"));
          progress.box.append(progress.label, progress.bar);
          main.prepend(progress.box);
        }
        const mb = bytes => (bytes / 2 ** 20).toFixed(1);
        progress.label.textContent = say("loadingProgress", { loaded: mb(loading.loaded), total: mb(loading.total) });
        progress.bar.max = loading.total;
        progress.bar.value = loading.loaded;
      }
    },
    alert(kind, message) {
      notice(kind, message);
    },
  };
}
