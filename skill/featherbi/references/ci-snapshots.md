# Protected snapshot builds in GitHub Actions and GitLab CI

A scheduled CI job can build a dashboard from private cloud storage. Every row the config reads is embedded in the HTML or shipped beside it (`--split`), so **whoever can read the artifact or the site can read all embedded rows**, not just the ones the tiles show. Treat the built page as the dataset.

**Status: unqualified until verified.** The recipes below are synthetic. The YAML parses, and the extracted build, catalog and check steps were run locally in a disposable `HOME` against a synthetic fixture (a local parquet file, synthetic AWS-shaped marker variables, the pinned builder commit from a local git checkout): the markers are not in the HTML, the build log or `BUILD_INFO`, and a planted marker makes the check fail. No GitHub or GitLab run, no cloud account, no bucket call and no provider action or CLI was exercised. Provider behavior (token lifetime, artifact access flags, Pages access control) is taken from the vendors' documentation; check each before relying on it. These pages do not deploy; hosting is yours to protect.

## Rules

1. **Trusted code only.** Run on a protected branch or a schedule, never on pull requests from forks or on unreviewed branches: dashboard SQL, custom tiles and the CI file all run with the identity. Protect the branch and require review for `dashboard.yaml`, the workflow and `connections.yaml` generation.
2. **No secret in the config or the files.** `dashboard.yaml` carries only `connections: [names]`. The catalog written in CI carries provider and variable *names* (`provider: env`, `access_key: LAKE_ID`), never values. Prefer federation (OIDC; short-lived token) over stored keys; the GitHub recipe uses it. The GitLab recipe uses protected, masked variables available only to the protected branch (an OIDC exchange with your provider is not shown, so not verified).
3. **Read-only grant in the storage.** The CI identity needs a storage-side read-only role on just the prefixes the dashboard reads. A scope picks a secret; it authorizes nothing.
4. **Restrict the artifact and the site** to the people who may see *all* embedded rows. Short retention. No public Pages, no public release asset.
5. **Do not print.** Never `set -x`, `env`, `cat` the catalog or token file, or add `--debug` flags. Masking is a safety net, not a control. Check the output (below).
6. **No browser auth.** The page holds no credentials and signs nobody in. Access control is in front of it (the CI platform or your host); `live` sources and `--remote` receive no connection (see *Private connections*).

## Refresh and stale builds

A snapshot is as old as its last successful build. Schedule a build at the freshness you promise, plus a manual trigger. When a build fails, the previous artifact stays, so a failing refresh looks like an old page. On GitHub it stays until `retention-days` ends. On GitLab, the artifacts of the latest successful job are kept even after `expire_in` while the project setting *Keep artifacts from most recent successful jobs* is on (the default); turn it off if a dead pipeline must leave nothing, and check your instance. Therefore:

- set the artifact retention to a few refresh periods (on GitLab also the setting above), so a long-dead pipeline leaves nothing rather than old data;
- the header line `Data as of <last date>` comes from the data, so it shows staleness at a glance; keep `source_label` for the source name, not the date;
- the recipes put a `BUILD_INFO` file (commit and UTC time) in the artifact beside the page; make the job fail (and notify) on any build or check failure;
- a build that quietly returns zero or few rows is not an error; add a `count` tile or compare a count from `featherbi profile` with the figure you expect, and fail the job on a mismatch.

## Check the output

Run after the build, before the upload. Names of buckets or accounts are not secrets; credential values are. CI holds them only as masked variables, so the check looks for their **exact values** in the output. It is one stdlib Python script that you check in as `ci/check_snapshot_secrets.py`; both recipes call it. It reads `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` and the optional `AWS_SESSION_TOKEN` from the environment, so no value appears in a process argument or in the log, and it prints only variable names. It fails closed: a missing or too short (under 8 characters) key or secret, a missing or unreadable path, or no files to scan is an error.

```python
import os, sys

REQUIRED = ("AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY")
OPTIONAL = ("AWS_SESSION_TOKEN",)

def fail(msg):
    sys.exit("check_snapshot_secrets: " + msg)

def files_under(path):
    if os.path.isfile(path):
        return [path]
    if not os.path.isdir(path):
        fail("missing output " + path)
    found = []
    def raise_error(e):
        raise e
    for root, _, names in os.walk(path, onerror=raise_error):
        found += [os.path.join(root, n) for n in names]
    return found

def main(paths):
    if not paths:
        fail("usage: check_snapshot_secrets.py PATH...")
    secrets = {}
    for name in REQUIRED + OPTIONAL:
        value = os.environ.get(name, "")
        if not value and name in OPTIONAL:
            continue
        if len(value) < 8:
            fail(name + " is unset or too short to check; refusing to continue")
        secrets[name] = value.encode()
    try:
        files = [f for p in paths for f in files_under(p)]
        if not files:
            fail("no files to check")
        leaked = set()
        for f in files:
            with open(f, "rb") as fh:
                data = fh.read()
            leaked |= {n for n, v in secrets.items() if v in data}
    except OSError as e:
        fail("unreadable output: " + e.__class__.__name__)
    if leaked:
        fail("value of " + ", ".join(sorted(leaked)) + " is in the output")

main(sys.argv[1:])
```

The check is exact-match only: it covers the three variables above, not a secret you did not name or an encoded form of one. It has no generic token patterns, because shapes such as `eyJ…` or `Bearer ` also occur in normal HTML, embedded scripts and base64 data. Do not mistake a pass for proof that a build is clean.

## Catalog from the CI environment

The runner has no `~/.config/featherbi/connections.yaml`; write one at run time, with names only. S3 with an OIDC role (credentials from the environment, short-lived):

```yaml
connections:
  reports:
    type: s3
    scope: s3://example-reports/internal/
    region: eu-central-1
    credentials: {provider: env}   # AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY, AWS_SESSION_TOKEN
```

For Azure use `type: azure` with `provider: azure_cli` (the job signed in by federation) or `access_token` with a token file outside the checkout; for Google Cloud `provider: gcloud_cli` or an HMAC key through `env`. The fields are in `sources.md`. The dashboard names the connection:

```yaml
title: Protected sales
name: protected-sales
connections: [reports]
sources:
  sales:
    read: "read_parquet('s3://example-reports/internal/sales.parquet')"
tiles:
  - {type: kpi, title: Rows, sql: "SELECT COUNT(*) AS value FROM sales WHERE {{filters:sales}}"}
```

Select the connections you need with `connections:`; `featherbi connections scopes` shows the prefixes without a network call.

## GitHub Actions

```yaml
name: protected-snapshot
on:
  schedule: [{cron: "17 5 * * 1-5"}]   # UTC; set to the freshness you promise
  workflow_dispatch: {}
  # no pull_request or pull_request_target: forks and unreviewed code must not get the identity
permissions:
  contents: read
  id-token: write                      # OIDC federation; remove if you use a protected secret
concurrency: {group: protected-snapshot, cancel-in-progress: false}
jobs:
  build:
    if: github.ref == 'refs/heads/main'   # schedules run on the default branch; manual runs elsewhere do not get the identity
    runs-on: ubuntu-latest
    environment: dashboard-readers          # required reviewers and branch limits live here
    timeout-minutes: 20
    defaults: {run: {shell: bash}}
    steps:
      - uses: actions/checkout@v4           # pin to a commit SHA in real use
        with: {persist-credentials: false}
      - uses: astral-sh/setup-uv@v5         # pin to a commit SHA in real use
      - uses: aws-actions/configure-aws-credentials@v4   # pin; exports short-lived AWS_* variables
        with:
          role-to-assume: arn:aws:iam::111122223333:role/featherbi-reports-readonly
          aws-region: eu-central-1
      - name: Write the connection catalog (names only)
        run: |
          mkdir -p ~/.config/featherbi
          printf '%s\n' 'connections:' '  reports:' '    type: s3' '    scope: s3://example-reports/internal/' \
            '    region: eu-central-1' '    credentials: {provider: env}' > ~/.config/featherbi/connections.yaml
      - name: Build
        run: |
          # needs git and Python >= 3.13 (uv fetches the interpreter); pinned to a verified main commit, newer than v0.9.0 (connections are not in it)
          uvx --python 3.13 --from git+https://github.com/legout/featherBI@01a40c3476354b5835b740611a9dde051847ad8c featherbi build dashboard.yaml --out dist/index.html > build.log 2>&1 \
            || { echo "build failed (output withheld)"; exit 1; }
          printf 'commit=%s\nbuilt=%s\n' "$GITHUB_SHA" "$(date -u +%FT%TZ)" > dist/BUILD_INFO
      - name: Check output for secrets
        run: python3 -I ci/check_snapshot_secrets.py dist build.log
      - uses: actions/upload-artifact@v4    # artifacts are readable by anyone who can read the repository
        with:
          name: dashboard
          path: |
            dist/index.html
            dist/BUILD_INFO
          retention-days: 3
          if-no-files-found: error
```

Keep the repository private and limit who can read it; every reader of the repository's Actions can download the artifact. Environment protection rules (required reviewers, deployment branches) gate the identity. Do not upload `build.log` (it may contain paths and error text). Publish nowhere by default: GitHub Pages sites are public unless your plan offers private access control (not verified here), so do not publish a protected snapshot to Pages without it. Do not change repository permissions or workflow permissions from the workflow.

## GitLab CI

```yaml
workflow:
  rules:
    - if: '$CI_PIPELINE_SOURCE == "schedule" && $CI_COMMIT_BRANCH == $CI_DEFAULT_BRANCH'
    - if: '$CI_PIPELINE_SOURCE == "web" && $CI_COMMIT_BRANCH == $CI_DEFAULT_BRANCH'
    # no merge_request_event: merge request pipelines must not get the identity
build-snapshot:
  image: ghcr.io/astral-sh/uv:python3.13-bookworm    # pin by digest in real use
  resource_group: protected-snapshot
  timeout: 20m
  # AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY and (if your keys are temporary) AWS_SESSION_TOKEN are defined under
  # Settings > CI/CD > Variables as protected and masked, with the read-only role's keys; no value is in this file
  variables: {GIT_STRATEGY: fetch}
  script:
    - mkdir -p ~/.config/featherbi dist
    - |
      printf '%s\n' 'connections:' '  reports:' '    type: s3' '    scope: s3://example-reports/internal/' \
        '    region: eu-central-1' '    credentials: {provider: env}' > ~/.config/featherbi/connections.yaml
    # needs git and Python >= 3.13; pinned to a verified main commit, newer than v0.9.0 (connections are not in it)
    - uvx --python 3.13 --from git+https://github.com/legout/featherBI@01a40c3476354b5835b740611a9dde051847ad8c featherbi build dashboard.yaml --out dist/index.html > build.log 2>&1 || { echo "build failed (output withheld)"; exit 1; }
    - printf 'commit=%s\nbuilt=%s\n' "$CI_COMMIT_SHA" "$(date -u +%FT%TZ)" > dist/BUILD_INFO
    - python3 -I ci/check_snapshot_secrets.py dist build.log
  artifacts:
    paths: [dist/index.html, dist/BUILD_INFO]
    expire_in: 3 days
    access: developer                                # who may download; check your GitLab version supports it
```

Schedule it under *Build → Pipeline schedules*, owned by a maintainer, on the default branch only. Define the three AWS variables as **protected** and **masked**, available to protected branches only (a value that cannot be masked, for example one with a character GitLab refuses, cannot be used here); protect the default branch and require approvals for changes to `.gitlab-ci.yml` and `dashboard.yaml`. In a public or internal project, artifacts and Pages are visible to more people than you intend: use a private project, `artifacts:access` and, if you host the page, the Pages access control for project members. None of this was run on GitLab.

## Verification evidence

Local only (no CI run, no bucket call): the YAML blocks were parsed, and the build, catalog and check steps of both recipes were extracted and run with bash in a disposable `HOME`, against a local parquet fixture and synthetic marker values for the three AWS variables. The pinned commit came from a local `git` checkout of the repository, standing in for the GitHub URL. Planting a marker in the output made the check fail; a missing build log or a missing key did too. The cloud and CI behavior above is documentation, not test evidence.
