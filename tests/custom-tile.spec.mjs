// Spec 0009 revision 2: public custom tile lifecycle and exact adjacent BIGINT filtering.
import { execFile, execFileSync, spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { promisify } from 'node:util';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { expect, test } from '@playwright/test';
import { cliArgs, cliCommand } from './cli.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));

const defaultConfig = `title: Custom journey
name: custom-journey
sources:
  t: { read: "(VALUES (9007199254740992::BIGINT, 7), (9007199254740993::BIGINT, 11)) v(counter, reading)" }
ranges:
  counter: {col: counter}
explore: false
tiles:
  - type: custom
    title: Exact counters
    entry: ./tile.mjs
    queries:
      selected: "SELECT counter, reading FROM t WHERE {{filters:t}} ORDER BY counter"
      allCounters: "SELECT counter FROM t ORDER BY counter"
`;

async function dashboard(page, module, run, config, env = process.env) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'custom-tile-'));
  try {
    fs.writeFileSync(path.join(dir, 'tile.mjs'), module);
    fs.writeFileSync(path.join(dir, 'dashboard.yaml'), config ?? defaultConfig);
    const html = path.join(dir, 'dashboard.html');
    execFileSync(cliCommand, cliArgs(['build', path.join(dir, 'dashboard.yaml'), '--out', html, '--offline']), { cwd: root, stdio: 'pipe', env });
    await page.route(url => !url.href.startsWith('file:'), route => route.abort());
    await page.goto(pathToFileURL(html).href);
    await run();
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

test('E8 offline page executes a relative module after its source is removed', async ({page}) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'custom-assets-'));
  try {
    fs.writeFileSync(path.join(dir, 'dashboard.yaml'), defaultConfig);
    fs.writeFileSync(path.join(dir, 'word.mjs'), "export const word = 'portable';");
    fs.writeFileSync(path.join(dir, 'tile.mjs'), `import {word} from './word.mjs';
export const manifest = {customTile: 1};
export function mount(host) { host.textContent = word; return {update() {}}; }`);
    const html = path.join(dir, 'dashboard.html');
    execFileSync(cliCommand, cliArgs(['build', path.join(dir, 'dashboard.yaml'), '--out', html, '--offline']), {cwd: root, stdio: 'pipe'});
    fs.rmSync(path.join(dir, 'tile.mjs'));
    fs.rmSync(path.join(dir, 'word.mjs'));
    await page.route(url => !url.href.startsWith('file:'), route => route.abort());
    await page.goto(pathToFileURL(html).href);
    await expect(page.getByText('portable', {exact: true})).toBeVisible();
  } finally { fs.rmSync(dir, {recursive: true, force: true}); }
});

for (const engine of ['duckdb-wasm', 'haybarn']) {
for (const mode of ['offline', 'default', 'split', 'remote']) {
test(`E8 static graph, CSS image and named asset work in ${mode} (${engine})`, async ({page}) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'custom-graph-'));
  const objects = new Map();
  const requests = [];
  const server = createServer(async (req, res) => {
    const key = new URL(req.url, 'http://localhost').pathname;
    requests.push(`${req.method} ${req.url}`);
    if (mode === 'split') {
      const file = path.join(dir, 'split', path.basename(key));
      if (!fs.existsSync(file)) return res.writeHead(404).end();
      return res.writeHead(200).end(fs.readFileSync(file));
    }
    if (req.method === 'HEAD') return res.writeHead(objects.has(key) ? 200 : 404).end();
    if (req.method === 'PUT') {
      const chunks = []; for await (const chunk of req) chunks.push(chunk);
      objects.set(key, Buffer.concat(chunks)); return res.writeHead(200).end();
    }
    const object = objects.get(key);
    if (!object) return res.writeHead(404).end();
    if (req.method === 'GET' && !new URL(req.url, 'http://localhost').searchParams.has('X-Amz-Signature')) return res.writeHead(403).end();
    res.writeHead(req.headers.range ? 206 : 200, {'Access-Control-Allow-Origin': '*'}).end(req.headers.range ? object.subarray(0, 1) : object);
  });
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const origin = `http://127.0.0.1:${server.address().port}`;
    const files = {
      'tile.mjs': `import './side.mjs';
import defaultValue from './default.mjs';
import {
  named as renamed
} from './nested/named.mjs';
import * as ns from './namespace.mjs';
import {viaNamed, viaStar, viaNamespace} from './exports.mjs';
import {left} from './left.mjs'; import {right} from './right.mjs';
import {state as twinA} from './twin-a.mjs'; import {state as twinB} from './twin-b.mjs';
// import './missing-comment.mjs';
const text = "import './missing-string.mjs'"; const template = \`import.meta\`;
const divide = 12 / 3; if (divide) /ok/.test('ok'); (()=>{const x=1;return x})();
export const manifest = {customTile: 1};
export function mount(host, api) {
  const image = host.appendChild(document.createElement('img')); image.alt = 'Declared logo'; image.src = api.asset('logo');
  const p = host.appendChild(document.createElement('p')); p.textContent = [defaultValue, renamed, ns.value, viaNamed, viaStar, viaNamespace.value, left === right, globalThis.sideCount].join('|');
  const button = host.appendChild(document.createElement('button')); button.textContent = 'Filter upper';
  button.onclick = () => api.range('counter', '9007199254740993', null);
  host.appendChild(document.createElement('p')).textContent = twinA === twinB ? 'equal files share one instance' : 'equal files stay distinct';
  const prefix = p.textContent;
  p.id = 'asset-result'; return {update({results}) { p.textContent = prefix + ':' + results.selected.rows.length + ',' + results.allCounters.rows.length; }};
}`,
      'side.mjs': 'globalThis.sideCount = (globalThis.sideCount || 0) + 1;',
      'default.mjs': "export default 'default';",
      'nested/named.mjs': "export {named} from '../named.mjs';",
      'named.mjs': "export const named = 'named';",
      'namespace.mjs': "export const value = 'namespace';",
      'exports.mjs': `export {value as viaNamed} from './named-export.mjs'; export * from './star.mjs'; export * as viaNamespace from './namespace.mjs';`,
      'named-export.mjs': "export const value = 'reexport';",
      'star.mjs': "export const viaStar = 'star';",
      'left.mjs': "export {shared as left} from './shared.mjs';",
      'right.mjs': "export {shared as right} from './shared.mjs';",
      'shared.mjs': 'export const shared = {};',
      'twin-a.mjs': 'export const state = {};',
      'twin-b.mjs': 'export const state = {};',
      'styles/tile.css': `#asset-result { background-image: url(./picture.svg); border-image-source: url("./picture.svg"); list-style-image: url(data:image/svg+xml,%3Csvg%20xmlns=%22http://www.w3.org/2000/svg%22/%3E); filter: url(#local-filter); } #asset-result + button { background-image: image-set(\\75rl(./picture.svg) type("image/svg+xml") 1x); } #asset-result + button + p { background-image: image-set(var(--icon, "./picture.svg") 1x); }`,
      'styles/picture.svg': '<svg xmlns="http://www.w3.org/2000/svg" width="7" height="5"><rect width="7" height="5" fill="blue"/></svg>',
      'logo.svg': '<svg xmlns="http://www.w3.org/2000/svg" width="2" height="2"><rect width="2" height="2" fill="red"/></svg>',
    };
    for (const [name, content] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(dir, name)), {recursive: true});
      fs.writeFileSync(path.join(dir, name), content);
    }
    fs.writeFileSync(path.join(dir, 'dashboard.yaml'), `engine: ${engine}\n` + defaultConfig.replace('    entry: ./tile.mjs', '    entry: ./tile.mjs\n    styles: [./styles/tile.css]\n    assets: {logo: ./logo.svg}') + '  - {type: text, title: Note, markdown: Note, styles: ["#asset-result { outline: 3px solid rgb(1, 2, 3); }"]}\n');
    const out = path.join(dir, mode === 'split' ? 'split' : 'dashboard.html');
    const modeArgs = {offline: ['--offline'], default: [], split: ['--split'], remote: ['--remote', 's3://bucket/prefix']}[mode];
    await promisify(execFile)(cliCommand, cliArgs(['build', path.join(dir, 'dashboard.yaml'), '--out', out, ...modeArgs]), {
      cwd: root, env: {...process.env, AWS_ACCESS_KEY_ID: 'test-access', AWS_SECRET_ACCESS_KEY: 'test-secret', AWS_SESSION_TOKEN: '', AWS_ENDPOINT_URL: origin},
    });
    if (mode === 'split') expect(fs.readdirSync(out).sort()).toEqual(['index.html', 't.parquet']);
    const uploaded = [...objects.keys()].find(key => key.endsWith('.parquet'));
    if (mode === 'remote') { expect(uploaded).toBeTruthy(); expect(requests.some(r => r.startsWith('PUT '))).toBe(true); requests.length = 0; }
    for (const name of Object.keys(files)) fs.rmSync(path.join(dir, name));
    if (mode === 'offline') await page.route(url => !url.href.startsWith('file:'), route => route.abort());
    await page.goto(mode === 'split' ? `${origin}/index.html` : pathToFileURL(out).href);
    const result = page.locator('#asset-result');
    await expect(result).toHaveText('default|named|namespace|reexport|star|namespace|true|1:2,2');
    await expect.poll(() => page.getByAltText('Declared logo').evaluate(img => img.complete && img.naturalWidth)).toBe(2);
    expect(await result.evaluate(async el => {
      const css = getComputedStyle(el).backgroundImage;
      const url = css.match(/^url\(["']?(.*?)["']?\)$/)?.[1];
      if (!url?.startsWith('data:image/')) return null;
      const image = new Image(); image.src = url;
      try { await image.decode(); } catch { return null; }
      return [image.naturalWidth, image.naturalHeight];
    })).toEqual([7, 5]);
    expect(await result.evaluate(el => getComputedStyle(el).borderImageSource)).toContain('data:image/');
    expect(await result.evaluate(el => getComputedStyle(el).listStyleImage)).toContain('data:image/');
    expect(await result.evaluate(el => getComputedStyle(el).filter)).toContain('#local-filter');
    expect(await page.getByRole('button', {name: 'Filter upper'}).evaluate(el => getComputedStyle(el).backgroundImage)).toContain('data:image/svg+xml');
    expect(await page.getByText('equal files stay distinct', {exact: true}).evaluate(el => getComputedStyle(el).backgroundImage), 'an image-set var() fallback string').toContain('data:image/svg+xml');
    expect(await result.evaluate(el => getComputedStyle(el).outlineColor), 'a built-in tile carries no stylesheet').not.toBe('rgb(1, 2, 3)');
    await expect(page.getByText('equal files stay distinct', {exact: true})).toBeVisible();
    await page.getByRole('button', {name: 'Filter upper'}).click();
    await expect(result).toHaveText('default|named|namespace|reexport|star|namespace|true|1:1,2');
    if (mode === 'split') expect(requests).toContain('GET /t.parquet');
    if (mode === 'remote') expect(requests.some(r => r.startsWith(`GET ${uploaded}?`) && /[?&]X-Amz-Signature=/i.test(r))).toBe(true);
  } finally { await new Promise(resolve => server.close(resolve)); fs.rmSync(dir, {recursive: true, force: true}); }
});
}
}

for (const engine of ['duckdb-wasm', 'haybarn']) {
test(`named results preserve exact counters and select the upper row (${engine})`, async ({ page }) => {
  await dashboard(page, `
export const manifest = {customTile: 1};
export function mount(host, api) {
  const output = host.appendChild(document.createElement('pre'));
  const button = host.appendChild(document.createElement('button'));
  button.textContent = 'Select upper';
  const lower = host.appendChild(document.createElement('button'));
  lower.textContent = 'Select lower';
  return {update({results}) {
    output.textContent = JSON.stringify(results);
    button.onclick = () => api.range('counter', results.allCounters.rows[1].counter, null);
    lower.onclick = () => api.range('counter', results.allCounters.rows[0].counter, null);
  }};
}`, async () => {
    const output = page.locator('pre');
    await expect.poll(async () => JSON.parse((await output.textContent()) || 'null')).toEqual({
      selected: { columns: [{name: 'counter', type: 'BIGINT'}, {name: 'reading', type: 'INTEGER'}], rows: [{counter: '9007199254740992', reading: 7}, {counter: '9007199254740993', reading: 11}] },
      allCounters: { columns: [{name: 'counter', type: 'BIGINT'}], rows: [{counter: '9007199254740992'}, {counter: '9007199254740993'}] },
    });
    await page.getByRole('button', {name: 'Select upper'}).click();
    await expect.poll(async () => JSON.parse((await output.textContent()) || '{}').selected?.rows).toEqual([{counter: '9007199254740993', reading: 11}]);
    await page.getByRole('button', {name: 'Select lower'}).click();
    await expect.poll(async () => JSON.parse((await output.textContent()) || '{}').selected?.rows).toEqual([{counter: '9007199254740992', reading: 7}, {counter: '9007199254740993', reading: 11}]);
  }, `engine: ${engine}\n${defaultConfig}`);
});
}

test('an older aborted update rejecting after a newer success cannot show an error', async ({ page }) => {
  await dashboard(page, `
export const manifest = {customTile: 1};
export function mount(host, api) {
  const state = host.appendChild(document.createElement('p'));
  const next = host.appendChild(document.createElement('button'));
  const reject = host.appendChild(document.createElement('button'));
  const current = host.appendChild(document.createElement('button'));
  current.textContent = 'Reject current';
  current.onclick = () => api.range('counter', '9007199254740992', null);
  next.textContent = 'New generation'; reject.textContent = 'Reject old';
  let first = true, rejectOld;
  reject.onclick = () => { rejectOld(new Error('stale rejection')); setTimeout(() => { reject.textContent = 'Old rejection settled'; }, 0); };
  return {update({results, signal}) {
    if (first) {
      first = false;
      next.onclick = () => api.range('counter', results.allCounters.rows[1].counter, null);
      signal.addEventListener('abort', () => { reject.textContent = 'Reject aborted old'; });
      state.textContent = 'old pending';
      return new Promise((resolve, fail) => { rejectOld = fail; });
    }
    if (results.selected.rows.length === 2) return Promise.reject(new Error('current rejection'));
    state.textContent = 'new: ' + results.selected.rows.map(r => r.reading).join(',');
  }};
}`, async () => {
    await expect(page.getByText('old pending')).toBeVisible();
    await page.getByRole('button', {name: 'New generation'}).click();
    await expect(page.getByText('new: 11')).toBeVisible();
    await page.getByRole('button', {name: 'Reject aborted old'}).click();
    await expect(page.getByRole('button', {name: 'Old rejection settled'})).toBeVisible();
    await expect(page.getByRole('alert').and(page.locator(':visible'))).toHaveCount(0);
    await expect(page.getByText('new: 11')).toBeVisible();
    await page.getByRole('button', {name: 'Reject current'}).click();
    await expect(page.getByRole('alert').filter({hasText: 'Exact counters'})).toBeVisible();
    await page.getByRole('button', {name: 'New generation'}).click();
    await expect(page.getByRole('alert').filter({hasText: 'Exact counters'})).toHaveCount(0);
    await expect(page.getByText('new: 11')).toBeVisible();
  });
});

test('a queued filter change immediately aborts and invalidates the previous custom update', async ({page}) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'custom-queued-'));
  try {
    const config = `title: Queued filters
name: queued-filters
sources:
  t: {read: "(VALUES (7), (11)) v(amount)"}
ranges:
  amount: {col: amount}
explore: false
tiles:
  - type: custom
    title: Queued custom
    entry: ./tile.mjs
    queries: {values: "SELECT amount FROM t WHERE {{filters:t}} ORDER BY amount"}
  - type: custom
    title: Pending sibling
    entry: ./blocker.mjs
    queries: {values: "SELECT amount FROM t"}
`;
    fs.writeFileSync(path.join(dir, 'dashboard.yaml'), config);
    fs.writeFileSync(path.join(dir, 'tile.mjs'), `
export const manifest = {customTile: 1};
export function mount(host, api) {
  const output = host.appendChild(document.createElement('p'));
  const button = host.appendChild(document.createElement('button'));
  button.textContent = 'Supersede pending';
  let rejectOld;
  button.onclick = () => { api.range('amount', 11, null); rejectOld(new Error('stale queued rejection')); };
  let first = true;
  return {update({results, signal}) {
    if (first) {
      first = false;
      output.textContent = 'old ready';
      signal.addEventListener('abort', () => { output.textContent = 'old aborted'; }, {once: true});
      return new Promise((resolve, reject) => { rejectOld = reject; });
    }
    output.textContent = 'new: ' + results.values.rows.map(row => row.amount).join(',');
  }};
}`);
    fs.writeFileSync(path.join(dir, 'blocker.mjs'), `
await new Promise(resolve => { window.releaseBlocker = resolve; });
export const manifest = {customTile: 1};
export function mount() { return {update() {}}; }
`);
    const html = path.join(dir, 'dashboard.html');
    execFileSync(cliCommand, cliArgs(['build', path.join(dir, 'dashboard.yaml'), '--out', html, '--offline']), {cwd: root, stdio: 'pipe'});
    await page.route(url => !url.href.startsWith('file:'), route => route.abort());
    await page.goto(pathToFileURL(html).href, {waitUntil: 'commit'});
    await expect(page.getByText('old ready')).toBeVisible();
    await page.getByRole('button', {name: 'Supersede pending'}).click();
    await expect(page.getByText('old aborted')).toBeVisible();
    await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 0)));
    await expect(page.getByRole('alert').and(page.locator(':visible'))).toHaveCount(0);
    await page.evaluate(() => window.releaseBlocker());
    await expect(page.getByText('new: 11')).toBeVisible();
  } finally { fs.rmSync(dir, {recursive: true, force: true}); }
});

test('invalid range actions do not replace the current valid filter', async ({page}) => {
  await dashboard(page, `
export const manifest = {customTile: 1};
export function mount(host, api) {
  const output = host.appendChild(document.createElement('pre'));
  for (const [label, act] of [
    ['Set valid', () => api.range('counter', '9007199254740993', null)],
    ['Reverse bounds', () => api.range('counter', 9, 2)],
    ['Non-finite', () => api.range('counter', Infinity, null)],
    ['Select reading', () => api.dim('reading', [11])],
    ['Clear reading', () => api.dim('reading', [])],
  ]) {
    const button = host.appendChild(document.createElement('button'));
    button.textContent = label; button.onclick = act;
  }
  return {update({results, filters}) { output.textContent = JSON.stringify({rows: results.selected.rows, filters}); }};
}`, async () => {
    const state = async () => JSON.parse((await page.locator('pre').textContent()) || '{}');
    await page.getByRole('button', {name: 'Set valid'}).click();
    await expect.poll(async () => (await state()).rows).toEqual([{counter: '9007199254740993', reading: 11}]);
    for (const name of ['Reverse bounds', 'Non-finite']) {
      await page.getByRole('button', {name}).click();
      await expect(page.getByRole('button', {name: 'Remove counter: ≥ 9007199254740993'})).toBeVisible();
      expect(new URL(page.url()).hash).toBe('#counter=9007199254740993..');
      await page.getByRole('button', {name: 'Select reading'}).click();
      await expect.poll(async () => (await state()).filters?.dims.reading).toEqual([11]);
      await expect.poll(async () => (await state()).filters?.ranges.counter).toEqual({min: '9007199254740993', max: null});
      await expect.poll(async () => (await state()).rows).toEqual([{counter: '9007199254740993', reading: 11}]);
      expect(new URL(page.url()).hash).toBe('#reading=11&counter=9007199254740993..');
      await page.getByRole('button', {name: 'Clear reading'}).click();
      await expect.poll(async () => {
        const reading = (await state()).filters?.dims.reading;
        return reading === undefined ? [] : reading;
      }).toEqual([]);
    }
  }, defaultConfig.replace('ranges:\n', 'dims:\n  reading: {col: reading}\nranges:\n'));
});

test('invalid dimension member rejects the whole selection', async ({page}) => {
  const config = `title: Dimension actions
name: dimension-actions
sources:
  t: {read: "(VALUES ('EU', 7), ('US', 11)) v(region, reading)"}
dims:
  region: {col: region}
ranges:
  reading: {col: reading}
explore: false
tiles:
  - type: custom
    title: Region tile
    entry: ./tile.mjs
    queries:
      selected: "SELECT region, reading FROM t WHERE {{filters:t}} ORDER BY region"
`;
  await dashboard(page, `
export const manifest = {customTile: 1};
export function mount(host, api) {
  const output = host.appendChild(document.createElement('pre'));
  for (const [label, act] of [
    ['Valid EU', () => api.dim('region', ['EU'])],
    ['Invalid mixed', () => api.dim('region', ['US', 'missing'])],
    ['Invalid toggle', () => api.toggle('region', 'missing')],
    ['Unknown dimension', () => api.dim('missing', ['US'])],
    ['Clear dimension', () => api.dim('region', [])],
    ['Set reading', () => api.range('reading', 7, null)],
    ['Clear reading', () => api.range('reading', null, null)],
  ]) {
    const button = host.appendChild(document.createElement('button'));
    button.textContent = label; button.onclick = act;
  }
  return {update({results, filters}) { output.textContent = JSON.stringify({results, filters}); }};
}`, async () => {
    const state = async () => JSON.parse((await page.locator('pre').textContent()) || '{}');
    await page.getByRole('button', {name: 'Valid EU'}).click();
    await expect.poll(async () => (await state()).results?.selected.rows).toEqual([{region: 'EU', reading: 7}]);
    for (const name of ['Invalid mixed', 'Invalid toggle', 'Unknown dimension']) {
      await page.getByRole('button', {name}).click();
      await expect(page.getByRole('button', {name: 'Remove region: EU'})).toBeVisible();
      expect(new URL(page.url()).hash).toBe('#region=EU');
      await page.getByRole('button', {name: 'Set reading'}).click();
      await expect.poll(async () => (await state()).filters?.ranges.reading).toEqual({min: 7, max: null});
      await expect.poll(async () => (await state()).filters?.dims).toEqual({region: ['EU']});
      await expect.poll(async () => (await state()).results?.selected.rows).toEqual([{region: 'EU', reading: 7}]);
      expect(new URL(page.url()).hash).toBe('#region=EU&reading=7..');
      await page.getByRole('button', {name: 'Clear reading'}).click();
      await expect.poll(async () => {
        const reading = (await state()).filters?.ranges.reading;
        return reading === undefined ? {min: null, max: null} : reading;
      }).toEqual({min: null, max: null});
    }
    await page.getByRole('button', {name: 'Clear dimension'}).click();
    await expect.poll(async () => (await state()).results?.selected.rows).toEqual([{region: 'EU', reading: 7}, {region: 'US', reading: 11}]);
  }, config);
});

test('custom dimension actions require exact options without VARCHAR instant coercion', async ({page}) => {
  const config = `title: Exact custom actions
name: exact-custom-actions
sources:
  t: {read: "(VALUES (9007199254740993::BIGINT, '2025-01-05 12:00:00+00', 'EU')) v(counter, printed, region)"}
  empty: {read: "(SELECT '2025-01-05 12:00:00+00'::TIMESTAMPTZ AS printed WHERE FALSE)"}
dims:
  counter: {col: counter}
  printed: {col: printed}
  region: {col: region}
explore: false
tiles:
  - type: custom
    title: Exact actions
    entry: ./tile.mjs
    queries:
      selected: "SELECT counter, printed, region FROM t WHERE {{filters:t}}"
`;
  await dashboard(page, `
export const manifest = {customTile: 1};
export function mount(host, api) {
  const output = host.appendChild(document.createElement('pre'));
  for (const [label, act] of [
    ['Rounded dim', () => api.dim('counter', [9007199254740992])],
    ['Rounded toggle', () => api.toggle('counter', 9007199254740992)],
    ['VARCHAR instant', () => api.dim('printed', ['2025-01-05 13:00:00+01'])],
    ['Valid region', () => api.dim('region', ['EU'])],
    ['Clear region', () => api.dim('region', [])],
  ]) {
    const button = host.appendChild(document.createElement('button'));
    button.textContent = label; button.onclick = act;
  }
  return {update({results, filters}) { output.textContent = JSON.stringify({results, filters}); }};
}`, async () => {
    const state = async () => JSON.parse((await page.locator('pre').textContent()) || '{}');
    await expect.poll(async () => (await state()).results?.selected.rows).toHaveLength(1);
    for (const name of ['Rounded dim', 'Rounded toggle', 'VARCHAR instant']) {
      await page.getByRole('button', {name, exact: true}).click();
      expect(new URL(page.url()).hash).toBe('');
      await page.getByRole('button', {name: 'Valid region'}).click();
      await expect.poll(async () => (await state()).filters?.dims).toEqual({region: ['EU']});
      await expect.poll(async () => (await state()).results?.selected.rows).toHaveLength(1);
      await page.getByRole('button', {name: 'Clear region'}).click();
      await expect.poll(async () => (await state()).filters?.dims).toEqual({});
    }
  }, config);
});

test('custom gestures and shell filters cross-filter a KPI and both excluded queries', async ({page}) => {
  const config = `title: Cross filter
name: cross-filter
sources:
  t: {read: "(VALUES ('EU', DATE '2025-01-01', 3), ('EU', DATE '2025-01-02', 7), ('EU', DATE '2025-01-02', 9), ('US', DATE '2025-01-02', 11), ('US', DATE '2025-01-03', 20)) v(region, day, amount)"}
dims:
  region: {col: region}
date: {col: day, default: all}
ranges:
  amount: {col: amount}
explore: false
tiles:
  - type: custom
    title: Cross filter tile
    entry: ./tile.mjs
    exclude: [region]
    queries:
      total: "SELECT SUM(amount)::INTEGER AS value FROM t WHERE {{filters:t}}"
      count: "SELECT COUNT(*)::INTEGER AS value FROM t WHERE {{filters:t}}"
  - {type: kpi, title: Total, sql: "SELECT SUM(amount) AS value FROM t WHERE {{filters:t}}"}
`;
  await dashboard(page, `
export const manifest = {customTile: 1};
export function mount(host, api) {
  const output = host.appendChild(document.createElement('pre'));
  let snapshot;
  for (const [label, act] of [
    ['Select EU', () => api.dim('region', ['EU'])],
    ['Select date', () => { api.date('from', '2025-01-02'); api.date('to', '2025-01-02'); }],
    ['Invalid date', () => api.date('from', '2025-02-30')],
    ['Select range', () => api.range('amount', 8, null)],
    ['Mutate snapshot', () => { try { snapshot.dims.region.splice(0, 1, 'US'); } catch {} }],
    ['Raise range', () => api.range('amount', 10, null)],
  ]) {
    const button = host.appendChild(document.createElement('button'));
    button.textContent = label; button.onclick = act;
  }
  return {update({results, filters}) { snapshot = filters; output.textContent = JSON.stringify({results, filters}); }};
}`, async () => {
    const state = async () => JSON.parse((await page.locator('pre').textContent()) || '{}');
    const total = page.getByRole('group', {name: 'Total', exact: true});
    const kpi = value => expect(total.getByText(String(value), {exact: true})).toBeVisible();
    const pair = async (sum, count) => {
      await expect.poll(async () => (await state()).results?.total.rows).toEqual([{value: sum}]);
      await expect.poll(async () => (await state()).results?.count.rows).toEqual([{value: count}]);
    };
    await kpi(50); await pair(50, 5);
    await page.getByRole('button', {name: 'Select EU'}).click();
    await kpi(19); await pair(50, 5);
    await page.getByRole('button', {name: 'Select date'}).click();
    await kpi(16); await pair(27, 3);
    await page.getByRole('button', {name: 'Invalid date'}).click();
    await expect(page.getByLabel('From')).toHaveValue('2025-01-02');
    await page.getByRole('button', {name: 'Select range'}).click();
    await kpi(9); await pair(20, 2);
    await expect.poll(async () => (await state()).filters?.from).toBe('2025-01-02');
    await page.getByRole('button', {name: 'Mutate snapshot'}).click();
    await page.getByRole('button', {name: 'Raise range'}).click();
    await expect.poll(async () => (await state()).filters?.dims.region).toEqual(['EU']);
    await pair(11, 1);
    await expect(page.getByRole('button', {name: 'Remove region: EU'})).toBeVisible();
    await page.getByRole('button', {name: 'Remove region: EU'}).click();
    await page.getByRole('button', {name: 'region'}).click();
    await page.getByRole('option', {name: 'US', exact: true}).click();
    await kpi(11);
    await expect.poll(async () => (await state()).filters?.dims.region).toEqual(['US']);
    await pair(11, 1);
    await page.getByLabel('To', {exact: true}).fill('2025-01-03');
    await kpi(31); await pair(31, 2);
    await expect.poll(async () => (await state()).filters?.to).toBe('2025-01-03');
  }, config);
});

test('plain v3 shell renders a rebuilt standalone custom tile without its source', async ({page}) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'plain-custom-'));
  const recipient = fs.mkdtempSync(path.join(os.tmpdir(), 'plain-recipient-'));
  try {
    const entry = path.join(dir, 'tile.mjs');
    const config = path.join(dir, 'dashboard.yaml');
    const html = path.join(dir, 'dashboard.html');
    const shell = path.join(root, 'tests/fixtures/plain-shell.js');
    const module = label => `export const manifest = {customTile: 1};
export function mount(host) { return {update({results}) { host.textContent = '${label}: ' + results.values.rows[0].value; }}; }`;
    fs.writeFileSync(config, queryConfig('SELECT 7 AS value'));
    const build = () => execFileSync(cliCommand, cliArgs(['build', config, '--shell', shell, '--out', html, '--offline']), {cwd: root, stdio: 'pipe'});
    fs.writeFileSync(entry, module('First'));
    build();
    await page.route(url => !url.href.startsWith('file:'), route => route.abort());
    await page.goto(pathToFileURL(html).href);
    await expect(page.getByText('Plain shell', {exact: true})).toBeVisible();
    await expect(page.getByText('First: 7', {exact: true})).toBeVisible();
    fs.writeFileSync(entry, module('Rebuilt'));
    build();
    const copiedHtml = path.join(recipient, 'dashboard.html');
    fs.copyFileSync(html, copiedHtml);
    fs.rmSync(dir, {recursive: true, force: true});
    await page.goto(pathToFileURL(copiedHtml).href);
    await expect(page.getByText('Rebuilt: 7', {exact: true})).toBeVisible();
  } finally {
    fs.rmSync(dir, {recursive: true, force: true});
    fs.rmSync(recipient, {recursive: true, force: true});
  }
});

test('mount APIs are live during setup and revoked after failure', async ({page}) => {
  const config = `title: Mount API
name: mount-api
sources:
  t: {read: "(VALUES (7), (11)) v(amount)"}
ranges:
  amount: {col: amount}
explore: false
tiles:
  - type: custom
    title: Setup API
    entry: ./tile.mjs
    queries: {values: "SELECT amount FROM t"}
  - type: custom
    id: failed-mount
    entry: ./tile.mjs
    queries: {values: "SELECT amount FROM t"}
  - {type: kpi, title: Total, sql: "SELECT SUM(amount) AS value FROM t"}
`;
  await dashboard(page, `
export const manifest = {customTile: 1};
export function mount(host, api) {
  if (api.id === 'failed-mount') {
    window.failedMountApi = api;
    throw new Error('mount failed');
  }
  api.reportError(new Error('mount report'));
  const reported = [...document.querySelectorAll('[role=alert]')].some(node => node.textContent.includes('Setup API'));
  let rejected = false;
  try { api.asset('missing'); } catch { rejected = true; }
  host.textContent = 'mount report: ' + reported + '; asset rejected: ' + rejected;
  return {update() {}};
}`, async () => {
    await expect(page.getByText('mount report: true; asset rejected: true', {exact: true})).toBeVisible();
    await expect(page.getByRole('alert').filter({hasText: 'failed-mount'})).toBeVisible();
    const total = page.getByRole('group', {name: 'Total', exact: true});
    await expect(total.getByText('18', {exact: true})).toBeVisible();
    const hash = new URL(page.url()).hash;
    await page.evaluate(() => window.failedMountApi.range('amount', 11, null));
    expect(new URL(page.url()).hash).toBe(hash);
    await expect(total.getByText('18', {exact: true})).toBeVisible();
  }, config);
});

test('clearing a range restores all rows', async ({page}) => {
  await dashboard(page, `
export const manifest = {customTile: 1};
export function mount(host, api) {
  const output = host.appendChild(document.createElement('pre'));
  const set = host.appendChild(document.createElement('button'));
  const clear = host.appendChild(document.createElement('button'));
  set.textContent = 'Set range'; clear.textContent = 'Clear range';
  set.onclick = () => api.range('counter', '9007199254740993', null);
  clear.onclick = () => api.range('counter', null, null);
  return {update({results}) { output.textContent = JSON.stringify(results.selected.rows); }};
}`, async () => {
    const rows = async () => JSON.parse((await page.locator('pre').textContent()) || '[]');
    await page.getByRole('button', {name: 'Set range'}).click();
    await expect.poll(rows).toEqual([{counter: '9007199254740993', reading: 11}]);
    await page.getByRole('button', {name: 'Clear range'}).click();
    await expect.poll(rows).toEqual([{counter: '9007199254740992', reading: 7}, {counter: '9007199254740993', reading: 11}]);
  });
});

test('a reported custom error is attributed while a built-in tile remains usable', async ({page}) => {
  const config = `title: Isolation
name: isolation
sources:
  t: {read: "(VALUES ('EU', 7), ('US', 11)) v(region, amount)"}
dims:
  region: {col: region}
explore: false
tiles:
  - type: custom
    title: Broken custom
    entry: ./tile.mjs
    queries: {values: "SELECT region FROM t"}
  - {type: kpi, title: Total, sql: "SELECT SUM(amount) AS value FROM t WHERE {{filters:t}}"}
`;
  await dashboard(page, `
export const manifest = {customTile: 1};
export function mount(host, api) {
  const button = host.appendChild(document.createElement('button'));
  button.textContent = 'Report failure';
  button.onclick = () => api.reportError(new Error('custom async failure'));
  return {update() {}};
}`, async () => {
    await page.getByRole('button', {name: 'Report failure'}).click();
    await expect(page.getByRole('alert').filter({hasText: 'Broken custom'})).toBeVisible();
    const total = page.getByRole('group', {name: 'Total', exact: true});
    await expect(total.getByText('18', {exact: true})).toBeVisible();
    await page.getByRole('button', {name: 'region'}).click();
    await page.getByRole('option', {name: 'EU', exact: true}).click();
    await expect(total.getByText('7', {exact: true})).toBeVisible();
  }, config);
});

test('a missing manifest cannot mount or stop a sibling KPI', async ({page}) => {
  const config = `title: Isolation
name: isolation
sources:
  t: {read: "(VALUES ('EU', 7), ('US', 11)) v(region, amount)"}
dims:
  region: {col: region}
explore: false
tiles:
  - type: custom
    title: Broken custom
    entry: ./tile.mjs
    queries: {values: "SELECT region FROM t"}
  - {type: kpi, title: Total, sql: "SELECT SUM(amount) AS value FROM t WHERE {{filters:t}}"}
`;
  await dashboard(page, 'export function mount() { document.body.append("mount was called"); }', async () => {
    await expect(page.getByRole('alert').filter({hasText: 'Broken custom'})).toBeVisible();
    await expect(page.getByText('mount was called')).toHaveCount(0);
    const total = page.getByRole('group', {name: 'Total', exact: true});
    await expect(total.getByText('18', {exact: true})).toBeVisible();
    await page.getByRole('button', {name: 'region'}).click();
    await page.getByRole('option', {name: 'EU', exact: true}).click();
    await expect(total.getByText('7', {exact: true})).toBeVisible();
  }, config);
});

function queryConfig(sql, extra = '') {
  return `title: Value contract
name: value-contract
sources:
  t: {read: "(VALUES (1)) v(n)"}
explore: false
${extra}tiles:
  - type: custom
    id: value-contract-tile
    title: Value tile
    entry: ./tile.mjs
    queries:
      values: ${JSON.stringify(sql)}
`;
}

const displayResults = `
export const manifest = {customTile: 1};
export function mount(host) {
  const output = host.appendChild(document.createElement('pre'));
  return {update({results}) { output.textContent = JSON.stringify(results.values); }};
}`;

for (const engine of ['duckdb-wasm', 'haybarn']) {
test(`E1 exact integer boundaries also identify dimension options (${engine})`, async ({page}) => {
  const config = `title: Integer identity
name: integer-identity
sources:
  t: {read: "(VALUES (9007199254740991::BIGINT), (9007199254740992::BIGINT), (9007199254740993::BIGINT), (-9007199254740993::BIGINT)) v(counter)"}
dims:
  counter: {col: counter}
explore: false
tiles:
  - type: custom
    title: Boundaries
    entry: ./tile.mjs
    queries:
      all: "SELECT counter FROM t ORDER BY counter"
      selected: "SELECT counter FROM t WHERE {{filters:t}} ORDER BY counter"
`;
  await dashboard(page, `
export const manifest = {customTile: 1};
export function mount(host, api) {
  const output = host.appendChild(document.createElement('pre'));
  const buttons = Array.from({length: 4}, (_, i) => {
    const button = host.appendChild(document.createElement('button'));
    button.textContent = 'Select boundary ' + i;
    return button;
  });
  return {update({results, filters}) {
    output.textContent = JSON.stringify({results, filters});
    buttons.forEach((button, i) => { button.onclick = () => api.dim('counter', [results.all.rows[i].counter]); });
  }};
}`, async () => {
    const output = page.locator('pre');
    const state = async () => JSON.parse((await output.textContent()) || '{}');
    await expect.poll(async () => (await state()).results?.all.rows).toEqual([
      {counter: '-9007199254740993'}, {counter: 9007199254740991},
      {counter: '9007199254740992'}, {counter: '9007199254740993'},
    ]);
    for (const [i, counter] of ['-9007199254740993', 9007199254740991, '9007199254740992', '9007199254740993'].entries()) {
      await page.getByRole('button', {name: `Select boundary ${i}`}).click();
      await expect.poll(async () => (await state()).results?.selected.rows).toEqual([{counter}]);
      await expect.poll(async () => (await state()).filters?.dims.counter).toEqual([counter]);
    }
  }, `engine: ${engine}\n${config}`);
});

test(`E4 UBIGINT results identify text-valued dimension options (${engine})`, async ({page}) => {
  const config = `title: Unsigned identity
name: unsigned-identity
sources:
  t: {read: "(VALUES (7::UBIGINT), (18446744073709551615::UBIGINT)) v(counter)"}
dims:
  counter: {col: counter}
explore: false
tiles:
  - type: custom
    title: Unsigned tile
    entry: ./tile.mjs
    queries:
      all: "SELECT counter FROM t ORDER BY counter"
      selected: "SELECT counter FROM t WHERE {{filters:t}} ORDER BY counter"
`;
  await dashboard(page, `
export const manifest = {customTile: 1};
export function mount(host, api) {
  const output = host.appendChild(document.createElement('pre'));
  const button = host.appendChild(document.createElement('button'));
  button.textContent = 'Select seven';
  const max = host.appendChild(document.createElement('button'));
  max.textContent = 'Select maximum';
  return {update({results, filters}) {
    output.textContent = JSON.stringify({results, filters});
    button.onclick = () => api.dim('counter', [results.all.rows[0].counter]);
    max.onclick = () => api.dim('counter', [results.all.rows[1].counter]);
  }};
}`, async () => {
    const state = async () => JSON.parse((await page.locator('pre').textContent()) || '{}');
    await expect.poll(async () => (await state()).results?.all.rows).toEqual([{counter: '7'}, {counter: '18446744073709551615'}]);
    await page.getByRole('button', {name: 'Select seven'}).click();
    await expect.poll(async () => (await state()).results?.selected.rows).toEqual([{counter: '7'}]);
    await expect.poll(async () => (await state()).filters?.dims.counter).toEqual(['7']);
    await page.getByRole('button', {name: 'Select maximum'}).click();
    await expect.poll(async () => (await state()).results?.selected.rows).toEqual([{counter: '18446744073709551615'}]);
    await expect.poll(async () => (await state()).filters?.dims.counter).toEqual(['18446744073709551615']);
  }, `engine: ${engine}\n${config}`);
});
}

for (const engine of ['duckdb-wasm', 'haybarn']) {
 test(`E3 E5 E6 retain exact nested values and all three rows (${engine})`, async ({page}) => {
  const sql = `SELECT i,
    CASE i WHEN 1 THEN NULL::BIGINT[] WHEN 2 THEN []::BIGINT[] ELSE [1::BIGINT, NULL, 9007199254740993::BIGINT] END AS list,
    [i::INTEGER, (i + 10)::INTEGER, (i + 20)::INTEGER]::INTEGER[3] AS fixed,
    {'a': i::INTEGER, 'b': 'x', 'c': 100::DECIMAL(10,2)} AS record,
    MAP(['z' || i::VARCHAR, i::VARCHAR], [i::INTEGER, (i + 10)::INTEGER]) AS text_map,
    MAP([(i + 10)::BIGINT, i::BIGINT], [i::INTEGER, (i + 10)::INTEGER]) AS integer_map,
    CASE i WHEN 1 THEN '\\x00\\xffA'::BLOB WHEN 2 THEN 'AB'::BLOB ELSE ''::BLOB END AS bytes,
    ['\\x00\\xffA'::BLOB] AS nested_bytes, NULL::BLOB AS missing_bytes,
    base64('\\x00\\xffA'::BLOB) AS encoded,
    CASE i WHEN 1 THEN 100::DECIMAL(10,2) ELSE (-2.5)::DECIMAL(10,2) END AS amount,
    12345678901234567890.1234567891::DECIMAL(38,10) AS wide
    FROM range(1, 4) r(i) ORDER BY i`;
  await dashboard(page, displayResults, async () => {
    const output = page.locator('pre');
    const rows = async () => JSON.parse((await output.textContent()) || '{}').rows;
    await expect.poll(rows).toEqual([
      {i: 1, list: null, fixed: [1, 11, 21], record: {a: 1, b: 'x', c: '100.00'}, text_map: [['z1', 1], ['1', 11]], integer_map: [[11, 1], [1, 11]], bytes: 'AP9B', nested_bytes: ['AP9B'], missing_bytes: null, encoded: 'AP9B', amount: '100.00', wide: '12345678901234567890.1234567891'},
      {i: 2, list: [], fixed: [2, 12, 22], record: {a: 2, b: 'x', c: '100.00'}, text_map: [['z2', 2], ['2', 12]], integer_map: [[12, 2], [2, 12]], bytes: 'QUI=', nested_bytes: ['AP9B'], missing_bytes: null, encoded: 'AP9B', amount: '-2.50', wide: '12345678901234567890.1234567891'},
      {i: 3, list: [1, null, '9007199254740993'], fixed: [3, 13, 23], record: {a: 3, b: 'x', c: '100.00'}, text_map: [['z3', 3], ['3', 13]], integer_map: [[13, 3], [3, 13]], bytes: '', nested_bytes: ['AP9B'], missing_bytes: null, encoded: 'AP9B', amount: '-2.50', wide: '12345678901234567890.1234567891'},
    ]);
    expect(Object.keys((await rows())[0].record)).toEqual(['a', 'b', 'c']);
  }, `engine: ${engine}\n${queryConfig(sql)}`);
 });
}

for (const [zone, expected] of [
  ['Europe/Berlin', ['2025-01-05 13:00:00+01', '2025-07-05 14:00:00+02', '2025-10-26 02:30:00+02', '2025-10-26 02:30:00+01', '2025-01-05 13:00:00.1+01', '2025-03-30 01:59:59+01', '2025-03-30 03:00:00+02']],
  ['Europe/Paris', ['2025-01-05 13:00:00+01', '2025-07-05 14:00:00+02', '2025-10-26 02:30:00+02', '2025-10-26 02:30:00+01', '2025-01-05 13:00:00.1+01', '2025-03-30 01:59:59+01', '2025-03-30 03:00:00+02']],
  ['Asia/Kolkata', ['2025-01-05 17:30:00+05:30', '2025-07-05 17:30:00+05:30', '2025-10-26 06:00:00+05:30', '2025-10-26 07:00:00+05:30', '2025-01-05 17:30:00.1+05:30', '2025-03-30 06:29:59+05:30', '2025-03-30 06:30:00+05:30']],
  ['Europe/London', ['2025-01-05 12:00:00+00', '2025-07-05 13:00:00+01', '2025-10-26 01:30:00+01', '2025-10-26 01:30:00+00', '2025-01-05 12:00:00.1+00', '2025-03-30 00:59:59+00', '2025-03-30 02:00:00+01']],
]) {
  for (const engine of ['duckdb-wasm', 'haybarn']) {
  test(`E4 timestamps use viewer zone ${zone} (${engine})`, async ({browser}) => {
    const context = await browser.newContext({timezoneId: zone});
    try {
      const page = await context.newPage();
      const sql = `SELECT value::TIMESTAMPTZ AS zoned, value AS text_value,
        DATE '2025-01-05' AS day, DATE 'infinity' AS forever,
        TIMESTAMP '2025-01-05 14:30:00.123456' AS precise,
        TIMESTAMP '2025-01-05 14:30:00.100000' AS short_fraction
        FROM (VALUES (1, '2025-01-05 12:00:00+00'), (2, '2025-07-05 12:00:00+00'),
          (3, '2025-10-26 00:30:00+00'), (4, '2025-10-26 01:30:00+00'),
          (5, '2025-01-05 12:00:00.1+00'), (6, '2025-03-30 00:59:59+00'),
          (7, '2025-03-30 01:00:00+00')) v(n, value) ORDER BY n`;
      await dashboard(page, displayResults, async () => {
        const result = async () => JSON.parse((await page.locator('pre').textContent()) || '{}');
        await expect.poll(async () => (await result()).rows?.map(row => row.zoned)).toEqual(expected);
        const {columns, rows} = await result();
        expect(columns.slice(0, 2)).toEqual([{name: 'zoned', type: 'TIMESTAMP WITH TIME ZONE'}, {name: 'text_value', type: 'VARCHAR'}]);
        expect(rows[0]).toEqual({zoned: expected[0], text_value: '2025-01-05 12:00:00+00', day: '2025-01-05', forever: 'infinity', precise: '2025-01-05 14:30:00.123456', short_fraction: '2025-01-05 14:30:00.1'});
      }, `engine: ${engine}\n${queryConfig(sql)}`, {...process.env, TZ: 'Europe/Berlin'});
    } finally { await context.close(); }
  });
  }
}

for (const engine of ['duckdb-wasm', 'haybarn']) {
for (const [zone, first, second] of [
  ['Asia/Kolkata', '2025-10-26 06:00:00+05:30', '2025-10-26 07:00:00+05:30'],
  ['Europe/Paris', '2025-10-26 02:30:00+02', '2025-10-26 02:30:00+01'],
]) {
test(`E4 zoned dimension selection identifies the instant in ${zone} (${engine})`, async ({browser}) => {
  const context = await browser.newContext({timezoneId: zone});
  try {
    const page = await context.newPage();
    const config = `title: Zoned identity
name: zoned-identity
sources:
  t: {read: "(VALUES ('2025-10-26 00:30:00+00'::TIMESTAMPTZ), ('2025-10-26 01:30:00+00'::TIMESTAMPTZ)) v(moment)"}
dims:
  moment: {col: moment}
explore: false
tiles:
  - type: custom
    title: Zoned tile
    entry: ./tile.mjs
    queries:
      all: "SELECT moment FROM t ORDER BY moment"
      selected: "SELECT moment FROM t WHERE {{filters:t}} ORDER BY moment"
`;
    await dashboard(page, `
export const manifest = {customTile: 1};
export function mount(host, api) {
  const output = host.appendChild(document.createElement('pre'));
  const button = host.appendChild(document.createElement('button'));
  button.textContent = 'Select second instant';
  return {update({results, filters}) {
    output.textContent = JSON.stringify({results, filters});
    button.onclick = () => api.dim('moment', [results.all.rows[1].moment]);
  }};
}`, async () => {
      const state = async () => JSON.parse((await page.locator('pre').textContent()) || '{}');
      await expect.poll(async () => (await state()).results?.all.rows).toEqual([
        {moment: first}, {moment: second},
      ]);
      await page.getByRole('button', {name: 'Select second instant'}).click();
      await expect.poll(async () => (await state()).results?.selected.rows).toEqual([{moment: second}]);
      await expect.poll(async () => (await state()).filters?.dims.moment).toEqual(['2025-10-26 02:30:00+01']);
    }, `engine: ${engine}\n${config}`, {...process.env, TZ: 'Europe/Berlin'});
  } finally { await context.close(); }
});
}
}

test('custom entries are contained regular files checked before snapshot and upload', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'custom-entry-'));
  try {
    const project = path.join(dir, 'project');
    fs.mkdirSync(project);
    const secret = path.join(dir, 'temporary-secret-sentinel');
    fs.writeFileSync(secret, 'temporary secret bytes');
    fs.writeFileSync(path.join(project, 'tile.mjs'), displayResults);
    fs.mkdirSync(path.join(project, 'directory.mjs'));
    fs.symlinkSync(secret, path.join(project, 'linked.mjs'));
    for (const [entry, invalidSource] of [
      ['../temporary-secret-sentinel', false],
      [secret, false],
      ['./linked.mjs', false],
      ['./directory.mjs', true],
    ]) {
      const config = path.join(project, 'dashboard.yaml');
      const output = path.join(project, 'dashboard.html');
      let yaml = queryConfig('SELECT 1 AS value').replace('entry: ./tile.mjs', `entry: ${JSON.stringify(entry)}`);
      if (invalidSource) yaml = yaml.replace('(VALUES (1))', '(SELECT * FROM missing_source)');
      fs.writeFileSync(config, yaml);
      fs.writeFileSync(output, 'existing output');
      const args = ['build', config, '--out', output];
      if (invalidSource) args.push('--remote', 's3://unused-bucket/unused-prefix');
      else args.push('--offline');
      const result = spawnSync(cliCommand, cliArgs(args), {cwd: root, encoding: 'utf8'});
      const diagnostic = result.stderr + result.stdout;
      expect(result.status, diagnostic).not.toBe(0);
      expect(diagnostic).toContain('value-contract-tile');
      expect(diagnostic).toContain('entry');
      expect(diagnostic).toContain(fs.realpathSync(path.resolve(project, entry)));
      expect(diagnostic).toMatch(/outside|regular file|relative/);
      expect(fs.readFileSync(output, 'utf8')).toBe('existing output');
    }
    const config = path.join(project, 'dashboard.yaml');
    const output = path.join(project, 'dashboard.html');
    // A contributor swaps an in-tree directory for a link to outside while the build reads: only checked bytes may ship.
    const outside = path.join(dir, 'outside'); fs.mkdirSync(outside);
    fs.writeFileSync(path.join(outside, 'b.mjs'), 'export const b = "temporary secret bytes";');
    fs.mkdirSync(path.join(project, 'real'));
    fs.writeFileSync(path.join(project, 'real/b.mjs'), 'export const b = "in-tree bytes";');
    fs.symlinkSync('real', path.join(project, 'alias'));
    fs.writeFileSync(path.join(project, 'big.mjs'), 'export const big = 1;\n'.repeat(20000));
    fs.writeFileSync(path.join(project, 'tile.mjs'), `import './big.mjs'; import './alias/b.mjs';${displayResults}`);
    fs.writeFileSync(config, queryConfig('SELECT 1 AS value'));
    const build = () => spawnSync(cliCommand, cliArgs(['build', config, '--out', output, '--offline']), {cwd: root, encoding: 'utf8'});
    const base64 = text => Buffer.from(text).toString('base64');
    const contained = build();
    expect(contained.status, contained.stderr).toBe(0);
    expect(fs.readFileSync(output, 'utf8')).toContain(base64('export const b = "in-tree bytes";'));
    const swapper = spawn(process.execPath, ['-e', `const fs = require('fs'); const [real, hold, outside] = process.argv.slice(1);
for (;;) { fs.renameSync(real, hold); fs.symlinkSync(outside, real); fs.unlinkSync(real); fs.renameSync(hold, real); }`,
      path.join(project, 'real'), path.join(project, 'hold'), outside], {stdio: 'ignore'});
    try {
      for (let i = 0; i < 10; i++) {
        fs.rmSync(output, {force: true});
        build();
        if (fs.existsSync(output)) expect(fs.readFileSync(output, 'utf8')).not.toContain(base64('export const b = "temporary secret bytes";'));
      }
    } finally { swapper.kill(); }
    // A contributor who can write the config directory's parent replaces the directory itself after the config is loaded:
    // a theme FIFO holds the build between config load and discovery, so the swap lands there every time.
    const decoy = path.join(dir, 'private'); fs.mkdirSync(decoy);
    fs.writeFileSync(path.join(decoy, 'tile.mjs'), `export const leaked = "root swap secret";${displayResults}`);
    fs.writeFileSync(path.join(project, 'tile.mjs'), displayResults);
    fs.writeFileSync(config, queryConfig('SELECT 1 AS value', 'theme: ./theme.yaml\n'));
    fs.writeFileSync(output, 'existing output');
    spawnSync('mkfifo', [path.join(project, 'theme.yaml')]);
    const held = path.join(dir, 'held');
    const swapped = new Promise(resolve => spawn(cliCommand, cliArgs(['build', config, '--out', output, '--offline']), {cwd: root}).on('close', resolve));
    const fifo = fs.openSync(path.join(project, 'theme.yaml'), 'w'); // returns once the build has opened the theme
    fs.renameSync(project, held); fs.symlinkSync(decoy, project);
    fs.writeSync(fifo, 'light: { base-100: "#ffffff", base-content: "#1a1a1a" }\n'); fs.closeSync(fifo);
    expect(await swapped).not.toBe(0);
    expect(fs.existsSync(path.join(decoy, 'dashboard.html'))).toBe(false);
    expect(fs.readFileSync(path.join(held, 'dashboard.html'), 'utf8')).toBe('existing output');
    fs.unlinkSync(project); fs.renameSync(held, project); fs.rmSync(path.join(project, 'theme.yaml'));
    // The same contributor points the name at a shared dashboard after the directory handle is taken but before the YAML
    // is read, and back before discovery. Test-only FIFO gates around the real CLI pin both swaps; the page must come from
    // one directory: the private YAML with its tile, never the shared YAML with the private tile.
    const shared = path.join(dir, 'shared'); fs.mkdirSync(shared);
    fs.writeFileSync(path.join(shared, 'dashboard.yaml'), queryConfig('SELECT 1 AS value').replace('Value contract', 'Shared YAML'));
    fs.writeFileSync(path.join(shared, 'tile.mjs'), displayResults);
    const privateTile = `export const leaked = "private root sentinel";${displayResults}`;
    fs.writeFileSync(path.join(project, 'tile.mjs'), privateTile);
    fs.writeFileSync(config, queryConfig('SELECT 1 AS value').replace('Value contract', 'Private YAML'));
    const anchored = path.join(dir, 'anchored'), loaded = path.join(dir, 'loaded'), page = path.join(dir, 'page.html');
    spawnSync('mkfifo', [anchored, loaded]);
    const gated = `import os, sys
from featherbi import cli
anchored, loaded, *argv = sys.argv[1:]
real_open, real_inputs = os.open, cli.custom_inputs
def held_open(file, flags, *rest, **kw):
    fd = real_open(file, flags, *rest, **kw)
    os.open = real_open  # the first open is the config directory handle
    open(anchored).read()
    return fd
def held_inputs(*a):
    open(loaded).read()
    return real_inputs(*a)
os.open, cli.custom_inputs = held_open, held_inputs
sys.exit(cli.main(argv))`;
    const raced = new Promise(resolve => spawn(cliCommand, ['run', '--locked', '--project', root, 'python', '-c', gated, anchored, loaded, 'build', config, '--out', page, '--offline'], {cwd: root}).on('close', resolve));
    let gate = fs.openSync(anchored, 'w'); // returns once the build holds the directory handle
    fs.renameSync(project, held); fs.symlinkSync(shared, project); fs.closeSync(gate);
    gate = fs.openSync(loaded, 'w'); // returns once the config is loaded, before discovery
    fs.unlinkSync(project); fs.renameSync(held, project); fs.closeSync(gate);
    expect(await raced).toBe(0);
    const built = fs.readFileSync(page, 'utf8');
    expect(built).toContain('Private YAML');
    expect(built).not.toContain('Shared YAML');
    expect(built).toContain(base64(privateTile));
    fs.writeFileSync(config, 'title: Malformed\nname: malformed\nsources:\n  t: {read: "(VALUES (1)) v(n)"}\ntiles: null\n');
    fs.writeFileSync(output, 'existing output');
    const malformed = spawnSync(cliCommand, cliArgs(['build', config, '--out', output]), {cwd: root, encoding: 'utf8'});
    const diagnostic = malformed.stderr + malformed.stdout;
    expect(malformed.status, diagnostic).toBe(1);
    expect(diagnostic).toContain('config.tiles: must be array');
    expect(diagnostic).not.toContain('TypeError');
    expect(fs.readFileSync(output, 'utf8')).toBe('existing output');
  } finally { fs.rmSync(dir, {recursive: true, force: true}); }
});

test('E0 unsupported imports and unresolved dependencies fail before snapshot in every mode', () => {
  test.setTimeout(600_000);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'custom-deps-'));
  try {
    const project = path.join(dir, 'project'); fs.mkdirSync(project);
    fs.writeFileSync(path.join(dir, 'outside.mjs'), 'export const x = 1;');
    fs.symlinkSync(path.join(dir, 'outside.mjs'), path.join(project, 'link.mjs'));
    const split = path.join(dir, 'out-split');
    const seedConfig = path.join(project, 'dashboard.yaml');
    fs.writeFileSync(path.join(project, 'tile.mjs'), displayResults);
    fs.writeFileSync(seedConfig, defaultConfig);
    execFileSync(cliCommand, cliArgs(['build', seedConfig, '--out', split, '--split']), {cwd: root, stdio: 'pipe'});
    const splitIndex = fs.readFileSync(path.join(split, 'index.html'));
    const splitParquet = fs.readFileSync(path.join(split, 't.parquet'));
    const cases = [
      ['dynamic', `import('./word.mjs');`, './word.mjs'],
      ['meta', 'console.log(import.meta.url);', 'import.meta'],
      ['template interpolation', 'const s = `${import("./word.mjs")}`;', './word.mjs'],
      ['nested declaration', `if (true) { import './word.mjs'; }`, './word.mjs'],
      ['bare', `import 'd3';`, 'd3'],
      ['remote', `import 'https://example.test/x.mjs';`, 'https://example.test/x.mjs'],
      ['data', `import 'data:text/javascript,export{}';`, 'data:text/javascript'],
      ['escape', `import '../outside.mjs';`, '../outside.mjs'],
      ['symlink', `import './link.mjs';`, './link.mjs'],
      ['missing', `import './missing.mjs';`, './missing.mjs'],
      ['attribute', `import './word.mjs' with {};`, './word.mjs'],
      ['combined', `import x, {y} from './word.mjs';`, './word.mjs'],
      ['escaped specifier', String.raw`import './wo\x72d.mjs';`, String.raw`./wo\x72d.mjs`],
      ['line continuation', "import './wo\\\nrd.mjs';", "./wo\\\nrd.mjs"],
      ['source phase', `import source x from './word.mjs';`, './word.mjs'],
      ['deferred', `import defer * as x from './word.mjs';`, './word.mjs'],
      ['hashbang line end', "#!/usr/bin/env node\rimport './missing.mjs';", './missing.mjs'],
      ['jsx', 'const el = <div />;', null],
      ['parse error', `import './word.mjs'; const broken = ;`, null],
      ['cycle', `import './cycle.mjs';`, './cycle.mjs'],
      ['css import', '', '@import'],
      ['css remote', '', 'https://example.test/image.png'],
      ['css escaped import', '', '@import'],
      ['css missing', '', './missing.png'],
      ['css image-set', '', './missing.png'],
      ['css font', '', './font.woff2'],
      ['missing asset', '', 'logo'],
    ];
    fs.writeFileSync(path.join(project, 'word.mjs'), 'export default 1; export const y = 2;');
    fs.writeFileSync(path.join(project, 'cycle.mjs'), `import './tile.mjs';`);
    fs.writeFileSync(path.join(project, 'font.woff2'), 'font sentinel');
    fs.writeFileSync(path.join(project, 'tile.css'), '@import "./other.css";');
    for (const [label, module, specifier] of cases) {
      fs.writeFileSync(path.join(project, 'tile.mjs'), module + '\nexport const manifest = {customTile: 1}; export function mount() { return {update(){}}; }');
      let config = defaultConfig.replace('(VALUES (9007199254740992::BIGINT, 7), (9007199254740993::BIGINT, 11))', '(SELECT * FROM missing_source)');
      if (label.startsWith('css ')) {
        const css = {
          'css import': '@import "./other.css";',
          'css remote': 'p { background: url(https://example.test/image.png); }',
          'css escaped import': String.raw`@\69mport "./other.css";`,
          'css missing': 'p { background: url("./missing.png"); }',
          'css image-set': 'p { background: image-set(url(./missing.png) 1x); }',
          'css font': '@font-face { font-family: x; src: url(./font.woff2); }',
        }[label];
        fs.writeFileSync(path.join(project, 'tile.css'), css);
        config = config.replace('entry: ./tile.mjs', 'entry: ./tile.mjs\n    styles: [./tile.css]');
      }
      if (label === 'missing asset') config = config.replace('entry: ./tile.mjs', 'entry: ./tile.mjs\n    assets: {logo: ./missing.svg}');
      const configPath = path.join(project, 'dashboard.yaml'); fs.writeFileSync(configPath, config);
      for (const mode of ['default', 'offline', 'split', 'remote']) {
        const out = path.join(dir, `out-${mode}`);
        const outputFile = mode === 'split' ? path.join(out, 'index.html') : out;
        if (mode !== 'split') fs.writeFileSync(outputFile, 'existing output');
        const modeArgs = {default: [], offline: ['--offline'], split: ['--split'], remote: ['--remote', 's3://unused-bucket/prefix']}[mode];
        const result = spawnSync(cliCommand, cliArgs(['build', configPath, '--out', out, ...modeArgs]), {cwd: root, encoding: 'utf8'});
        const diagnostic = result.stderr + result.stdout;
        expect(result.status, `${label}/${mode}: ${diagnostic}`).not.toBe(0);
        expect(diagnostic, `${label}/${mode}`).toContain('Exact counters');
        expect(diagnostic, `${label}/${mode}`).toContain(label.startsWith('css ') ? 'tile.css' : label === 'missing asset' ? 'logo' : 'tile.mjs');
        if (specifier && label !== 'cycle') expect(diagnostic, `${label}/${mode}`).toContain(specifier);
        expect(diagnostic, `${label}/${mode}`).not.toContain('missing_source');
        if (label === 'escape' || label === 'symlink') expect(diagnostic).toContain(fs.realpathSync(path.join(dir, 'outside.mjs')));
        if (label === 'parse error') {
          // The pinned JavaScript parser reports ERROR on '=' at bytes [34, 35).
          const range = diagnostic.match(/byte[^\n\d]*(\d+)\s*(?:-|\.\.|:|,|to)\s*(\d+)|(\d+)\s*(?:-|\.\.|:|,|to)\s*(\d+)[^\n]*byte/i);
          expect(range, diagnostic).toBeTruthy();
          const start = Number(range[1] ?? range[3]);
          const end = Number(range[2] ?? range[4]);
          expect([start, end]).toEqual([34, 35]);
        }
        if (label === 'cycle') {
          expect(diagnostic.replace(/cycle\.mjs/g, '')).toMatch(/\b(?:cycle|cyclic|circular)\b/i);
          const separator = String.raw`\s*(?:->|=>|→|,|;|:|\bimports?\b|\bdepends on\b)\s*(?:[^\s,()\[\]<>]+/)?`;
          const edge = String.raw`\s*(?:->|=>|→|\bimports?\b|\bdepends on\b)\s*(?:[^\s,()\[\]<>]+/)?`;
          const closing = name => `(?:${edge}${name}|${separator}${name}(?!\\s*(?::\\d|\\(\\s*line\\s+\\d)))`;
          expect(diagnostic).toMatch(new RegExp(`(?:tile\\.mjs${separator}cycle\\.mjs${closing('tile\\.mjs')}|cycle\\.mjs${separator}tile\\.mjs${closing('cycle\\.mjs')})`, 'i'));
        }
        if (mode === 'split') {
          expect(fs.readFileSync(outputFile)).toEqual(splitIndex);
          expect(fs.readFileSync(path.join(out, 't.parquet'))).toEqual(splitParquet);
        } else expect(fs.readFileSync(outputFile, 'utf8')).toBe('existing output');
      }
    }
  } finally { fs.rmSync(dir, {recursive: true, force: true}); }
});

test('E8 missing and escaping dependencies never upload or replace remote output', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'custom-preflight-'));
  const requests = [];
  const server = createServer((req, res) => { requests.push(`${req.method} ${req.url}`); res.writeHead(404).end(); });
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const project = path.join(dir, 'project'); fs.mkdirSync(project);
    fs.writeFileSync(path.join(dir, 'outside.mjs'), 'export const x = 1;');
    fs.symlinkSync(path.join(dir, 'outside.mjs'), path.join(project, 'link.mjs'));
    const config = path.join(project, 'dashboard.yaml');
    const output = path.join(project, 'dashboard.html');
    const origin = `http://127.0.0.1:${server.address().port}`;
    const env = {...process.env, AWS_ACCESS_KEY_ID: 'test-access', AWS_SECRET_ACCESS_KEY: 'test-secret', AWS_SESSION_TOKEN: '', AWS_ENDPOINT_URL: origin};
    for (const [name, content] of [['outside.css', 'p { color: red; }'], ['outside.svg', '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>']]) {
      fs.writeFileSync(path.join(dir, name), content);
      fs.symlinkSync(path.join(dir, name), path.join(project, name));
    }
    const cases = [
      {input: './missing.mjs', module: `import './missing.mjs';`, declaration: 'tile.mjs'},
      {input: './link.mjs', module: `import './link.mjs';`, declaration: 'tile.mjs', contained: true},
      {input: './outside.css', extra: 'styles: [./outside.css]', declaration: 'styles', contained: true},
      {input: './outside.svg', extra: 'styles: [./tile.css]', css: 'p { background: url(./outside.svg); }', declaration: 'tile.css', contained: true},
      {input: './outside.svg', extra: 'assets: {logo: ./outside.svg}', declaration: 'logo', contained: true},
      {input: `${origin}/remote.mjs`, module: `import '${origin}/remote.mjs';`, declaration: 'tile.mjs'},
      {input: `${origin}/remote.css`, extra: `styles: [${origin}/remote.css]`, declaration: 'styles'},
      {input: `${origin}/image.svg`, extra: 'styles: [./tile.css]', css: `p { background: url(${origin}/image.svg); }`, declaration: 'tile.css'},
    ];
    for (const {input, module = '', extra, css, declaration, contained} of cases) {
      fs.writeFileSync(config, extra ? defaultConfig.replace('entry: ./tile.mjs', `entry: ./tile.mjs\n    ${extra}`) : defaultConfig);
      fs.writeFileSync(path.join(project, 'tile.mjs'), `${module} export const manifest = {customTile: 1}; export function mount() { return {update(){}}; }`);
      if (css) fs.writeFileSync(path.join(project, 'tile.css'), css);
      fs.writeFileSync(output, 'existing output');
      let failure;
      try { await promisify(execFile)(cliCommand, cliArgs(['build', config, '--out', output, '--remote', 's3://bucket/prefix']), {cwd: root, env}); }
      catch (error) { failure = error; }
      expect(failure).toBeTruthy();
      const diagnostic = String(failure.stderr) + String(failure.stdout);
      expect(diagnostic).toContain('Exact counters');
      if (declaration === 'styles') expect(diagnostic).toMatch(/styles|dashboard\.yaml/i);
      else expect(diagnostic).toContain(declaration);
      expect(diagnostic).toContain(contained && declaration !== 'tile.mjs' && declaration !== 'tile.css' ? path.basename(input) : input);
      if (contained) {
        expect(diagnostic).toMatch(/outside (?:the )?(?:config|project|root|directory|tree)|contain|escap/i);
        expect(diagnostic).toContain(fs.realpathSync(path.resolve(project, input)));
      }
      expect(requests).toEqual([]);
      expect(fs.readFileSync(output, 'utf8')).toBe('existing output');
    }
  } finally { await new Promise(resolve => server.close(resolve)); fs.rmSync(dir, {recursive: true, force: true}); }
});

test('E8 incompatible output modes remain rejected with a custom tile', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'custom-modes-'));
  try {
    fs.writeFileSync(path.join(dir, 'tile.mjs'), displayResults);
    const config = path.join(dir, 'dashboard.yaml'); fs.writeFileSync(config, defaultConfig);
    for (const flags of [['--offline', '--split'], ['--remote', 's3://bucket/prefix', '--offline'], ['--remote', 's3://bucket/prefix', '--split']]) {
      const output = path.join(dir, 'dashboard.html'); fs.writeFileSync(output, 'existing output');
      const result = spawnSync(cliCommand, cliArgs(['build', config, '--out', output, ...flags]), {cwd: root, encoding: 'utf8'});
      const diagnostic = result.stderr + result.stdout;
      expect(result.status, diagnostic).not.toBe(0);
      expect(diagnostic).toContain(flags[0]);
      expect(fs.readFileSync(output, 'utf8')).toBe('existing output');
    }
  } finally { fs.rmSync(dir, {recursive: true, force: true}); }
});

test('E7 duplicate and UNION columns fail before overwriting output', async () => {
  for (const [sql, column] of [
    ['SELECT 1 AS a, 2 AS a', 'a'],
    ['SELECT 1 AS repeated_metric, 2 AS repeated_metric', 'repeated_metric'],
    ["SELECT union_value(a := 1) AS choice", 'choice'],
    ["SELECT {'nested': union_value(a := 1)} AS record", 'record'],
    ["SELECT {'size': union_value(a := 1)} AS record", 'record'],
    ["SELECT [union_value(a := 1)]::UNION(a INTEGER)[1] AS choice", 'choice'],
  ]) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'custom-invalid-'));
    try {
      fs.writeFileSync(path.join(dir, 'tile.mjs'), displayResults);
      fs.writeFileSync(path.join(dir, 'dashboard.yaml'), queryConfig(sql));
      const output = path.join(dir, 'dashboard.html');
      fs.writeFileSync(output, 'existing output');
      let failure;
      try {
        execFileSync(cliCommand, cliArgs(['build', path.join(dir, 'dashboard.yaml'), '--out', output, '--offline']), {cwd: root, stdio: 'pipe'});
      } catch (error) { failure = error; }
      expect(failure).toBeTruthy();
      const diagnostic = String(failure.stderr) + String(failure.stdout);
      expect(diagnostic).toContain('value-contract-tile');
      expect(diagnostic).toMatch(/\bvalues\b/);
      expect(diagnostic).toMatch(new RegExp(`\\b${column}\\b`));
      expect(diagnostic).toMatch(sql.includes('union_value') ? /union/i : /duplicate/i);
      expect(fs.readFileSync(output, 'utf8')).toBe('existing output');
    } finally { fs.rmSync(dir, {recursive: true, force: true}); }
  }
});

test('a failed named query never delivers a partial generation and recovers beside a KPI', async ({page}) => {
  const config = `title: Query isolation
name: query-isolation
sources:
  t: {read: "(VALUES ('EU', 'a', 3), ('EU', 'b', 4), ('US', 'a', 5), ('US', 'b', 6)) v(region, channel, amount)"}
dims:
  region: {col: region}
  channel: {col: channel}
explore: false
tiles:
  - type: custom
    title: Paired results
    entry: ./tile.mjs
    queries:
      total: "SELECT SUM(amount)::INTEGER AS value FROM t WHERE {{filters:t}}"
      checked: "SELECT (CASE WHEN COUNT(DISTINCT region) = 1 AND MIN(region) = 'EU' AND COUNT(DISTINCT channel) > 1 THEN 'x' ELSE COUNT(*)::VARCHAR END)::INTEGER AS value FROM t WHERE {{filters:t}} /* SQL_SECRET_SENTINEL */"
  - type: custom
    id: fallback-tile
    title: ""
    entry: ./tile.mjs
    queries:
      checked: "SELECT (CASE WHEN COUNT(DISTINCT region) = 1 AND MIN(region) = 'EU' AND COUNT(DISTINCT channel) > 1 THEN 'x' ELSE COUNT(*)::VARCHAR END)::INTEGER AS value FROM t WHERE {{filters:t}} /* SQL_SECRET_SENTINEL */"
  - type: custom
    entry: ./tile.mjs
    queries:
      checked: "SELECT (CASE WHEN COUNT(DISTINCT region) = 1 AND MIN(region) = 'EU' AND COUNT(DISTINCT channel) > 1 THEN 'x' ELSE COUNT(*)::VARCHAR END)::INTEGER AS value FROM t WHERE {{filters:t}} /* SQL_SECRET_SENTINEL */"
  - type: custom
    entry: ./tile.mjs
    queries:
      checked: "SELECT (CASE WHEN COUNT(DISTINCT region) = 1 AND MIN(region) = 'EU' AND COUNT(DISTINCT channel) > 1 THEN 'x' ELSE COUNT(*)::VARCHAR END)::INTEGER AS value FROM t WHERE {{filters:t}} /* SQL_SECRET_SENTINEL */"
  - {type: kpi, title: Total, sql: "SELECT SUM(amount) AS value FROM t WHERE {{filters:t}}"}
`;
  await dashboard(page, `
export const manifest = {customTile: 1};
export function mount(host, api) {
  if (api.id !== 'Paired results') return {update() {}};
  const output = host.appendChild(document.createElement('pre'));
  let updates = 0;
  return {update({results}) { output.textContent = JSON.stringify({results, updates: ++updates}); }};
}`, async () => {
    const output = page.locator('pre');
    const state = async () => JSON.parse((await output.textContent()) || '{}');
    const results = async () => (await state()).results ?? {};
    await expect.poll(async () => (await results()).total?.rows).toEqual([{value: 18}]);
    await expect.poll(async () => (await results()).checked?.rows).toEqual([{value: 4}]);
    expect((await state()).updates).toBe(1);
    const before = await output.textContent();
    const total = page.getByRole('group', {name: 'Total', exact: true});
    await page.getByRole('button', {name: 'region'}).click();
    await page.getByRole('option', {name: 'EU', exact: true}).click();
    await expect(total.getByText('7', {exact: true})).toBeVisible();
    const titledError = page.getByRole('alert').filter({hasText: 'Paired results'});
    await expect(titledError).toBeVisible();
    await expect(titledError).toContainText('checked');
    await expect(titledError).not.toContainText('SQL_SECRET_SENTINEL');
    const fallbackError = page.getByRole('alert').filter({hasText: 'fallback-tile'});
    await expect(fallbackError).toContainText('checked');
    await expect(fallbackError).not.toContainText('SQL_SECRET_SENTINEL');
    for (const position of ['tile 3', 'tile 4']) {
      const positionedError = page.getByRole('alert').filter({hasText: position});
      await expect(positionedError).toContainText('checked');
      await expect(positionedError).not.toContainText('SQL_SECRET_SENTINEL');
    }
    expect(await output.textContent()).toBe(before);
    expect((await state()).updates).toBe(1);
    await page.getByRole('button', {name: 'Remove region: EU'}).click();
    await page.getByRole('button', {name: 'region'}).click();
    await page.getByRole('option', {name: 'US', exact: true}).click();
    await expect(total.getByText('11', {exact: true})).toBeVisible();
    await expect.poll(async () => (await results()).total?.rows).toEqual([{value: 11}]);
    await expect.poll(async () => (await results()).checked?.rows).toEqual([{value: 2}]);
    await expect(page.getByRole('alert').filter({hasText: 'Paired results'})).toHaveCount(0);
    await expect(page.getByRole('alert').filter({hasText: 'fallback-tile'})).toHaveCount(0);
  }, config);
});

test('instance callbacks follow visible tab lifetime without extra data delivery', async ({page}) => {
  const config = `title: Lifetime
name: lifetime
sources:
  t: {read: "(VALUES (7), (11)) v(amount)"}
ranges:
  amount: {col: amount}
explore: false
layout: tabs
sections:
  - title: Custom
    tiles:
      - type: custom
        title: Lifetime tile
        entry: ./tile.mjs
        queries: {values: "SELECT amount FROM t WHERE {{filters:t}} ORDER BY amount"}
  - title: Other
    tiles:
      - {type: kpi, title: Total, sql: "SELECT SUM(amount) AS value FROM t WHERE {{filters:t}}"}
`;
  await page.emulateMedia({colorScheme: 'light'});
  await dashboard(page, `
export const manifest = {customTile: 1};
export function mount(host, api) {
  let log = document.getElementById('author-log');
  if (!log) { log = document.body.appendChild(document.createElement('pre')); log.id = 'author-log'; }
  const add = event => { log.textContent += JSON.stringify(event) + '\\n'; };
  const instance = log.textContent.trim().split('\\n').filter(Boolean).map(JSON.parse).filter(e => e.event === 'mount').length + 1;
  const action = document.body.appendChild(document.createElement('button'));
  action.textContent = 'Retained action';
  action.onclick = () => api.range('amount', 11, null);
  add({event: 'mount', instance});
  return {
    update({results, theme, signal}) {
      add({event: 'update', rows: results.values.rows, dark: theme.dark});
      signal.addEventListener('abort', () => add({event: 'abort'}), {once: true});
      return new Promise(() => {});
    },
    resize({width, height}) { add({event: 'resize', width, height}); },
    themeChanged({dark}) { add({event: 'theme', dark}); },
    destroy() { add({event: 'destroy', instance}); }
  };
}`, async () => {
    const events = async () => (await page.locator('#author-log').textContent()).trim().split('\n').map(JSON.parse);
    await expect.poll(async () => (await events()).some(e => e.event === 'update' && e.dark === false)).toBe(true);
    await expect.poll(async () => (await events()).some(e => e.event === 'resize' && e.width > 0 && e.height > 0)).toBe(true);
    const initial = await events();
    const size = initial.filter(e => e.event === 'resize').at(-1);
    await page.setViewportSize({width: 1200, height: 700});
    await expect.poll(async () => (await events()).some(e => e.event === 'resize' && e.width > 0 && e.height > 0 && (e.width !== size.width || e.height !== size.height))).toBe(true);
    await page.getByRole('checkbox', {name: 'Dark theme'}).check();
    await expect.poll(async () => (await events()).some(e => e.event === 'theme' && e.dark === true)).toBe(true);
    expect((await events()).filter(e => e.event === 'update')).toHaveLength(1);
    await page.getByRole('button', {name: 'Retained action'}).click();
    await expect.poll(async () => (await events()).filter(e => e.event === 'update').length).toBe(2);
    await expect.poll(async () => (await events()).filter(e => e.event === 'abort').length).toBe(1);
    await page.getByRole('tab', {name: 'Other'}).click();
    await expect.poll(async () => (await events()).filter(e => e.event === 'destroy')).toEqual([{event: 'destroy', instance: 1}]);
    await expect.poll(async () => (await events()).filter(e => e.event === 'abort').length).toBe(2);
    const total = page.getByRole('group', {name: 'Total', exact: true});
    await expect(total.getByText('11', {exact: true})).toBeVisible();
    await page.getByRole('button', {name: 'Remove amount: ≥ 11'}).click();
    await expect(total.getByText('18', {exact: true})).toBeVisible();
    const hash = new URL(page.url()).hash;
    await page.getByRole('button', {name: 'Retained action'}).click();
    expect(new URL(page.url()).hash).toBe(hash);
    await expect(total.getByText('18', {exact: true})).toBeVisible();
    expect((await events()).filter(e => e.event === 'update')).toHaveLength(2);
    await page.getByRole('tab', {name: 'Custom'}).click();
    await expect.poll(async () => (await events()).filter(e => e.event === 'mount').length).toBe(2);
    await expect.poll(async () => (await events()).filter(e => e.event === 'update').length).toBe(3);
    await page.evaluate(() => { location.hash = '#tab=2'; });
    await expect.poll(async () => (await events()).filter(e => e.event === 'destroy')).toEqual([{event: 'destroy', instance: 1}, {event: 'destroy', instance: 2}]);
    await expect.poll(async () => (await events()).filter(e => e.event === 'abort').length).toBe(3);
    await page.getByRole('tab', {name: 'Custom'}).click();
    await expect.poll(async () => (await events()).filter(e => e.event === 'mount').length).toBe(3);
    await expect.poll(async () => (await events()).filter(e => e.event === 'update').length).toBe(4);
    await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide')));
    await expect.poll(async () => (await events()).filter(e => e.event === 'destroy')).toEqual([{event: 'destroy', instance: 1}, {event: 'destroy', instance: 2}, {event: 'destroy', instance: 3}]);
    await expect.poll(async () => (await events()).filter(e => e.event === 'abort').length).toBe(4);
  }, config);
});

for (const engine of ['duckdb-wasm', 'haybarn']) {
test(`nested values stay with their rows across Arrow record batches (${engine})`, async ({page}) => {
  const sql = `SELECT i::INTEGER AS n,
    [i::INTEGER, (-i)::INTEGER] AS list,
    MAP([(i + 1)::BIGINT, (-(i + 1))::BIGINT], [(i + 1)::INTEGER, (i + 2)::INTEGER]) AS map
    FROM range(0, 5000) r(i) ORDER BY i`;
  await dashboard(page, displayResults, async () => {
    const rows = async () => JSON.parse((await page.locator('pre').textContent()) || '{}').rows;
    const expected = Array.from({length: 5000}, (_, n) => ({n, list: [n, n === 0 ? 0 : -n], map: [[n + 1, n + 1], [-n - 1, n + 2]]}));
    await expect.poll(rows).toEqual(expected);
  }, `engine: ${engine}\n${queryConfig(sql)}`);
});
}

test('empty results keep column metadata and large results are not truncated', async ({page}) => {
  const sql = 'SELECT i::INTEGER AS value FROM range(0, 1002) r(i) ORDER BY i';
  const config = queryConfig(sql).replace('values: ', 'empty: "SELECT 1::INTEGER AS value WHERE FALSE"\n      values: ');
  await dashboard(page, `
export const manifest = {customTile: 1};
export function mount(host) {
  const output = host.appendChild(document.createElement('pre'));
  return {update({results}) { output.textContent = JSON.stringify(results); }};
}`, async () => {
    const result = async () => JSON.parse((await page.locator('pre').textContent()) || '{}');
    await expect.poll(async () => (await result()).empty).toEqual({columns: [{name: 'value', type: 'INTEGER'}], rows: []});
    await expect.poll(async () => (await result()).values?.rows.length).toBe(1002);
    expect((await result()).values.rows).toEqual(Array.from({length: 1002}, (_, value) => ({value})));
  }, config);
});
