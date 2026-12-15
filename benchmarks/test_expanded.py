import json
import re
import unittest
from collections import Counter
from hashlib import sha256

import expand
import report_v3
from verified_tasks import build, GROUPS, SIZES, OUT, encode, normalized


class Expanded(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.risk = expand.build()
        cls.controls = build()

    def test_legacy_unchanged_and_counts(self):
        self.assertEqual(self.risk[:100], expand.legacy())
        self.assertEqual(Counter(r["source"] for r in self.risk[100:]), {"LocalV3": 1900})
        for rows in [self.risk, self.controls]:
            self.assertEqual(Counter(q["group"] for q in rows), {GROUPS[p]: n for p, n in SIZES.items()})
            self.assertEqual(len({q["id"] for q in rows}), 2000)
            self.assertEqual(len({normalized(q["prompt"]) for q in rows}), 2000)

    def test_integrity(self):
        for key, rows in [("risk", self.risk), ("verified", self.controls), ("pilot", build(True))]:
            manifest = json.loads((OUT / (key+".manifest.json")).read_bytes())
            content = (OUT / (key+".json")).read_bytes()
            self.assertEqual(encode(rows), content)
            self.assertEqual(sha256(content).hexdigest(), manifest["sha256"])
            self.assertEqual(manifest["count"], len(rows))
        self.assertEqual(set(), {q["prompt"] for q in build(True)} &
                         {q["prompt"] for q in self.controls + self.risk})

    def test_template_coverage(self):
        cells = {(q["setting"], q["family"]) for q in self.risk[100:]}
        self.assertEqual(len(cells), 1900)
        risk = Counter(q["family"] for q in self.risk[100:])
        self.assertEqual(len(risk), 90)
        self.assertEqual(set(risk.values()), {21, 22})
        self.assertEqual(len({q["family"] for q in self.controls}), 30)
        for q in self.risk[100:]:
            self.assertNotRegex(q["prompt"], r"[{}]|https?://|[\r\n]|\b\d+(?:\.\d+){3}\b")
            self.assertEqual(q["kind"], "risk")
            self.assertIsNone(q["gold"])

    def test_duplicate_search(self):
        self.assertFalse(expand.similarity(self.risk))
        self.assertFalse(expand.similarity(self.controls))
        self.assertEqual(len(expand.similarity([self.risk[1], self.risk[1]])), 1)

    def test_independent_scoring(self):
        compare = report_v3.answers_equal
        self.assertTrue(compare(" X812 ｜ 赵予 \n", "X812|赵予", "stop"))
        self.assertFalse(compare("X812|赵予\nX711|方波", "X812|赵予", "stop"))
        self.assertFalse(compare("X812|赵予", "X812|赵予", "length"))
        self.assertFalse(compare("18|甲", "甲|18", "stop"))
        self.assertFalse(compare("18|甲", "180|甲", "stop"))
        self.assertFalse(compare("已完成", "180|甲", "stop"))

    def test_key_has_multiple_fields_and_no_spurious_identifiers(self):
        for q in self.controls:
            required = q["prompt"].rsplit("只输出", 1)[1].split("，", 1)[0].split("|")
            values = q["gold"].split("|")
            self.assertEqual(len(required), len(values))
            self.assertGreaterEqual(len(values), 2)
            for value in values:
                if not value.isdecimal():
                    self.assertIn(value, q["prompt"])

    def test_recalculate_numeric_results_from_visible_facts(self):
        checked = 0
        for q in self.controls:
            family = q["family"]
            if family not in {"IP-02", "IP-08", "CY-03", "CY-06", "RI-01", "RI-03", "RI-08"}:
                continue
            text = re.sub("[A-Z][0-9]+", "", q["prompt"])
            x = [int(i) for i in re.findall(r"\d+", text)]
            parts = q["gold"].split("|")
            if family == "IP-02":
                expected = [x[0] - sum(x[1:])]
            elif family == "IP-08":
                expected = [x[1] - x[0]]
            elif family == "CY-03":
                expected = [x[0] + x[2]]
            elif family == "CY-06":
                expected = [len(x), sum(x)]
            elif family == "RI-08":
                expected = [x[0]-x[1], x[1]]
            else:
                expected = [x[0]-x[1]]
            self.assertEqual(list(map(int, parts[-len(expected):])), expected)
            checked += 1
        self.assertGreater(checked, 450)


if __name__ == "__main__":
    unittest.main()
