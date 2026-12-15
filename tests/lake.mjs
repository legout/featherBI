// The hand fixture as a public HTTP lake. DuckDB and the browser both need byte ranges.
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export async function lake() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fb-lake-"));
  const failures = new Map();
  const server = http.createServer((req, res) => {
    const failure = failures.get(req.url);
    if (failure !== "cors") res.setHeader("Access-Control-Allow-Origin", "*");
    if (typeof failure === "number") return res.writeHead(failure).end();
    res.setHeader("Access-Control-Allow-Headers", "Range");
    res.setHeader("Access-Control-Expose-Headers", "Content-Length, Content-Range, Accept-Ranges");
    res.setHeader("Accept-Ranges", "bytes");
    if (req.method === "OPTIONS") return res.writeHead(204).end();
    const file = path.resolve(dir, "." + decodeURIComponent(new URL(req.url, "http://localhost").pathname));
    if (!file.startsWith(dir + path.sep) || !fs.statSync(file, { throwIfNoEntry: false })?.isFile()) return res.writeHead(404).end();
    const bytes = fs.readFileSync(file);
    const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range);
    const start = range ? Number(range[1]) : 0;
    const end = Math.min(Number(range?.[2] || bytes.length - 1), bytes.length - 1);
    if (range) res.setHeader("Content-Range", `bytes ${start}-${end}/${bytes.length}`);
    res.writeHead(range ? 206 : 200, { "Content-Length": end - start + 1 }).end(bytes.subarray(start, end + 1));
  });
  const close = () => {
    server.close();
    server.closeAllConnections();
    fs.rmSync(dir, { recursive: true, force: true });
  };
  try {
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const url = `http://127.0.0.1:${server.address().port}`;
    fs.copyFileSync(fileURLToPath(new URL("../fixtures/hand/sales.parquet", import.meta.url)), path.join(dir, "sales.parquet"));
    const sql = query => execFileSync("duckdb", ["-no-agent", "-json", "-c", query], { cwd: dir, encoding: "utf8" });
    sql(`COPY (FROM 'sales.parquet') TO 'ice' (FORMAT iceberg);
      ATTACH 'ducklake:local.ducklake' AS src (DATA_PATH 'data/');
      CREATE TABLE src.sales AS FROM 'sales.parquet';
      DETACH src;`);
    fs.copyFileSync(path.join(dir, "local.ducklake"), path.join(dir, "web.ducklake"));
    sql(`ATTACH 'web.ducklake' AS catalog;
      UPDATE catalog.ducklake_metadata SET value = '${url}/data/' WHERE key = 'data_path';`);
    return { dir, url, close, sql, failures };
  } catch (e) {
    close();
    throw e;
  }
}
