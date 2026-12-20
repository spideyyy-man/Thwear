# Wardrobe V6 exact audit verification

Source-only, CPU-only validation of the recovered original audit and revised checkpoint runner. No dataset, model weights, credentials, generated reports or training jobs are included.

Run the synthetic suite from this directory with Python 3.12:
```
python -m pip install -r requirements-test.txt
python -B -m unittest -v test_audit_checkpointed_v6_exact_synthetic
```

Revision 3 adds semantic checkpoint validation for hash-bucket keys, crowded buckets, representative membership, Hamming distances and candidate/page cursors. It uses a separate output directory and refuses incompatible checkpoints. The tests construct temporary images and database rows. Do not execute the original audit or revised runner directly in CI.

Passing tests do not establish production data quality, test-split independence, semantic annotation accuracy or feasible worst-case runtime. Dense hash buckets can still require quadratic candidate processing. Validation checks the recorded state's consistency; it does not prove that arbitrary missing historical pairs are absent. Production audit and training require separate review.
