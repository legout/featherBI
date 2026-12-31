# Support tickets

800 tickets over 30 days: `tickets.parquet` (`ticket_id`, `opened`, `channel`, `priority`, `status`,
`first_response_min`, `csat`, `category`, `summary`, `assignee`, `sla_target_min`, `sla_breached`). Playbook: `skill/featherbi/references/domains/support-tickets.md`.

    duckdb < make.sql
    uv run --locked --project ../.. featherbi build dashboard.yaml

Row `i` (0 … 799): `opened = 2025-03-01 + (i mod 30)` days; `channel` by i mod 3 (Email, Chat, Phone);
`priority` by i mod 4 (Low, Medium, High, Urgent); `status = Open` when i mod 10 = 0, else Resolved;
`first_response_min = 10 + 5 · (i mod 8)` (10 … 45); `csat = 1 + i mod 5`; `category` by i mod 6 (Billing, Login,
Shipping, Bug, Account, Other) with one invented `summary` sentence each; `assignee = Agent 01 … Agent 07` by
i mod 7; `sla_target_min` by priority (Low 60, Medium 45, High 30, Urgent 30); `sla_breached` when the first
response is later than the target. The targets are illustrative, not a real service-level agreement.

## Figures (worked on paper from the rule, not read from a query)

| Tile | Shown | Derivation |
|---|---|---|
| Tickets | `800` | rows 0 … 799 |
| Open tickets | `80` | i mod 10 = 0 |
| Average first response min | `27.5` | mean of 10, 15, … 45 |
| Average CSAT | `3` | mean of 1 … 5 |

## Coverage variant: `dashboard-explorer.yaml`

`design: explorer` with `theme: high-contrast`: the ticket table is the main surface and the Query pane is open beside it on a desktop window. Two KPIs, a priority bar and a channel donut (the same charts as above) follow.

    uv run --locked --project ../.. featherbi build dashboard-explorer.yaml

- Tickets: `800` (as above)
- Open tickets: `80` (as above)

## Gallery explorer: `dashboard-explorer-gallery.yaml`

    uv run --locked --project ../.. featherbi build dashboard-explorer-gallery.yaml

Queue, Workload, Service quality and About the data tabs around the ticket
table, with Query open beside it on a desktop window. It remains deliberately
synthetic and contains no copied customer text or identity: ticket summaries
are six invented sentences and assignees are numbered labels.

The table tools in the journey below (search, filter pills, column summaries,
the footer, the row viewer, **Apply to dashboard**) and the Schema list in
Query are on `main` and not in a release yet. The published 0.10.1 package
builds this config and shows the KPIs, the charts, a sortable table and Query,
but not those tools; build from a checkout as above to follow the journey.

### A journey: open tickets that missed their response target

A response target is missed exactly when i mod 8 is 6 (High, 40 min against 30)
or 7 (Urgent, 45 min against 30): 200 tickets. A ticket is open when
i mod 10 = 0. Both hold when i mod 40 = 30: tickets 31, 71, …, 791, twenty in
all, every one High priority with a first response of 40 minutes.

1. Queue shows Tickets 800, Open tickets 80 and Response target missed 200.
   The table footer counts 800 rows with an average first response of 27.5.
2. Under the **status** header, click the bar *Open: 80 rows*. A pill
   *status equals Open* appears and the table reads *80 of 800 rows
   (filtered)*; the footer average is 25 (open tickets have i mod 8 in
   0, 2, 4, 6, so 10, 20, 30 and 40 minutes). The KPIs still read 800: a
   table filter narrows only its table.
3. **+ Filter**, Column *Target missed*, Operator *is true*, **Add**. The
   table has 20 rows, tickets 31 to 791, and the footer average is 40.
4. **Inspect row** on the first row (Enter on the focused button) opens the
   row viewer: Ticket 31, opened 2025-03-01, Open, High, Email, Billing,
   first response 40 against a target of 30, Agent 03, CSAT 1. Escape closes
   it and returns the focus.
5. **Apply to dashboard** on the status pill turns it into the page filter
   `status: Open`: Tickets 80, Open tickets 80, Response target missed 20.
   On Workload, *Tickets by priority* shows High 40 and Low 40 (i mod 20 is
   10 or 0).
6. In Query, run

       SELECT channel, COUNT(*) AS open_missed FROM tickets
       WHERE sla_breached AND {{filters:tickets}}
       GROUP BY channel ORDER BY channel

   with Ctrl+Enter. The panel says it runs with the page's filters and
   returns Chat 7, Email 7, Phone 6 (i = 30 + 40k for k = 0 … 19, and
   i mod 3 = k mod 3).

Every step has a keyboard path: the summary bars, the filter form, the row
buttons and the pill buttons are reached with Tab and work with Enter.
