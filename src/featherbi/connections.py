"""Native authoring connections. Only names cross the dashboard configuration boundary."""

import configparser
import os
import re
import subprocess
from pathlib import Path

import duckdb
from ruamel.yaml import YAML
from ruamel.yaml.error import YAMLError

NAME = re.compile(r"[A-Za-z_][A-Za-z0-9_-]*")
GUID = re.compile(r"[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}")
OPTIONS = ("endpoint", "region", "url_style", "use_ssl")
KEYS = {"access_key": "AWS_ACCESS_KEY_ID", "secret_key": "AWS_SECRET_ACCESS_KEY", "session_token": "AWS_SESSION_TOKEN"}
# One provider kind per connection type; referencing a credential of another kind is a provider mismatch.
PROVIDERS = {"aws_profile": ("s3",), "env": ("s3",), "dotenv": ("s3",), "azure_cli": ("onelake", "azure"), "access_token": ("onelake", "azure", "gcs"), "gcloud_cli": ("gcs",)}
PROVIDERS["env"] = PROVIDERS["dotenv"] = ("s3", "gcs")
KIND = {"s3": "S3", "onelake": "OneLake", "azure": "Azure", "gcs": "GCS"}
# Google Cloud Storage (spec 0020 A4): `gs://<bucket>/<prefix>/` and its alias `gcs://`, both answered by one secret.
GCS = re.compile(r"(gs|gcs)://([a-z0-9][a-z0-9._-]{1,221})/((?:[^?#\s\\/]+/)*)")
# Connections whose secrets come from DuckDB's azure extension: OneLake and Azure Blob and ADLS Gen2.
AZURE = ("onelake", "azure")
# Types whose source session must not see a longer-lived user secret of DuckDB's default secret directory.
PRIVATE = (*AZURE, "gcs")
# OneLake (spec 0020 A2): a Lakehouse item under a workspace and an item GUID. Files/ holds Parquet files, Tables/ Delta tables.
ONELAKE = "onelake.dfs.fabric.microsoft.com"
# Azure Blob and ADLS Gen2 (spec 0020 A3): a storage account and account-qualified prefixes ending in /, so a container does not cover
# one whose name starts the same: Blob `az://<account>.blob.core.windows.net/<container>/`, ADLS Gen2 `abfss://<container>@<account>.dfs.core.windows.net/`.
ACCOUNT = re.compile(r"[a-z0-9]{3,24}")
BLOB = re.compile(r"az://([a-z0-9]{3,24})\.blob\.core\.windows\.net/[a-z0-9-]+(?:/[^?#\s\\]+)*/")
ADLS = re.compile(r"abfss://[a-z0-9-]+@([a-z0-9]{3,24})\.dfs\.core\.windows\.net/(?:[^?#\s\\]+/)*")
SEGMENT = re.compile(r"[^/\\?#%\x00-\x1f\x7f-\x9f]+")
# What OneLake and Azure storage answer to an expired token, a failed sign-in or an identity without read access, as DuckDB reports it.
DENIED = re.compile(r"HTTP\s+(?:status\s+code\s+)?40[13]\b|Unauthorized|Forbidden|AuthenticationFailed|ExpiredToken|InvalidAuthenticationInfo|Authorization(?:PermissionMismatch|Failure)|Access denied|any credential in the chain|get-access-token|Failed to get token", re.IGNORECASE)


def check(credentials, where):
    """Validate one credentials mapping (inline or a named entry) and return its provider."""
    if not isinstance(credentials, dict) or not credentials:
        raise ValueError(f"{where}: credentials mapping required")
    provider = credentials.get("provider")
    if provider == "aws_profile":
        valid = isinstance(credentials.get("profile"), str) and credentials["profile"].strip() and not credentials.keys() - {"provider", "profile"}
    elif provider in ("env", "dotenv"):
        allowed = {"provider", *KEYS}
        if provider == "dotenv":
            allowed.add("file")
        valid = not credentials.keys() - allowed
        valid = valid and all(isinstance(credentials.get(k, v), str) and re.fullmatch(r"[A-Za-z_]\w*", credentials.get(k, v)) for k, v in KEYS.items())
        if provider == "dotenv":
            valid = valid and isinstance(credentials.get("file"), str) and credentials["file"].startswith(("/", "~/"))
    elif provider in ("azure_cli", "gcloud_cli"):
        valid = not credentials.keys() - {"provider"}
    elif provider == "access_token":
        # Read again for every source session (spec 0020 A2), from a file outside the project.
        valid = not credentials.keys() - {"provider", "token_file"} and isinstance(credentials.get("token_file"), str) and credentials["token_file"].startswith(("/", "~/"))
    else:
        raise ValueError(f"{where}: check credentials provider and fields")
    if not valid:
        raise ValueError(f"{where}: check credentials provider and fields")
    return provider


def catalog():
    path = Path.home() / ".config/featherbi/connections.yaml"
    try:
        data = YAML(typ="safe", pure=True).load(path.read_text(encoding="utf-8"))
    except (OSError, ValueError, YAMLError):
        raise ValueError(f"cannot read {path}; check the file and YAML syntax") from None
    entries = data.get("connections") if isinstance(data, dict) else None
    if not isinstance(entries, dict) or not entries:
        raise ValueError("connections.yaml needs a connections mapping")
    # Top-level named credentials (spec 0020 A1): identities only, reused by reference.
    named = {}
    if isinstance(data, dict) and data.get("credentials") is not None:
        named = data["credentials"]
        if not isinstance(named, dict):
            raise ValueError("credentials must be a mapping of names to credential definitions")
        for credname, cred in named.items():
            if not isinstance(credname, str) or not NAME.fullmatch(credname):
                raise ValueError("invalid credential name or definition")
            check(cred, credname)
    for name, spec in entries.items():
        if not isinstance(name, str) or not NAME.fullmatch(name) or not isinstance(spec, dict):
            raise ValueError("invalid connection name or definition")
        if spec.get("type") == "onelake":
            workspace, item = (spec.get(k, "") for k in ("workspace_id", "item_id"))
            if spec.keys() - {"type", "workspace_id", "item_id", "credentials"} or not (isinstance(workspace, str) and isinstance(item, str) and GUID.fullmatch(workspace) and GUID.fullmatch(item)):
                raise ValueError(f"{name}: expected a OneLake connection with workspace_id and item_id GUIDs")
            spec["scope"] = [f"abfss://{workspace.lower()}@{ONELAKE}/{item.lower()}/"]
        elif spec.get("type") == "azure":
            # Azure Blob and ADLS Gen2 (spec 0020 A3): account-qualified prefixes only, each naming the connection's account.
            account, scopes = spec.get("account_name"), spec.get("scope")
            scopes = scopes if isinstance(scopes, list) else [scopes]
            if spec.keys() - {"type", "account_name", "scope", "credentials"} or not isinstance(account, str) or not ACCOUNT.fullmatch(account) or not scopes:
                raise ValueError(f"{name}: expected an Azure connection with account_name, scope and credentials")
            for scope in scopes:
                # A short form such as az://<container>/ leaves the account to the secret, so it cannot say which account is meant.
                found = account_of(scope)
                if found is None:
                    raise ValueError(f"{name}: scope must contain account-qualified Blob (az://<account>.blob.core.windows.net/<container>/) or ADLS Gen2 (abfss://<container>@<account>.dfs.core.windows.net/) prefixes ending in /")
                if found != account:
                    raise ValueError(f"{name}: scope is not qualified with account {account}; every scope must name the connection's account_name")
            spec["scope"] = scopes
        elif spec.get("type") == "gcs":
            scopes = spec.get("scope")
            scopes = scopes if isinstance(scopes, list) else [scopes]
            matches = [m for m in (GCS.fullmatch(s) if isinstance(s, str) else None for s in scopes) if m]
            if spec.keys() - {"type", "scope", "credentials"} or not scopes or len(matches) != len(scopes):
                raise ValueError(f"{name}: scope must contain GCS prefixes gs://<bucket>/<prefix>/ or gcs://<bucket>/<prefix>/ ending in /")
            # Both aliases name one identity: a scope covers its own and the other spelling.
            spec["scope"] = list(dict.fromkeys(f"{alias}://{m[2]}/{m[3]}" for m in matches for alias in ("gs", "gcs")))
        elif spec.get("type") != "s3" or spec.keys() - {"type", "scope", "credentials", *OPTIONS}:
            raise ValueError(f"{name}: expected an S3 connection with supported options")
        else:
            scopes = spec.get("scope")
            scopes = scopes if isinstance(scopes, list) else [scopes]
            if not scopes or any(not isinstance(s, str) or not re.fullmatch(r"s3://[\w.-]+/(?:[^?#\s]*/)?", s) for s in scopes):
                raise ValueError(f"{name}: scope must contain S3 prefixes ending in /")
            spec["scope"] = scopes
            if not re.fullmatch(r"[\w.-]+(:[0-9]+)?", str(spec.get("endpoint", "default"))):
                raise ValueError(f"{name}: endpoint must be host[:port]")
            if spec.get("url_style", "vhost") not in ("path", "vhost") or not isinstance(spec.get("use_ssl", True), bool):
                raise ValueError(f"{name}: check url_style and use_ssl")
        credentials = spec.get("credentials")
        if isinstance(credentials, str):
            # A reference reuses the identity only; scope and endpoint stay on the connection.
            if not NAME.fullmatch(credentials) or credentials not in named:
                raise ValueError(f"{name}: unknown credential reference")
            credentials = spec["credentials"] = named[credentials]
        provider = check(credentials, name)
        given = set(spec["credentials"])
        if spec["type"] == "gcs" and provider in ("env", "dotenv") and not ({"access_key", "secret_key"} <= given and "session_token" not in given):
            raise ValueError(f"{name}: GCS HMAC credentials need explicit access_key and secret_key variable names")
        if spec["type"] not in PROVIDERS.get(provider, ()):
            raise ValueError(f"{name}: credential provider {provider} does not support {spec['type']}")
    return entries


def account_of(scope):
    """The storage account an Azure Blob or ADLS Gen2 prefix is qualified with, or None for any other text."""
    match = BLOB.fullmatch(scope) or ADLS.fullmatch(scope) if isinstance(scope, str) else None
    return match[1] if match else None


def selected(names):
    if not isinstance(names, list) or not all(isinstance(n, str) and NAME.fullmatch(n) for n in names):
        raise ValueError("connections must be a list of names")
    entries = catalog() if names else {}
    used = set()
    for name in names:
        if name not in entries:
            raise ValueError(f"unknown connection: {name}")
        for scope in entries[name]["scope"]:
            if scope in used:
                raise ValueError(f"{name}: duplicate {KIND[entries[name]['type']]} scope {scope}")
            used.add(scope)
    return {name: entries[name] for name in names}


def dotenv(file):
    values = {}
    for line in Path(file).expanduser().read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        key, sep, value = line.partition("=")
        if not sep or not re.fullmatch(r"[A-Za-z_]\w*", key.strip()):
            raise ValueError("invalid dotenv line")
        value = value.strip()
        if value.startswith(("'", '"')):
            if len(value) < 2 or value[-1] != value[0]:
                raise ValueError("unclosed quote")
            value = value[1:-1]
        values[key.strip()] = value
    return values


def item_path(value, where="", folder=None):
    """An item-relative path of a OneLake connection (spec 0020 A2): `Files/…` names a Parquet file, `Tables/…` a Delta table; `folder`
    restricts it to one of them. It cannot leave the item or change the URL's meaning: no `.` or `..` segment, no empty segment,
    backslash, percent-encoding, query or fragment. -> the path as given."""
    parts = value.split("/") if isinstance(value, str) else []
    folders = (folder,) if folder else ("Files", "Tables")
    if not parts or parts[0] not in folders or not all(SEGMENT.fullmatch(p) and p not in (".", "..") for p in parts[1:]):
        # Only the path before any query or fragment is shown: a pasted signed URL carries its token there.
        shown = value.partition("?")[0].partition("#")[0] if isinstance(value, str) else value
        raise ValueError(f"{where + ': ' if where else ''}{shown!r}: the path must be a {'/'.join(folders)}/ path that stays inside the OneLake item, without '..', '.', empty or encoded segments, a backslash, a query or a fragment")
    return value


def auth(credentials, kind=""):
    provider = credentials["provider"]
    if provider == "gcloud_cli":
        # The explicit command alone (spec 0020 A4): no shell, no ambient application-default credentials.
        token = subprocess.run(["gcloud", "auth", "print-access-token"], capture_output=True, text=True, check=True, timeout=60).stdout.strip()
        if not token or any(c.isspace() for c in token):
            raise ValueError("missing credentials")
        return {"BEARER_TOKEN": token}
    if provider == "azure_cli":
        # The CLI alone (spec 0020 A2): DuckDB asks `az` for a token when a request needs it; no other identity is tried.
        return {"PROVIDER": "credential_chain", "CHAIN": "cli"}
    if provider == "access_token":
        token = Path(credentials["token_file"]).expanduser().read_text(encoding="utf-8").strip()
        if not token or any(c.isspace() for c in token):
            raise ValueError("missing credentials")
        return {"BEARER_TOKEN": token} if kind == "GCS" else {"PROVIDER": "access_token", "ACCESS_TOKEN": token}
    if provider == "aws_profile":
        profile = credentials["profile"]
        # Explicit profiles must never fall back to ambient credentials.
        ini = configparser.RawConfigParser()
        ini.read(os.environ.get("AWS_SHARED_CREDENTIALS_FILE", Path.home() / ".aws/credentials"))
        if profile not in ini:
            return {"provider": "credential_chain", "chain": "config", "profile": profile}
        values = {k.upper(): v for k, v in ini[profile].items()}
    else:
        values = os.environ if provider == "env" else dotenv(credentials["file"])
    key, secret, token = (values.get(credentials.get(k, v)) for k, v in KEYS.items())
    if "session_token" not in credentials and ("access_key" in credentials or "secret_key" in credentials):
        token = None  # never mix custom keys with an unrelated ambient AWS session
    if not key or not secret or ("session_token" in credentials and not token):
        raise ValueError("missing credentials")
    if kind == "GCS":
        return {"KEY_ID": key, "SECRET": secret}
    return {"key_id": key, "secret": secret, **({"session_token": token} if token else {})}


# Where a read-only grant comes from; a scope picks a secret, it does not authorize anything (spec 0020 A4).
GRANT = {"gcs": "Read access itself is granted in Google Cloud with a read-only role such as Storage Object Viewer on the bucket, or an HMAC key of a service account that has only that role.",
         "onelake": "Read access itself is granted in Fabric or Azure with a read-only role on the item or workspace.",
         "azure": "Read access itself is granted in Azure with a read-only role such as Storage Blob Data Reader on the storage account or container."}


RENEW = {"gcs": "Write a fresh OAuth token to the token file, run gcloud auth login for the gcloud CLI, or check the HMAC key,",
         "onelake": "Write a fresh Storage token to the token file, or run az login for Azure CLI credentials,",
         "azure": "Write a fresh Storage token to the token file, or run az login for Azure CLI credentials,"}


def guidance(error, entries):
    """Renewal guidance when OneLake or Azure storage refused a request of a selected connection, or ''; the connection is named, DuckDB's
    message (URL, response body) is not repeated (spec 0020 A2, A3)."""
    private = {name: spec for name, spec in entries.items() if spec["type"] in PRIVATE}
    if not private or not DENIED.search(str(error)):
        return ""
    named = [name for name, spec in private.items() if any(scope in str(error) for scope in spec["scope"])] or list(private)
    out = []
    for kind in PRIVATE:
        group = [name for name in named if private[name]["type"] == kind]
        if group:
            out.append(f"{KIND[kind]} connection {', '.join(group)}: the request was refused, or no token could be acquired. The token or sign-in has probably expired, "
                       f"or the identity lacks read access. {RENEW[kind]} then run again: "
                       f"each new source session reads the token file again; a running query is not refreshed. {GRANT[kind]}")
    return " ".join(out)


def install(con, entries):
    for i, (name, spec) in enumerate(entries.items()):
        kind = KIND[spec["type"]]
        try:
            if kind == "S3":
                options = {k: spec[k] for k in (*OPTIONS, "scope") if k in spec}
            elif kind == "GCS":
                options = {"SCOPE": spec["scope"]}
            else:
                # The extension provides the secret type. OneLake names its service as the account, an Azure connection its storage
                # account; the secret covers the connection's scopes only (spec 0020 A4).
                con.execute("INSTALL azure; LOAD azure;")
                options = {"ACCOUNT_NAME": spec["account_name"] if kind == "Azure" else "onelake", "SCOPE": spec["scope"]}
            options.update(auth(spec["credentials"], kind))
            fields = ", ".join(f"{key} ?" for key in options)
            # pi-lens-ignore: python-sql-injection, python.sqlalchemy.security.sqlalchemy-execute-raw-query.sqlalchemy-execute-raw-query -- fixed option names only; all values bound
            con.execute(f"CREATE TEMPORARY SECRET fb_{spec['type']}_{i} (TYPE {'s3' if kind == 'S3' else spec['type'] if kind == 'GCS' else 'azure'}, {fields})", list(options.values()))
        except (OSError, ValueError, configparser.Error, duckdb.Error, subprocess.SubprocessError):
            raise ValueError(f"{name}: cannot initialize a temporary {kind} secret; " + ("check credentials and options" if kind in ("S3", "GCS") else "check the Azure extension and the credentials")) from None
