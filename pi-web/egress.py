"""Checks for public web searches and URLs, plus redaction for diagnostic text."""

from __future__ import annotations

import re
from collections.abc import Mapping
from urllib.parse import unquote, urlsplit, urlunsplit

HOME_MARK = "[home]"
USER_MARK = "[user]"
HOST_MARK = "[host]"
IP_MARK = "[ip]"
SECRET_MARK = "[secret]"
TOKEN_MARK = "[token]"
KEYFILE_MARK = "[keyfile]"
PEM_MARK = "[private-key]"

# Alternation order is load bearing: the engine takes the first branch that fits,
# so access_token must precede token or the tail of the name would survive.
CREDENTIAL_KEY = (
    r"(?:(?:x[_-]?)?api[_-]?key|access[_-]?token|refresh[_-]?token|id[_-]?token|"
    r"client[_-]?secret|secret[_-]?key|auth[_-]?token|authorization|"
    r"password|passwd|pwd|x-amz-credential|x-amz-security-token|x-amz-signature|x-goog-signature|signature|token|secret|cookie)"
)
# Treat truncated key material as sensitive too. Error messages are often partial.
PEM_RE = re.compile(
    r"-----BEGIN [A-Z0-9 ]{0,40}PRIVATE KEY-----.*?(?:-----END [A-Z0-9 ]{0,40}PRIVATE KEY-----|\Z)",
    re.DOTALL,
)
KEYFILE_RE = re.compile(
    r"(?:(?:[A-Za-z]:[\\/]|[~/])[^\s\"'<>|]{0,200}[\\/])?"
    r"(?:id_[A-Za-z0-9_-]{1,64}|[A-Za-z0-9._-]{1,64}"
    r"\.(?:pem|ppk|key|pfx|p12|pub)|[A-Za-z0-9._-]{1,64}_(?:ed25519|ed25519\.pub|rsa|dsa|ecdsa))"
    r"(?![A-Za-z0-9_-])"
)
# Rooted at a drive root or a true path start only, so https://site/home/page
# (preceded by a word char) never matches and public paths survive.
USERDIR_RE = re.compile(
    r"(?P<root>(?:[A-Za-z]:[\\/])|(?<![A-Za-z0-9._~%/-])/(?!/))"
    r"(?:users|home)[\\/]+(?!\[)(?P<name>[^\\/\r\n\"'<>|]+)", re.IGNORECASE,
)
MACHINE_NAME_RE = re.compile(r"\b(?:DESKTOP|LAPTOP)-[A-Z0-9][A-Z0-9-]{3,15}\b", re.I)
INTERNAL_HOST_RE = re.compile(
    r"(?<![A-Za-z0-9._-])[A-Za-z0-9][A-Za-z0-9._-]{0,63}"
    r"\.(?:local|internal|lan|localdomain|corp|intra)(?![A-Za-z0-9._-])", re.I
)
PRIVATE_V4_RE = re.compile(
    r"(?<![\d.])(?:10(?:\.\d{1,3}){3}|172\.(?:1[6-9]|2\d|3[01])(?:\.\d{1,3}){2}"
    r"|192\.168(?:\.\d{1,3}){2}|127(?:\.\d{1,3}){3}|169\.254(?:\.\d{1,3}){2})(?![\d.])"
)
# :: compression means a group may be empty, so every hex run is optional length.
# f[cde] covers fc00::/7 unique local plus fe80::/10 link local; two colon groups
# minimum keeps plain hex words out of the way.
PRIVATE_V6_RE = re.compile(
    r"(?<![:\w.])(?:::1|f[cde][0-9a-f]{2}(?::[0-9a-f]{0,4}){2,7})(?![:\w.])",
    re.IGNORECASE,
)
PARAM_RE = re.compile(
    r"(?:^|[?&;])\s*(?:[\w.-]+\[)?" + CREDENTIAL_KEY + r"(?:\]|\[[\w.-]*\])*\s*=", re.I
)
ASSIGNMENT = (
    r"(?<![\w-])" + CREDENTIAL_KEY + r"(?:\]|\[[\w.-]*\])*[\"']?\s*[=:]\s*"
)
CREDENTIAL_RE = re.compile(
    r"(?P<key>" + ASSIGNMENT + r")"
    r"""(?:"(?:[^"\\\r\n]|\\.)*(?:"|$)|'(?:[^'\\\r\n]|\\.)*(?:'|$)|[^\s,;'"&<>]+)""",
    re.I | re.M,
)
AUTH_RE = re.compile(r"\bbearer[ \t]+[^\s,;\"'&<>]+", re.I)
COOKIE_RE = re.compile(r"\b(?:set-cookie|cookie):[^\r\n]*", re.I)
USERINFO_RE = re.compile(r"(https?://)[^\s/?#]*@", re.I)
RAW_TOKEN_RE = re.compile(r"\b(?:(?:gh[pousr]_|github_pat_)[a-z0-9_]{12,}|sk-[\w-]{16,})", re.I)
LOCAL_SEARCH_RE = re.compile(r"\blocalhost\b|\b[a-z]:[\\/]|/home/|/users/|(?<![:\w])::1(?!\w)", re.I)
SEARCH_AUTH_RE = re.compile(ASSIGNMENT + r"|\bbearer\s|-----BEGIN ", re.I)


def _decoded(value: str) -> str:
    # Inspect nested URL parameters without ever rewriting the request itself.
    for _ in range(2):
        decoded = unquote(value)
        if decoded == value:
            break
        value = decoded
    return value


def credential_query(query: str) -> bool:
    """Check parameter names, including encoded separators and bracket notation."""
    decoded = _decoded(query).replace("+", " ")
    return bool(PARAM_RE.search(decoded) or USERINFO_RE.search(decoded) or RAW_TOKEN_RE.search(decoded))


def unsafe_search(value: str) -> bool:
    """Reject sensitive queries before selecting or contacting a provider."""
    decoded = _decoded(value)
    return any(pattern.search(decoded) for pattern in (
        SEARCH_AUTH_RE, USERINFO_RE, RAW_TOKEN_RE, LOCAL_SEARCH_RE, MACHINE_NAME_RE,
        INTERNAL_HOST_RE, PRIVATE_V4_RE, PRIVATE_V6_RE,
    )) or bool(PARAM_RE.search(decoded.replace("+", " ")))


# Restrict diagnostic snapshots to recognized fields.
PROFILE_HEADERS = (
    "user-agent",
    "accept",
    "accept-language",
    "accept-encoding",
    "sec-ch-ua",
    "sec-ch-ua-mobile",
    "sec-ch-ua-platform",
    "sec-fetch-dest",
    "sec-fetch-mode",
    "sec-fetch-site",
    "sec-fetch-user",
)
# Protocol headers we may keep, but their values still go through text().
PASSTHROUGH_HEADERS = ("host", "content-type", "content-length", "connection", "te", "priority")


def _prefixes(pattern: str) -> list[str]:
    """Accept either separator direction so a Windows home matches a POSIX dump."""
    values = {pattern}
    if "\\" in pattern:
        values.add(pattern.replace("\\", "/"))
    if "/" in pattern:
        values.add(pattern.replace("/", "\\"))
    return sorted((value for value in values if value), key=lambda value: (-len(value), value))


def text(value: str, *, home: str | None = None, user: str | None = None) -> str:
    """Replace local asset identifiers with placeholders. Same input, same output.

    Home and user are caller supplied and nothing is read from the environment, so
    results stay reproducible across machines. Third party emails and public paths
    are left alone on purpose: they are not our assets and rewriting them destroys
    the payload. A bare machine name cannot be inferred from prose, so the caller
    must pass it as home or user for full coverage.
    """
    raw = str(value)
    decoded = _decoded(raw)
    result = decoded if decoded != raw and unsafe_search(decoded) else raw
    result = PEM_RE.sub(PEM_MARK, result)
    result = USERINFO_RE.sub(r"\1", result)
    result = COOKIE_RE.sub("Cookie: " + SECRET_MARK, result)
    result = re.sub(r"(?i)(\bauthorization[ \t]*[:=])[^\r\n,;]*", r"\1 " + TOKEN_MARK, result)
    result = AUTH_RE.sub(TOKEN_MARK, result)
    result = RAW_TOKEN_RE.sub(TOKEN_MARK, result)
    result = CREDENTIAL_RE.sub(_replacement, result)
    result = KEYFILE_RE.sub(KEYFILE_MARK, result)
    for prefix in _prefixes(home or ""):
        result = result.replace(prefix, HOME_MARK)
    result = USERDIR_RE.sub(lambda m: f"{m['root']}{HOME_MARK}", result)
    result = MACHINE_NAME_RE.sub(HOST_MARK, result)
    result = INTERNAL_HOST_RE.sub(HOST_MARK, result)
    result = PRIVATE_V6_RE.sub(IP_MARK, result)
    result = PRIVATE_V4_RE.sub(IP_MARK, result)
    if user and len(user) > 1:
        result = re.sub(
            rf"(?<![A-Za-z0-9._-]){re.escape(user)}(?![A-Za-z0-9._-])", USER_MARK, result
        )
    return result


def _replacement(match: re.Match) -> str:
    key = match["key"]
    raw = match[0][len(key):]
    if raw == TOKEN_MARK:
        return key + TOKEN_MARK
    delimiter = raw[0] if raw[:1] in ("'", '"') else ""
    return key + delimiter + SECRET_MARK + delimiter


def url(value: str) -> str:
    """Strip userinfo, fragment and credential fields from diagnostic HTTP URLs."""
    raw = str(value)
    parts = urlsplit(raw)
    if parts.scheme not in ("http", "https") or not parts.netloc:
        return raw
    kept = [pair for pair in parts.query.split("&") if pair and not credential_query(pair)]
    return urlunsplit((parts.scheme, parts.netloc.rsplit("@", 1)[-1], parts.path, "&".join(kept), ""))


def headers(items: Mapping[str, str]) -> dict[str, str]:
    """Keep profile and protocol headers, drop everything identifying our client.

    Cookie, Authorization, Referer, Origin and any X- or custom client tag are
    removed regardless of value. Scrub all surviving header values.
    """
    allowed = set(PROFILE_HEADERS) | set(PASSTHROUGH_HEADERS)
    out: dict[str, str] = {}
    for key, value in items.items():
        name = str(key).lower()
        if name not in allowed or re.search(r"[\x00-\x1f\x7f]", str(value)):
            continue
        out[str(key)] = text(str(value))
    return out
