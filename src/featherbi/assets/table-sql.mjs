// DuckDB query generation for interactive tables (spec 0021 §1, ADR 0011): every table pages its base statement as a CTE.
// Named apart from filters.mjs's `ident`: the build inlines both modules into one script.
const tableIdent = s => `"${String(s).replaceAll('"', '""')}"`;

// The base statement without its trailing semicolon, on its own lines so a trailing `--` comment cannot swallow the `)`.
const tableBase = sql => `WITH __fb_base AS (\n${String(sql).trim().replace(/;\s*$/, "")}\n)`;

// One page: `sorting` is TanStack's [{id, desc}]; a snapshot `source:` table breaks ties by its hidden "__row".
// `params` are the base statement's bound values; LIMIT and OFFSET bind after them.
export function buildTableQuery({ sql, params = [], sorting = [], snapshot = false, limit, offset }) {
  const order = sorting.map(({ id, desc }) => `${tableIdent(id)} ${desc ? "DESC" : "ASC"} NULLS LAST`);
  if (snapshot) order.push(`${tableIdent("__row")} ASC`);
  const all = [...params, limit, offset];
  return {
    sql: `${tableBase(sql)} SELECT * FROM __fb_base${order.length ? ` ORDER BY ${order.join(", ")}` : ""} LIMIT $${all.length - 1} OFFSET $${all.length}`,
    params: all,
  };
}

// The row count of the same base statement.
export const buildCountQuery = ({ sql, params = [] }) => ({ sql: `${tableBase(sql)} SELECT COUNT(*) AS n FROM __fb_base`, params });
