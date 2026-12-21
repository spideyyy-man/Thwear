"""Synthetic-only tests for audit_checkpointed_v6_exact.py.
Do not execute while the shared host is busy. Run later with Python -B.
All dataset/report/checkpoint paths are beneath per-test TemporaryDirectory.
No production image/archive read, training, service, network or deployment.
"""
import csv
from contextlib import closing
import hashlib
import json
import os
from pathlib import Path
import sqlite3
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

# Importing the runner only defines functions; suppress project bytecode writes.
sys.dont_write_bytecode = True
import audit_checkpointed_v6_exact as runner
from PIL import Image

HERE = Path(__file__).resolve().parent
assert Path(runner.__file__).resolve() == HERE / "audit_checkpointed_v6_exact.py"
assert Path(runner.original.__file__).resolve() == HERE / "audit.py"

VALID = "0 0.1 0.1 0.8 0.1 0.8 0.8 0.1 0.8\n"
CONFLICT = VALID.replace("0 ", "1 ", 1)
BOW = "3 0.1 0.1 0.8 0.7 0.8 0.1 0.3 0.8\n"
BAD = "99 0.1 0.1 0.8 0.1 0.8 0.8\n"
CSV_NAMES = ("manifest.csv", "review_queue.csv", "exact_duplicates.csv",
             "near_duplicate_candidates.csv", "orphan_labels.csv",
             "class_distribution.csv")
SUMMARY_KEYS = ("status", "images", "issues", "blocking_issues",
                "exact_duplicate_groups", "cross_split_exact_groups",
                "near_pairs", "cross_split_near_candidates",
                "crowded_hash_buckets", "near_scan_enabled",
                "polygon_geometry_checked", "orphan_labels",
                "independent_test_present", "training_allowed")

class Interrupted(RuntimeError):
    pass

def read_summary(out):
    return json.loads((out / "audit_summary.json").read_text(encoding="utf-8"))

def normalize_csv(out, name):
    with (out / name).open(encoding="utf-8", newline="") as f:
        rows = list(csv.DictReader(f))
    for row in rows:
        if name == "manifest.csv":
            # Original and new serialization order may differ; compare values.
            for field in ("instances", "issues"):
                row[field] = json.dumps(json.loads(row[field]), sort_keys=True)
        elif name == "near_duplicate_candidates.csv":
            # The unordered pair is the semantic unit.
            row["image_a"], row["image_b"] = sorted((row["image_a"], row["image_b"]))
    return sorted(json.dumps(row, sort_keys=True) for row in rows)

def hash_stream(path):
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()

def db_read(out, sql, args=()):
    # Inspect committed results only; never accidentally create a checkpoint.
    with closing(sqlite3.connect((out / "checkpoint.sqlite3").resolve().as_uri() + "?mode=ro", uri=True)) as db:
        return db.execute(sql, args).fetchall()

def cursor(out, key):
    return json.loads(db_read(out, "SELECT value FROM meta WHERE key=?", (key,))[0][0])

class CheckpointSyntheticTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="wardrobe_v6_synthetic_")
        self.addCleanup(self.temp.cleanup)
        self.tmp = Path(self.temp.name).resolve()
        self.root = self.tmp / "fixture"
        self.root.mkdir()
        for split in ("train", "val", "test"):
            (self.root / "images" / split).mkdir(parents=True)
            (self.root / "labels" / split).mkdir(parents=True)
        if runner.original.Polygon is None:
            self.fail("Shapely is required for real geometry parity")
        self.make_fixture()
        self.before = runner.fingerprint(self.root)
        self.addCleanup(self.assert_source_unchanged)

    def assert_source_unchanged(self):
        self.assertEqual(runner.fingerprint(self.root), self.before)

    def add_image(self, split, name, color, label=VALID, size=(80,80), corrupt=False):
        image = self.root / "images" / split / (name + ".png")
        if corrupt:
            image.write_bytes(b"not-a-real-image")
        else:
            Image.new("RGB", size, color).save(image)
        if label is not None:
            (self.root / "labels" / split / (name+".txt")).write_text(label, encoding="utf-8")

    def make_fixture(self):
        self.add_image("train","01",(10,20,30))
        self.add_image("train","02",(10,20,30))  # intentional repeated image
        self.add_image("train","03",(20,30,40),BOW)
        self.add_image("train","04",(30,40,50),BAD)
        self.add_image("train","05",(40,50,60),None)
        self.add_image("train","06",(50,60,70),"",size=(32,32))
        self.add_image("train","07",(0,0,0),VALID,corrupt=True)
        self.add_image("val","01",(10,20,30),CONFLICT)  # leaked, label differs
        self.add_image("val","02",(60,70,80))
        self.add_image("test","01",(70,80,90))
        (self.root/"labels"/"val"/"orphan.txt").write_text(VALID,encoding="utf-8")
        (self.root/"data.yaml").write_text("synthetic: true\n", encoding="utf-8")

    def execute(self, out, resume=False, extra=()):
        # Fail closed if a future test accidentally supplies a non-temp path.
        self.assertEqual(out.resolve().parent, self.tmp)
        self.assertEqual(self.root.resolve().parent, self.tmp)
        self.assertNotEqual(self.root.resolve(), runner.ROOT.resolve())
        self.assertNotEqual(out.resolve(), runner.OUT.resolve())
        argv = ["audit_checkpointed_v6_exact.py", "--batch", "2", "--workers", "1"]
        if resume:
            argv += ["--resume"]
        argv += list(extra)
        with mock.patch.object(runner,"ROOT",self.root), \
             mock.patch.object(runner,"OUT",out), \
             mock.patch.object(runner,"MIN_FREE",0), \
             mock.patch.object(sys,"argv",argv):
            runner.main()

    def assert_reports(self, a, b):
        sa,sb=read_summary(a),read_summary(b)
        for k in SUMMARY_KEYS:
            self.assertEqual(sa[k],sb[k],k)
        for name in CSV_NAMES:
            self.assertEqual(normalize_csv(a,name),normalize_csv(b,name),name)
        for out,s in ((a,sa),(b,sb)):
            self.assertEqual(hash_stream(out/"manifest.csv"),s["manifest_sha256"])
            for name,digest in s.get("report_hashes",{}).items():
                self.assertEqual(hash_stream(out/name),digest,name)

    def interrupt_put(self, key, value):
        real_put = runner.put
        def put(db,k,v):
            # Inject failure after DB writes but before the cursor is committed.
            if k == key and v == value:
                raise Interrupted(f"{key} transaction before commit")
            return real_put(db,k,v)
        return mock.patch.object(runner,"put",side_effect=put)

    def test_image_transaction_rollback_then_resume_equals_full(self):
        out=self.tmp/"interrupted"
        with self.interrupt_put("image_next",4):
            with self.assertRaises(Interrupted):
                self.execute(out)
        self.assertEqual(cursor(out,"image_next"),2)
        self.assertEqual(db_read(out,"SELECT COUNT(*) FROM rows")[0][0],2)
        self.assertEqual(db_read(out,"SELECT idx FROM rows ORDER BY idx"),[(0,),(1,)])
        self.assertFalse((out/"audit_summary.json").exists())
        self.execute(out,True)
        full=self.tmp/"uninterrupted"
        self.execute(full)
        self.assert_reports(out,full)

    def test_interrupt_after_commit_then_resume_equals_full(self):
        out=self.tmp/"after_commit"
        def interrupt_print(*args, **kwargs):
            if args and str(args[0]).startswith("Committed images 2/"):
                raise Interrupted("after durable batch commit")
        with mock.patch.object(runner,"print",side_effect=interrupt_print,create=True):
            with self.assertRaises(Interrupted):
                self.execute(out)
        self.assertEqual(cursor(out,"image_next"),2)
        self.assertEqual(db_read(out,"SELECT COUNT(*) FROM rows")[0][0],2)
        self.execute(out,True)
        full=self.tmp/"full_after_commit"
        self.execute(full)
        self.assert_reports(out,full)

    def test_near_transaction_rollback_then_resume_equals_full(self):
        out=self.tmp/"near_interrupted"
        with self.interrupt_put("near_next",4):
            with self.assertRaises(Interrupted):
                self.execute(out)
        self.assertEqual(cursor(out,"phase"),"near")
        self.assertEqual(cursor(out,"image_next"),10)
        # Candidate pages of the fourth representative are durable; only its
        # final membership insertion and representative cursor roll back.
        self.assertEqual(cursor(out,"near_next"),3)
        self.assertEqual(cursor(out,"near_pass"),1)
        self.assertEqual(db_read(out,"SELECT COUNT(*) FROM buckets")[0][0],15)
        self.assertEqual(db_read(out,"SELECT COUNT(*) FROM crowded")[0][0],0)
        self.assertEqual(db_read(out,"SELECT COUNT(*) FROM pairs")[0][0],6)
        self.execute(out,True)
        full=self.tmp/"near_full"
        self.execute(full)
        self.assert_reports(out,full)

    def test_interrupted_report_commit_can_be_rebuilt(self):
        out=self.tmp/"reports_interrupted"
        with mock.patch.object(runner,"atomic_json",side_effect=Interrupted("before final summary")):
            with self.assertRaises(Interrupted):
                self.execute(out)
        self.assertEqual(cursor(out,"phase"),"summary_ready")
        self.assertFalse((out/"audit_summary.json").exists())
        self.assertEqual(set(p.name for p in out.glob("*.csv")),set(CSV_NAMES))
        self.execute(out,True)
        full=self.tmp/"reports_full"
        self.execute(full)
        self.assert_reports(out,full)
        saved=hash_stream(out/"audit_summary.json")
        self.execute(out,True)
        self.assertEqual(cursor(out,"phase"),"complete")
        self.assertEqual(hash_stream(out/"audit_summary.json"),saved)

    def test_dataset_identity_rejects_same_length_change_and_added_orphan(self):
        out=self.tmp/"identity"
        with self.interrupt_put("image_next",4):
            with self.assertRaises(Interrupted):
                self.execute(out)
        target=self.root/"labels"/"train"/"01.txt"
        old=target.read_bytes()
        changed=old.replace(b"0 ",b"1 ",1)
        self.assertEqual(len(old),len(changed))
        self.assertNotEqual(old,changed)
        try:
            ts=target.stat()
            target.write_bytes(changed)
            os.utime(target,ns=(ts.st_atime_ns,ts.st_mtime_ns))
            with self.assertRaisesRegex(RuntimeError,"resume refused"):
                self.execute(out,True)
            self.assertEqual(cursor(out,"image_next"),2)
        finally:
            target.write_bytes(old)
        added=self.root/"labels"/"test"/"new_orphan.txt"
        try:
            added.write_text(VALID,encoding="utf-8")
            with self.assertRaisesRegex(RuntimeError,"resume refused"):
                self.execute(out,True)
            self.assertEqual(cursor(out,"image_next"),2)
        finally:
            added.unlink()
        self.execute(out,True)
        self.assertEqual(cursor(out,"phase"),"complete")

    def test_exclusive_lock_rejects_another_process_before_fingerprint(self):
        out=self.tmp/"lock_test"
        with self.interrupt_put("image_next",4):
            with self.assertRaises(Interrupted):
                self.execute(out)
        # The parent holds only a fixture lock. Child imports source and
        # patches all dataset/output paths to that same fixture before main.
        child_code = r"""
import sys
from pathlib import Path
sys.dont_write_bytecode=True
sys.path.insert(0,sys.argv[1])
import audit_checkpointed_v6_exact as r
r.ROOT=Path(sys.argv[2])
r.OUT=Path(sys.argv[3])
r.MIN_FREE=0
def forbidden(*args,**kwargs):
    raise AssertionError("Fingerprint was reached despite held lock")
r.settings=forbidden
sys.argv=["audit_checkpointed_v6_exact.py","--resume","--batch","2","--workers","1"]
try:
    r.main()
except OSError as e:
    if e.errno not in (11,13,36):
        raise
    print("LOCK_REJECTED")
else:
    raise AssertionError("Second holder unexpectedly succeeded")
"""
        with (out/"runner.lock").open("r+b") as held:
            if os.name=="nt":
                import msvcrt
                msvcrt.locking(held.fileno(),msvcrt.LK_NBLCK,1)
            else:
                import fcntl
                fcntl.flock(held.fileno(),fcntl.LOCK_EX|fcntl.LOCK_NB)
            result=subprocess.run([sys.executable,"-B","-c",child_code,str(HERE),str(self.root),str(out)],
                                  cwd=self.tmp,capture_output=True,text=True,timeout=30,check=False)
        self.assertEqual(result.returncode,0,result.stderr)
        self.assertIn("LOCK_REJECTED",result.stdout)
        self.assertEqual(cursor(out,"image_next"),2)
        self.execute(out,True)

    def test_original_aggregate_and_leakage_parity(self):
        old=self.tmp/"original_report"
        new=self.tmp/"checkpoint_report"
        # Original audit function runs only on the synthetic fixture.
        runner.original.audit(self.root,old,workers=1,near=True)
        self.execute(new)
        self.assert_reports(old,new)
        s=read_summary(new)
        self.assertEqual(s["images"],{"train":7,"val":2,"test":1})
        self.assertGreaterEqual(s["blocking_issues"],2)
        self.assertGreaterEqual(s["issues"]["invalid_image"],1)
        self.assertGreaterEqual(s["issues"]["invalid_label"],1)
        self.assertGreaterEqual(s["issues"]["self_intersection_or_invalid_geometry"],1)
        self.assertGreaterEqual(s["issues"]["missing_label"],1)
        self.assertGreaterEqual(s["issues"]["empty_label"],1)
        self.assertEqual(s["orphan_labels"],1)
        self.assertEqual(s["cross_split_exact_groups"],1)
        self.assertGreater(s["cross_split_near_candidates"],0)
        self.assertTrue(s["independent_test_present"])
        self.assertFalse(s["training_allowed"])
        self.assertEqual(s["crowded_hash_buckets"],0)
        with (new/"exact_duplicates.csv").open(encoding="utf-8",newline="") as f:
            self.assertIn("cross_split_exact_label_conflict",{r["kind"] for r in csv.DictReader(f)})

    def test_init_is_atomic_and_bootstrap_resume(self):
        out=self.tmp/"init_failure"
        with self.interrupt_put("image_next",0):
            with self.assertRaises(Interrupted):
                self.execute(out)
        self.assertEqual(db_read(out,"SELECT name FROM sqlite_master WHERE type='table'"),[])
        self.execute(out,True)
        self.assertEqual(cursor(out,"phase"),"complete")

    def test_commit_marker_published_before_phase_can_resume(self):
        out=self.tmp/"summary_commit"
        with self.interrupt_put("phase","complete"):
            with self.assertRaises(Interrupted):
                self.execute(out)
        self.assertEqual(cursor(out,"phase"),"summary_ready")
        saved=hash_stream(out/"audit_summary.json")
        self.execute(out,True)
        self.assertEqual(cursor(out,"phase"),"complete")
        self.assertEqual(hash_stream(out/"audit_summary.json"),saved)

    def test_transient_edit_during_batch_detected_using_captured_bytes(self):
        out=self.tmp/"during_batch"
        target=self.root/"labels"/"train"/"01.txt"
        old=target.read_bytes()
        changed=old.replace(b"0 ",b"1 ",1)
        real=runner.audit_captured
        def mutate(task):
            if task[2].name=="01.png" and task[1]=="train":
                try:
                    target.write_bytes(changed)
                    return real(task)
                finally:
                    target.write_bytes(old)
            return real(task)
        with mock.patch.object(runner,"audit_captured",side_effect=mutate):
            with self.assertRaisesRegex(RuntimeError,"identity manifest"):
                self.execute(out)
        self.assertEqual(cursor(out,"image_next"),0)
        self.execute(out,True)
        self.assertEqual(cursor(out,"phase"),"complete")

    def corrupt_checkpoint(self, out, sql):
        with closing(sqlite3.connect(out/"checkpoint.sqlite3")) as db:
            with db:
                db.execute(sql)

    def test_resume_rejects_wrong_bucket_key(self):
        out=self.tmp/"bad_bucket"
        self.execute(out)
        self.corrupt_checkpoint(out, "UPDATE buckets SET key=123 WHERE idx=0 AND part=0")
        with self.assertRaisesRegex(RuntimeError,"Bucket checkpoint mismatch"):
            self.execute(out,True)

    def test_resume_rejects_wrong_hamming_distance(self):
        out=self.tmp/"bad_distance"
        self.execute(out)
        self.corrupt_checkpoint(out, "UPDATE pairs SET distance=4 WHERE a=0 AND b=2")
        with self.assertRaisesRegex(RuntimeError,"Invalid candidate pair checkpoint"):
            self.execute(out,True)

    def test_resume_rejects_nonrepresentative_pair(self):
        out=self.tmp/"bad_representative"
        self.execute(out)
        self.corrupt_checkpoint(out, "INSERT INTO pairs VALUES (1,2,0,0)")
        with self.assertRaisesRegex(RuntimeError,"Invalid candidate pair checkpoint"):
            self.execute(out,True)

    def test_resume_rejects_future_pair(self):
        out=self.tmp/"future_pair"
        with self.interrupt_put("near_next",4):
            with self.assertRaises(Interrupted):
                self.execute(out)
        self.corrupt_checkpoint(out, "INSERT INTO pairs VALUES (0,8,0,1)")
        with self.assertRaisesRegex(RuntimeError,"Invalid candidate pair checkpoint"):
            self.execute(out,True)

    def test_resume_rejects_invalid_page_cursor(self):
        out=self.tmp/"bad_cursor"
        with self.interrupt_put("near_next",4):
            with self.assertRaises(Interrupted):
                self.execute(out)
        # Row 1 is not a representative, even though its index precedes the cursor.
        self.corrupt_checkpoint(out, "UPDATE meta SET value='1' WHERE key='near_after'")
        with self.assertRaisesRegex(RuntimeError,"Near page cursor mismatch"):
            self.execute(out,True)

    def test_resume_rejects_incorrect_crowded_set(self):
        out=self.tmp/"bad_crowded"
        self.execute(out)
        self.corrupt_checkpoint(out, "INSERT INTO crowded VALUES (0,0)")
        with self.assertRaisesRegex(RuntimeError,"Crowded bucket checkpoint mismatch"):
            self.execute(out,True)

    def test_near_page_rollback_then_resume(self):
        out=self.tmp/"page_rollback"
        with self.interrupt_put("near_after",0):
            with self.assertRaises(Interrupted):
                self.execute(out)
        self.assertEqual(cursor(out,"near_next"),1)
        self.assertEqual(cursor(out,"near_after"),-1)
        self.assertEqual(db_read(out,"SELECT COUNT(*) FROM pairs")[0][0],0)
        self.execute(out,True)
        baseline=self.tmp/"page_baseline"
        self.execute(baseline)
        self.assert_reports(out,baseline)

    def insert_near_rows(self,db,values):
        runner.init(db,{})
        with db:
            for i,(split,v) in enumerate(values):
                name=f"images/{split}/{i}.png"
                payload={"split":split,"image":name,"label":name.replace("images/","labels/").replace(".png",".txt"),
                         "sha256":f"{i:064x}","pixel_sha256":f"{i:064x}",
                         "dhash":f"{v:016x}","width":80,"height":80,
                         "label_sha256":"label","instances":{},"issues":[]}
                db.execute("INSERT INTO rows VALUES (?,?,?,?,?,?,?,?)",
                           (i,split,name,payload["label"],payload["pixel_sha256"],payload["dhash"],"label",json.dumps(payload)))
            runner.put(db,"image_next",len(values))
            runner.put(db,"phase","near")

    def brute_force(self,values):
        return {(a,b,(va^vb).bit_count(),int(sa!=sb))
                for b,(sb,vb) in enumerate(values)
                for a,(sa,va) in enumerate(values[:b])
                if (va^vb).bit_count()<=4}

    def test_crowded_buckets_match_brute_force_and_keep_cross_split(self):
        # Dense scenario from the original omission test. Only synthetic
        # metadata rows; no production data or image decoding.
        out=self.tmp/"crowded"
        out.mkdir()
        values=[("train" if i<256 else "val",0) for i in range(258)]
        with closing(sqlite3.connect(out/"checkpoint.sqlite3")) as db:
            self.insert_near_rows(db,values)
            with mock.patch.object(runner,"MIN_FREE",0):
                # First validation rep sees all 256 training candidates.
                # Fail before its candidate page cursor commits.
                with self.interrupt_put("near_after",255):
                    with self.assertRaises(Interrupted):
                        runner.near_scan(db,2,out)
                self.assertEqual(runner.meta(db,"near_next"),256)
                self.assertEqual(runner.meta(db,"near_after"),-1)
                self.assertEqual(db.execute("SELECT COUNT(*) FROM pairs").fetchone()[0],32640)
                runner.near_scan(db,2,out)
            found=set(db.execute("SELECT a,b,distance,cross_split FROM pairs"))
            self.assertEqual(found,self.brute_force(values))
            self.assertEqual(len(found),33153)
            self.assertEqual(sum(row[3] for row in found),512)
            self.assertEqual(db.execute("SELECT COUNT(*) FROM crowded").fetchone()[0],5)
            self.assertEqual(db.execute("SELECT COUNT(*) FROM buckets").fetchone()[0],5*258)
            self.assertEqual(runner.meta(db,"phase"),"reports")

    def test_bounded_chunks_resume_to_identical_reports(self):
        out=self.tmp/"chunked"
        self.execute(out,extra=("--max-image-batches","1","--images-only"))
        self.assertEqual(cursor(out,"phase"),"images")
        self.assertEqual(cursor(out,"image_next"),2)
        self.assertFalse((out/"audit_summary.json").exists())
        for expected in (4,6,8):
            self.execute(out,True,("--max-image-batches","1","--images-only"))
            self.assertEqual(cursor(out,"image_next"),expected)
        self.execute(out,True,("--max-image-batches","1","--images-only"))
        self.assertEqual(cursor(out,"phase"),"near")
        self.assertEqual(cursor(out,"image_next"),10)
        for _ in range(100):
            self.execute(out,True,("--max-near-pages","2"))
            if cursor(out,"phase")=="complete":
                break
        self.assertEqual(cursor(out,"phase"),"complete")
        full=self.tmp/"full"
        self.execute(full)
        self.assert_reports(out,full)

    def test_explicit_paths_and_unsafe_output(self):
        out=self.tmp/"cli"
        with mock.patch.object(runner,"MIN_FREE",0), mock.patch.object(sys,"argv",[
            "audit_checkpointed_v6_exact.py","--dataset",str(self.root),"--out",str(out),
            "--images-only","--max-image-batches","1","--batch","2"]):
            runner.main()
        self.assertEqual(cursor(out,"image_next"),2)
        for invalid in (self.root,self.root/"out",self.tmp):
            with mock.patch.object(sys,"argv",[
                "audit_checkpointed_v6_exact.py","--dataset",str(self.root),"--out",str(invalid)]):
                with self.assertRaisesRegex(RuntimeError,"unsafe output path"):
                    runner.main()

    def test_resume_rejects_unrelated_output_before_writes(self):
        out=self.tmp/"unrelated"
        out.mkdir()
        unrelated=out/"notes.txt"
        unrelated.write_text("preserve",encoding="utf-8")
        with self.assertRaisesRegex(RuntimeError,"Unrecognized output entry"):
            self.execute(out,True)
        self.assertEqual(unrelated.read_text(encoding="utf-8"),"preserve")
        self.assertEqual(list(out.iterdir()),[unrelated])

    def test_resume_rejects_hardlinked_lock(self):
        out=self.tmp/"hardlink"
        out.mkdir()
        source=self.root/"labels"/"train"/"01.txt"
        try:
            os.link(source,out/"runner.lock")
        except OSError as e:
            self.skipTest(f"Hard links unavailable: {e}")
        with self.assertRaisesRegex(RuntimeError,"Unsafe checkpoint output entry"):
            self.execute(out,True)
        self.assertFalse((out/"checkpoint.sqlite3").exists())

    def test_image_only_and_work_budget_gate(self):
        out=self.tmp/"budget"
        self.execute(out,extra=("--images-only",))
        self.assertEqual(cursor(out,"phase"),"near")
        self.assertEqual(db_read(out,"SELECT COUNT(*) FROM pairs"),[(0,)])
        self.assertFalse((out/"audit_summary.json").exists())
        with closing(sqlite3.connect(out/"checkpoint.sqlite3")) as db:
            plan=runner.near_workload(db)
            self.assertLessEqual(plan["pair_lower_bound"],plan["candidate_upper_bound"])
            self.assertGreater(plan["candidate_upper_bound"],0)
        with self.assertRaisesRegex(RuntimeError,"Near-work budget exceeded"):
            self.execute(out,True,("--max-near-work","0"))
        self.assertEqual(cursor(out,"near_next"),0)
        self.execute(out,True)
        self.assertEqual(cursor(out,"phase"),"complete")

    def test_workload_bounds_match_dense_oracle(self):
        out=self.tmp/"bounds"
        out.mkdir()
        values=[("train" if i<10 else "val",0) for i in range(20)]
        with closing(sqlite3.connect(out/"checkpoint.sqlite3")) as db:
            self.insert_near_rows(db,values)
            plan=runner.near_workload(db)
            self.assertEqual(plan["representatives"],20)
            self.assertEqual(plan["pair_lower_bound"],190)
            self.assertEqual(plan["candidate_upper_bound"],190)
            self.assertEqual(plan["max_bucket"],20)
            with mock.patch.object(runner.shutil,"disk_usage",return_value=mock.Mock(free=0)):
                with self.assertRaisesRegex(RuntimeError,"Near-work disk estimate"):
                    runner.near_gate(db,out,1000)
            self.assertEqual(runner.meta(db,"near_next"),0)

    def test_paged_union_matches_unbounded_oracle(self):
        import random
        rng=random.Random(924)
        out=self.tmp/"page_oracle"
        out.mkdir()
        # Interleaved splits; some rows share several chunks while others
        # share only one. Include repeated hashes and disjoint candidates.
        values=[(("train","val","test")[i%3],
                 0 if i%7==0 else rng.getrandbits(51)<<13 if i%2==0
                 else rng.getrandbits(64)) for i in range(97)]
        with closing(sqlite3.connect(out/"checkpoint.sqlite3")) as db:
            self.insert_near_rows(db,values)
            with db:
                for idx,(_,value) in enumerate(values):
                    db.executemany("INSERT INTO buckets VALUES (?,?,?)",
                               [(part,key,idx) for part,key in runner.keys_for(value)])
            for query in (0,values[2][1],values[11][1]):
                keys=runner.keys_for(query)
                for split in ("train","val","test"):
                    for cross in (False,True):
                        expected=[i for i,(s,v) in enumerate(values)
                                  if (s!=split)==cross and set(keys)&set(runner.keys_for(v))]
                        for page in (1,3,11,256):
                            after=-1
                            got=[]
                            with mock.patch.object(runner,"PAGE",page):
                                while True:
                                    rows=runner.candidate_page(db,keys,after,split,cross)
                                    if not rows: break
                                    ids=[r[0] for r in rows]
                                    self.assertLessEqual(len(ids),page)
                                    self.assertGreater(ids[0],after)
                                    got.extend(ids)
                                    after=ids[-1]
                            self.assertEqual(got,expected)
    
    def test_hamming_distance_boundary_and_overlapping_chunks(self):
        out=self.tmp/"threshold"
        out.mkdir()
        values=[("train",0),("val",15),("test",31),("train",1<<63),
                ("val",(1<<63)|15),("test",(1<<63)|31)]
        with closing(sqlite3.connect(out/"checkpoint.sqlite3")) as db:
            self.insert_near_rows(db,values)
            # Tiny page size forces multiple pages and overlapping chunk hits.
            with mock.patch.object(runner,"PAGE",2),mock.patch.object(runner,"MIN_FREE",0):
                runner.near_scan(db,2,out)
            found=set(db.execute("SELECT a,b,distance,cross_split FROM pairs"))
            self.assertEqual(found,self.brute_force(values))
            self.assertIn((0,1,4,1),found)
            self.assertNotIn((0,2,5,1),found)

if __name__=="__main__":
    unittest.main(verbosity=2)
