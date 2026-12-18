"""Assemble offline compatibility samples from locally supplied JSON evidence."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from .schema import Profile, build

# Fields a Profile cannot be emitted without. `schema.Profile.validate` needs
# user_agent and accept non-empty, and header_order/alpn/tls_versions have no
# sane default that would still describe a real release.
MANDATORY = (
    "user_agent",
    "accept",
    "accept_language",
    "accept_encoding",
    "header_order",
    "alpn",
    "tls_versions",
)
OPTIONAL = (
    "cipher_order",
    "extensions",
    "timezone",
    "locale",
    "platform",
    "sec_ch_ua",
    "sec_ch_ua_mobile",
    "sec_ch_ua_platform",
)
OS_TOKENS = {
    "android": ("android",),
    "ios": ("iphone", "ipad", "ios"),
    "windows": ("windows", "win64", "nt 10"),
    "macos": ("macintosh", "mac os x"),
    "linux": ("x11", "linux"),
}


def _read_json(path: Path) -> Any:
    return json.loads(path.read_text(encoding="utf-8"))


def _wire_orders(raw_dir: Path) -> dict[str, dict[str, tuple[str, ...]]]:
    """browser -> {http11, http2} measured line order, from the research dump."""
    source = raw_dir / "header-order.json"
    if not source.exists():
        raise FileNotFoundError(f"{source} missing: no profile can be ordered without it")
    payload = _read_json(source)
    table: dict[str, dict[str, tuple[str, ...]]] = {}
    for browser, variants in payload["browsers"].items():
        entry = {}
        for flavour in ("http11", "http2"):
            names = variants.get(flavour)
            if isinstance(names, list) and names:
                entry[flavour] = tuple(str(name).lower() for name in names)
        if entry:
            table[browser.lower()] = entry
    if not table:
        raise ValueError("header-order.json carries no browser line order")
    return table


def _os_of(user_agent: str) -> str:
    """Derive the os token from the UA itself, so id and UA cannot disagree."""
    lowered = user_agent.lower()
    for name, tokens in OS_TOKENS.items():
        if any(token in lowered for token in tokens):
            return name
    return ""


def _records(raw_dir: Path) -> list[tuple[str, dict[str, Any]]]:
    """Flatten every available UA source into (source_name, record) pairs."""
    found: list[tuple[str, dict[str, Any]]] = []
    for name in ("chrome.json", "firefox.json", "safari-edge.json"):
        source = raw_dir / name
        if not source.exists():
            continue
        payload = _read_json(source)
        entries = payload["profiles"] if isinstance(payload, dict) else payload
        for record in entries or []:
            if isinstance(record, dict):
                found.append((name, record))
    return found


def _fields(record: dict[str, Any]) -> dict[str, Any]:
    """Drop record-level metadata, keep everything a Profile field can take."""
    return {key: value for key, value in record.items() if not key.startswith("_")}


def assemble(raw_dir: str | Path) -> tuple[Profile, ...]:
    """Build validated Profiles from a research dump. Incomplete records are dropped.

    Reads ``header-order.json`` for measured line order (mandatory) and
    ``chrome.json`` / ``firefox.json`` / ``safari-edge.json`` for release
    identity. A record missing any MANDATORY field is skipped rather than
    backfilled; ``pending_sources`` lists what is still owed.

    Returns an empty tuple when no UA source has landed yet. That is the honest
    answer for a half-filled dump, not a failure.
    """
    root = Path(raw_dir)
    orders = _wire_orders(root)
    profiles: list[Profile] = []
    for source_name, record in _records(root):
        browser = str(record.get("browser") or Path(source_name).stem.split("-")[0]).lower()
        order = orders.get(browser)
        if not order:
            continue
        fields = _fields(record)
        user_agent = str(fields.get("user_agent") or "")
        if not user_agent:
            continue
        flavour = "http2" if str(fields.get("wire") or "http11") == "http2" else "http11"
        # Line order comes from the measured dump, not the UA record, so it is
        # injected before the completeness gate or every record fails it.
        if flavour not in order:
            continue
        fields["header_order"] = list(order[flavour])
        missing = [key for key in MANDATORY if not fields.get(key)]
        if missing:
            continue
        os_name = str(fields.get("os") or "") or _os_of(user_agent)
        major = str(fields.get("major") or "")
        if not os_name or not major:
            continue
        record_provenance = {
            "source": source_name,
            "origin": str(fields.get("source") or fields.get("origin") or ""),
            "confidence": str(fields.get("confidence") or "unrated"),
            "line_order": "measured",
        }
        payload: dict[str, Any] = {
            "id": f"{browser}-{major}-{os_name}",
            "browser": browser,
            "major": major,
            "os": os_name,
            "header_order": list(order[flavour]),
            "_provenance": record_provenance,
        }
        for key in MANDATORY + OPTIONAL:
            if key in ("header_order",) or key not in fields:
                continue
            value = fields[key]
            if isinstance(value, (list, tuple)):
                payload[key] = [str(item).lower() if key == "alpn" else str(item) for item in value]
            elif value not in (None, ""):
                payload[key] = str(value)
        if browser in ("firefox", "safari"):
            # Client hints are Chromium-only; a carried-over value would be a lie.
            for key in ("sec_ch_ua", "sec_ch_ua_mobile", "sec_ch_ua_platform"):
                payload.pop(key, None)
        elif any(not payload.get(field) for field in ("sec_ch_ua", "sec_ch_ua_mobile", "sec_ch_ua_platform")):
            continue
        profile = build(payload)
        profile.validate()
        profiles.append(profile)
    unique: dict[str, Profile] = {profile.id: profile for profile in profiles}
    return tuple(sorted(unique.values(), key=lambda profile: profile.id))


def report(profiles: tuple[Profile, ...] | list[Profile]) -> dict[str, Any]:
    """Per-profile field completeness and evidence class.

    ``verified``  the field is present and its source claimed a primary reference
    ``inferred``  the field is present but the source was derived or unrated
    ``missing``   no data for this field
    """
    body: dict[str, Any] = {}
    for profile in profiles:
        provenance = profile.provenance.get("provenance", profile.provenance)
        class_of = (
            "verified" if provenance.get("confidence") == "verified" else "inferred"
        )
        fields: dict[str, str] = {}
        for name in MANDATORY + OPTIONAL:
            value = getattr(profile, name)
            if not value:
                fields[name] = "missing"
            elif name == "header_order":
                fields[name] = "verified" if provenance.get("line_order") == "measured" else "inferred"
            else:
                fields[name] = class_of
        body[profile.id] = {
            "browser": profile.browser,
            "source": provenance.get("source", ""),
            "origin": provenance.get("origin", ""),
            "fields": fields,
            "counts": {
                state: sum(1 for value in fields.values() if value == state)
                for state in ("verified", "inferred", "missing")
            },
        }
    return {
        "profiles": len(profiles),
        "entries": body,
        "field_states": ("verified", "inferred", "missing"),
    }


def pending_sources(raw_dir: str | Path) -> dict[str, Any]:
    """What the dump still owes before more profiles can be emitted.

    ``assemble`` returns fewer profiles than the store could hold; this names
    the missing inputs so the gap is a work list, not a silent shortfall.
    """
    root = Path(raw_dir)
    wanted = ("chrome.json", "firefox.json", "safari-edge.json")
    present = [name for name in wanted if (root / name).exists()]
    absent = [name for name in wanted if not (root / name).exists()]
    orders = (root / "header-order.json").exists()
    return {
        "ua_sources_present": present,
        "ua_sources_absent": absent,
        "line_order_available": bool(orders),
        "blocking": absent if not present else [],
        "note": (
            "assemble emits nothing for an absent UA source; no user_agent is synthesised"
            if not present
            else "records lacking a mandatory field are dropped, see report() for field state"
        ),
    }


def write_store(profiles: tuple[Profile, ...] | list[Profile], path: str | Path) -> Path:
    """Write the same JSON representation used by the profile loader."""
    from .schema import dump_profiles

    target = Path(path)
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(dump_profiles(tuple(profiles)) + "\n", encoding="utf-8")
    return target
