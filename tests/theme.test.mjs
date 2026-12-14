// Themes at the CLI (spec 0003 r3): the default page is unchanged except its contrast-corrected colour, every validation case stops
// the build, the contrast warning, and the built-in themes and the Acme example build without one.
import assert from "node:assert/strict";
import { cliArgs, cliCommand } from "./cli.mjs";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium } from "@playwright/test";
import { parse } from "./vendor/yaml/index.js";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

const build = (args, cwd) => spawnSync(cliCommand, cliArgs(["build", ...args]), { cwd, encoding: "utf8" });

// A dashboard with `theme: <theme>` in a new folder; `files` are written next to it (null content: a folder). Without `data` its source does not
// exist, so a build that read a source before it checked the theme would fail on the source instead.
function project(theme, files = {}, { data = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "theme-"));
  if (data) fs.copyFileSync(path.join(root, "fixtures/hand/sales.parquet"), path.join(dir, "sales.parquet"));
  fs.writeFileSync(path.join(dir, "dashboard.yaml"), `title: Themed\ntheme: ${theme}\nsources:\n  sales:\n    read: "read_parquet('sales.parquet')"\ntiles:\n  - { type: kpi, title: Revenue, sql: "SELECT SUM(revenue) AS value FROM sales" }\n`);
  for (const [name, content] of Object.entries(files)) content === null ? fs.mkdirSync(path.join(dir, name)) : fs.writeFileSync(path.join(dir, name), content);
  return dir;
}
const LIGHT = 'light: { base-100: "#ffffff", base-content: "#1a1a1a" }\n';

// Spec 0003 r3 (owner decision on #108): the default's light primary-content was 3.62:1 on primary; white is 4.72:1.
const CONTRAST_FIX = { main: "--color-primary-content:oklch(91.372% .051 257.57)", now: "--color-primary-content:oklch(100% 0 0)" };

test("without `theme` the hand fixture has the corrected colour in its CSS and shows its total and header line", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "theme-default-"));
  const browser = await chromium.launch();
  try {
    const out = path.join(dir, "hand.html");
    const r = build(["fixtures/hand/dashboard.yaml", "--out", out], root);
    assert.equal(r.status, 0, r.stderr);
    const html = fs.readFileSync(out, "utf8");
    const styles = [...html.matchAll(/<style>([\s\S]*?)<\/style>/g)];
    assert.equal(styles.length, 1, "one <style>");
    // Revision 3 changed one colour value of the default (CONTRAST_FIX).
    assert.equal(styles[0][1].split(CONTRAST_FIX.now).length, 2, "the corrected colour is in the CSS once");

    const page = await browser.newPage();
    await page.goto(pathToFileURL(out).href);
    await page.getByText("$2,260.50", { exact: true }).waitFor();
    // Spec 0005 §4 (owner decision 2026-11-27 on #123): a config with `date` shows the header line, here the first and
    // last order date of the hand fixture (README).
    // Spec 0016 §1: the same parts as label-value pairs.
    assert.deepEqual(await page.locator("header dl > div").allTextContents(), ["Data as of03/25/2025", "Period01/05/2025 – 03/25/2025"]);
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// Spec 0003 §Validation: [case, `theme:` value, files, the file and the key the error names].
const KB = 1024;
const INVALID = [
  ["unknown built-in name", "nope", {}, "nope", "theme"],
  ["file not found", "./missing.yaml", {}, "./missing.yaml", "theme"],
  ["unknown key", "./t.yaml", { "t.yaml": `${LIGHT}colours: 1\n` }, "./t.yaml", "colours"],
  ["unknown colour token", "./t.yaml", { "t.yaml": 'light: { brand: "#ffffff" }\n' }, "./t.yaml", "light.brand"],
  ["a colour that is not hex or oklch()", "./t.yaml", { "t.yaml": "dark: { primary: blue }\n" }, "./t.yaml", "dark.primary"],
  ["an oklch() colour with a malformed number", "./t.yaml", { "t.yaml": 'light: { primary: "oklch(60% .1.2 30)" }\n' }, "./t.yaml", "light.primary"],
  // CSS numbers need a digit after a decimal point: Chromium's CSS.supports("color", "oklch(100.% 0 0)") is false.
  ["an oklch() number that ends in its decimal point", "./t.yaml", { "t.yaml": 'light: { primary: "oklch(100.% 0 0)" }\n' }, "./t.yaml", "light.primary"],
  ["an oklch() colour with a channel missing", "./t.yaml", { "t.yaml": 'light: { primary: "oklch(60% .1)" }\n' }, "./t.yaml", "light.primary"],
  ["a hex colour of five digits", "./t.yaml", { "t.yaml": 'light: { primary: "#12345" }\n' }, "./t.yaml", "light.primary"],
  ["a palette colour that is not hex or oklch()", "./t.yaml", { "t.yaml": `${LIGHT}palette: ["#0b5fff", "rgb(1,2,3)"]\n` }, "./t.yaml", "palette[1]"],
  ["a palette with an unknown scheme", "./t.yaml", { "t.yaml": `${LIGHT}palette: { light: ["#0b5fff"], dim: ["#0b5fff"] }\n` }, "./t.yaml", "palette.dim"],
  ["a palette per scheme that is not a list", "./t.yaml", { "t.yaml": `${LIGHT}palette: { dark: "#0b5fff" }\n` }, "./t.yaml", "palette.dark"],
  ["a palette per scheme with a colour that is not hex or oklch()", "./t.yaml", { "t.yaml": `${LIGHT}palette: { light: ["#0b5fff", blue] }\n` }, "./t.yaml", "palette.light[1]"],
  ["an empty palette mapping", "./t.yaml", { "t.yaml": `${LIGHT}palette: {}\n` }, "./t.yaml", "palette"],
  ["a shadow that is not true or false", "./t.yaml", { "t.yaml": `${LIGHT}shadow: none\n` }, "./t.yaml", "shadow"],
  ["charts that is not a mapping", "./t.yaml", { "t.yaml": `${LIGHT}charts: flat\n` }, "./t.yaml", "charts"],
  ["an unknown charts key", "./t.yaml", { "t.yaml": `${LIGHT}charts: { tooltip: {} }\n` }, "./t.yaml", "charts.tooltip"],
  ["a charts zoom that is not true or false", "./t.yaml", { "t.yaml": `${LIGHT}charts: { zoom: off-ish }\n` }, "./t.yaml", "charts.zoom"],
  ["an unknown legend position", "./t.yaml", { "t.yaml": `${LIGHT}charts: { legend: { position: top } }\n` }, "./t.yaml", "charts.legend.position"],
  ["an unknown legend icon", "./t.yaml", { "t.yaml": `${LIGHT}charts: { legend: { icon: star } }\n` }, "./t.yaml", "charts.legend.icon"],
  ["an unknown legend key", "./t.yaml", { "t.yaml": `${LIGHT}charts: { legend: { top: 0 } }\n` }, "./t.yaml", "charts.legend.top"],
  // Spec 0003 r6, acceptance 9: chart theme parts per scheme.
  ["charts option with series", "./t.yaml", { "t.yaml": `${LIGHT}charts: { option: { light: { series: [] } } }\n` }, "./t.yaml", "charts.option.light.series"],
  ["charts option with a nested data key", "./t.yaml", { "t.yaml": `${LIGHT}charts: { option: { dark: { tooltip: { data: [] } } } }\n` }, "./t.yaml", "charts.option.dark.tooltip.data"],
  ["charts option with a top-level color", "./t.yaml", { "t.yaml": `${LIGHT}charts: { option: { light: { color: [] } } }\n` }, "./t.yaml", "charts.option.light.color"],
  ["charts option with an unknown scheme", "./t.yaml", { "t.yaml": `${LIGHT}charts: { option: { other: {} } }\n` }, "./t.yaml", "charts.option.other"],
  ["charts option scheme that is not a mapping", "./t.yaml", { "t.yaml": `${LIGHT}charts: { option: { light: [] } }\n` }, "./t.yaml", "charts.option.light"],
  ["charts option that is not a mapping", "./t.yaml", { "t.yaml": `${LIGHT}charts: { option: [] }\n` }, "./t.yaml", "charts.option"],
  ["font file missing", "./t.yaml", { "t.yaml": `${LIGHT}font: { family: Acme Sans, file: ./a.woff2 }\n` }, "./t.yaml", "font.file"],
  ["font file of the wrong type", "./t.yaml", { "t.yaml": `${LIGHT}font: { family: Acme Sans, file: ./a.txt }\n`, "a.txt": "x" }, "./t.yaml", "font.file"],
  ["font file larger than 500 KB", "./t.yaml", { "t.yaml": `${LIGHT}font: { family: Acme Sans, file: ./a.woff2 }\n`, "a.woff2": Buffer.alloc(501 * KB) }, "./t.yaml", "font.file"],
  ["logo missing", "./t.yaml", { "t.yaml": `${LIGHT}logo: ./logo.svg\n` }, "./t.yaml", "logo"],
  ["logo of the wrong type", "./t.yaml", { "t.yaml": `${LIGHT}logo: ./logo.jpg\n`, "logo.jpg": "x" }, "./t.yaml", "logo"],
  ["logo.png that is a folder", "./t.yaml", { "t.yaml": `${LIGHT}logo: ./logo.png\n`, "logo.png": null }, "./t.yaml", "logo"],
  ["logo larger than 200 KB", "./t.yaml", { "t.yaml": `${LIGHT}logo: ./logo.png\n`, "logo.png": Buffer.alloc(201 * KB) }, "./t.yaml", "logo"],
];
for (const [name, theme, files, file, key] of INVALID) {
  test(`theme validation stops the build before any source is read and writes no HTML: ${name}`, () => {
    const dir = project(theme, files);
    try {
      const r = build(["dashboard.yaml"], dir);
      assert.equal(r.status, 1, r.stderr);
      assert.ok(r.stderr.startsWith(`featherbi: theme ${file}: ${key}: `), r.stderr);
      assert.equal(fs.existsSync(path.join(dir, "dist")), false);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
}

// Every colour form CSS allows inside oklch() and as hex is accepted: [case, colour].
const VALID = [
  ["a signed hue", "oklch(60% .1 -30)"],
  ["a hue with a unit, an exponent and an alpha", "oklch(0.6 1e-1 0.5turn / 80%)"],
  ["hex with alpha", "#0b5fffcc"],
];
for (const [name, colour] of VALID) {
  test(`a theme colour builds: ${name}`, () => {
    const dir = project("./t.yaml", { "t.yaml": `light: { accent: "${colour}" }\n` }, { data: true });
    try {
      const r = build(["dashboard.yaml"], dir);
      assert.equal(r.status, 0, r.stderr);
      assert.ok(fs.existsSync(path.join(dir, "dist", "themed.html")));
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
}

// Spec 0003 acceptance 6 and §Contrast warning, on the pairs as the page paints them: text composited over its surface,
// tokens the file leaves out taken from the default theme. Oracles, WCAG 2.x by hand (L = ((c + 0.055) / 1.055)^2.4 per
// equal channel c, ratio = (L_hi + 0.05) / (L_lo + 0.05), white L = 1):
// - #999999: c = 0.6, L = 0.3185, 1.05 / 0.3685 = 2.85.
// - #0000 (transparent) on white paints white: 1.00.
// - #00000080 on white: alpha 128/255 leaves c = 127/255 = 0.4980, L = 0.2122, 1.05 / 0.2622 = 4.00.
// - oklch(0 0 0 / 50%) on white: c = 0.5, L = 0.2140, 1.05 / 0.2640 = 3.98.
// - oklch(100% 0 none): a missing hue counts as 0 and chroma is 0, so it is white; on white 1.05 / 1.05 = 1.00.
// - base-100 #fff0 is fully transparent, so the header shows the page's base-200 under it (templates/dashboard.html:
//   body bg-base-200, header bg-base-100): #000 text on #000 is 0.05 / 0.05 = 1.00.
// - primary #ffff00 with the primary-content the file leaves out, which is the default theme's (white since r3):
//   L(yellow) = 0.2126 + 0.7152 = 0.9278, 1.05 / 0.9778 = 1.07.
// [case, light tokens, the warnings: [pair, ratio]]. PRIMARY passes (#ffffff on #0b5fff is 5.13), so it adds no warning.
const PRIMARY = 'primary: "#0b5fff", primary-content: "#ffffff"';
const CONTRAST = [
  ["#999999 text on #ffffff", `base-100: "#ffffff", base-content: "#999999", ${PRIMARY}`, [["base-content on base-100", /2\.85:1/]]],
  ["fully transparent text", `base-100: "#ffffff", base-content: "#0000", ${PRIMARY}`, [["base-content on base-100", /1\.00:1/]]],
  ["half-transparent black text", `base-100: "#ffffff", base-content: "#00000080", ${PRIMARY}`, [["base-content on base-100", /4\.00:1/]]],
  ["half-transparent oklch() text", `base-100: "#ffffff", base-content: "oklch(0 0 0 / 50%)", ${PRIMARY}`, [["base-content on base-100", /3\.98:1/]]],
  ["white text written with a missing hue", `base-100: "#ffffff", base-content: "oklch(100% 0 none)", ${PRIMARY}`, [["base-content on base-100", /1\.00:1/]]],
  ["black text on a transparent surface over a black page", `base-100: "#fff0", base-200: "#000", base-content: "#000", ${PRIMARY}`, [["base-content on base-100", /1\.00:1/]]],
  ["a token the file leaves out, taken from the default theme", 'base-100: "#ffffff", base-content: "#1a1a1a", primary: "#ffff00"', [["primary-content on primary", /1\.07:1/]]],
  ["pairs that pass", `base-100: "#ffffff", base-content: "#1a1a1a", ${PRIMARY}`, []],
];
for (const [name, tokens, expected] of CONTRAST) {
  test(`the build succeeds and warns about each pair below 4.5:1, with its ratio: ${name}`, () => {
    const dir = project("./t.yaml", { "t.yaml": `light: { ${tokens} }\n` }, { data: true });
    try {
      const r = build(["dashboard.yaml"], dir);
      assert.equal(r.status, 0, r.stderr);
      const warnings = r.stderr.split("\n").filter(line => line.includes("warning"));
      assert.equal(warnings.length, expected.length, r.stderr);
      expected.forEach(([pair, ratio], i) => {
        for (const part of ["./t.yaml", pair, "(light)"]) assert.ok(warnings[i].includes(part), warnings[i]);
        assert.match(warnings[i], ratio);
      });
      assert.ok(fs.existsSync(path.join(dir, "dist", "themed.html")));
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
}

// Spec 0011 §5: a `palette` entry below 3:1 on base-100 (chart marks on the tile) warns, once per scheme the page uses,
// and the build succeeds. Oracle: the Faded file of §5 and its sentence. By hand, #ffe08a has L = 0.7642: on white
// 1.05 / 0.8142 = 1.29; on #111111 (L = 0.0056) 0.8142 / 0.0556 = 14.64, which is above 3:1, so dark says nothing.
test("a palette entry below 3:1 on base-100 warns with its ratio and nothing else does, and the build succeeds", () => {
  const dir = project("./faded.yaml", { "faded.yaml": 'name: Faded\nlight: { base-100: "#ffffff" }\ndark: { base-100: "#111111" }\npalette: ["#ffe08a"]\n' }, { data: true });
  try {
    const r = build(["dashboard.yaml"], dir);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(r.stderr.split("\n").filter(line => line.includes("warning")), ["featherbi: warning: theme ./faded.yaml: palette[0] (#ffe08a) on base-100 (light) has a contrast of 1.29:1, below 3:1"]);
    assert.ok(fs.existsSync(path.join(dir, "dist", "themed.html")));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// Spec 0003 r4: a palette per scheme is checked against that scheme's base-100 only, and its warning names the scheme's list.
// Oracle, by hand as above: #ffe08a is 1.29:1 on white; #003366 (G 0.2 -> 0.0331, B 0.4 -> 0.1329, L = 0.7152 * 0.0331 +
// 0.0722 * 0.1329 = 0.0333) is 0.0833 / 0.0556 = 1.50:1 on #111111.
// Each list is fine on its own surface (#003366 on white 12.6:1, #ffe08a on #111111 14.64:1), so a swap would warn twice.
test("a palette per scheme warns per scheme, naming the scheme's list", () => {
  const dir = project("./split.yaml", { "split.yaml": 'light: { base-100: "#ffffff" }\ndark: { base-100: "#111111" }\npalette: { light: ["#003366", "#ffe08a"], dark: ["#ffe08a", "#003366"] }\n' }, { data: true });
  try {
    const r = build(["dashboard.yaml"], dir);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(r.stderr.split("\n").filter(line => line.includes("warning")), [
      "featherbi: warning: theme ./split.yaml: palette.light[1] (#ffe08a) on base-100 (light) has a contrast of 1.29:1, below 3:1",
      "featherbi: warning: theme ./split.yaml: palette.dark[1] (#003366) on base-100 (dark) has a contrast of 1.50:1, below 3:1",
    ]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// WCAG 2.x contrast of two opaque sRGB colours ([r, g, b], 0..255), written out here so that it is independent of the build's.
const luminance = rgb => rgb.map(c => c / 255).map(c => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)).reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
const ratio = (a, b) => (Math.max(luminance(a), luminance(b)) + 0.05) / (Math.min(luminance(a), luminance(b)) + 0.05);
assert.equal(ratio([0, 0, 0], [255, 255, 255]), 21);
const rgb = hex => (assert.match(hex, /^#[0-9a-f]{6}$/), [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)));
const SCHEMES = ["light", "dark"];

// Plan 0003 TH2: every file in themes/ builds the hand fixture (its dashboard.yaml, with `theme` added) without a contrast warning. The three that TH2 adds
// write their colours as hex, so the ratios are computed here from the file: base and primary pairs >= 4.5:1 in both
// schemes; high-contrast >= 7:1 for base-content on base-100 and >= 4.5:1 for every *-content pair.
const themes = path.join(root, "src/featherbi/themes");
test("the built-in themes are default, corporate, minimal and high-contrast", () => {
  assert.deepEqual(fs.readdirSync(themes).sort(), ["corporate.yaml", "default.yaml", "high-contrast.yaml", "minimal.yaml"]);
});
for (const name of fs.readdirSync(themes).map(file => path.basename(file, ".yaml"))) {
  test(`the built-in theme builds without a contrast warning and meets its contrast: ${name}`, () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "theme-built-in-"));
    try {
      fs.copyFileSync(path.join(root, "fixtures/hand/sales.parquet"), path.join(dir, "sales.parquet"));
      fs.writeFileSync(path.join(dir, "dashboard.yaml"), `${fs.readFileSync(path.join(root, "fixtures/hand/dashboard.yaml"), "utf8")}theme: ${name}\n`);
      const r = build(["dashboard.yaml"], dir);
      assert.equal(r.status, 0, r.stderr);
      assert.doesNotMatch(r.stderr, /warning/);
      assert.ok(fs.existsSync(path.join(dir, "dist", "hand.html")));
      if (name === "default") return; // written in oklch(): its ratios are measured in the browser, below
      const theme = parse(fs.readFileSync(path.join(themes, `${name}.yaml`), "utf8"));
      for (const scheme of SCHEMES) {
        const contrast = text => ratio(rgb(theme[scheme][text]), rgb(theme[scheme][text === "base-content" ? "base-100" : text.replace("-content", "")]));
        assert.ok(contrast("base-content") >= (name === "high-contrast" ? 7 : 4.5), `${scheme} base-content: ${contrast("base-content")}`);
        assert.ok(contrast("primary-content") >= 4.5, `${scheme} primary-content: ${contrast("primary-content")}`);
        if (name === "high-contrast") {
          const texts = Object.keys(theme[scheme]).filter(token => token.endsWith("-content"));
          assert.equal(texts.length, 9, `${scheme}: every *-content token is set`);
          for (const text of texts) assert.ok(contrast(text) >= 4.5, `${scheme} ${text}: ${contrast(text)}`);
        }
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
}

// Plan 0003 TH2 and spec 0003 r3: a page without `theme` and one with `theme: default` paint the same colours, and both
// pairs reach 4.5:1 in both schemes. The colours are the ones Chromium paints (each token drawn on a canvas and read back).
const TOKENS = ["base-100", "base-200", "base-300", "base-content", ...["primary", "secondary", "accent", "neutral", "info", "success", "warning", "error"].flatMap(name => [name, `${name}-content`])];
test("without `theme` and with `theme: default` the hand fixture has the same colours, at 4.5:1 or more in light and dark", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "theme-default-"));
  const browser = await chromium.launch();
  try {
    fs.copyFileSync(path.join(root, "fixtures/hand/sales.parquet"), path.join(dir, "sales.parquet"));
    const config = fs.readFileSync(path.join(root, "fixtures/hand/dashboard.yaml"), "utf8");
    const painted = {};
    for (const [name, theme] of [["none", ""], ["default", "theme: default\n"]]) {
      fs.writeFileSync(path.join(dir, "dashboard.yaml"), config + theme);
      const r = build(["dashboard.yaml", "--out", `${name}.html`], dir);
      assert.equal(r.status, 0, r.stderr);
      assert.doesNotMatch(r.stderr, /warning/);
      const page = await browser.newPage();
      await page.goto(pathToFileURL(path.join(dir, `${name}.html`)).href);
      for (const scheme of SCHEMES) {
        await page.getByRole("checkbox", { name: "Dark theme" }).setChecked(scheme === "dark");
        const colours = await page.evaluate(tokens => {
          const canvas = document.createElement("canvas").getContext("2d");
          const css = getComputedStyle(document.documentElement);
          return tokens.map(token => {
            canvas.fillStyle = css.getPropertyValue(`--color-${token}`);
            canvas.fillRect(0, 0, 1, 1);
            return [token, [...canvas.getImageData(0, 0, 1, 1).data.slice(0, 3)]];
          });
        }, TOKENS);
        painted[`${name} ${scheme}`] = Object.fromEntries(colours);
      }
      await page.close();
    }
    for (const scheme of SCHEMES) {
      const colours = painted[`none ${scheme}`];
      assert.deepEqual(painted[`default ${scheme}`], colours, scheme);
      for (const [text, surface] of [["base-content", "base-100"], ["primary-content", "primary"]]) assert.ok(ratio(colours[text], colours[surface]) >= 4.5, `${scheme} ${text} on ${surface}: ${ratio(colours[text], colours[surface])}`);
    }
    assert.notDeepEqual(painted["none light"], painted["none dark"]);
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// Its palette's #e05c00 is 3.68:1 on white (spec 0011 §5): above the palette's 3:1 and below the text's 4.5:1, so a warning
// here would mean the palette is held to 4.5:1 (or the orange went back to #ff7a00, 2.61:1).
test("the Acme example builds without a warning", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "theme-acme-"));
  try {
    const r = build(["examples/acme-theme/dashboard.yaml", "--out", path.join(dir, "acme.html")], root);
    assert.equal(r.status, 0, r.stderr);
    assert.doesNotMatch(r.stderr, /warning/);
    assert.ok(fs.existsSync(path.join(dir, "acme.html")));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
