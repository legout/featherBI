# Protected snapshot builds in GitHub Actions and GitLab CI

A scheduled CI job can build a dashboard from private cloud storage. Every row the config reads is embedded in the HTML or shipped beside it (`--split`), so **whoever can read the artifact or the site can read all embedded rows**, not just the ones the tiles show. Treat the built page as the dataset.

**Status: unqualified until verified.** The recipes below are synthetic. The YAML parses, and the builder was run against a local synthetic fixture with a marker secret (checked: the marker is not in the HTML, the log or the output). No GitHub or GitLab run, no OIDC exchange, no cloud account and no provider action or CLI was exercised. Provider behavior (token lifetime, artifact access flags, Pages access control) is taken from the vendors' documentation; check each before relying on it. These pages do not deploy; hosting is yours to protect.

## Rules

1. **Trusted code only.** Run on a protected branch or a schedule, never on pull requests from forks or on unreviewed branches: dashboard SQL, custom tiles and the CI file all run with the identity. Protect the branch and require review for `dashboard.yaml`, the workflow and `connections.yaml` generation.
2. **No secret in the config or the files.** `dashboard.yaml` carries only `connections: [names]`. The catalog written in CI carries provider and variable *names* (`provider: env`, `access_key: LAKE_ID`), never values. Prefer federation (OIDC; short-lived token) over stored keys; otherwise use protected, masked variables available only to the protected branch or environment.
3. **Read-only grant in the storage.** The CI identity needs a storage-side read-only role on just the prefixes the dashboard reads. A scope picks a secret; it authorizes nothing.
4. **Restrict the artifact and the site** to the people who may see *all* embedded rows. Short retention. No public Pages, no public release asset.
5. **Do not print.** Never `set -x`, `env`, `cat` the catalog or token file, or add `--debug` flags. Masking is a safety net, not a control. Check the output (below).
6. **No browser auth.** The page holds no credentials and signs nobody in. Access control is in front of it (the CI platform or your host); `live` sources and `--remote` receive no connection (see *Private connections*).

## Refresh and stale builds

A snapshot is as old as its last successful build. Schedule a build at the freshness you promise, plus a manual trigger. When a build fails, the previous artifact stays until it expires, so a failing refresh looks like an old page. Therefore:

- set the artifact retention to a few refresh periods, so a long-dead pipeline leaves nothing rather than old data;
- the header line `Data as of <last date>` comes from the data, so it shows staleness at a glance; keep `source_label` for the source name, not the date;
- keep a `BUILD_INFO` file with the commit and UTC time beside the page, and make the job fail (and notify) on any build or check failure;
- a build that quietly returns zero or few rows is not an error; add a `count` tile or compare a count from `featherbi profile` with the figure you expect, and fail the job on a mismatch.

## Check the output

Run after the build, before the upload. Names of buckets or accounts are not secrets; token and key values are. CI holds them only as masked variables, so check for their exact values and for common token shapes without echoing either:

```sh
check_output() {   # usage: check_output VAR_NAME… ; scans dist/ and build.log
  if grep -rEq 'eyJ[A-Za-z0-9_-]{20,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,}|Bearer ' dist build.log; then
    echo "secret-like value in output"; return 1; fi
  for v in "$@"; do
    if [ -n "${!v:-}" ] && grep -rqF -- "${!v}" dist build.log; then echo "value of $v in output"; return 1; fi
  done
}
```

`${!v}` needs bash. Pattern checks catch only common shapes; the exact-value check covers the variables you name. Neither proves a build is clean for a secret you did not name.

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
          uvx --from git+https://github.com/legout/featherBI@v0.9.0 featherbi build dashboard.yaml --out dist/index.html > build.log 2>&1 \
            || { echo "build failed (output withheld)"; exit 1; }
          printf 'commit=%s\nbuilt=%s\n' "$GITHUB_SHA" "$(date -u +%FT%TZ)" > dist/BUILD_INFO
      - name: Check output for secrets      # paste check_output from "Check the output" above, then call it
        run: |
          if grep -rEq 'eyJ[A-Za-z0-9_-]{20,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,}|Bearer ' dist build.log; then exit 1; fi
          if [ -n "$AWS_SECRET_ACCESS_KEY" ] && grep -rqF -- "$AWS_SECRET_ACCESS_KEY" dist build.log; then exit 1; fi
      - uses: actions/upload-artifact@v4    # artifacts are readable by anyone who can read the repository
        with: {name: dashboard, path: dist/index.html, retention-days: 3, if-no-files-found: error}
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
  id_tokens:                                         # OIDC federation; or use protected, masked variables
    CLOUD_ID_TOKEN: {aud: https://cloud.example.invalid}
  variables: {GIT_STRATEGY: fetch}
  script:
    # exchange $CLOUD_ID_TOKEN for short-lived storage credentials with your provider's CLI (not shown;
    # unverified), exporting AWS_* (or a token file outside the project) without printing them
    - mkdir -p ~/.config/featherbi
    - |
      printf '%s\n' 'connections:' '  reports:' '    type: s3' '    scope: s3://example-reports/internal/' \
        '    region: eu-central-1' '    credentials: {provider: env}' > ~/.config/featherbi/connections.yaml
    - uvx --from git+https://github.com/legout/featherBI@v0.9.0 featherbi build dashboard.yaml --out dist/index.html > build.log 2>&1 || { echo "build failed (output withheld)"; exit 1; }
    - printf 'commit=%s\nbuilt=%s\n' "$CI_COMMIT_SHA" "$(date -u +%FT%TZ)" > dist/BUILD_INFO
    - if grep -rEq 'eyJ[A-Za-z0-9_-]{20,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,}|Bearer ' dist build.log; then exit 1; fi
  artifacts:
    paths: [dist/index.html]
    expire_in: 3 days
    access: developer                                # who may download; check your GitLab version supports it
```

Schedule it under *Build → Pipeline schedules*, owned by a maintainer, on the default branch only. Define any stored secret as a **protected** and **masked** variable, available to protected branches only; protect the default branch and require approvals for changes to `.gitlab-ci.yml` and `dashboard.yaml`. In a public or internal project, artifacts and Pages are visible to more people than you intend: use a private project, `artifacts:access` and, if you host the page, the Pages access control for project members. None of this was run here.

## Verification evidence

Local only (no CI run), with a disposable `HOME`, a synthetic marker secret in a token file, `fixtures/hand/sales.parquet` and the builder's own `build`. See the PR for commands. The cloud and CI behavior above is documentation, not test evidence.
