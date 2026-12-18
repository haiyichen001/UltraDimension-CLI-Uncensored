"""Compose offline samples. No sockets, HTTP requests or waits."""

from __future__ import annotations

import ssl
from functools import lru_cache
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import urlsplit

from .schema import Profile, load_profiles
from .derive import pick
from .pacing import delay
from .wire import navigation
from .tls import TlsBundle, apply_profile

STORE = Path(__file__).with_name("profiles.json")

@dataclass(frozen=True)
class Bundle:
    """Everything one hop needs, already mutually consistent."""

    headers: dict[str, str]
    ssl_context: ssl.SSLContext
    profile_id: str
    delay_seconds: float


@lru_cache(maxsize=8)
def store(*, path: Path = STORE) -> tuple[Profile, ...]:
    """A missing fixture must fail the suite, never silently supply fake data."""
    return load_profiles(path)


def reload() -> None:
    store.cache_clear()
    tls_bundle.cache_clear()


@lru_cache(maxsize=32)
def tls_bundle(profile: Profile, cafile: str) -> TlsBundle:
    """Bound the context cache and include TLS settings in the key."""
    return apply_profile(profile, cafile=cafile)


def egress_bundle(
    origin: str, seed: str, *, want_http2: bool = False, cafile: str | None = None
) -> Bundle:
    """Build one offline sample from a public test origin."""
    if any(ord(c) < 32 or ord(c) == 127 for c in origin):
        raise ValueError("control character in origin")
    parts = urlsplit(origin if "://" in origin else f"https://{origin}")
    if (not parts.hostname or parts.scheme not in ("http", "https")
            or "@" in parts.netloc or parts.query or parts.fragment
            or parts.port not in (None, 443 if parts.scheme == "https" else 80)):
        raise ValueError("expected a standard HTTP(S) test origin without credentials")
    host = parts.hostname.rstrip(".")
    if not host:
        raise ValueError("missing test hostname")
    if cafile is None:
        import certifi

        cafile = certifi.where()

    # Do not retain origins, session seeds or a per-request cache.
    pool = tuple(p for p in store() if not want_http2 or "h2" in p.alpn)
    profile = pick(pool, host, seed)
    bundle = tls_bundle(profile, cafile)
    return Bundle(
        headers=navigation(profile, host, scheme=parts.scheme),
        ssl_context=bundle.context,
        profile_id=profile.id,
        delay_seconds=delay(0.8, host, seed, 0),
    )
