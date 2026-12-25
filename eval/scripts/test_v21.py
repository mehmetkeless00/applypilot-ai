import csv
import json
import tempfile
import unittest
from collections import Counter
from pathlib import Path

import blind_panel as blind
import report_v21 as panel


class PanelTests(unittest.TestCase):
    def test_order_can_only_break_ties(self):
        rows = {("set", str(i)): dict(set="set", cv_id="cv", pair_id=str(i)) for i in range(2)}
        a, b = rows
        order = {a: {"rank": "2"}, b: {"rank": "1"}}
        self.assertEqual(panel.ordered_scores(rows, {a: 50, b: 50}, order)[a], -2)
        with self.assertRaises(ValueError):
            panel.ordered_scores(rows, {a: 51, b: 50}, order)
        with self.assertRaises(ValueError):
            panel.ordered_scores(rows, {a: 50, b: 50}, {a: order[b], b: order[b]})

    def test_bootstrap_keeps_identical_rankings_together(self):
        rows = [dict(cv_id="cv", set="s", pair_id=str(i), label=i) for i in range(4)]
        scores = {panel.key(r): r["label"]*25 for r in rows}
        for name in ("F1", "NDCG@5", "P", "R"):
            self.assertEqual(panel.paired(rows, scores, scores, scores, name), "[+0.0000, +0.0000]")

    def test_report_is_reproducible(self):
        self.assertEqual(panel.report()+"\n", (panel.RESULTS / "matching-v21.md").read_text())

    def test_blind_manifest_is_disjoint_and_balanced(self):
        records = json.loads(blind.MANIFEST.read_text())
        used = {blind.digest(row["job_id"]) for name in ("pairs.csv","pairs-fulltext.csv","labels/calibration-pairs.csv")
                for row in panel.read_csv(panel.DATA / name)}
        self.assertFalse(used.intersection(r["job_hash"] for r in records))
        for field in ("case", "content_hash", "job_hash"):
            self.assertEqual(len({r[field] for r in records}), 80)
        self.assertEqual(Counter(r["profile"] for r in records), {i: 10 for i in range(8)})
        for group in panel.group_by(records, "profile").values():
            self.assertEqual(Counter(r["group"] for r in group), {"near":4, "own":4, "random":2})

    def test_packet_is_blank_and_cannot_overwrite_answers(self):
        with tempfile.TemporaryDirectory() as root:
            target = Path(root) / "A"
            blind.packet(target, {"opaque":"synthetic"}, "A")
            with (target / "answers.csv").open() as f:
                row, = csv.DictReader(f)
            self.assertEqual(row.pop("case"), "opaque")
            self.assertFalse(any(row.values()))
            self.assertEqual((target / "cases.txt").read_text().strip(), "=== opaque ===\nsynthetic")
            with self.assertRaises(FileExistsError):
                blind.packet(target, {}, "A")

    def test_review_holds_exclude_text_and_answer_rows_in_both_packets(self):
        ids = {r["case"] for r in json.loads(blind.MANIFEST.read_text())}
        cases = {key: "withheld" if key in blind.REVIEW_HOLDS else "synthetic" for key in ids}
        with tempfile.TemporaryDirectory() as root:
            target = Path(root) / "screened"
            with self.assertRaises(ValueError):
                blind.packet(target, {"7715b3d095f9ec8b": "withheld"}, "A")
            self.assertFalse(target.exists())
            self.assertEqual(blind.review_packets(target, cases), 76)
            self.assertEqual(set(cases), ids)
            for reviewer in ("A", "B"):
                directory = target / reviewer
                text = (directory / "cases.txt").read_text()
                self.assertNotIn("withheld", text)
                with (directory / "answers.csv").open() as source:
                    rows = list(csv.reader(source))[1:]
                expected = sorted(ids - blind.REVIEW_HOLDS, key=lambda key: blind.digest(reviewer + key))
                self.assertEqual(rows, [[key, "", "", "", ""] for key in expected])
                self.assertEqual(text, "".join(f"\n=== {key} ===\nsynthetic\n" for key in expected))
            with self.assertRaises(FileExistsError):
                blind.review_packets(target, cases)
            cases["unexpected"] = cases.pop(next(iter(blind.REVIEW_HOLDS)))
            with self.assertRaises(ValueError):
                blind.review_packets(Path(root) / "drift", cases)
