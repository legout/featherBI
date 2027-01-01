# SaaS subscriptions

300 synthetic subscriptions: `subscriptions.parquet` (`customer`, `plan`, `mrr`, `started`, `status`). No real customer or price.
Playbook: `skill/featherbi/references/domains/saas-subscriptions.md`.

    duckdb < make.sql
    uv run --locked --project ../.. featherbi build dashboard.yaml

Row `i` (0 … 299): `plan` by i mod 3 (Basic 10, Pro 30, Team 100 per month); `started = 2025-01-01 + (i mod 6)` months;
`status = churned` when i mod 5 = 0, else `active`. Plan and status repeat every 15 rows, and each of the
3 × 5 combinations occurs once per cycle (3 and 5 are coprime).

## Figures (worked on paper from the rule, not read from a query)

| Tile | Shown | Derivation |
|---|---|---|
| Subscriptions | `300` | rows 0 … 299 |
| Active subscriptions | `240` | 4 of every 5 rows (i mod 5 ≠ 0) |
| MRR | `11,200` | per 15-row cycle 4 active per plan: 4 · (10 + 30 + 100) = 560; 20 cycles |
| Churned share of all % | `20` | i mod 5 = 0 gives 60 churned of 300 ever started (a snapshot share, not a rate over time) |

| Modeled MRR (hypothetical) | `11,200` | at the defaults (0 % and 0 %) the model changes nothing, so it equals MRR |

Bar check: active MRR by plan is Basic 800, Pro 2 400, Team 8 000 (80 active per plan). The table *Active MRR by
plan* adds the share of active MRR: Team 71.43 % (8 000 / 11 200), Pro 21.43 %, Basic 7.14 %.

## Two sections: what is, and a what-if

**Actual snapshot** reads the data: subscriptions, active subscriptions, active MRR in total and by plan, starts by
month and the status split. *Churned share of all %* is a stock: 60 of the 300 subscriptions ever started are
churned today. The data has no cancellation dates, so it is **not** a churn rate per month or year, and the page
does not show one.

**Hypothetical what-if** is arithmetic on the active MRR, driven by three `params` in a `control` tile
(*Assumptions (hypothetical)*; the same inputs are under **Parameters** in the filter panel):

| Parameter | Control | Range | Default |
|---|---|---|---|
| `whatif_plan`, Plan to reprice | choice | Basic, Pro, Team | Team |
| `price_change`, Price change [%] | slider and number | −50 … 50, step 5 | 0 |
| `cancel_share`, Assumed cancellations in that plan [%] | slider and number | 0 … 50, step 5 | 0 |

    Modeled MRR = active MRR of the other plans
                + active MRR of the chosen plan × (1 + price change) × (1 − assumed cancellations)

Both percentages are the viewer's assumptions. Nothing is estimated from the data: there is no price history and
no cancellation history in it, so the model says nothing about how customers would react. It is not a forecast.
The text tile in that section says the same on the page. Parameters are not filters: the tiles of *Actual
snapshot* do not read them and never change with them.

## A journey: reprice Team

Worked on paper from the rule (80 active per plan: Basic 800, Pro 2 400, Team 8 000).

| Step | MRR (actual) | Modeled MRR | Modeled minus actual |
|---|---:|---:|---:|
| 1. Page as built | 11,200 | 11,200 | 0 |
| 2. Team, price +10 %, cancellations 5 % | 11,200 | 11,560 = 3 200 + 8 000 · 1.10 · 0.95 | 360 |
| 3. Pro, price −20 %, cancellations 0 % | 11,200 | 10,720 = 8 800 + 2 400 · 0.80 | −480 |
| 4. Step 2 again, then From 2025-04-01 | 5,600 | 5,780 = 1 600 + 4 000 · 1.10 · 0.95 | 180 |

- Step 2 by keyboard: focus the *Price change* slider and press → twice (5 per step), then type 5 into the
  number field of *Assumed cancellations* and leave it. The slider and the number field are one value. MRR by plan
  and the table stay Basic 800, Pro 2 400, Team 8 000; only *Actual and modeled MRR by plan* shows a second Team
  bar of 8 360.
- Step 4 is a filter, so it changes both sections. Starts from April are rows with i mod 6 ∈ {3, 4, 5}: 150
  subscriptions. In every 30 rows, 3 of those 15 are churned (i = 5, 10, 15, one per plan), so 120 are active,
  40 per plan: MRR 40 · (10 + 30 + 100) = 5 600, of which Team 4 000. Churned share stays 20 (30 of 150).
- The values are kept in the page address (`#p.price_change=10&p.cancel_share=5`), so a link reopens the same
  assumptions. **Reset** returns filters and parameters to their defaults.

This config builds with the published 0.10.1 package, and every step above works there. The table's search, filter
pills and row viewer are on `main` and not in a release yet.
