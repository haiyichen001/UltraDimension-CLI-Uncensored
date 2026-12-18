"""Deterministic profile derivation: same target keeps one fingerprint forever."""

from __future__ import annotations

import hashlib
from collections.abc import Iterator, Sequence
from typing import Any

from .schema import Profile

# One 32 byte SHA-256 block yields this many [0, 1) values, four bytes each.
# 2**32 levels keep every value exactly representable as a double, so no
# rounding collapses two distinct draws onto the same float.
BLOCK_BYTES = 32
BLOCK_VALUES = BLOCK_BYTES // 4
VALUE_SPACE = 1 << 32


def _root(seed: str, label: str) -> bytes:
    """Bind every downstream number to one (kind, seed, label) triple."""
    digest = hashlib.sha256()
    for part in (b"stealth/derive", seed.encode("utf-8"), label.encode("utf-8")):
        digest.update(part)
        digest.update(b"\x00")
    return digest.digest()


def _block(seed: str, label: str, index: int) -> bytes:
    """Block `index` of the stream. Counter mode keeps blocks uncorrelated."""
    return hashlib.sha256(_root(seed, label) + index.to_bytes(8, "big")).digest()


def _unit(block: bytes, slot: int) -> float:
    return int.from_bytes(block[slot * 4 : slot * 4 + 4], "big") / VALUE_SPACE


def origin_key(origin: str) -> str:
    """Fold scheme, case, trailing dot and default port onto one stable host key.

    Callers pass whatever network.py handed them; the same site must select the
    same profile no matter how it was spelled in the address bar.
    """
    value = origin.strip().lower()
    if "://" in value:
        value = value.split("://", 1)[1]
    value = value.split("/", 1)[0]
    host, colon, port = value.rpartition(":")
    if colon and host and port in ("80", "443"):
        value = host
    return value.rstrip(".") or origin.strip().lower()


def pick(profiles: Sequence[Profile], origin: str, seed: str) -> Profile:
    """Select one profile for one origin. Reproducible from (profiles, origin, seed).

    The choice is `sha256(root(origin_key, seed))` read as a 64 bit integer,
    reduced modulo len(profiles). Bias is len(profiles) / 2**64, far below any
    observable effect, so distinct origins spread evenly over the store.

    The result depends on the *order* of `profiles`. Load the store once and
    reuse the same tuple; reshuffling it re-maps every origin and breaks the
    session stickiness the whole layer exists to provide.
    """
    if not profiles:
        raise ValueError("pick needs at least one profile")
    digest = _root(f"profile:{seed}", f"origin:{origin_key(origin)}")
    index = int.from_bytes(hashlib.sha256(digest).digest()[:8], "big") % len(profiles)
    return profiles[index]


def stream(seed: str, label: str) -> Iterator[float]:
    """Endless deterministic [0, 1) stream. Same (seed, label) replays identically.

    Each block contributes BLOCK_VALUES (8) values. Consecutive values come from
    different SHA-256 outputs, so they carry no linear relation a pacing observer
    could lock onto. Within a block the four byte slices differ unless the digest
    repeats a slice, which is a 1 in 2**32 event per pair.
    """
    index = 0
    while True:
        block = _block(seed, label, index)
        for slot in range(BLOCK_VALUES):
            yield _unit(block, slot)
        index += 1


def unit(seed: str, label: str, index: int) -> float:
    """Value at `index` of stream(seed, label), without walking the stream first.

    Identical to the stream by construction: block index // BLOCK_VALUES, slot
    index % BLOCK_VALUES. Pacing needs position access, so it calls this instead
    of buffering an iterator.
    """
    if index < 0:
        raise ValueError("index must not be negative")
    return _unit(_block(seed, label, index // BLOCK_VALUES), index % BLOCK_VALUES)


def spread(profiles: Sequence[Any], origins: Sequence[str], seed: str) -> dict[str, int]:
    """How the given origins land on profile slots. Diagnostic, not hot path."""
    if not profiles:
        raise ValueError("spread needs at least one profile")
    return {
        profile.id: sum(1 for origin in origins if pick(profiles, origin, seed) is profile)
        for profile in profiles
    }
