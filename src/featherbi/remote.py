"""Remote snapshot (spec 0002): upload each snapshot table by content hash, presign GET URLs, check bucket CORS (port of s3.mjs).
AWS SigV4 query signing with hashlib/hmac and urllib; no SDK. Messages name buckets and keys, never URLs or credentials."""

import datetime
import hashlib
import hmac
import http.client
import re
import urllib.error
import urllib.request
from urllib.parse import quote, unquote, urlsplit


def sha256(data):
    return hashlib.sha256(data).hexdigest()


def _hmac(key, data):
    return hmac.new(key, data.encode(), hashlib.sha256).digest()


def enc(s):
    """RFC 3986 encoding, as SigV4 requires."""
    return quote(s, safe="-_.~")


def credentials(env):
    if not env.get("AWS_ACCESS_KEY_ID") or not env.get("AWS_SECRET_ACCESS_KEY"):
        raise ValueError("--remote needs AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY in the environment")
    return env["AWS_ACCESS_KEY_ID"], env["AWS_SECRET_ACCESS_KEY"], env.get("AWS_SESSION_TOKEN"), env.get("AWS_REGION") or "us-east-1"


def presign(method, url, expires, now, env):
    """-> URL signed in its query string (host is the only signed header; the payload is unsigned)."""
    key_id, secret, token, region = credentials(env)
    u = urlsplit(url)
    date = now.strftime("%Y%m%dT%H%M%SZ")
    scope = f"{date[:8]}/{region}/s3/aws4_request"
    params = {"X-Amz-Algorithm": "AWS4-HMAC-SHA256", "X-Amz-Credential": f"{key_id}/{scope}", "X-Amz-Date": date, "X-Amz-Expires": str(expires)}
    if token:
        params["X-Amz-Security-Token"] = token
    params["X-Amz-SignedHeaders"] = "host"
    query = "&".join(f"{enc(k)}={enc(params[k])}" for k in sorted(params))
    path = "/".join(enc(unquote(s)) for s in u.path.split("/"))
    # As WHATWG URL.host: the scheme's default port is dropped, so the signed Host is the one a browser sends.
    host = (f"[{u.hostname}]" if ":" in u.hostname else u.hostname) + (f":{u.port}" if u.port is not None and u.port != {"http": 80, "https": 443}[u.scheme] else "")
    request = "\n".join([method, path, query, f"host:{host}\n", "host", "UNSIGNED-PAYLOAD"])
    key = _hmac(_hmac(_hmac(_hmac(f"AWS4{secret}".encode(), date[:8]), region), "s3"), "aws4_request")
    signature = hmac.new(key, "\n".join(["AWS4-HMAC-SHA256", date, scope, sha256(request.encode())]).encode(), hashlib.sha256).hexdigest()
    return f"{u.scheme}://{host}{path}?{query}&X-Amz-Signature={signature}"


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    """No redirect following: a 3xx must be reported as itself, not as the status of wherever it points."""

    def redirect_request(self, *args, **kwargs):
        return None


_opener = urllib.request.build_opener(_NoRedirect)


def _fetch(url, method, data=None, headers=None):
    """-> (status, headers). Raises OSError (URLError) when there is no HTTP response."""
    req = urllib.request.Request(url, data=data, method=method, headers=headers or {})  # noqa: S310 - http(s) only, built above
    try:
        with _opener.open(req, timeout=300) as res:
            res.read(1 if method == "GET" else -1)
            return res.status, res.headers
    except urllib.error.HTTPError as e:
        with e:
            return e.code, e.headers


def _why(e):
    reason = getattr(e, "reason", e)
    return getattr(reason, "strerror", None) or type(reason).__name__


def remote(snapshots, target, expires, env, now=None):
    """-> {tables: {<table>: {url, bytes}}, expiresAt}, or raises naming the table or bucket and the problem."""
    now = now or datetime.datetime.now(datetime.UTC)
    m = re.fullmatch(r"s3://([^/]+)/?(.*)", target, re.DOTALL)
    if not m:
        raise ValueError(f"--remote must be an s3://<bucket>/<prefix> URL, not {target}")
    bucket, raw_prefix = m[1], m[2]
    # S3 bucket naming rules, so the bucket can never change the host or path it is sent to.
    if not re.fullmatch(r"[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]", bucket):
        raise ValueError(f'--remote: "{bucket}" is not a valid S3 bucket name (3-63 lowercase letters, digits, dots and hyphens)')
    # The prefix is path data: each segment is percent-encoded, so "#" or "?" stays part of the key.
    parts = raw_prefix.split("/")
    if "" in parts[1:-1]:
        raise ValueError(f'--remote: prefix "{raw_prefix}" contains an empty segment (double slash); fix the prefix')
    prefix = "/".join(enc(p) for p in parts if p)
    region = credentials(env)[3]
    # With an endpoint (SeaweedFS and other non-AWS stores) path-style, otherwise AWS virtual-hosted style.
    endpoint = env.get("AWS_ENDPOINT_URL")
    if endpoint:
        try:
            e = urlsplit(endpoint)
            _ = e.port  # raises on a malformed port
            # RFC 3986 authority characters only (userinfo is refused below): a space or control character never reaches the signer.
            ok = re.fullmatch(r"[A-Za-z0-9._~%!$&'()*+,;=:\[\]-]+", e.netloc) and e.scheme in ("http", "https") and e.hostname and not e.username and not e.password and not e.query and not e.fragment
        except ValueError:  # a malformed port
            ok = False
        # Named only by its rule, never echoed: an endpoint is configuration that may sit next to credentials in a log.
        if not ok:
            raise ValueError("AWS_ENDPOINT_URL must be an http:// or https:// URL with a host (and optional port and path)")
    base = f"{endpoint.rstrip('/')}/{bucket}" if endpoint else f"https://{bucket}.s3.{region}.amazonaws.com"

    def call(what, method, key, data=None):
        url = presign(method, f"{base}/{key}", expires if method == "GET" else 900, now, env)
        try:
            return _fetch(url, method, data)[0]
        except (OSError, ValueError, http.client.HTTPException) as e:  # urllib puts the full signed URL in a ValueError: report only its class
            raise ValueError(f"{what}: {method} s3://{bucket}/{key} failed ({_why(e)})") from None

    tables = {}
    for name, data in snapshots.items():
        key = "/".join(filter(None, [prefix, f"{sha256(data)}.parquet"]))
        what = f'table "{name}"'
        # An object under its content hash already holds these bytes: never upload (or overwrite) it again.
        head = call(what, "HEAD", key)
        if head == 404:
            put = call(what, "PUT", key, data)
            if not 200 <= put < 300:
                raise ValueError(f"{what}: PUT s3://{bucket}/{key} returned {put}")
        elif head != 200:
            raise ValueError(f"{what}: HEAD s3://{bucket}/{key} returned {head}")
        tables[name] = {"url": presign("GET", f"{base}/{key}", expires, now, env), "bytes": len(data)}
    # A page opened from file:// sends Origin: null; without a matching CORS rule every table fetch fails in the browser.
    hint = "add a bucket CORS rule that allows GET from any origin (file:// sends Origin: null) and exposes Content-Length and Content-Range"
    for name, table in tables.items():
        what = f'table "{name}"'
        try:
            status, headers = _fetch(table["url"], "GET", headers={"Range": "bytes=0-0", "Origin": "null"})
        except (OSError, ValueError, http.client.HTTPException) as e:
            raise ValueError(f"{what}: the preflight GET to bucket {bucket} failed ({_why(e)})") from None
        if status != 206:
            raise ValueError(f"{what}: the preflight range GET to bucket {bucket} returned {status}, not 206; check the bucket CORS rule: {hint}")
        if headers.get("access-control-allow-origin") not in ("null", "*"):
            raise ValueError(f"{what}: bucket {bucket} sends no CORS header for Origin: null; {hint}")
    expires_at = (now + datetime.timedelta(seconds=expires)).strftime("%Y-%m-%dT%H:%M:%S.") + f"{now.microsecond // 1000:03d}Z"
    return {"tables": tables, "expiresAt": expires_at}
