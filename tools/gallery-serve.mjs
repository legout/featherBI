// A static server that behaves like GitHub Pages under a project prefix: /<prefix>/ maps to `dir`, a folder URL
// without its slash redirects, a folder serves its index.html, anything else is 404.
import fs from "node:fs";
import http from "node:http";
import path from "node:path";

const types = { ".html": "text/html; charset=utf-8", ".json": "application/json", ".png": "image/png", ".css": "text/css", ".js": "text/javascript", ".svg": "image/svg+xml", ".xml": "application/xml" };

export function serve(dir, prefix = "/featherBI/") {
  const root = path.resolve(dir);
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://x");
    const rel = decodeURIComponent(url.pathname);
    if (!rel.startsWith(prefix)) return res.writeHead(404).end("not under the project prefix");
    let file = path.join(root, rel.slice(prefix.length));
    if (!file.startsWith(root)) return res.writeHead(404).end();
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) {
      if (!rel.endsWith("/")) return res.writeHead(301, { location: rel + "/" + url.search }).end();
      file = path.join(file, "index.html");
    }
    if (!fs.existsSync(file)) return res.writeHead(404).end("not found");
    res.writeHead(200, { "content-type": types[path.extname(file)] ?? "application/octet-stream" }).end(fs.readFileSync(file));
  });
  return new Promise(resolve => server.listen(0, "127.0.0.1", () => resolve({ server, origin: `http://127.0.0.1:${server.address().port}${prefix.replace(/\/$/, "")}` })));
}
