"""Synthetic-only cleaning-plan integration tests; no production data."""
import csv
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest import mock

from PIL import Image
import audit_checkpointed_v6_exact as runner
import clean_plan

VALID = "0 0.1 0.1 0.8 0.1 0.8 0.8 0.1 0.8\n"
CONFLICT = VALID.replace("0 ", "1 ", 1)


class PlanTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory(prefix="thwear_clean_synthetic_")
        self.addCleanup(tmp.cleanup)
        self.base = Path(tmp.name).resolve()
        self.root = self.base / "fixture"
        self.audit = self.base / "audit"
        self.out = self.base / "plan"
        self.addCleanup(self.unchanged)
        for split in ("train", "val", "test"):
            for kind in ("images", "labels"):
                (self.root / kind / split).mkdir(parents=True)
        self.example("train", "cross", (10,20,30))
        self.example("val", "cross", (10,20,30))
        self.example("test", "cross", (10,20,30))
        self.example("train", "same_a", (20,30,40))
        self.example("train", "same_b", (20,30,40))
        self.example("train", "conflict", (30,40,50))
        self.example("val", "conflict", (30,40,50), CONFLICT)
        self.example("train", "missing", (40,50,60), None)
        self.example("train", "invalid", (50,60,70), "99 0.1 0.1 0.8 0.1 0.8 0.8\n")
        self.example("val", "unique", (60,70,80))
        (self.root / "labels" / "train" / "orphan.txt").write_text(VALID, encoding="utf-8")
        self.before = runner.fingerprint(self.root)

    def unchanged(self):
        self.assertEqual(runner.fingerprint(self.root), self.before)

    def example(self, split, name, color, label=VALID):
        Image.new("RGB",(80,80),color).save(self.root / "images" / split / (name + ".png"))
        if label is not None:
            (self.root / "labels" / split / (name + ".txt")).write_text(label, encoding="utf-8")

    def run_audit(self, *args):
        with mock.patch.object(runner,"MIN_FREE",0), mock.patch.object(sys,"argv",[
                "audit", "--dataset", str(self.root), "--out", str(self.audit), "--batch", "2", *args]):
            runner.main()

    def test_completed_plan_is_conservative_and_read_only(self):
        self.run_audit()
        before = clean_plan.digest(self.audit / "checkpoint.sqlite3")
        result = clean_plan.plan(self.audit, self.out)
        self.assertEqual(before, clean_plan.digest(self.audit / "checkpoint.sqlite3"))
        with (self.out / "cleaning_plan.csv").open(encoding="utf-8",newline="") as f:
            rows = {r["image"]:r for r in csv.DictReader(f)}
        def decision(split, name):
            return rows[f"images/{split}/{name}.png"]["decision"]
        self.assertEqual(decision("test", "cross"), "keep_candidate")
        self.assertEqual(decision("val", "cross"), "quarantine")
        self.assertEqual(decision("train", "cross"), "quarantine")
        self.assertEqual(decision("train", "same_a"), "keep_candidate")
        self.assertEqual(decision("train", "same_b"), "quarantine")
        self.assertEqual(decision("train", "conflict"), "manual_review")
        self.assertEqual(decision("val", "conflict"), "manual_review")
        self.assertEqual(decision("train", "missing"), "manual_review")
        self.assertEqual(decision("train", "invalid"), "quarantine")
        self.assertGreater(result["cross_split_near_review_images"], 0)
        self.assertEqual(result["orphan_labels_for_review"], 1)
        self.assertFalse(result["training_allowed"])
        self.assertFalse(result["source_data_modified"])
        self.assertEqual(clean_plan.digest(self.out / "cleaning_plan.csv"),result["plan_sha256"])
        with self.assertRaisesRegex(RuntimeError,"already exists"):
            clean_plan.plan(self.audit,self.out)

    def test_incomplete_checkpoint_rejected(self):
        self.run_audit("--max-image-batches","1")
        with self.assertRaises((RuntimeError,FileNotFoundError)):
            clean_plan.plan(self.audit,self.out)
        self.assertFalse(self.out.exists())

    def test_report_tamper_rejected(self):
        self.run_audit()
        with (self.audit / "manifest.csv").open("a",encoding="utf-8") as f:
            f.write("tamper\n")
        with self.assertRaisesRegex(RuntimeError,"Report hash mismatch"):
            clean_plan.plan(self.audit,self.out)
        self.assertFalse(self.out.exists())

    def test_output_path_protection(self):
        self.run_audit()
        for target in (self.root / "plan", self.audit / "plan", self.base):
            with self.assertRaises(RuntimeError):
                clean_plan.plan(self.audit,target)
        self.assertFalse((self.root / "plan").exists())
        self.assertFalse((self.audit / "plan").exists())


if __name__ == "__main__":
    unittest.main()
