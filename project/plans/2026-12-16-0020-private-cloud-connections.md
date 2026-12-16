# Plan 0020: Private cloud connections

Status: **revision 1, approved for native implementation** (owner, 2026-12-16: “ja” to N0–N5 including focused PRs, CI and squash merges). Source: [Spec 0020 revision 1](../specs/2026-12-16-0020-private-cloud-connections.md). N0–N5 only. B0–B2 remain proposals. No new tenant access, deployment or release authorized.

## Native sequence

[N0 evidence and limits](../research/2026-12-16-onelake-native.md).

One focused issue and PR per implementation step after approval. Use synthetic fixtures in public evidence. Keep private tenant details out of GitHub. Start with a failing focused check for each new behavior. Require green detect/test before squash merge.

GitHub issues own the task details. Execution requires an accepted source baseline and explicit owner approval.

| Step | Issue | Depends on | Spec |
| --- | --- | --- | --- |
| N0 | [#376 Record OneLake feasibility evidence](https://github.com/legout/featherBI/issues/376) | #375 | A2 |
| N1 | [#377 Reuse named credentials in the local catalog](https://github.com/legout/featherBI/issues/377) | N0 | A1 |
| N2 | [#378 Read OneLake Files and Delta Tables](https://github.com/legout/featherBI/issues/378) | N1 | A2, A4 |
| N3 | [#379 Read Azure Blob and ADLS Gen2](https://github.com/legout/featherBI/issues/379) | N2 | A3, A4 |
| N4 | [#380 Read Google Cloud Storage alongside other lakes](https://github.com/legout/featherBI/issues/380) | N1 | A3, A4 |
| N5 | [#381 Document protected snapshot builds for GitHub Actions and GitLab CI](https://github.com/legout/featherBI/issues/381) | N2 | A4 |

Use focused CLI and browser checks plus existing S3, snapshot and live controls. Where real provider access is unavailable, state what remains unverified; do not infer cloud compatibility from mocks.

## Browser decision gate

- B0 (after N2, separate authorization): probe OneLake first, then S3 and GCS. Use a disposable restricted identity, approved origin and non-sensitive fixtures. Record a per-format pass/block matrix against B5. No credentials in public test pages. If blocked, retain protected snapshots and evaluate a broker separately.
- B1 (only after B0 and approved ADR): define the public runtime contract and implement the first proven provider together with mandatory help. Verify B6–7 with default instructions, custom contact only, renewal, keyboard, touch, focus, cancellation and hostile text. Check the 320 px layout, doubled text and both languages. Require fresh UI review per ADR 0007.
- B2: add only proven providers individually, repeating the B5–7 checks. Evaluate signed URLs, SSO and token exchange separately; no permanent credential embedding.

No changes to the existing browser trust boundary in N0–N5. Native work extends the existing authoring model; browser work needs a new decision because it introduces viewer secrets into dashboard execution.
