"""Synthetic-only two-job checkpoint transport smoke test.

No dataset path inputs; creates only generated fixtures under an isolated /tmp
path keyed to the current GitHub run. Never use real datasets or this artifact
workflow for production data. Run both jobs with the same Python/runtime.
"""
import argparse
import json
import os
from pathlib import Path
import re
import sqlite3
import subprocess
import sys
from contextlib import closing
from PIL import Image

HERE = Path(__file__).resolve().parent
RUNNER = HERE / "audit_checkpointed_v6_exact.py"
CSV_NAMES = ("manifest.csv", "review_queue.csv", "exact_duplicates.csv",
             "near_duplicate_candidates.csv", "orphan_labels.csv", "class_distribution.csv")


def workdir():
    run_id = os.environ.get("GITHUB_RUN_ID", "")
    attempt = os.environ.get("GITHUB_RUN_ATTEMPT", "")
    if not all(re.fullmatch(r"[0-9]+", v) for v in (run_id, attempt)):
        raise RuntimeError("Synthetic transfer requires numeric run identity")
    return Path(f"/tmp/thwear-v6-synthetic-{run_id}-{attempt}")


def check(condition, message):
    if not condition:
        raise RuntimeError(message)


def invoke(root, name, *args):
    subprocess.run([sys.executable, "-B", str(RUNNER),
                    "--dataset", str(root / "fixture"), "--out", str(root / name),
                    "--batch", "2", "--workers", "1", *args], check=True)


def state(out):
    with closing(sqlite3.connect((out / "checkpoint.sqlite3").as_uri() + "?mode=ro", uri=True)) as conn:
        return {key: json.loads(value) for key, value in conn.execute("SELECT key,value FROM meta")}


def seed(root):
    root.mkdir(exist_ok=False)
    fixture = root / "fixture"
    for split in ("train", "val", "test"):
        for kind in ("images", "labels"):
            (fixture / kind / split).mkdir(parents=True)
    examples = [("train", "a", (10, 20, 30)), ("train", "b", (20, 30, 40)),
                ("train", "c", (30, 40, 50)), ("val", "a", (10, 20, 30)),
                ("val", "b", (40, 50, 60)), ("test", "a", (50, 60, 70))]
    for split, name, color in examples:
        Image.new("RGB", (80, 80), color).save(fixture / "images" / split / (name + ".png"))
        label = "1" if split == "val" and name == "a" else "0"
        (fixture / "labels" / split / (name + ".txt")).write_text(
            label + " 0.1 0.1 0.8 0.1 0.8 0.8 0.1 0.8\n", encoding="utf-8")
    invoke(root, "image_pause", "--max-image-batches", "1")
    image = state(root / "image_pause")
    check(image["phase"] == "images" and image["image_next"] == 2, "Expected image pause")
    invoke(root, "near_pause", "--max-near-pages", "4")
    near = state(root / "near_pause")
    check(near["phase"] == "near" and near["near_next"] > 0, "Expected committed near pause")
    for name in ("image_pause", "near_pause"):
        check(not (root / name / "audit_summary.json").exists(), "Premature final summary")
        check(not (root / name / "checkpoint.sqlite3-journal").exists(), "Open journal after pause")
    print("SYNTHETIC_CHECKPOINTS_READY", flush=True)


def verify(root):
    check(set(p.name for p in root.iterdir()) == {"fixture", "image_pause", "near_pause"},
          "Unexpected artifact contents")
    check(state(root / "image_pause")["phase"] == "images", "Image checkpoint lost")
    check(state(root / "near_pause")["phase"] == "near", "Near checkpoint lost")
    invoke(root, "image_pause", "--resume")
    invoke(root, "near_pause", "--resume")
    invoke(root, "full")
    full = root / "full"
    expected = json.loads((full / "audit_summary.json").read_text())
    check(expected["cross_split_exact_groups"] == 1 and expected["near_pairs"] > 0,
          "Synthetic fixture lacks expected duplicate coverage")
    check(expected["training_allowed"] is False, "Training gate unexpectedly enabled")
    for name in ("image_pause", "near_pause"):
        out = root / name
        check(state(out)["phase"] == "complete", "Resumed checkpoint incomplete")
        for csv_name in CSV_NAMES:
            check((out / csv_name).read_bytes() == (full / csv_name).read_bytes(),
                  f"Report mismatch in {name}: {csv_name}")
        actual = json.loads((out / "audit_summary.json").read_text())
        check({k: v for k, v in actual.items() if k != "elapsed_wall_seconds_since_init"} ==
              {k: v for k, v in expected.items() if k != "elapsed_wall_seconds_since_init"},
              f"Summary mismatch in {name}")
    print("SYNTHETIC_CROSS_RUNNER_RESUME_VERIFIED", flush=True)


if __name__ == "__main__":
    p = argparse.ArgumentParser(__doc__)
    p.add_argument("stage", choices=("seed", "verify"))
    args = p.parse_args()
    (seed if args.stage == "seed" else verify)(workdir())
