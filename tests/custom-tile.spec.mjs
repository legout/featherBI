// Spec 0009 revision 2: public custom tile lifecycle and exact adjacent BIGINT filtering.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { expect, test } from '@playwright/test';
import { cliArgs, cliCommand } from './cli.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));

async function dashboard(page, module, run) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'custom-tile-'));
  try {
    fs.writeFileSync(path.join(dir, 'tile.mjs'), module);
    fs.writeFileSync(path.join(dir, 'dashboard.yaml'), `title: Custom journey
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
`);
    const html = path.join(dir, 'dashboard.html');
    execFileSync(cliCommand, cliArgs(['build', path.join(dir, 'dashboard.yaml'), '--out', html, '--offline']), { cwd: root, stdio: 'pipe' });
    await page.route(url => !url.href.startsWith('file:'), route => route.abort());
    await page.goto(pathToFileURL(html).href);
    await run();
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

test('named results preserve exact counters and select the upper row', async ({ page }) => {
  await dashboard(page, `
export const manifest = {customTile: 1};
export function mount(host, api) {
  const output = host.appendChild(document.createElement('pre'));
  const button = host.appendChild(document.createElement('button'));
  button.textContent = 'Select upper';
  return {update({results}) {
    output.textContent = JSON.stringify(results);
    button.onclick = () => api.range('counter', results.allCounters.rows[1].counter, null);
  }};
}`, async () => {
    const output = page.locator('pre');
    await expect.poll(async () => JSON.parse((await output.textContent()) || 'null')).toEqual({
      selected: { columns: [{name: 'counter', type: 'BIGINT'}, {name: 'reading', type: 'INTEGER'}], rows: [{counter: '9007199254740992', reading: 7}, {counter: '9007199254740993', reading: 11}] },
      allCounters: { columns: [{name: 'counter', type: 'BIGINT'}], rows: [{counter: '9007199254740992'}, {counter: '9007199254740993'}] },
    });
    await page.getByRole('button', {name: 'Select upper'}).click();
    await expect.poll(async () => JSON.parse((await output.textContent()) || '{}').selected?.rows).toEqual([{counter: '9007199254740993', reading: 11}]);
  });
});

test('an older aborted update rejecting after a newer success cannot show an error', async ({ page }) => {
  await dashboard(page, `
export const manifest = {customTile: 1};
export function mount(host, api) {
  const state = host.appendChild(document.createElement('p'));
  const next = host.appendChild(document.createElement('button'));
  const reject = host.appendChild(document.createElement('button'));
  next.textContent = 'New generation'; reject.textContent = 'Reject old';
  let first = true, rejectOld;
  reject.onclick = () => rejectOld(new Error('stale rejection'));
  return {update({results, signal}) {
    if (first) {
      first = false;
      next.onclick = () => api.range('counter', results.allCounters.rows[1].counter, null);
      signal.addEventListener('abort', () => { reject.textContent = 'Reject aborted old'; });
      state.textContent = 'old pending';
      return new Promise((resolve, fail) => { rejectOld = fail; });
    }
    state.textContent = 'new: ' + results.selected.rows.map(r => r.reading).join(',');
  }};
}`, async () => {
    await expect(page.getByText('old pending')).toBeVisible();
    await page.getByRole('button', {name: 'New generation'}).click();
    await expect(page.getByText('new: 11')).toBeVisible();
    await page.getByRole('button', {name: 'Reject aborted old'}).click();
    await expect(page.getByText('stale rejection')).toHaveCount(0);
    await expect(page.getByText('new: 11')).toBeVisible();
  });
});
