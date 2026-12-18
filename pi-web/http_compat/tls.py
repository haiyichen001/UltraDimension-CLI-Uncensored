"""Turn a Profile's TLS fields into an SSLContext and record what stayed out of reach."""

from __future__ import annotations

import ssl
from dataclasses import dataclass

from .schema import Profile

RANK = ("1.2", "1.3")
VERSIONS = {
    "1.2": ssl.TLSVersion.TLSv1_2,
    "1.3": ssl.TLSVersion.TLSv1_3,
}
_LABEL = {int(VERSIONS[label]): label for label in RANK}
USABLE_ALPN = ("h2", "http/1.1")

# Names this OpenSSL build files under TLS 1.3. Their ClientHello order is pinned
# by OpenSSL, so a profile listing them only gets its TLS 1.2 tail honoured.
_TLS13_NAMES = frozenset(
    entry["name"]
    for entry in ssl.create_default_context().get_ciphers()
    if entry["protocol"] == "TLSv1.3"
)

# Measured limits of CPython's ssl on OpenSSL 3.0.18, not design shortcuts.
# Report features that the local SSL implementation cannot reproduce.
RESIDUAL = (
    "ClientHello extension order: no API, OpenSSL decides",
    "GREASE values: never emitted, absent from every profile",
    "compression methods: no API, null method only",
    "signature_algorithms: no API, OpenSSL default applies",
    "TLS 1.3 suite order: pinned by OpenSSL, precedes the TLS 1.2 tail",
    "supported_groups: set_ecdh_curve takes one curve, browsers offer several",
    "ALPN is write-only on SSLContext, so the offer is mirrored, never read back",
)


def _tail(context: ssl.SSLContext) -> tuple[str, ...]:
    return tuple(
        entry["name"] for entry in context.get_ciphers() if entry["name"] not in _TLS13_NAMES
    )


@dataclass(frozen=True)
class TlsBundle:
    """The context plus an honest mirror of what it really advertises."""

    context: ssl.SSLContext
    profile_id: str
    alpn_offered: tuple[str, ...]
    tls_floor: str
    tls_ceiling: str
    suites_tls12: tuple[str, ...]
    suites_tls13_locked: tuple[str, ...]
    dropped_suites: tuple[str, ...]
    fallback: str
    residual: tuple[str, ...] = RESIDUAL


def apply_profile(profile: Profile, *, cafile: str | None = None) -> TlsBundle:
    """Build the context for one profile. Same profile in, same advertisement out.

    ``fallback`` says how far the result drifted from the profile:
    "exact" every listed suite landed in order, "subset" OpenSSL dropped some
    names, "tls13_only" no listed name was usable so only TLS 1.3 remains,
    "openssl_default" nothing was listed and OpenSSL picked the list.
    """
    context = ssl.create_default_context(cafile=cafile) if cafile else ssl.create_default_context()

    known = [label for label in profile.tls_versions if label in VERSIONS]
    if not known:
        raise ValueError(f"profile {profile.id}: tls_versions matched no known version")
    floor, ceiling = VERSIONS[min(known, key=RANK.index)], VERSIONS[max(known, key=RANK.index)]
    context.minimum_version, context.maximum_version = floor, ceiling

    listed = tuple(profile.cipher_order)
    tls13 = tuple(name for name in listed if name in _TLS13_NAMES)
    wanted = [name for name in listed if name not in _TLS13_NAMES]
    dropped: tuple[str, ...] = ()
    if wanted:
        try:
            context.set_ciphers(":".join(wanted))
        except ssl.SSLError:
            fallback, tail = "tls13_only", _tail(context)
        else:
            tail = _tail(context)
            dropped = tuple(name for name in wanted if name not in tail)
            if not tail:
                fallback = "tls13_only"
            else:
                fallback = "subset" if dropped else "exact"
    else:
        fallback, tail = "openssl_default", _tail(context)

    alpn = tuple(protocol for protocol in profile.alpn if protocol in USABLE_ALPN)
    if not alpn:
        raise ValueError(f"profile {profile.id}: alpn offered no usable protocol")
    context.set_alpn_protocols(list(alpn))

    return TlsBundle(
        context=context,
        profile_id=profile.id,
        alpn_offered=alpn,
        tls_floor=_LABEL[int(floor)],
        tls_ceiling=_LABEL.get(int(ceiling), "auto"),
        suites_tls12=tail,
        suites_tls13_locked=tls13,
        dropped_suites=dropped,
        fallback=fallback,
    )


def build_context(profile: Profile, *, cafile: str | None = None) -> ssl.SSLContext:
    """Context only, for callers that cannot carry the mirror."""
    return apply_profile(profile, cafile=cafile).context
