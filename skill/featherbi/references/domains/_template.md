# <Domain>

Playbook for brainstorming mode. Keep it short; every section is required.

## Detection signals

Column names, types, value patterns and grain that identify this domain.

## Interview questions

5–8 to choose from; the agent asks at most 5, each with a default.

## Figures

KPIs, each with a DuckDB SQL recipe over snapshot tables.

## Tile ideas

Preset or tile type, and the question each answers. For a trend, a `DATE` column can be `x` as it is (one point per day); use `strftime` for a coarser grain (`references/presets.md`, "Dates on a category axis").

## Traps

Units, time zones, downsampling under the 25 MB limit, double counting, survivorship.
