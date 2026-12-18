"""Ordered headers for offline navigation fixtures without page state."""

from __future__ import annotations

from typing import Mapping

from .schema import Profile

# These are fixture assumptions. They are not live browser measurements.
NAVIGATION_VALUES: dict[str, tuple[str, str]] = {
    "sec-fetch-dest": ("document", "Fetch Metadata, top-level document"),
    "sec-fetch-mode": ("navigate", "Fetch Metadata, navigation"),
    "sec-fetch-site": ("none", "sample without a referring page"),
    "sec-fetch-user": ("?1", "sample with user activation"),
    "connection": ("keep-alive", "HTTP/1.1 persistent connection example"),
    "priority": ("u=0, i", "synthetic document priority"),
    "te": ("trailers", "HTTP/2 trailers example"),
    "upgrade-insecure-requests": ("1", "Upgrade Insecure Requests request header"),
}

# These values require page state and are excluded even when present in the sample order.
PAGE_STATE = ("referer", "cookie")

INSECURE_PREFIXES = ("sec-fetch-",)
CHROMIUM_HINT_PREFIX = "sec-ch-ua"
INSECURE_ACCEPT_ENCODING = "gzip, deflate"

SCHEMES = ("http", "https")


def _owned(profile: Profile) -> dict[str, str]:
    """Profile-carried values, keyed by the wire name the Profile field maps to."""
    carried = {
        "user-agent": profile.user_agent,
        "accept": profile.accept,
        "accept-language": profile.accept_language,
        "accept-encoding": profile.accept_encoding,
        "sec-ch-ua": profile.sec_ch_ua,
        "sec-ch-ua-mobile": profile.sec_ch_ua_mobile,
        "sec-ch-ua-platform": profile.sec_ch_ua_platform,
    }
    return {name: value for name, value in carried.items() if value}


def navigation(
    profile: Profile,
    host: str,
    *,
    scheme: str = "https",
    kind: Mapping[str, str] | None = None,
) -> dict[str, str]:
    """Emit every name in profile.header_order we can answer, in that order.

    Same profile and host in, byte-identical mapping out. Key order is the
    payload: HTTP/1.1 sender order is a passive fingerprint, so callers must not
    re-sort the result.

    ``kind`` overrides navigation defaults for a different request kind
    (``{"sec-fetch-dest": "empty", "sec-fetch-mode": "cors"}``); a name listed
    there but absent from profile.header_order is not added, because the order
    would no longer describe the profiled browser.
    """
    if scheme not in SCHEMES:
        raise ValueError(f"expected an HTTP(S) sample, got {scheme!r}")
    if not host:
        raise ValueError("host is required")

    order = list(profile.header_order)
    values: dict[str, str] = {"host": host}
    values.update(_owned(profile))
    for name, (value, _) in NAVIGATION_VALUES.items():
        values[name] = value
    for name, value in (kind or {}).items():
        lowered = name.lower()
        if lowered in values:
            values[lowered] = value

    if scheme == "http":
        order = [name for name in order if not name.startswith(INSECURE_PREFIXES)]
        if profile.is_chromium:
            order = [name for name in order if not name.startswith(CHROMIUM_HINT_PREFIX)]
        if "accept-encoding" in values:
            values["accept-encoding"] = INSECURE_ACCEPT_ENCODING

    emitted = [name for name in order if name in values]
    if len(set(emitted)) != len(emitted):
        raise ValueError(f"profile {profile.id}: duplicated header after merge")
    return {name: values[name] for name in emitted}


def gap(profile: Profile) -> tuple[str, ...]:
    """Names this profile's order declares that we still cannot answer credibly.

    Empty means the profile is fully reproducible for the navigation kind.
    A non-empty result is a disclosure, not a defect: referer and cookie need
    live page state we never have, and any name missing from NAVIGATION_VALUES
    needs a source we have not captured yet. Both stay unemitted rather than
    filled with a placeholder.
    """
    answered = set(_owned(profile)) | set(NAVIGATION_VALUES) | {"host"}
    unsourceable = set(PAGE_STATE)
    return tuple(
        name for name in profile.header_order if name in unsourceable or name not in answered
    )


def provenance(name: str) -> str:
    """Why this value is believed, or why it is still open."""
    entry = NAVIGATION_VALUES.get(name)
    return entry[1] if entry else "not sourced: no navigation-kind value recorded"
