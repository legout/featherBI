# ADR 0008: MVP scope and threat model

Status: **accepted**, revision 2 (owner, 2026-12-22: align MVP review and fix-round rules with the current guardrails without weakening project safety). Revision 1 was accepted by the owner on 2026-12-04: "eine voll funktionsfähige Version mit möglichst allen Features, die aber noch kleinere Fehler, Unsicherheiten oder Sicherheitslücken enthalten darf", with the instruction to proceed with the simplification proposed in the session. Where this ADR and an earlier spec, ADR or plan disagree, this ADR wins until that document is revised.

## Context

Custom tiles (#190, #191) took about a dozen review rounds each. The last rounds on #191 dealt only with a contributor who swaps directories while the author's build runs. The tests grew to about twice the size of the product code and the required CI run reached its 30-minute limit. None of that made the dashboard more useful.

## Decision

1. **The MVP comes first.** Prioritize the first usable path for the approved operating model. Every planned feature meets its approved criteria. Small bugs, rough edges and known gaps may be accepted when fixing them is costly and the application does not gain from it, provided no approved guarantee, written safety requirement or mandatory gate is waived.
2. **Threat model: one trusted author.** The author builds their own project on their own machine. The config, the custom tile code and every file in the project folder are trusted. featherBI does not defend against a second party who changes the project while a build runs, nor against a hostile config.
3. **What stays.** A custom tile file must resolve inside the config folder (one path check after symlink resolution), so a typo or a stray link does not pull an outside file into a page. A failed build writes nothing. Remote JS and CSS are not fetched at build time.
4. **What goes.** File-handle-anchored reads, replacement detection and any other protection against concurrent changes. A path with a symlink and `..` is resolved the way the operating system resolves it.
5. **Known gaps are a list, not code.** A gap that is accepted for the MVP gets one line under "Known gaps" below.
6. **Tests prove observable behavior and supported guarantees.** Use the smallest set that covers named, reachable risks with independent expectations; extend an existing test where practical. A matrix (engine × browser × mode × time zone) needs a reason that names the cell that could differ. Firefox covers browser-specific risks, not every case. Explicit project, plan, issue and CI checks remain binding.
7. **Review.** A blocking change finding names an approved criterion or written rule, is caused or worsened by the change, is reachable in real use, has material impact and a proportionate response. Rarity alone does not excuse a defect in supported use or a written requirement. Unsupported or out-of-scope cases are not blocking findings unless they break a supported guarantee; raise a proven out-of-scope risk to the owner rather than repairing it automatically. Record accepted non-blocking gaps under "Known gaps" or drop extra ideas. Conduct one review and at most one fix pass followed by one delta recheck; further fix rounds require explicit owner authorization, one round by default. A required recheck alone does not authorize another fix pass.

## Known gaps

- A project folder or one of its parents that is replaced during a build can make the page contain files from the replacement folder.
- A custom tile module that parses cleanly but is not valid browser JavaScript fails in the page, not in the build.
- The import parser pair was run on Linux ARM64 and x86_64 only.
- Result and asset sizes have no limit; a very large tile makes a large page.
- A custom tile stylesheet is read for `url(...)` and `@import` only: a name written with CSS escapes and an `image-set()` candidate given as a plain string are not embedded or rejected.
- The preview (`featherbi serve`) reloads after a failed build without marking the page as stale, and an open date endpoint is not kept across a reload.
- The preview rebuilds completely on every change; the data snapshot is not reused.
- A module that starts with a hashbang line ended by a lone CR, U+2028 or U+2029 is not read correctly.
- `AWS_ENDPOINT_URL` is checked only for http(s) and a host: a user name and password in it are dropped silently, and an endpoint with a stray space or a bad port fails at the first request with a less clear message.
- A file in a `--split` folder that was edited by hand is overwritten by the next build into that folder, as long as `index.html` lists its name.
- A theme's font and logo are checked by file extension only: a `.png` or `.woff2` that holds something else is embedded and simply does not show in the page.

## Consequences

- Spec 0009's wording on containment and on evidence gates is read with this ADR; the spec is shortened when the documents are consolidated.
- #191 keeps the import graph, CSS images, declared assets and the simple containment check, and drops the handle-based path code.
- The remaining issues (#192, #193, #194, #212) are re-cut to the smallest version that works.
