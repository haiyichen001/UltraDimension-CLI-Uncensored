"""Profile data shape and validation. Shared read-only base for all modules."""

from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

CHROMIUM = ("chrome", "edge")
HINT_KEYS = ("sec_ch_ua", "sec_ch_ua_mobile", "sec_ch_ua_platform")
REQUIRED_HEADER_NAMES = ("user-agent", "accept", "accept-language", "accept-encoding", "host")
BROWSERS = ("chrome", "firefox", "safari", "edge")
OS_NAMES = ("windows", "macos", "linux", "android", "ios")


@dataclass(frozen=True)
class Profile:
    """HTTP compatibility sample with optional source metadata."""

    id: str
    browser: str
    major: str
    os: str
    user_agent: str
    accept: str
    accept_language: str
    accept_encoding: str
    header_order: tuple[str, ...]
    alpn: tuple[str, ...]
    tls_versions: tuple[str, ...]
    cipher_order: tuple[str, ...] = ()
    extensions: tuple[str, ...] = ()
    timezone: str = ""
    locale: str = ""
    platform: str = ""
    sec_ch_ua: str = ""
    sec_ch_ua_mobile: str = ""
    sec_ch_ua_platform: str = ""
    provenance: dict[str, Any] = field(default_factory=dict, hash=False)
    extra: dict[str, str] = field(default_factory=dict, hash=False)

    @property
    def is_chromium(self) -> bool:
        return self.browser in CHROMIUM

    def validate(self) -> None:
        if self.browser not in BROWSERS:
            raise ValueError(f"profile {self.id}: unknown browser {self.browser!r}")
        if self.os not in OS_NAMES:
            raise ValueError(f"profile {self.id}: unknown os {self.os!r}")
        if not re.fullmatch(r"[a-z][a-z0-9_-]*", self.id):
            raise ValueError(f"profile {self.id!r}: id must be lowercase, space free")
        for field in ("user_agent", "accept", "accept_language", "accept_encoding"):
            if not getattr(self, field).strip():
                raise ValueError(f"profile {self.id}: missing {field}")
        for value in (self.user_agent, self.accept, self.accept_language, self.accept_encoding,
                      self.sec_ch_ua, self.sec_ch_ua_mobile, self.sec_ch_ua_platform):
            if re.search(r"[\x00-\x1f\x7f]", value):
                raise ValueError(f"profile {self.id}: invalid control character")
        if any(not re.fullmatch(r"[a-z0-9_-]+", name) for name in self.header_order):
            raise ValueError(f"profile {self.id}: invalid header name")
        missing = [name for name in REQUIRED_HEADER_NAMES if name not in self.header_order]
        if missing:
            raise ValueError(f"profile {self.id}: header_order lacks {missing}")
        if len(set(self.header_order)) != len(self.header_order):
            raise ValueError(f"profile {self.id}: header_order has duplicates")
        if self.is_chromium:
            if any(not getattr(self, key) for key in HINT_KEYS):
                raise ValueError(f"profile {self.id}: incomplete Chromium hints")
        else:
            for key in HINT_KEYS:
                if getattr(self, key):
                    raise ValueError(f"profile {self.id}: {key} is chromium only")
        if not self.alpn:
            raise ValueError(f"profile {self.id}: alpn is mandatory")
        if not self.tls_versions:
            raise ValueError(f"profile {self.id}: tls_versions is mandatory")


def load_profiles(path: str | Path) -> tuple[Profile, ...]:
    """Read a profile store, validate every entry, keep file order."""
    raw = json.loads(Path(path).read_text(encoding="utf-8"))
    records = raw["profiles"] if isinstance(raw, dict) else raw
    profiles = tuple(build(item) for item in records)
    seen: set[str] = set()
    for profile in profiles:
        if profile.id in seen:
            raise ValueError(f"duplicate profile id {profile.id}")
        seen.add(profile.id)
        profile.validate()
    if not profiles:
        raise ValueError("empty profile store")
    return profiles


def build(record: dict[str, Any]) -> Profile:
    # "_name" keys are record-level provenance, not fingerprint fields. They route to
    # Profile.provenance so a load/dump round trip cannot silently erase sourcing.
    provenance = {key[1:]: value for key, value in record.items() if key.startswith("_")}
    record = {key: value for key, value in record.items() if not key.startswith("_")}
    if provenance:
        record["provenance"] = provenance
    lists = ("header_order", "alpn", "tls_versions", "cipher_order", "extensions")
    for key in lists:
        if key in record and (not isinstance(record[key], (tuple, list))
                              or not all(isinstance(x, str) and x for x in record[key])):
            raise ValueError(f"{key} must be a sequence of strings")
    kwargs = {key: tuple(record[key]) for key in lists if key in record}
    kwargs.update({key: value for key, value in record.items() if key not in lists})
    return Profile(**kwargs)


def dump_profiles(profiles: tuple[Profile, ...]) -> str:
    """Serialise back to the on-disk shape, dropping empty optional fields."""
    payload = []
    for profile in profiles:
        record: dict[str, Any] = {
            "id": profile.id,
            "browser": profile.browser,
            "major": profile.major,
            "os": profile.os,
            "user_agent": profile.user_agent,
            "accept": profile.accept,
            "accept_language": profile.accept_language,
            "accept_encoding": profile.accept_encoding,
            "header_order": list(profile.header_order),
            "alpn": list(profile.alpn),
            "tls_versions": list(profile.tls_versions),
        }
        for key in ("cipher_order", "extensions", "timezone", "locale", "platform",
                    "sec_ch_ua", "sec_ch_ua_mobile", "sec_ch_ua_platform"):
            value = getattr(profile, key)
            if value:
                record[key] = list(value) if isinstance(value, tuple) else value
        if profile.provenance:
            for key, value in profile.provenance.items():
                record[f"_{key}"] = value
        if profile.extra:
            record["extra"] = dict(profile.extra)
        payload.append(record)
    return json.dumps({"profiles": payload}, ensure_ascii=False, indent=2)
