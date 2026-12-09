# Agent software factory

One **foreman** agent session runs this project. It triages GitHub issues, routes each one to a lane, starts **worker** agent sessions on its host (Herdr, Paseo, or BB), checks their results, and merges the work. The foreman follows the `foreman` skill. Workers follow the shared rules below and the section for their role.

## Project

- Repository: `legout/featherBI`. Default branch: `main`. Use Foreman v0.7.0 or later for new runs. Active briefs and approved lane gates keep their original scope.
- Setup: `npm ci` and `uv sync --locked` (dev only; tests need Node >= 22, uv and the DuckDB CLI >= 2.0 on PATH). The builder is the Python CLI `uv run --locked featherbi`; Node is for tests and asset tools only.
- Python candidate checks: `npm run test:python` (node:test against the Python CLI).
- Focused local checks: `node --test tests/<file>.test.mjs` or `npx playwright test tests/<file>.spec.mjs --project=chromium`. Use Firefox locally only when the change or a specific failure hypothesis needs it. Run the full suite on GitHub, not locally.
- Merge gate: required checks on the exact PR head per `.github/workflows/` (`detect` and `test`, including `npm test` and `npm run test:python`). Do not rerun the CI matrix locally.
- Sources of truth: `project`, `CONTEXT.md`. If they conflict with each other or with an issue, stop and ask the foreman.

## Authority (owner grant)

The foreman may do the following without asking:

- create, label, comment on, and close issues;
- create worktrees and branches, push `issue/*` branches, and open PRs;
- squash-merge a PR into `main` once its lane gate passes and CI is green;
- start, steer, and stop the worker sessions it started.

These always need the owner:

- a release, publish, deploy, or tag;
- a force-push to `main`, or any rewrite of its history;
- a change to repository settings, secrets, or CI permissions;
- a new runtime dependency;
- deleting data or unmerged work;
- anything that no spec or ADR covers.

## GitHub is the state

| Label | Meaning |
|---|---|
| `lane:quick` · `lane:standard` · `lane:deep` · `lane:spike` | Route. The owner or the foreman sets it. |
| `status:ready` · `status:active` · `status:review` | Dispatchable · owned by a worker · PR waiting on its gate |
| `needs:owner` | Waits on a human decision. The question is in the last comment. |
| `ui` · `docs` | Picks the visual builder or the docs builder. |

Each issue body holds these fields:

- **Goal**
- **Acceptance criteria** (checkable)
- **Touches** (expected files or modules)
- **Source** (approved owner request, spec, ADR, or parent issue)
- **Validation** (agreed check and expected result, or applicable existing evidence)
- **Depends on #n**

One implementation issue produces one branch (`issue/<n>-<slug>`) and one PR, whose body says `Closes #n`. Only the foreman changes labels, merges, and closes issues.

## Shared rules (every session)

- Load the `agent-guardrails` skill before you implement, test, review, or claim completion.
- Make the smallest change that meets the acceptance criteria. Put extra ideas in one line of your report, not in code.
- **Standard:** use the agreed evidence against an independent expectation. A real bug with a cheap, stable reproduction gets a failing regression test first; extend an existing test if possible. New behavior does not automatically require a new test.
- **Deep:** keep the independent tester's red → builder's green proof for behavior changes. Explicit project test and CI requirements apply in every lane.
- Run only the checks your brief assigns. Do not rerun a check that is already green unless something relevant changed.
- Run slow commands (full suites, builds, `gh run watch`) in the background where your host allows it, and never sleep-poll.
- **Talking to the foreman** happens on GitHub: post the comment your role asks for. If the brief assigns an attempt, include `Foreman-Attempt: <uuid>` and `Foreman-SHA: <full SHA>` on separate lines (the actual commit covered by the report; explain if a blocked preflight has none). Run the wake-up step if specified, then end your turn.
- Workers are child sessions. Do not run `memo` or write shared memory, wiki, or knowledge notes; global "parent session" rules do not apply to you.
- Workers never start other factory workers, merge, push to `main`, edit labels, or close issues.

## UI work (the built dashboard, the themes, the shell, the authoring playbook)

- Dashboards are **Operate** surfaces: earned familiarity, standard controls, and a visual world that lends only type, palette, density and one signature move; the design still owns its layout (ADR 0004). Work in impeccable's Operate mode when it is installed; `project/archive/research/2026-12-02-ui-design-skills-review.md` states the rules either way.
- Rules come in tiers (ADR 0007). **Floor**, never waived: WCAG 2.2 A and AA, including a single-pointer path for every drag; one self-contained file; no horizontal scroll at 320 px or at doubled text; visible focus; reduced motion; no state by colour alone; tile order as configured within each group and in full on narrow screens. **Reflex**, waivable in the PR with guard evidence and a reason: soft-shadow card walls, equal tile sizes, bare KPIs, entrance animation, decorative colour, nested cards. **Finish**, answered in the PR, never blocking. The same Reflex waiver on three merged PRs is a house style: raise `needs:owner` to record it in `DESIGN.md` or an ADR.
- A reviewer of a `ui` issue gets Appendix A of the review pasted into the brief, with the issue's criteria.
- No marketing-page skill (Hallmark, taste-skill) directs a dashboard. The header line, the KPI tile, the `pie`, `donut` and `gauge` presets and the `pareto` second axis are deliberate (ADR 0007).

## Writing workers (builder, tester, writer)

1. **Preflight before any write.** Check that your cwd, branch, and base match the brief. If anything differs, post `BLOCKED: <mismatch>` on the issue and end your turn.
2. Do your role's part:
   - `tester`: write tests only, and commit them red with a run that shows them failing for the right reason.
   - `builder`: implement the goal and show the agreed result. In the deep lane, the tester's tests are the oracle: never weaken them. If you think a test is wrong, post `BLOCKED: <why>` and end your turn.
3. Choose implementation details within the brief. If an unresolved choice changes scope, a promised interface, or acceptance, post `BLOCKED: <question>` on the issue and end your turn. Never guess an owner decision.
4. Commit in small steps with messages like `<type>: <what> (#<n>)`, then push the branch.
   - Builders and writers open the PR with `gh pr create --fill --body "Closes #<n>"`.
   - Testers push only.
5. Post a report as a PR comment, or as an issue comment if no PR exists. Include:
   - what you ran or observed, compared with what you expected (red/green when required);
   - each acceptance criterion marked ✅ with evidence, or ❌ with the reason;
   - any checks you skipped;
   - one line of extra ideas.
6. End your turn. A fresh worker handles any next pass.

## Read-only workers (reviewer, verifier)

- **Reviewer**: apply the dispatch contract pasted in your brief. Post one PR comment that ends with the verdict `pass` or `fix-first`. Then end your turn. Never edit files or start a recheck.
- **Verifier**: build the artifact and drive the issue's user journey through the real CLI or browser. Post what you observed against each acceptance criterion. Then end your turn. Report a failure; do not fix it.
