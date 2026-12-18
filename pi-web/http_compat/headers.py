"""Egress request headers that stay coherent with one browser profile."""

from __future__ import annotations

from typing import Iterable, Mapping

from .schema import Profile

# Header name to Profile attribute. Only fields the Profile actually carries are
# emitted, so a Firefox profile can never leak a Client Hint.
OWNED = {
    "user-agent": "user_agent",
    "accept": "accept",
    "accept-language": "accept_language",
    "accept-encoding": "accept_encoding",
    "sec-ch-ua": "sec_ch_ua",
    "sec-ch-ua-mobile": "sec_ch_ua_mobile",
    "sec-ch-ua-platform": "sec_ch_ua_platform",
}

# Names a real browser sends that this module deliberately does not synthesise.
# The sec-fetch family depends on page context we never have, so inventing fixed
# values yields a combination no browser ships. They stay a declared residual
# tell instead of a silent substitution.
UNEMITTED = (
    "sec-fetch-dest",
    "sec-fetch-mode",
    "sec-fetch-site",
    "sec-fetch-user",
    "priority",
)

SCHEMES = ("http", "https")


def for_origin(
    profile: Profile,
    host: str,
    path: str,
    *,
    scheme: str = "https",
    extra: Mapping[str, str] | None = None,
) -> dict[str, str]:
    """Build outbound headers whose key order equals profile.header_order.

    Order is the payload: over HTTP/1.1 the sender's header sequence is a
    passive fingerprint, so the result is inserted in profile order and callers
    must not re-sort it.

    Emits `host` plus every OWNED header the profile actually carries. Names in
    header_order this module does not synthesise (UNEMITTED) are skipped, which
    is a declared gap rather than a fabricated value.

    `path` and `scheme` are validated but never become header values; the
    request line belongs to the transport above. `extra` overrides a profile
    value when its lowercased name is already in header_order, and is appended
    in the caller's order otherwise.
    """
    if scheme not in SCHEMES:
        raise ValueError(f"expected an HTTP(S) sample, got {scheme!r}")
    if not host or not path.startswith("/"):
        raise ValueError("host is required and path must start with /")

    order = list(profile.header_order)
    values: dict[str, str] = {"host": host}
    for name, attribute in OWNED.items():
        value = getattr(profile, attribute)
        if value:
            values[name] = value
    for name, value in (extra or {}).items():
        lowered = name.lower()
        values[lowered] = value
        if lowered not in order:
            order.append(lowered)

    emitted = [name for name in order if name in values]
    if len(set(emitted)) != len(emitted):
        raise ValueError(f"profile {profile.id}: duplicated header after merge")
    return {name: values[name] for name in emitted}


def as_sorted(items: Mapping[str, str] | Iterable[tuple[str, str]]) -> list[tuple[str, str]]:
    """Drop the mapping to wire form: lowercase names, sender order preserved.

    HTTP/2 requires lowercase field names, and one duplicated name inside a
    single request is something no browser produces, so duplicates are rejected
    instead of collapsed.
    """
    pairs = list(items.items()) if isinstance(items, Mapping) else list(items)
    seen: set[str] = set()
    wire: list[tuple[str, str]] = []
    for name, value in pairs:
        lowered = name.lower()
        if lowered in seen:
            raise ValueError(f"duplicated header {lowered} on the wire")
        seen.add(lowered)
        wire.append((lowered, value))
    return wire
