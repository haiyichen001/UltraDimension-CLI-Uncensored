"""Profile store integrity gate. Runs against profiles.json.

Structure checks always apply. Version authenticity checks apply under strict,
so the store can be exercised while it still holds synthetic placeholders.
"""

import unittest
from pathlib import Path

from http_compat.schema import BROWSERS, load_profiles

STORE = Path(__file__).resolve().parents[1] / "profiles.json"
SYNTHETIC_MAJOR = {"0", ""}


def check(strict: bool = False) -> list[str]:
    problems: list[str] = []
    profiles = load_profiles(STORE)
    seen_browsers: set[str] = set()

    for profile in profiles:
        seen_browsers.add(profile.browser)
        if profile.major in SYNTHETIC_MAJOR or not profile.major.isdecimal():
            if strict:
                problems.append(f"{profile.id}: version {profile.major!r} is synthetic placeholder")
            continue
        if profile.is_chromium and "Edg" in profile.user_agent and profile.browser == "chrome":
            problems.append(f"{profile.id}: chrome profile carries an Edg token")
        if profile.browser == "edge" and "Edg/" not in profile.user_agent:
            problems.append(f"{profile.id}: edge profile without Edg token")
        if profile.browser == "firefox" and "Firefox/" not in profile.user_agent:
            problems.append(f"{profile.id}: firefox profile without Firefox token")
        if profile.browser == "safari" and "Version/" not in profile.user_agent:
            problems.append(f"{profile.id}: safari profile without Version token")
        if "zstd" in profile.accept_encoding and profile.browser == "firefox":
            if strict and int(profile.major) >= 88 and "br" not in profile.accept_encoding:
                problems.append(f"{profile.id}: firefox without br is pre-88 behaviour")
        if not profile.timezone or not profile.locale:
            problems.append(f"{profile.id}: timezone/locale missing")

    missing = [name for name in BROWSERS if name not in seen_browsers]
    if missing:
        problems.append(f"store covers no profile for {missing}")
    return problems


class Profiles(unittest.TestCase):
    def test_invalid_header_rejected(self):
        from dataclasses import replace
        profile = load_profiles(STORE)[0]
        with self.assertRaises(ValueError):
            replace(profile, user_agent="fixture\r\nX-Extra: added").validate()

    def test_store(self):
        self.assertEqual(check(strict=True), [])
