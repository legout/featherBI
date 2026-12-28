// Spec 0005 r3 acceptance 9 and spec 0007 acceptance 9 (contract v2): an independent shell, exercised through its controls and real charts.
import { execFileSync } from 'node:child_process';
import { cliArgs, cliCommand } from "./cli.mjs";
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { expect, test } from '@playwright/test';
import { filterButton } from './filter-control.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));

const command = cliCommand;
const buildArgs = args => cliArgs(['build', ...args]);
const config = path.join(root, 'fixtures/hand/acceptance.yaml');
const fixture = path.join(root, 'tests/fixtures/plain-shell.js');
const tile = (page, name) => page.getByRole('group', { name, exact: true });

async function clickBar(page, region, modifier) {
  const chart = tile(page, 'Revenue vs target by region');
  await expect(chart).not.toHaveAttribute('aria-busy', 'true');
  const img = chart.getByRole('img');
  await expect(img).toBeVisible();
  await expect.poll(() => img.evaluate(node => [...node.querySelectorAll('canvas')].some(c => {
    const data = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    for (let i = 3; i < data.length; i += 4) if (data[i]) return true;
    return false;
  }))).toBe(true);
  await img.scrollIntoViewIfNeeded();
  const point = await img.evaluate(async (node, region) => {
    const { charts } = JSON.parse(document.getElementById('dashboard').textContent);
    const echarts = await import(charts.url);
    const box = node.getBoundingClientRect();
    const [x, y] = echarts.getInstanceByDom(node).convertToPixel({ seriesIndex: 0 }, [region, 400]);
    return { x: box.x + x - 20, y: box.y + y };
  }, region);
  if (modifier) await page.keyboard.down(modifier);
  await page.mouse.click(point.x, point.y);
  if (modifier) await page.keyboard.up(modifier);
}
const clickEU = page => clickBar(page, 'EU');

for (const offline of [false, true]) {
  test(`alternate shell: hand journey${offline ? ' offline' : ''}`, async ({ page }) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'plain-shell-'));
    try {
      const shell = path.join(dir, 'shell.js'), html = path.join(dir, 'dashboard.html');
      fs.copyFileSync(fixture, shell);
      execFileSync(command, buildArgs([config, '--shell', shell, '--out', html, ...(offline ? ['--offline'] : [])]), { cwd: root, stdio: 'pipe' });
      fs.unlinkSync(shell); // The viewer cannot load the original file.
      const requests = [], errors = [];
      if (offline) await page.route(target => !target.href.startsWith('file:'), route => { requests.push(route.request().url()); return route.abort(); });
      page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
      page.on('pageerror', e => errors.push(String(e)));
      await page.goto(pathToFileURL(html).href);
      await expect(page.getByText('Plain shell', { exact: true })).toBeVisible();
      const revenue = amount => expect(tile(page, 'Revenue').getByText(amount, { exact: true })).toBeVisible();
      await revenue('$2,260.50');
      await clickEU(page);
      await revenue('$850.00');
      await expect(tile(page, 'Sales rows')).toContainText('6 rows (filtered)');
      await expect(tile(page, 'Region × month').getByRole('row', { name: /^EU/ }).getByRole('cell').nth(1)).toHaveText('$300.00');
      expect(new URL(page.url()).hash).toBe('#region=EU');
      await page.getByLabel('From').fill('2025-02-01');
      await page.getByLabel('To').fill('2025-02-28');
      await revenue('$300.00');
      await expect(tile(page, 'Sales rows')).toContainText('2 rows (filtered)');
      // Spec 0008 §5, §6: dates other than `page.defaultDates` have a chip; its × restores them and leaves the region (EU is 850.00).
      const chips = page.getByLabel('Active filters').getByRole('button');
      await expect(chips).toHaveText(['region: EU ×', 'date: 2025-02-01 – 2025-02-28 ×']);
      await page.getByRole('button', { name: 'Remove date: 2025-02-01 – 2025-02-28' }).click();
      await revenue('$850.00');
      await expect(chips).toHaveText(['region: EU ×']);
      expect(new URL(page.url()).hash).toBe('#region=EU');
      await page.getByRole('button', { name: 'Reset', exact: true }).click();
      await revenue('$2,260.50');
      // Spec 0007 acceptance 9: examples 1 and 2 through this shell's own controls (a multiple select, one chip per value).
      const region = page.getByRole('listbox', { name: 'region' });
      await region.selectOption([{ index: 0 }, { index: 1 }]); // EU and US
      await revenue('$2,260.50');
      await expect(region).toHaveValues(['1', '2']); // the plain shell's option indexes
      await expect(chips).toHaveText(['region: EU ×', 'region: US ×']);
      expect(new URL(page.url()).hash).toBe('#region=EU&region=US');
      await page.getByRole('button', { name: 'Remove region: US' }).click();
      await revenue('$850.00');
      await expect(region).toHaveValues(['1']);
      await page.getByRole('button', { name: 'Remove region: EU' }).click();
      await revenue('$2,260.50');
      await clickBar(page, 'EU');
      await revenue('$850.00');
      await clickBar(page, 'US', 'ControlOrMeta'); // on macOS Ctrl+click is the context menu (#341)
      await revenue('$2,260.50');
      await expect(chips).toHaveText(['region: EU ×', 'region: US ×']);
      await clickBar(page, 'EU', 'ControlOrMeta');
      await revenue('$1,410.50');
      await expect(chips).toHaveText(['region: US ×']);
      await clickBar(page, 'US');
      await revenue('$2,260.50');
      await expect(chips).toHaveCount(0);
      expect(requests).toEqual([]);
      expect(errors).toEqual([]);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
}

// Review of #143: contract paths the hand journey does not reach. Each builds the hand fixture with a variant of the plain
// shell (its declaration line kept first) or with the default shell, and drives the page through its widgets.
function variant(dir, edit, { configFile = config, extra = [] } = {}) {
  const shell = path.join(dir, 'shell.js'), html = path.join(dir, 'dashboard.html');
  fs.writeFileSync(shell, edit(fs.readFileSync(fixture, 'utf8')));
  execFileSync(cliCommand, cliArgs(['build', configFile, '--shell', shell, '--out', html, ...extra]), { cwd: root, stdio: 'pipe' });
  return pathToFileURL(html).href;
}
const revenueIs = (page, amount) => expect(tile(page, 'Revenue').getByText(amount, { exact: true })).toBeVisible();
const scratch = async run => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shell-review-'));
  try { await run(dir); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
};

for (const shell of ['default', 'plain']) {
  test(`date chip restores an infinite default without clearing region (${shell} shell)`, async ({ page }) => scratch(async dir => {
    const yaml = path.join(dir, 'infinite.yaml'), html = path.join(dir, 'infinite.html');
    fs.writeFileSync(yaml, `title: Infinite dates
name: infinite
sources:
  t: { read: "(VALUES (DATE '2025-01-05', 'EU', 7), (DATE '2025-02-10', 'EU', 11), (DATE 'infinity', 'EU', 19), (DATE '2025-02-10', 'US', 100)) v(day, region, amount)" }
dims:
  region: {col: region}
date: {col: day, default: all}
tiles:
  - { type: kpi, title: Total, sql: "SELECT SUM(amount) AS value FROM t WHERE {{filters:t}}" }
`);
    execFileSync(cliCommand, cliArgs(['build', yaml, '--out', html, '--offline', ...(shell === 'plain' ? ['--shell', fixture] : [])]), { cwd: root, stdio: 'pipe' });
    await page.goto(pathToFileURL(html).href + '#region=EU&date=2025-02-01..2025-02-28');
    await expect(tile(page, 'Total').getByText('11', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Remove date: 2025-02-01 – 2025-02-28' }).click();
    await expect(tile(page, 'Total').getByText('37', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Remove region: EU' })).toBeVisible();
    await expect(page.getByRole('button', { name: /Remove date:/ })).toHaveCount(0);
    expect(new URL(page.url()).hash).toBe('#region=EU');
  }));
}

test('plain shell zoom and Inspect controls respect a wrapped custom toolbar', async ({ page }) => scratch(async dir => {
  const url = variant(dir, source => source.replace("const value = tile.type === 'kpi'", `if (toolbar) {
        const custom = document.createElement('div');
        custom.dataset.customToolbarRow = '';
        custom.style.flexWrap = 'wrap';
        toolbar.before(custom);
        custom.append(toolbar);
        toolbar.setAttribute('role', 'group');
        toolbar.setAttribute('aria-label', 'Renderer toolbar');
      }
      const value = tile.type === 'kpi'`), { extra: ['--offline'] });
  const errors = [], network = [];
  page.on('pageerror', error => errors.push(String(error)));
  page.on('console', message => message.type() === 'error' && errors.push(message.text()));
  page.on('request', request => /^https?:/.test(request.url()) && network.push(request.url()));
  await page.goto(url);
  await revenueIs(page, '$2,260.50');
  const chart = tile(page, 'Revenue vs target by region');
  await expect(chart.getByRole('img')).toBeVisible();
  const toolbar = chart.getByRole('group', { name: 'Renderer toolbar', exact: true });
  const toggle = toolbar.getByRole('button', { name: 'Zoom', exact: true });
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await toggle.click();
  const panel = toolbar.getByRole('group', { name: 'Zoom', exact: true });
  await expect(panel).toBeVisible({ timeout: 3000 });
  await panel.getByRole('button', { name: 'Zoom in', exact: true }).click();
  await expect(panel.getByRole('button', { name: 'Undo zoom', exact: true })).toBeEnabled();
  await toggle.click();
  await expect(panel).toBeHidden();
  await expect(chart.locator('[data-custom-toolbar-row]')).toHaveCSS('flex-wrap', 'wrap');
  const inspect = toolbar.getByRole('button', { name: 'Inspect', exact: true });
  await expect(inspect).toBeVisible();
  await inspect.click();
  await expect(chart.getByRole('group', { name: 'Inspect', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  expect(errors).toEqual([]);
  expect(network).toEqual([]);
}));

test('a navigation while the shell module loads wins over the hash read before it', async ({ page }) => scratch(async dir => {
  // The module's own top-level code runs during the import: it stands in for a viewer navigating meanwhile, and it keeps
  // the import pending until that navigation's hashchange has been dispatched.
  const url = variant(dir, source => source.replace('\n', '\nlocation.hash = "#region=US";\nawait new Promise(resolve => addEventListener("hashchange", () => setTimeout(resolve, 50), { once: true }));\n'));
  await page.goto(url);
  await expect(tile(page, 'Revenue').getByText('$1,410.50', { exact: true })).toBeVisible(); // US hand total
  await expect(page.getByRole('listbox', { name: 'region' })).toHaveValues(['2']); // the plain shell's option index of US
  expect(new URL(page.url()).hash).toBe('#region=US');
}));

test('a sparse tile handle array stops the page with the contract diagnostic on the root', async ({ page }) => scratch(async dir => {
  const url = variant(dir, source => source.replace('    tiles, queryHost,', '    tiles: Object.assign(new Array(tiles.length), { 0: tiles[0] }), queryHost,'));
  await page.goto(url);
  await expect(page.locator('#featherbi')).toHaveText(/^featherBI: this page's shell does not meet shell contract v7 \(tile 2 \(echarts\)/);
}));

// #437 (WCAG 1.4.10): a tile's error carries the engine's line, of any length and with words that have no break. The
// documented plain shell shows all of it at 320 and 390 px, also at doubled text, without a sideways scroll.
test('the plain shell wraps a long tile error inside a narrow window', async ({ page }) => scratch(async dir => {
  fs.copyFileSync(path.join(root, 'fixtures/hand/sales.parquet'), path.join(dir, 'sales.parquet'));
  const configFile = path.join(dir, 'long.yaml');
  fs.writeFileSync(configFile, `title: Long\nname: long\nsources:\n  sales: {read: "read_parquet('sales.parquet')"}\nparams:\n  n: {type: number, default: 1, min: 1, max: 120, step: 1}\ntiles:\n  - {type: kpi, title: Figure, sql: "SELECT CAST(CASE WHEN {{param:n}} > 1 THEN repeat('X', 120) ELSE '1' END AS INT) AS value FROM sales LIMIT 1"}\n`);
  const url = variant(dir, source => source, { configFile });
  const long = 'X'.repeat(120);
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto(`${url}#p.n=120`);
    await page.reload();
    const alert = page.getByRole('alert');
    await expect(alert).toContainText(long);
    for (const fontSize of ['', '32px']) {
      await page.evaluate(size => { document.documentElement.style.fontSize = size; }, fontSize);
      const at = await alert.evaluate(node => ({ page: document.documentElement.scrollWidth, window: innerWidth, right: node.getBoundingClientRect().right, clipped: node.scrollWidth > node.clientWidth }));
      // At doubled text this shell's own parameter input is wider than a 320 px window, with or without an error.
      if (!fontSize) expect(at.page, `${width} px: no sideways scroll`).toBeLessThanOrEqual(at.window);
      expect(at.right, `${width} px ${fontSize}: the alert ends inside the window`).toBeLessThanOrEqual(at.window);
      expect(at.clipped, `${width} px ${fontSize}: nothing of the text is cut off`).toBe(false);
    }
  }
}));

test('a nonexistent day from a date control changes nothing', async ({ page }) => scratch(async dir => {
  await page.goto(variant(dir, source => source));
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  await revenueIs(page, '$2,260.50');
  const from = page.getByLabel('From');
  await from.evaluate(input => { input.type = 'text'; }); // a custom control can send any text
  for (const day of ['2025-02-30', '2025-13-01']) { // a day past its month's end; a month that does not exist
    await from.fill(day);
    await from.dispatchEvent('change');
  }
  expect(errors).toEqual([]);
  await page.getByLabel('To').fill('2025-02-28'); // a real day still applies, with From unchanged
  await revenueIs(page, '$1,490.00'); // README: January 250.00 + 450.00, February 300.00 + 490.00
  expect(new URL(page.url()).hash).toBe('#date=2025-01-05..2025-02-28');
}));

test('the default shell keeps an empty-string option apart from All, in the bar and in the hash', async ({ page }) => scratch(async dir => {
  const yaml = path.join(dir, 'blank.yaml'), html = path.join(dir, 'blank.html');
  fs.writeFileSync(yaml, `title: Blank region
name: blank
sources:
  t:
    read: "(SELECT * FROM (VALUES ('', 1), ('EU', 2)) v(region, revenue))"
dims:
  region: {col: region}
tiles:
  - { type: kpi, title: Revenue, sql: "SELECT SUM(revenue) AS value FROM t WHERE {{filters:t}}" }
`);
  execFileSync(cliCommand, cliArgs(['build', yaml, '--out', html]), { cwd: root, stdio: 'pipe' });
  await page.goto(pathToFileURL(html).href);
  await revenueIs(page, '3');
  const region = filterButton(page, 'region');
  await expect(region).toHaveText('All');
  await region.click();
  const options = page.getByRole('listbox', { name: 'region', exact: true }).getByRole('option');
  await expect(options).toHaveText(['(empty)', 'EU']);
  await options.first().click(); // the "" option
  await revenueIs(page, '1');
  expect(new URL(page.url()).hash).toBe('#region=');
  await page.reload();
  await revenueIs(page, '1');
  await expect(region).toHaveText('(empty)');
  await expect(page.getByRole('button', { name: 'Remove region: (empty)' })).toBeVisible();
}));
