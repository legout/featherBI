export const manifest = { shell: 7 };

export function mount(root, page, actions) {
  const el = (tag, parent, text) => {
    const node = document.createElement(tag);
    if (text != null) node.textContent = text;
    parent.append(node);
    return node;
  };
  const header = el('header', root);
  el('h1', header, page.title);
  el('div', header, 'Plain shell');
  el('div', header, `Design: ${page.design}`);
  if (page.logo) { const img = el('img', header); img.src = page.logo; img.alt = ''; }
  if (page.subtitle) el('div', header, page.subtitle);
  const line = el('div', header, page.headerLine || ''); line.hidden = !page.headerLine;
  const current = { defaultDates: page.defaultDates };
  // Contract v6: a file input per openable source; the files go to the renderer, which answers with data() and opening().
  const openers = new Map();
  for (const source of page.open) {
    const label = el('label', header, `Open data: ${source.label}`);
    const input = el('input', label); input.type = 'file'; input.multiple = source.multiple; input.accept = source.accept;
    input.onchange = () => { const files = [...input.files]; input.value = ''; if (files.length) actions.openData(source.name, files); };
    openers.set(source.name, input);
  }
  const theme = el('input', header); theme.type = 'checkbox'; theme.setAttribute('aria-label', 'Dark theme');
  theme.hidden = !page.canToggleTheme;
  theme.onchange = () => actions.theme(theme.checked);
  const launcher = page.query ? el('button', header, 'Query') : null;
  if (launcher) { launcher.hidden = true; launcher.onclick = () => actions.openQuery(); }
  const main = el('main', root);
  const bar = el('div', main);
  const holder = el('div', bar);
  const selects = new Map(), bands = new Map();
  const controls = ({ dimensions, ranges }) => {
    holder.replaceChildren(); selects.clear(); bands.clear();
    for (const dimension of dimensions) {
      const label = el('label', holder, dimension.name);
      const select = el('select', label); select.multiple = true; // nothing selected is All
      dimension.options.forEach((value, i) => { el('option', select, String(value)).value = String(i + 1); });
      select.onchange = () => actions.dim(dimension.name, dimension.options.filter((_, i) => select.options[i].selected));
      selects.set(dimension.name, { select, options: dimension.options });
    }
    for (const range of ranges) {
      const inputs = ['minimum', 'maximum'].map(end => {
        const input = el('input', holder); input.type = 'number'; input.step = 'any'; input.setAttribute('aria-label', `${range.name} ${end}`);
        if (range.min != null) input.min = range.min;
        if (range.max != null) input.max = range.max;
        // An integer a number cannot hold is passed as its digits.
        input.onchange = () => actions.range(range.name, ...inputs.map(i => (i.value === '' ? null : /^-?\d+$/.test(i.value) && !Number.isSafeInteger(Number(i.value)) ? i.value : Number(i.value))));
        return input;
      });
      bands.set(range.name, inputs);
    }
  };
  controls(page);
  const dates = {};
  if (page.hasDate) for (const name of ['from', 'to']) {
    const label = el('label', bar, name === 'from' ? 'From' : 'To');
    const input = el('input', label); input.type = 'date';
    input.onchange = () => actions.date(name, input.value || null);
    dates[name] = input;
  }
  // Contract v7: one plain input per parameter; actions.param ignores a value the parameter does not take.
  const knobs = new Map();
  for (const param of page.params) {
    const label = el('label', bar, param.label);
    const input = el('input', label); input.setAttribute('aria-label', param.label);
    input.onchange = () => actions.param(param.name, param.type === 'number' ? Number(input.value) : param.options.find(o => String(o) === input.value));
    knobs.set(param.name, input);
  }
  const chips = el('div', bar); chips.setAttribute('aria-label', page.labels.activeFilters);
  const reset = el('button', bar, page.labels.reset); reset.onclick = () => actions.reset(); // contract v7: the page's words
  const tablist = el('div', main); tablist.setAttribute('role', 'tablist'); tablist.hidden = page.layout !== 'tabs';
  const tabs = [], panels = [], tiles = [];
  page.groups.forEach((group, index) => {
    const tab = el('button', tablist, group.title || ''); tab.setAttribute('role', 'tab');
    tab.id = `plain-tab-${index}`; tab.setAttribute('aria-controls', `plain-panel-${index}`);
    tab.onclick = () => actions.tab(index + 1);
    tab.onkeydown = event => {
      let next = index;
      if (event.key === 'ArrowRight') next = (index + 1) % page.groups.length;
      else if (event.key === 'ArrowLeft') next = (index + page.groups.length - 1) % page.groups.length;
      else if (event.key === 'Home') next = 0;
      else if (event.key === 'End') next = page.groups.length - 1;
      else return;
      event.preventDefault(); actions.tab(next + 1);
    };
    tabs.push(tab);
    const panel = el('section', main); panels.push(panel);
    if (page.layout === 'tabs') { panel.id = `plain-panel-${index}`; panel.setAttribute('role', 'tabpanel'); panel.setAttribute('aria-labelledby', tab.id); }
    else if (group.title) el('h2', panel, group.title);
    group.tiles.forEach(tile => {
      const card = el('div', panel); card.setAttribute('role', 'group'); card.setAttribute('aria-label', tile.title); card.dataset.size = tile.size;
      const title = el('h2', card, tile.title);
      const toolbar = tile.type === 'kpi' ? null : el('div', card); // shell contract v4 and later: the renderer's buttons
      const value = tile.type === 'kpi' ? el('div', card) : null;
      const delta = value ? el('div', card) : null;
      const spark = value && tile.hasSpark ? document.createElementNS('http://www.w3.org/2000/svg', 'svg') : null;
      const line = spark ? document.createElementNS('http://www.w3.org/2000/svg', 'polyline') : null;
      if (spark) { spark.setAttribute('viewBox', '0 0 100 24'); spark.append(line); card.append(spark); }
      if (tile.note) el('div', card, tile.note);
      if (tile.type === 'control') el('div', card, tile.controls.map(c => c.name).join(', ')); // contract v7: the inputs it lists
      const error = el('div', card), empty = el('div', card);
      error.style.overflowWrap = 'anywhere'; // the engine's line has words of any length (#437): all of it, inside the window
      const host = value ? null : el('div', card);
      if (host) { host.style.width = '100%'; host.style.height = '320px'; }
      const sql = tile.showSql ? el('pre', card) : null; // contract v7: the statements the tile last ran
      tiles.push({ host, toolbar, ...(sql ? { sql: list => { sql.textContent = list.map(s => s.sql).join('\n'); } } : {}), update(patch) {
        if ('title' in patch) title.textContent = patch.title;
        if ('busy' in patch) card.setAttribute('aria-busy', String(patch.busy));
        if ('error' in patch) {
          error.textContent = patch.error || '';
          if (patch.error) error.setAttribute('role', 'alert');
          else error.removeAttribute('role');
        }
        if ('empty' in patch) empty.textContent = patch.empty || '';
        if (patch.kpi && value) { value.textContent = patch.kpi.value; delta.textContent = patch.kpi.delta; if (line) line.setAttribute('points', patch.kpi.points); }
      } });
    });
  });
  const remote = el('div', main), alerts = el('div', main), announce = el('div', main); announce.setAttribute('role', 'status');
  const dialog = el('dialog', root);
  const queryHost = page.query ? el('div', dialog) : null;
  if (queryHost) {
    const close = el('button', dialog, 'Close'); close.onclick = () => actions.closeQuery();
    dialog.oncancel = event => { event.preventDefault(); actions.closeQuery(); };
    dialog.prepend(close);
    queryHost.style.width = '90vw'; queryHost.style.height = '80vh';
  }
  return {
    tiles, queryHost,
    filters({ dims, from, to, ranges = {}, params = {} }) {
      for (const [name, input] of knobs) input.value = String(params[name]);
      chips.replaceChildren();
      for (const [name, inputs] of bands) {
        const { min, max } = Object.hasOwn(ranges, name) ? ranges[name] : { min: null, max: null };
        inputs[0].value = min ?? ''; inputs[1].value = max ?? '';
        if (min == null && max == null) continue;
        const text = `${name}: ${min != null && max != null ? `${min} – ${max}` : min != null ? `≥ ${min}` : `≤ ${max}`}`;
        const remove = el('button', chips, `${text} ×`); remove.setAttribute('aria-label', `Remove ${text}`); remove.onclick = () => actions.range(name, null, null);
      }
      for (const [name, { select, options }] of selects) {
        const chosen = Object.hasOwn(dims, name) ? dims[name] : [];
        options.forEach((value, i) => {
          select.options[i].selected = chosen.some(v => Object.is(v, value));
          if (!select.options[i].selected) return;
          const remove = el('button', chips, `${name}: ${String(value)} ×`); remove.setAttribute('aria-label', `Remove ${name}: ${String(value)}`); remove.onclick = () => actions.toggle(name, value);
        });
      }
      // Dates other than the default: one chip, whose × restores the default range and nothing else.
      const usual = current.defaultDates;
      if (usual && (from !== usual.from || to !== usual.to)) {
        const text = `date: ${from ?? '…'} – ${to ?? '…'}`;
        const remove = el('button', chips, `${text} ×`); remove.setAttribute('aria-label', `Remove ${text}`);
        remove.onclick = () => { actions.date('from', usual.from); actions.date('to', usual.to); };
      }
      if (dates.from) dates.from.value = from || '';
      if (dates.to) dates.to.value = to || '';
    },
    // Contract v6: the data-derived values again after an open. The renderer calls filters() right after.
    data({ dimensions, ranges, defaultDates, headerLine, message }) {
      controls({ dimensions, ranges }); current.defaultDates = defaultDates;
      line.textContent = headerLine || ''; line.hidden = !headerLine;
      if (message) { announce.textContent = ''; announce.textContent = message; }
    },
    opening(name, busy) { if (openers.has(name)) openers.get(name).disabled = busy; },
    tab(n, focus) {
      if (page.layout !== 'tabs') return;
      tabs.forEach((tab, i) => { tab.setAttribute('aria-selected', String(i === n - 1)); tab.tabIndex = i === n - 1 ? 0 : -1; panels[i].hidden = i !== n - 1; });
      if (focus) tabs[n - 1].focus();
    },
    theme(dark) { theme.checked = dark; },
    query(phase) {
      if (!launcher) return;
      launcher.hidden = phase === 'hidden';
      if (phase === 'open') { if (!dialog.open) dialog.showModal(); } else if (dialog.open) dialog.close();
    },
    remote(until, progress) {
      remote.replaceChildren();
      if (until) el('div', remote, until);
      if (progress) { el('div', remote, `Loading data ${(progress.loaded / 1048576).toFixed(1)} / ${(progress.total / 1048576).toFixed(1)} MB`); const bar = el('progress', remote); bar.max = progress.total; bar.value = progress.loaded; }
    },
    alert(_kind, message) { const notice = el('div', alerts, message); notice.setAttribute('role', 'alert'); },
  };
}
