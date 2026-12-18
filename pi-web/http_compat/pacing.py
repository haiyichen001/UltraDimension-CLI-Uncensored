"""Offline timing samples for testing crawl-delay bounds."""

from __future__ import annotations

import hashlib
import math
from statistics import NormalDist

# Synthetic workload parameters.
SIGMA = 1.0
MEDIAN_FACTOR = 2.5
COLD_START_FACTOR = 5.0
ABSOLUTE_CAP = 300.0
ORIGIN_SOCKET_LIMIT = 6
_UINT53 = 1 << 53
_EDGE = 1e-12


def _unit(*parts: str) -> float:
    digest = hashlib.sha256(b"\x00".join(part.encode("utf-8") for part in parts)).digest()
    value = (int.from_bytes(digest[:8], "big") >> 11) / _UINT53
    return min(max(value, _EDGE), 1.0 - _EDGE)


def delay(base: float, origin: str, seed: str, index: int, *, cap: float | None = None) -> float:
    """Seconds to wait before request `index` against `origin`, reproducible per input.

    Log-normal shifted above `base` and capped at `cap`. `base` is the site's own
    crawl-delay floor, so every result stays strictly longer than it and never
    under-reads robots.txt; the long right tail is what keeps the gaps from repeating.
    """
    if not math.isfinite(base) or base <= 0 or (cap is not None and not math.isfinite(cap)):
        raise ValueError("base must be a positive number of seconds")
    if index < 0:
        raise ValueError("index must not be negative")
    if not origin or not seed:
        raise ValueError("origin and seed are required for stable pacing")

    # Shifted log-normal, never clipped from below. Clamping at the floor parks a fifth
    # of the gaps on one identical number, and a repeated exact value is a stronger bot
    # tell than a fixed multiplier would be.
    offset = base * (MEDIAN_FACTOR * (COLD_START_FACTOR if index == 0 else 1.0) - 1.0)
    sampled = base + math.exp(NormalDist(math.log(offset), SIGMA).inv_cdf(_unit(seed, origin, str(index))))
    # The site floor outranks our own patience: a cap below crawl-delay is raised to it
    # rather than honoured, otherwise waiting less would break the crawl contract.
    ceiling = max(cap if cap is not None else ABSOLUTE_CAP, base)
    return min(ceiling, max(base, round(sampled, 6)))


def sequence(base: float, origin: str, seed: str, count: int, *, cap: float | None = None) -> tuple[float, ...]:
    """Consecutive `delay` values for one session, exposed so callers stop re-deriving keys."""
    if count < 1:
        raise ValueError("count must be at least 1")
    return tuple(delay(base, origin, seed, step, cap=cap) for step in range(count))


def max_inflight(protocol: str = "http/1.1") -> int | None:
    """Connections a browser holds open to one origin. None means the cap is gone.

    HTTP/1.1 gives 6. HTTP/2 multiplexes over a single connection, so callers must read
    None as "no socket budget to spread", never as "unlimited".
    """
    return HTTP2_SOCKET_LIMIT if protocol.replace("http/", "") .startswith("2") or protocol == "h2" else ORIGIN_SOCKET_LIMIT
