"""Native authoring connections. Only names cross the dashboard configuration boundary."""

import configparser
import os
import re
from pathlib import Path

import duckdb
from ruamel.yaml import YAML
from ruamel.yaml.error import YAMLError

NAME = re.compile(r"[A-Za-z_][A-Za-z0-9_-]*")
OPTIONS = ("endpoint", "region", "url_style", "use_ssl")
KEYS = {"access_key": "AWS_ACCESS_KEY_ID", "secret_key": "AWS_SECRET_ACCESS_KEY", "session_token": "AWS_SESSION_TOKEN"}
# One provider kind per connection type; referencing a credential of another kind is a provider mismatch.
PROVIDERS = {"aws_profile": "s3", "env": "s3", "dotenv": "s3"}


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
                raise ValueError(f"{credname}: invalid credential name or definition")
            check(cred, credname)
    for name, spec in entries.items():
        if not isinstance(name, str) or not NAME.fullmatch(name) or not isinstance(spec, dict):
            raise ValueError("invalid connection name or definition")
        if spec.get("type") != "s3" or spec.keys() - {"type", "scope", "credentials", *OPTIONS}:
            raise ValueError(f"{name}: expected an S3 connection with supported options")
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
                raise ValueError(f"{name}: unknown credential reference {credentials}")
            credentials = spec["credentials"] = named[credentials]
        provider = check(credentials, name)
        if PROVIDERS.get(provider) != spec["type"]:
            raise ValueError(f"{name}: credential provider {provider} does not support {spec['type']}")
    return entries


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
                raise ValueError(f"{name}: duplicate S3 scope {scope}")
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


def auth(credentials):
    provider = credentials["provider"]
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
    return {"key_id": key, "secret": secret, **({"session_token": token} if token else {})}


def install(con, entries):
    for i, (name, spec) in enumerate(entries.items()):
        try:
            options = {k: spec[k] for k in (*OPTIONS, "scope") if k in spec}
            options.update(auth(spec["credentials"]))
            fields = ", ".join(f"{key} ?" for key in options)
            # pi-lens-ignore: python-sql-injection, python.sqlalchemy.security.sqlalchemy-execute-raw-query.sqlalchemy-execute-raw-query -- fixed option names only; all values bound
            con.execute(f"CREATE TEMPORARY SECRET fb_s3_{i} (TYPE s3, {fields})", list(options.values()))
        except (OSError, ValueError, configparser.Error, duckdb.Error):
            raise ValueError(f"{name}: cannot initialize temporary S3 secret; check credentials and options") from None
