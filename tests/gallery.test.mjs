import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { entries } from "../tools/gallery-entries.mjs";
import { serve } from "../tools/gallery-serve.mjs";

const site = process.env.GALLERY_SITE ?? "site";
const available = fs.existsSync(`${site}/gallery/index.html`);
const galleryTest = available ? test : test.skip;

galleryTest("gallery links, sources and screenshots resolve under the project prefix", async () => {
  const { server, origin } = await serve(site);
  try {
    const html = fs.readFileSync(`${site}/gallery/index.html`, "utf8");
    const urls = [...html.matchAll(/<(?:a|img)\b[^>]*?(?:href|src)="([^"#]+)"/g)]
      .map(m => m[1]).filter(u => !/^(mailto:|data:)/.test(u));
    const shas = new Set([...html.matchAll(/github\.com\/legout\/featherBI\/(?:blob|commit)\/([0-9a-f]{40}|@SHA@)/g)].map(m => m[1]));
    assert.equal(shas.size, 1);
    assert.match([...shas][0], /^[0-9a-f]{40}$/);
    assert.equal(fs.readFileSync(`${site}/search.json`, "utf8").includes("@SHA@"), false);
    let local = 0;
    for (const url of urls) {
      const target = new URL(url, `${origin}/gallery/`);
      if (target.hostname === "legout.github.io") {
        assert.match(target.pathname, /^\/featherBI\//, url);
        continue;
      }
      if (target.origin !== new URL(origin).origin) {
        assert.ok(["github.com", "zensical.org"].includes(target.hostname), url);
        continue;
      }
      local++;
      assert.equal((await fetch(target.href)).status, 200, url);
    }
    assert.ok(local > entries.length * 2);
    assert.equal((html.match(/class="gallery-badge gallery-badge--public"/g) ?? []).length, 6);
    assert.equal((html.match(/class="gallery-badge gallery-badge--synthetic"/g) ?? []).length, 2);
    assert.ok(html.includes("frozen public-data snapshots"));
    for (const { slug } of entries) {
      assert.ok(html.includes(`href="../gallery/demo/${slug}/" aria-label="Preview dashboard:`));
      const response = await fetch(`${origin}/gallery/img/${slug}.png`);
      const png = Buffer.from(await response.arrayBuffer());
      assert.equal(png.subarray(1, 4).toString(), "PNG", slug);
      assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1280, 800], slug);
      assert.ok(html.includes(`gallery/demo/${slug}/`));
      assert.ok((await (await fetch(`${origin}/gallery/demo/${slug}/`)).text()).includes("<title>"));
    }
    for (const url of urls.filter(url => /github\.com\/legout\/featherBI\/(blob|commit)\//.test(url))) {
      assert.match(url, /\/(blob|commit)\/[0-9a-f]{40}(\/examples\/[a-z0-9-]+\/[A-Za-z0-9.-]+)?$/);
    }
  } finally {
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});
