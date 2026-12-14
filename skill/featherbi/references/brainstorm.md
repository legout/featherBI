# Brainstorming mode

Read this when the user gives data but not what to show, or asks for ideas. Skip the mode when the request is specific ("revenue by month as a bar chart"): build directly, no interview.

## Flow

1. **Profile** every source (`featherbi profile ...`). The output has per-column `nulls`, `distinct`, `min`/`max`, `top` and `step`; `sampled: true` means the profile used a sample (`count` stays exact).
2. **Recognise the domain.** Read `references/domains.md`, compare its detection signals with column names, types, value patterns and grain, then read only the matching playbook. State the guess and its evidence in one or two lines. Unclear or mixed: say so and ask. No match: continue without a playbook.
3. **Interview**, one round, see below.
4. **Propose** three ideas, see below. Stop and wait for the pick; never build before the user picks or edits an idea.
5. **Build** the picked idea following the normal workflow in `SKILL.md`, and report as usual.

## Question rules

- At most 5 questions in one round, chosen from the playbook's interview questions and adapted to the data: audience, the decision the dashboard supports, time grain, breakdowns, what counts as good or bad (targets, limits).
- **Design** is one of those questions, asked in the same round. Default `classic-bi`; name the dashboard designs, one plain line each:
  - `classic-bi`: header, section rail on the left, tiles in the middle, filters in a right panel;
  - `market-desk`: warm market page, filters on the left, one dominant chart, compact ranked tables;
  - `timetable-board`: top bar, section rail, strong numeric rows, a large main chart;
  - `visible-grid`: visible grid, filters in a column, large KPI cells.
  Offer `report` too, and recommend it, when the request is a report, a Bericht, a weekly or monthly summary or a narrative: one reading column of text and figures in config order, filters in one line, prints cleanly. Write its text tiles as prose and order the tiles as the story runs.
  Offer `explorer`, and recommend it, when the user wants to look things up, browse or search rows, find records or audit: put the table to search first among the non-KPI tiles of each section; the Query pane opens beside it.
  Set the answer as `design:` in the config. For a specific request, ask only if the presentation would materially change the result; otherwise use the default.
- **Query placement** (`dock` recommended, `tab`, off) is one of the five, in the same round, unless the user already chose it; never a second round. A specific request skips this mode but not that question: `SKILL.md` step 3.
- Give a sensible default for every question, so "go with the defaults" is a valid answer.
- Never ask what the profile already answers.
- Use the host's structured question tool when there is one, otherwise plain text.

## Proposal format

Exactly 3 ideas. Each has:

- a title and its audience;
- 4–8 tiles; each tile names the question it answers, its tile type or preset (`references/presets.md`) and the columns it uses;
- a list of assumptions (a unit, a limit, a currency, a time zone).

Rules for the tiles:

- A KPI measured over time gets `spark`.
- A KPI gets `compare` when the data holds a target or a prior period of the same length.
- Each idea names its lead tile and keeps its KPI tiles to the figures the decision needs: at most four unless the user asks for more.
- Pick each chart with the use-when, avoid-when and fallback rules in `references/presets.md` ("Choosing a preset").

Every column named must exist in the profile. Anything not in the data is an assumption, marked as one.

## Tile size

Use `size` to express priority, not equal sizes: the tile that answers the main question is `large` or `wide`, supporting tiles `medium`, minor facts `small` (KPIs default to `small`). Say in each idea which tile is the lead. `size` keeps meaning priority: closing a lone last row is the shell's job (spec 0011 §2), not a reason to set `wide`.

## Never invent data

Do not invent columns, values, targets, limits or figures. A figure is a SQL aggregate over the snapshot. If the data lacks something an idea needs, say so, mark it an assumption or drop the tile.
