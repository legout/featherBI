# Worst-case fixture

The worked values below are the oracle for `tests/long-values.spec.mjs`; they are specified here independently of the renderer. Run `duckdb < make.sql` in this directory to regenerate `worst.parquet`.

## Filter values

The `audience` dimension has exactly five values. The test link repeats `audience=<encoded value>` for each one, so all five chips are active on the first paint.

- `Benachrichtigungseinstellungen`
- `王秀英`
- `نور الهدى`
- `🦊 Fox`
- `J`

## Hand-worked values

| KPI | SQL value | en-US | de-DE |
|---|---:|---|---|
| Large integer | 1234567890123 | `1,234,567,890,123` | `1.234.567.890.123` |
| Negative currency | -1234.5 | `-$1,234.50` | `-1.234,50\u00a0$` |
| Empty KPI | no row | `–` | `–` |

The currency uses USD and its default two fraction digits. The German currency expectation follows the browser's `Intl.NumberFormat("de-DE", {style: "currency", currency: "USD"})`; `\u00a0` denotes the required no-break space before `$`.

The one-row table's `unbreakable` cell is `0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef`: four copies of the 16-character `0123456789abcdef`, hence exactly 64 characters with no break opportunity. The whole string must be readable either in the cell or in its tooltip when the grid truncates it.
