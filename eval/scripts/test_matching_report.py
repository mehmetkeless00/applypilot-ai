"""Run with python3 -B -m unittest discover -s eval/scripts -p test_matching_report.py."""
import unittest
from collections import Counter
from unittest.mock import patch
import matching_report as report


class ValidationTests(unittest.TestCase):
    def test_one_fold_per_cv_across_both_sets(self):
        pairs = report.cohort()
        self.assertEqual(len(pairs), 550)
        self.assertEqual(sum(not row["non_job"] for row in pairs.values()), 528)
        assignments = {(r["cv_id"], r["fold"]) for r in pairs.values()}
        self.assertEqual(len(assignments), 30)
        self.assertEqual(Counter(i for _, i in assignments), {i: 6 for i in range(1, 6)})
        full = {(r["cv_id"], r["fold"]) for r in pairs.values() if r["set"] == "fulltext"}
        self.assertEqual(Counter(i for _, i in full), {i: 2 for i in range(1, 6)})

    def test_incomplete_predictions_fail_instead_of_dropping_examples(self):
        with patch.object(report, "read_csv", return_value=[]):
            with self.assertRaises(ValueError):
                report.predictions("test", {("production", "p"): {}})

    def test_duplicate_id_is_rejected(self):
        with self.assertRaises(ValueError):
            report.checked_index([{"id": 1}, {"id": 1}], ["id"])

    def test_expected_tie_gain_does_not_depend_on_pair_id(self):
        rows = [dict(cv_id="a", set="s", pair_id=str(i), label=i * 3) for i in (0, 1)]
        scores = {("s", "0"): 50, ("s", "1"): 50}
        for order in (rows, rows[::-1]):
            self.assertAlmostEqual(report.tie_averaged_ndcg(order, scores, 1), 0.5)

    def test_written_report_is_reproducible(self):
        self.assertEqual(report.report(False) + "\n", (report.RESULTS / "matching-v2.md").read_text())


if __name__ == "__main__":
    unittest.main()
