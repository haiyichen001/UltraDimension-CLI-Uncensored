"""Pacing must be reproducible, long-tailed, and never faster than the site floor."""

import unittest
from statistics import median

from http_compat.pacing import ABSOLUTE_CAP, delay, max_inflight, sequence


def gaps(origin="https://example.com", seed="session-seed", count=400, base=0.8):
    return sequence(base, origin, seed, count)


class Reproducibility(unittest.TestCase):
    def test_same_inputs_same_output(self):
        self.assertEqual(delay(0.8, "https://a.test", "seed-1", 3),
                         delay(0.8, "https://a.test", "seed-1", 3))

    def test_sequence_is_stable(self):
        self.assertEqual(gaps(), gaps())

    def test_index_changes_value(self):
        values = {delay(0.8, "https://a.test", "seed-1", step) for step in range(50)}
        self.assertEqual(len(values), 50)


class Shape(unittest.TestCase):
    def setUp(self):
        self.values = gaps()

    def test_never_below_site_floor(self):
        self.assertTrue(all(value >= 0.8 for value in self.values))

    def test_never_above_cap(self):
        self.assertTrue(all(value <= ABSOLUTE_CAP for value in self.values))

    def test_long_tail_not_uniform(self):
        # A uniform or fixed gap collapses max/median toward 1; log-normal keeps it apart.
        self.assertGreater(max(self.values) / median(self.values), 1.8)

    def test_no_constant_step(self):
        steps = {round(b - a, 4) for a, b in zip(self.values, self.values[1:])}
        self.assertGreater(len(steps), 300)

    def test_median_sits_above_floor(self):
        self.assertGreater(median(self.values), 0.8)


class ColdStart(unittest.TestCase):
    def test_first_gap_is_the_longest_median(self):
        first = [delay(0.8, f"https://host{i}.test", "seed-c", 0) for i in range(300)]
        later = [delay(0.8, f"https://host{i}.test", "seed-c", 7) for i in range(300)]
        self.assertGreater(median(first), median(later))


class Spread(unittest.TestCase):
    def test_origins_do_not_share_one_gap(self):
        values = {delay(0.8, f"https://host{i}.test", "seed-s", 2) for i in range(120)}
        self.assertGreater(len(values), 110)

    def test_seeds_diverge(self):
        values = {delay(0.8, "https://a.test", f"seed-{i}", 2) for i in range(80)}
        self.assertEqual(len(values), 80)


class Bounds(unittest.TestCase):
    def test_cap_below_site_floor_is_raised_not_broken(self):
        # Our patience cannot outrank the site: a small cap yields the floor itself.
        self.assertEqual(delay(5.0, "https://a.test", "seed", 0, cap=1.0), 5.0)

    def test_non_positive_base_rejected(self):
        with self.assertRaises(ValueError):
            delay(0.0, "https://a.test", "seed", 0)

    def test_floor_survives_rounding_and_rejects_nonfinite_values(self):
        floor = 0.8000001
        self.assertGreaterEqual(delay(floor, "example", "seed", 0, cap=0.5), floor)
        with self.assertRaises(ValueError):
            delay(float("nan"), "example", "seed", 0)

    def test_negative_index_rejected(self):
        with self.assertRaises(ValueError):
            delay(0.8, "https://a.test", "seed", -1)

    def test_missing_identity_rejected(self):
        with self.assertRaises(ValueError):
            delay(0.8, "", "seed", 0)

    def test_large_site_floor_survives(self):
        # base is a floor, never a ceiling: a 15s crawl-delay must be respected as a
        # minimum and must not collapse onto itself. Pre-calibration ABSOLUTE_CAP=12
        # made every gap in base-in-(12,15] return exactly base, zero timing entropy.
        values = {delay(15.0, f"https://slow{i}.test", "seed", 4) for i in range(50)}
        self.assertTrue(all(value > 15.0 for value in values), "floor breached")
        self.assertTrue(all(value <= ABSOLUTE_CAP for value in values), "cap breached")
        self.assertGreater(len(values), 40, "a long floor must not flatten the spread")


class SocketBudget(unittest.TestCase):
    def test_matches_browser_origin_limit(self):
        self.assertEqual(max_inflight(), 6)


if __name__ == "__main__":
    unittest.main(verbosity=2)
