"""Create a conservative, non-destructive cleaning plan from a complete V6 audit.

Run only in a private CPU workspace for real data. Never upload real reports,
plans or checkpoints to a public CI artifact. No images/labels are edited,
deleted, copied or relabeled by this command, and training remains blocked.
"""
import argparse
import csv
import hashlib
import json
from collections import Counter, defaultdict
from contextlib import closing
from pathlib import Path, PurePosixPath
import sqlite3
import stat

REPORTS = {"manifest.csv", "review_queue.csv", "exact_duplicates.csv",
           "near_duplicate_candidates.csv", "orphan_labels.csv", "class_distribution.csv"}
PRIORITY = {"test": 0, "val": 1, "train": 2}


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


def plain_file(path):
    st = path.lstat()
    require(stat.S_ISREG(st.st_mode) and not getattr(st, "st_file_attributes", 0) & 0x400,
            f"Non-regular checkpoint input: {path.name}")
    return path


def digest(path):
    h = hashlib.sha256()
    with plain_file(path).open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def disjoint(a, b):
    return a != b and a not in b.parents and b not in a.parents


def valid_key(key, kind, split):
    path = PurePosixPath(key)
    return (not path.is_absolute() and len(path.parts) >= 3 and
            path.parts[:2] == (kind, split) and ".." not in path.parts and
            "\\" not in key and ":" not in key and path.as_posix() == key)


def plan(audit_dir, out_dir):
    audit_arg, out_arg = Path(audit_dir), Path(out_dir)
    require(not audit_arg.is_symlink(), "Audit directory must not be a symlink")
    audit_dir, out_dir = audit_arg.resolve(), out_arg.resolve()
    require(audit_dir.is_dir() and disjoint(audit_dir, out_dir), "Unsafe output location")
    require(not out_arg.exists() and not out_arg.is_symlink(), "Output already exists")
    summary = json.loads(plain_file(audit_dir / "audit_summary.json").read_text(encoding="utf-8"))
    require(summary.get("checkpoint_schema") == 5 and summary.get("near_candidate_scan_complete") is True and
            summary.get("status") == "audit_complete_review_required" and summary.get("polygon_geometry_checked") is True,
            "Completed revision 5 audit required")
    source = Path(summary["source"])
    require(source.is_absolute() and disjoint(source.resolve(), out_dir), "Output overlaps source")
    require(set(summary.get("report_hashes", {})) == REPORTS, "Unexpected report set")
    for name, expected in summary["report_hashes"].items():
        require(digest(audit_dir / name) == expected, f"Report hash mismatch: {name}")
    require(summary["manifest_sha256"] == summary["report_hashes"]["manifest.csv"], "Manifest hash mismatch")
    dbfile = plain_file(audit_dir / "checkpoint.sqlite3")
    # A completed immutable checkpoint is required. Never recover or write to it.
    require(not (audit_dir / "checkpoint.sqlite3-journal").exists() and not (audit_dir / "checkpoint.sqlite3-wal").exists(),
            "Checkpoint has an active journal")
    with closing(sqlite3.connect(dbfile.as_uri() + "?mode=ro", uri=True)) as db:
        meta = {k: json.loads(v) for k, v in db.execute("SELECT key,value FROM meta")}
        require(meta.get("phase") == "complete" and meta.get("final_summary") == summary,
                "Checkpoint is incomplete or summary differs")
        require(meta["settings"]["dataset"] == summary["dataset_identity"] and
                summary["dataset_identity"]["root"] == summary["source"], "Dataset identity differs")
        rows, groups = {}, defaultdict(list)
        for idx, payload in db.execute("SELECT idx,payload FROM rows ORDER BY idx"):
            r = json.loads(payload)
            s = r["split"]
            require(idx == len(rows) and s in PRIORITY and valid_key(r["image"], "images", s) and
                    valid_key(r["label"], "labels", s), "Invalid audited image identity")
            require(all(severity in ("block", "review") for severity, _, _ in r["issues"]), "Unknown issue severity")
            reasons = sorted({kind for severity, kind, _ in r["issues"]})
            decision = "quarantine" if any(severity == "block" for severity, _, _ in r["issues"]) else (
                "manual_review" if reasons else "keep_candidate")
            rows[idx] = {"split": s, "image": r["image"], "label": r["label"],
                         "sha256": r["sha256"], "label_sha256": r["label_sha256"],
                         "pixel_sha256": r["pixel_sha256"], "instances": r["instances"],
                         "decision": decision, "reasons": reasons, "issues": r["issues"],
                         "near_candidates": 0, "cross_split_near_candidates": 0}
            if r["pixel_sha256"]:
                groups[r["pixel_sha256"]].append(idx)
        require(dict(Counter(r["split"] for r in rows.values())) == summary["images"] and
                len({r["image"] for r in rows.values()}) == len(rows), "Image count/identity mismatch")
        # Verify the manifest reflects exactly the checkpoint rows, not only its file digest.
        with (audit_dir / "manifest.csv").open(encoding="utf-8", newline="") as f:
            n = 0
            for n, csv_row in enumerate(csv.DictReader(f), 1):
                require(n-1 in rows, "Manifest has unexpected row")
                r = rows[n-1]
                require(all(csv_row[k] == r[k] for k in ("split", "image", "label", "sha256", "label_sha256", "pixel_sha256")) and
                        json.loads(csv_row["instances"]) == r["instances"] and
                        json.loads(csv_row["issues"]) == r["issues"], "Manifest/checkpoint row mismatch")
            require(n == len(rows), "Manifest row count mismatch")
        for ids in groups.values():
            if len(ids) < 2:
                continue
            members = [rows[i] for i in ids]
            if len({r["label_sha256"] for r in members}) != 1:
                for r in members:
                    if r["decision"] == "keep_candidate":
                        r["decision"] = "manual_review"
                    r["reasons"].append("exact_duplicate_label_conflict")
                continue
            # Preserve split membership. Never move an image into validation/test.
            # Do not retain a lower-priority split when the higher split needs review.
            highest = min(PRIORITY[r["split"]] for r in members)
            candidates = [r for r in members if PRIORITY[r["split"]] == highest and r["decision"] == "keep_candidate"]
            keep = min(candidates, key=lambda r: r["image"]) if candidates else None
            for r in members:
                if r is keep:
                    continue
                if r["decision"] == "keep_candidate":
                    r["decision"] = "quarantine" if keep else "manual_review"
                    r["reasons"].append("exact_duplicate_redundant" if keep else "exact_duplicate_high_priority_review")
        # The scanner's first representative can be excluded while another
        # clean member of its pixel/split group remains. Map the pair to the
        # selected member so such a pair cannot silently escape review.
        kept = {(r["pixel_sha256"], r["split"]): i for i, r in rows.items()
                if r["decision"] == "keep_candidate" and r["pixel_sha256"]}
        seen, cross_seen = 0, 0
        for a, b, cross in db.execute("SELECT a,b,cross_split FROM pairs"):
            require(a in rows and b in rows and a < b and cross == int(rows[a]["split"] != rows[b]["split"]), "Invalid near-pair row")
            seen += 1
            cross_seen += cross
            # Count only pairs still present in the provisional candidate set.
            ka = kept.get((rows[a]["pixel_sha256"], rows[a]["split"]))
            kb = kept.get((rows[b]["pixel_sha256"], rows[b]["split"]))
            if ka is not None and kb is not None:
                for i in (ka, kb):
                    rows[i]["near_candidates"] += 1
                    rows[i]["cross_split_near_candidates"] += cross
        require(seen == summary["near_pairs"] and cross_seen == summary["cross_split_near_candidates"], "Near-pair count mismatch")
    # dHash is a candidate heuristic, never license to remove or relabel.
    # Keep those pairs as provisional candidates, explicitly flag them for review.
    counts = defaultdict(Counter)
    for r in rows.values():
        if r["near_candidates"]:
            r["reasons"].append("near_duplicate_review_required")
        counts[r["split"]][r["decision"]] += 1
    result = {"status": "cleaning_plan_review_required", "source_identity": summary["dataset_identity"],
              "audit_summary_sha256": digest(audit_dir / "audit_summary.json"),
              "counts": {k: dict(v) for k, v in counts.items()},
              "near_review_images": sum(r["near_candidates"] > 0 for r in rows.values()),
              "cross_split_near_review_images": sum(r["cross_split_near_candidates"] > 0 for r in rows.values()),
              "orphan_labels_for_review": summary["orphan_labels"], "training_allowed": False,
              "source_data_modified": False}
    out_arg.mkdir(exist_ok=False)
    with (out_dir / "cleaning_plan.csv").open("x", encoding="utf-8", newline="") as f:
        fields = ("split", "image", "label", "sha256", "label_sha256", "pixel_sha256", "instances", "decision", "reasons", "near_candidates", "cross_split_near_candidates")
        writer = csv.DictWriter(f, fieldnames=fields)
        writer.writeheader()
        for r in rows.values():
            writer.writerow({**{k:r[k] for k in fields}, "instances": json.dumps(r["instances"], sort_keys=True), "reasons": json.dumps(sorted(set(r["reasons"])))})
    result["plan_sha256"] = digest(out_dir / "cleaning_plan.csv")
    # Summary is published last; a partial output never has a success marker.
    with (out_dir / "cleaning_summary.json").open("x", encoding="utf-8") as f:
        json.dump(result, f, indent=2, sort_keys=True)
    return result


if __name__ == "__main__":
    p = argparse.ArgumentParser(__doc__)
    p.add_argument("--audit", type=Path, required=True)
    p.add_argument("--out", type=Path, required=True)
    args = p.parse_args()
    # Print only an aggregate success marker (no private paths or identities).
    plan(args.audit, args.out)
    print("CLEANING_PLAN_READY_REVIEW_REQUIRED", flush=True)
