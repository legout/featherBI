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

// The first two EU rows add $250. Deleting US rewrites the original file but leaves it on disk.
export function delta({ dir, sql }) {
  sql(`INSTALL delta; LOAD delta;
    COPY (FROM 'sales.parquet') TO 'logs' (FORMAT delta);
    COPY (FROM 'sales.parquet' WHERE region='EU' ORDER BY order_date LIMIT 2) TO 'logs/extra.parquet';
    COPY (FROM 'sales.parquet' WHERE region='EU') TO 'logs/eu.parquet';`);
  const log = path.join(dir, "logs", "_delta_log");
  const file = n => path.join(log, String(n).padStart(20, "0") + ".json");
  const first = fs.readdirSync(path.join(dir, "logs")).find(f => f.startsWith("duckdb-"));
  const commit = (n, ...actions) => fs.writeFileSync(file(n), actions.map(a => JSON.stringify(a) + "\n").join(""));
  const add = name => ({ add: { path: name, partitionValues: {}, size: fs.statSync(path.join(dir, "logs", name)).size, modificationTime: Date.now(), dataChange: true } });
  commit(1, add("extra.parquet"));
  commit(2, { remove: { path: first, deletionTimestamp: Date.now(), dataChange: true } }, add("eu.parquet"));
  const checkpoint = () => {
    sql(`COPY (SELECT
        protocol::STRUCT(minReaderVersion INT, minWriterVersion INT, readerFeatures VARCHAR[], writerFeatures VARCHAR[]) AS protocol,
        metaData::STRUCT(id VARCHAR, format STRUCT(provider VARCHAR, options MAP(VARCHAR,VARCHAR)), schemaString VARCHAR,
                         partitionColumns VARCHAR[], createdTime BIGINT, configuration MAP(VARCHAR,VARCHAR)) AS metaData,
        "add"::STRUCT(path VARCHAR, partitionValues MAP(VARCHAR,VARCHAR), size BIGINT, modificationTime BIGINT, dataChange BOOLEAN, stats VARCHAR) AS "add"
      FROM read_ndjson(['${file(0)}','${file(1)}'], union_by_name=true) WHERE commitInfo IS NULL) TO 'logs/_delta_log/00000000000000000001.checkpoint.parquet' (FORMAT parquet)`);
    fs.writeFileSync(path.join(log, "_last_checkpoint"), JSON.stringify({ version: 1, size: 4 }));
  };
  return { commit, checkpoint, first };
}
