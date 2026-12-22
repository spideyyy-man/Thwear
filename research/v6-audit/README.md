# Wardrobe V6 exact audit verification

Source-only, CPU-only validation of the recovered original audit and revised checkpoint runner. No dataset, model weights, credentials, generated reports or training jobs are included.

Run the synthetic suite from this directory with Python 3.12:
```
python -m pip install -r requirements-test.txt
python -B -m unittest -v test_audit_checkpointed_v6_exact_synthetic
```

Revision 3 adds semantic checkpoint validation for hash-bucket keys, crowded buckets, representative membership, Hamming distances and candidate/page cursors. It uses a separate output directory and refuses incompatible checkpoints. The tests construct temporary images and database rows. Do not execute the original audit or revised runner against real data in public CI.

Passing tests do not establish production data quality, test-split independence, semantic annotation accuracy or feasible worst-case runtime. Dense hash buckets can still require quadratic candidate processing. Validation checks the recorded state's consistency; it does not prove that arbitrary missing historical pairs are absent. Production audit and training require separate review.

## Revision 4: bounded readiness checks

The existing scanner is retained because an experimental bounded SQL page merge was slower in the synthetic measurements. Revision 4 adds an image-only checkpoint mode and a fail-closed workload gate before near-duplicate scanning. It uses a new schema/output directory; previous checkpoint outputs are preserved.

On an approved CPU host only, the runner can be started with `--images-only` to calculate image hashes and report the near-work bounds without writing pair records. Resume with `--resume` only after reviewing the workload and available disk. The default maximum is 10,000,000 conservative candidate comparisons; exceeding this budget stops the run without dropping pairs. The disk estimate is a heuristic for pair/index and CSV output, not a guaranteed upper bound on total disk use. A high upper bound may conservatively reject a manageable scan.

The optional benchmark is synthetic-only:
```
python -B benchmark_dense.py --sizes 128 256 512 1024
```
It uses temporary SQLite files and validates actual counts against brute force. On one Linux cloud workspace, 1,024 same-hash representatives produced 523,776 pairs in 6.059 seconds and 16,691,200 SQLite bytes (excluding report CSVs). Random hashes and a common-chunk-only synthetic scenario produced no qualifying pairs. Results are illustrative, not a runtime prediction for the real dataset. The full real dataset has not been audited.

## Revision 5: bounded cloud checkpoint transport

The runner now accepts explicit `--dataset` and `--out` paths. The output must be disjoint from the source (neither an ancestor nor descendant). Resume rejects unexpected entries and non-regular, symlinked or hard-linked output files before opening the lock. `--max-image-batches N` and `--max-near-pages N` pause after committed transactions without publishing a completion report; use `--resume` on the same checkpoint with unchanged dataset identity, paths, source and dependency versions. The near workload and disk gates still apply. Schema 5 uses a separate output from schema 4; do not convert or overwrite old checkpoints. Limits bound transaction counts, not wall-clock duration or cumulative storage.

The two-job GitHub Actions smoke test generates a small fixture from scratch, uploads only its fixture and paused checkpoints, then restores them on a fresh Ubuntu runner at the same absolute path. It resumes both phases and compares every CSV and all summary fields except elapsed time with an uninterrupted audit. Rerun both jobs together if the run attempt changes. Never use this public repository's artifact workflow for real data, model weights, identities, or production checkpoint contents. Real data requires separate authorized private storage and compute, and has not been audited.

## Conservative cleaning plan (source-only)

After a **complete revision 5 audit**, the following command creates a separate plan; it never modifies or copies the source data:

```
python -B clean_plan.py --audit /private/finished_audit --out /private/new_cleaning_plan
```

It verifies the completed checkpoint and report hashes, marks blocking errors for quarantine, marks all other reported issues and exact-label conflicts for manual review, and retains at most one clean candidate per exact-pixel group. A clean test candidate takes priority over validation, then training; existing split membership never changes. Potential near-duplicates are flagged, not automatically deleted. The output is a plan for review, not a cleaned dataset or a training authorization. The source stays immutable. All real audit inputs and reports must remain in private storage; this public CI executes only generated fixtures and never uploads real cleaning plans.
