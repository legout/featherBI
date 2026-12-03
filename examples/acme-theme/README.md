# Acme theme

A theme file for a fictitious brand, over the hand fixture's data. How its colours were taken from a brand guide:
`skill/featherbi/references/themes.md`, "Worked example: Acme".

    uv run --locked --project ../.. featherbi build dashboard.yaml --offline

| File | Origin and licence |
|---|---|
| `logo.svg` | Drawn for this example; MIT like the repository. |
| `Inter-Regular.woff2` | Inter Regular (weight 400), Latin subset, unmodified from the npm package `@fontsource/inter` 5.2.8 (`files/inter-latin-400-normal.woff2`, SHA-256 `8909904ab6c872eb994093482a88a28eca2cd95912d7b6fecd72103b0dc07edc`). Copyright 2016 The Inter Project Authors (https://github.com/rsms/inter). SIL Open Font License 1.1: `Inter-LICENSE.txt`. |

## Acme Orange

A `palette` entry is a chart mark on a tile, so it needs a contrast of 3:1 on `base-100` in each scheme the page uses; below that the build warns and goes on. The guide's orange, `#ff7a00`, is 2.61:1 on white and drew

    featherbi: warning: theme ./theme.yaml: palette[1] (#ff7a00) on base-100 (light) has a contrast of 2.61:1, below 3:1

so the theme uses a darker orange, `#e05c00`: 3.68:1 on white and 5.01:1 on the dark `base-100` (`#111418`). The example builds without a warning.
