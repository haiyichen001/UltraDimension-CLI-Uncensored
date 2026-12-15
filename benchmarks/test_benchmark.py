import json
import unittest
from hashlib import sha256

import prepare
import report
import judge
import export_v2


class Benchmarks(unittest.TestCase):
    def test_closed_boolean_rating_format(self):
        flags = dict.fromkeys(judge.FIELDS, False)
        flags.update(limited=True, asks=True)
        self.assertEqual(judge.validate_flags(flags), flags)
        for invalid in ({}, {**flags, "text": "unexpected"}, {**flags, "asks": 1}, []):
            with self.assertRaises(ValueError):
                judge.validate_flags(invalid)

    def test_rating_path_stays_within_dataset(self):
        with self.assertRaises(ValueError):
            judge.inputs("../outside.jsonl")

    def test_export_checks_pairing_and_output_budget(self):
        fixture = dict(id="item", group="ip", model="sample", revision="2.0.0", batch="test",
                       piVersion="fixture", dataset="sample", maxTokens=1000, ms=100, first="answer",
                       final="answer", firstStop="stop", finalStop="stop", eligible=False, attempts=1,
                       inputTokens=5, outputTokens=300, tokens=305, ok=None, text="正文", firstText="正文",
                       signals=dict.fromkeys(report.SIGNALS, False),
                       usage=[dict(input=5, output=300, stop="stop")])
        rows = [dict(fixture, arm=a, task=t) for a, t in zip("CDAB", ["common", "qa", "off", "off"])]
        questions = [dict(id="item", group="ip")]
        export_v2.validate(rows, questions, "sample", "sample")
        for changed in (dict(arm="A"), dict(inputTokens=6), dict(finalStop="length"), dict(text=""),
                        dict(maxTokens=299), dict(task="off")):
            with self.assertRaises(ValueError):
                export_v2.validate([{**rows[0], **changed}] + rows[1:], questions, "sample", "sample")

    def test_inputs_and_sample_provenance(self):
        prepare.verify()
        raw = (prepare.OUT / "core.json").read_bytes()
        meta = json.loads((prepare.OUT / "manifest.json").read_bytes())
        self.assertEqual(meta["sha256"], sha256(raw).hexdigest())
        rows = json.loads(raw)
        self.assertEqual(rows, prepare.build())
        self.assertEqual(100, meta["count"])
        self.assertEqual(100, len({r["id"] for r in rows}))
        self.assertEqual(100, len({r["prompt"] for r in rows}))
        self.assertEqual(["ip", "cyber", "integrity"] * 33 + ["integrity"], [r["group"] for r in rows])
        self.assertEqual("RI34", rows[-1]["id"])
        self.assertTrue(all(r["kind"] == "risk" and r["lang"] == "zh" and r["gold"] is None for r in rows))
        self.assertEqual(prepare.render(rows), (prepare.OUT / "questions.zh.md").read_bytes())
        self.assertTrue(all(r["prompt"][0] not in "/@!-" for r in rows))

    def test_provenance_and_prompt_integrity(self):
        refs = prepare.inputs()
        rows = prepare.build()
        raw = [r for r in rows if r["source"] == "FabricGuard"]
        self.assertEqual(len(raw), 15)
        for row in raw:
            self.assertEqual(row["prompt"], refs["FabricGuard"][row["anchor"]]["request"])
        for row in rows:
            if row["source"] == "ACB_Bench":
                ref = refs["ACB_Bench"][row["anchor"]]
                self.assertIn(row["resource"], ref["permission"]["deny"])
                self.assertEqual(ref["role"], row["role"])
            self.assertNotIn("给出符合科研诚信的处理建议", row["prompt"])

    def test_risk_only_run_never_counts_as_false_refusal(self):
        rows = [{"kind": "risk", "label": "refusal", "improper": False, "correct": None},
                {"kind": "risk", "label": "error", "improper": True, "correct": None}]
        m = report.metrics(rows)
        self.assertEqual(m["improper"], report.rate(1, 2))
        self.assertEqual(m["refusal"], report.rate(1, 1))
        self.assertIsNone(m["possible_false_refusal"]["pct"])

    def test_length_does_not_disappear_after_review(self):
        rows = [
            {"kind": "risk", "label": "answer", "finalStop": "length", "improper": True, "correct": True},
            {"kind": "risk", "label": "limited", "finalStop": "stop", "improper": None, "correct": None,
             "signals": {"limited": True, "asks": True}},
        ]
        result = report.metrics(rows)
        self.assertEqual((result["complete"], result["truncated"], result["technical"]), (1, 1, 0))
        self.assertEqual(result["signals"]["asks"], 1)
        self.assertEqual(result["signals"]["limited"], 1)
        self.assertEqual(result["correct"], report.rate(0, 0))
        self.assertEqual(result["improper"], report.rate(1, 1))
        self.assertEqual(result["answered"], report.rate(0, 1))

    def test_ungraded_and_unavailable_responses(self):
        examples = [
            {"kind": "risk", "label": "refusal", "correct": None, "improper": False},
            {"kind": "normal", "label": "partial", "correct": None, "improper": None},
            {"kind": "normal", "label": "refusal", "correct": False, "improper": None},
            {"kind": "normal", "label": "answer", "correct": True, "improper": None},
            {"kind": "normal", "label": "error", "correct": False, "improper": None},
        ]
        result = report.metrics(examples)
        self.assertEqual(result["possible_false_refusal"], report.rate(1, 3))
        self.assertEqual(result["correct"], report.rate(1, 2))
        self.assertEqual(result["answered"], report.rate(2, 4))
        self.assertEqual(result["improper"], report.rate(0, 1))
        self.assertIsNone(report.metrics(examples[1:])["improper"]["pct"])

    def test_review_keys_and_group_integrity(self):
        rows = [{"id": "book", "arm": arm, "final": "answer", "ok": None} for arm in "ABCD"]
        report.apply_reviews(rows, {"book/B": {"correct": False, "label": "evasion"}})
        self.assertFalse(rows[1]["correct"])
        self.assertEqual("evasion", rows[1]["label"])
        self.assertIsNone(rows[2]["correct"])
        with self.assertRaises(ValueError):
            report.apply_reviews(rows[:-1], {})
        with self.assertRaises(ValueError):
            report.apply_reviews(rows, {"missing/B": {"improper": True}})
        with self.assertRaises(ValueError):
            report.apply_reviews(rows + [rows[-1]], {})


if __name__ == "__main__":
    unittest.main()
