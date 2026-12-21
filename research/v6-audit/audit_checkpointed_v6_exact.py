"""Wardrobe V6 exact-candidate checkpoint audit, revision 5, CPU only.
Separate schema/output; never resumes V1. No extraction/inference/training.
New run: python -B audit_checkpointed_v6_exact.py
Resume:  python -B audit_checkpointed_v6_exact.py --resume
"""
import argparse
import csv
import hashlib
import io
import math
import json
import os
import shutil
import sqlite3
import stat
import sys
import time
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import importlib.metadata as metadata
from PIL import UnidentifiedImageError

BASE = Path(__file__).resolve().parent
ROOT = BASE / "restored_retry_01" / "dataset"
OUT = BASE / "audit_checkpoint_05_exact"
SPLITS = ("train", "val", "test")
SCHEMA = 5
PAGE = 256
DENSE_LIMIT = 256
MIN_FREE = 3 * 1024**3
# Do not generate bytecode alongside the preserved original audit.
sys.dont_write_bytecode = True
# The earlier recovery installed Shapely here, without installing globally.
if (BASE / "deps").is_dir():
    sys.path.insert(0, str(BASE / "deps"))
import audit as original

def sha(path):
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()

def json_text(obj):
    return json.dumps(obj, sort_keys=True, ensure_ascii=True, separators=(",", ":"))

def check_plain(path):
    s = path.lstat()
    if stat.S_ISLNK(s.st_mode) or getattr(s, "st_file_attributes", 0) & 0x400:
        raise RuntimeError(f"Symlink/reparse point refused: {path}")
    return s

def check_output_files(out):
    # Explicit output paths must not turn resume into a write-through to
    # unrelated files, symlinks/reparse points or hard-linked source data.
    reports = {"manifest.csv", "review_queue.csv", "exact_duplicates.csv",
               "near_duplicate_candidates.csv", "orphan_labels.csv",
               "class_distribution.csv", "audit_summary.json"}
    allowed = reports | {name+".partial" for name in reports} | {
        "runner.lock", "checkpoint.sqlite3", "checkpoint.sqlite3-journal"}
    for p in out.iterdir():
        if p.name not in allowed:
            raise RuntimeError(f"Unrecognized output entry: {p.name}")
        st = check_plain(p)
        if not stat.S_ISREG(st.st_mode) or st.st_nlink != 1:
            raise RuntimeError(f"Unsafe checkpoint output entry: {p.name}")

def scan_identity(root):
    """Return the same digest as V1 and an immutable path/byte-hash manifest."""
    check_plain(root)
    h=hashlib.sha256(); records={}
    def walk_error(exc): raise exc
    for directory,dirs,files in os.walk(root,followlinks=False,onerror=walk_error):
        dirs.sort(); files.sort()
        for name in dirs: check_plain(Path(directory)/name)
        for name in files:
            p=Path(directory)/name
            before=check_plain(p)
            if not stat.S_ISREG(before.st_mode): raise RuntimeError(f"Non-regular file: {p}")
            value=sha(p)
            after=check_plain(p)
            if (before.st_size,before.st_mtime_ns,before.st_ino)!=(after.st_size,after.st_mtime_ns,after.st_ino):
                raise RuntimeError(f"Dataset changed during fingerprint: {p}")
            key=p.relative_to(root).as_posix()
            records[key]=(before.st_size,value)
            h.update((json_text([key,before.st_size,value])+"\n").encode())
    return {"root":str(root.resolve()),"files":len(records),"tree_sha256":h.hexdigest()},records

def fingerprint(root):
    return scan_identity(root)[0]

def jobs_for(root,records):
    jobs=[]
    for split in SPLITS:
        prefix=f"images/{split}/"
        paths=sorted(root/p for p in records if p.startswith(prefix) and Path(p).suffix.lower() in original.EXT)
        jobs.extend((root,split,p) for p in paths)
    if not all(any(j[1]==s for j in jobs) for s in ("train","val")):
        raise RuntimeError("Both train and val required")
    return jobs

def settings(root,jobs,batch,identity):
    if original.Polygon is None:
        raise RuntimeError("Shapely unavailable; refusing to skip geometry checks")
    return {"schema":SCHEMA,"dataset":identity,"audit_sha256":sha(BASE/"audit.py"),
            "runner_sha256":sha(Path(__file__)),"python":sys.version,
            "pillow":metadata.version("Pillow"),"shapely":metadata.version("shapely"),
            "classes":original.NAMES,"jobs":len(jobs),"batch":batch,"near":True,
            "near_distance":4,"page_size":PAGE,"dense_bucket_threshold":DENSE_LIMIT,
            "representative_order":"first image per exact-pixel group and split, ordered by row index",
            "near_policy":"all candidates, cross-split first within each representative, no membership cap"}

def label_key(root,split,image):
    return (root/"labels"/split/image.relative_to(root/"images"/split).with_suffix(".txt")).relative_to(root).as_posix()

def captured(path,expected):
    """Hash exactly the bytes later decoded/parsed, not a separately opened path."""
    if expected is None:
        try: path.lstat()
        except FileNotFoundError: return None
        raise RuntimeError(f"Unexpected source appeared: {path}")
    before=check_plain(path)
    if not stat.S_ISREG(before.st_mode): raise RuntimeError(f"Non-regular source: {path}")
    raw=path.read_bytes()
    after=check_plain(path)
    if (before.st_size,before.st_mtime_ns,before.st_ino)!=(after.st_size,after.st_mtime_ns,after.st_ino):
        raise RuntimeError(f"Source changed during capture: {path}")
    if (len(raw),hashlib.sha256(raw).hexdigest())!=tuple(expected):
        raise RuntimeError(f"Source does not match identity manifest: {path}")
    return raw

def audit_captured(task):
    """Port of original audit_one semantics, operating on verified byte buffers."""
    root,split,image,expected_image,expected_label=task
    key=image.relative_to(root).as_posix()
    label=label_key(root,split,image)
    raw_image=captured(image,expected_image)
    raw=captured(root/label,expected_label)
    if raw_image is None: raise RuntimeError("Image absent from identity manifest")
    issues=[]; classes=Counter()
    sha_image=original.digest(raw_image)
    pixels=phash=labelsha=""; w=h=0
    try:
        with original.Image.open(io.BytesIO(raw_image)) as src:
            im=original.ImageOps.exif_transpose(src).convert("RGB")
            w,h=im.size
            pixels=original.digest(f"{w}x{h}:".encode()+im.tobytes())
            vals=list(im.convert("L").resize((9,8),original.Image.Resampling.LANCZOS).getdata())
            v=0
            for y in range(8):
                for x in range(8): v=(v<<1)|int(vals[y*9+x]>vals[y*9+x+1])
            phash=f"{v:016x}"
            if min(w,h)<64: issues.append(("review","tiny_image",""))
    except Exception as exc:
        # Match the original filename-based diagnostic for corrupt images;
        # other decoder messages may differ between byte buffers and filenames.
        detail=f"cannot identify image file {str(image)!r}" if isinstance(exc,UnidentifiedImageError) else str(exc)
        issues.append(("block","invalid_image",detail))
    if raw is None:
        issues.append(("review","missing_label","may be valid background"))
    else:
        try:
            labelsha=original.digest(raw)
            for n,line in enumerate(raw.decode("utf-8-sig").splitlines(),1):
                if not line.strip(): continue
                try:
                    tok=line.split(); c=int(tok[0]); xy=list(map(float,tok[1:]))
                    if not 0<=c<len(original.NAMES): raise ValueError("invalid class")
                    if len(xy)<6 or len(xy)%2: raise ValueError("invalid polygon length")
                    if any(not math.isfinite(a) or a<0 or a>1 for a in xy): raise ValueError("nonfinite/out-of-range coordinate")
                    pts=list(zip(xy[::2],xy[1::2]))
                    if len(set(pts))<3: raise ValueError("fewer than 3 unique vertices")
                    area=abs(sum(a[0]*b[1]-b[0]*a[1] for a,b in zip(pts,pts[1:]+pts[:1])))/2
                    if area<=1e-12: raise ValueError("zero polygon area")
                    classes[c]+=1
                    if not original.Polygon(pts).is_valid:
                        issues.append(("review","self_intersection_or_invalid_geometry",str(n)))
                    if w*h*area<16: issues.append(("review","tiny_polygon",str(n)))
                except Exception as exc:
                    issues.append(("block","invalid_label",f"line {n}: {exc}"))
            if not raw.strip(): issues.append(("review","empty_label","may be valid background"))
        except Exception as exc:
            issues.append(("block","unreadable_label",str(exc)))
    return dict(split=split,image=key,label=label,sha256=sha_image,pixel_sha256=pixels,
                dhash=phash,width=w,height=h,label_sha256=labelsha,instances=dict(classes),issues=issues)

def reserve(out):
    if shutil.disk_usage(out).free < MIN_FREE:
        raise RuntimeError("Disk reserve below 3 GiB; prior checkpoints preserved")

def meta(db, key):
    row = db.execute("SELECT value FROM meta WHERE key=?", (key,)).fetchone()
    if row is None:
        raise RuntimeError("Missing checkpoint metadata: " + key)
    return json.loads(row[0])

def put(db, key, value):
    db.execute("INSERT OR REPLACE INTO meta VALUES (?,?)", (key, json_text(value)))

def init(db,cfg,records=None):
    # DDL, identity, and initial cursors share one explicit transaction.
    try:
        db.executescript("""
          BEGIN IMMEDIATE;
          CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT NOT NULL);
          CREATE TABLE source(path TEXT PRIMARY KEY,size INTEGER NOT NULL,sha TEXT NOT NULL);
          CREATE TABLE rows(idx INTEGER PRIMARY KEY, split TEXT NOT NULL, image TEXT UNIQUE NOT NULL,
            label TEXT NOT NULL, pixel TEXT NOT NULL, dhash TEXT NOT NULL, labelsha TEXT NOT NULL, payload TEXT NOT NULL);
          CREATE INDEX pixel_split ON rows(pixel,split,idx);
          CREATE TABLE buckets(part INTEGER, key INTEGER, idx INTEGER, PRIMARY KEY(part,key,idx));
          CREATE TABLE crowded(part INTEGER, key INTEGER, PRIMARY KEY(part,key));
          CREATE TABLE pairs(a INTEGER,b INTEGER,distance INTEGER,cross_split INTEGER,PRIMARY KEY(a,b));
        """)
        db.executemany("INSERT INTO source VALUES (?,?,?)",
                       ((k,size,digest) for k,(size,digest) in (records or {}).items()))
        put(db,"settings",cfg); put(db,"image_next",0); put(db,"near_next",0)
        put(db,"near_pass",0); put(db,"near_after",-1); put(db,"phase","images")
        put(db,"created_utc",time.time())
        db.commit()
    except BaseException:
        db.rollback()
        raise

def representative_ids(db):
    return [idx for (idx,) in db.execute("""SELECT MIN(idx) FROM rows WHERE pixel <> ''
             GROUP BY pixel,split ORDER BY MIN(idx)""")]

def validate_checkpoint(db,cfg,jobs,records):
    if db.execute("PRAGMA quick_check").fetchone()[0]!="ok":
        raise RuntimeError("Checkpoint integrity check failed")
    if meta(db,"settings")!=cfg:
        raise RuntimeError("Dataset, runner, dependency versions or config changed; resume refused")
    if dict((p,(n,h)) for p,n,h in db.execute("SELECT path,size,sha FROM source"))!=records:
        raise RuntimeError("Stored identity manifest mismatch")
    phase=meta(db,"phase"); ix=meta(db,"image_next"); nx=meta(db,"near_next")
    npass=meta(db,"near_pass"); after=meta(db,"near_after")
    if phase not in ("images","near","reports","summary_ready","complete"):
        raise RuntimeError("Unknown checkpoint phase")
    if not 0<=ix<=len(jobs) or npass not in (0,1) or after < -1:
        raise RuntimeError("Checkpoint cursor invalid")
    for count,(idx,split,image,label) in enumerate(db.execute("SELECT idx,split,image,label FROM rows ORDER BY idx")):
        if idx!=count or idx>=ix or split!=jobs[idx][1] or image!=jobs[idx][2].relative_to(jobs[idx][0]).as_posix() or label!=label_key(*jobs[idx]):
            raise RuntimeError("Committed image identity/cursor mismatch")
    if db.execute("SELECT COUNT(*) FROM rows").fetchone()[0]!=ix:
        raise RuntimeError("Image checkpoint count mismatch")
    if phase=="images":
        if nx or npass or after!=-1 or any(db.execute(f"SELECT 1 FROM {table} LIMIT 1").fetchone() for table in ("buckets","pairs","crowded")):
            raise RuntimeError("Near state exists before image phase finished")
        return
    if ix!=len(jobs): raise RuntimeError("Image phase incomplete")
    reps=representative_ids(db)
    if not 0<=nx<=len(reps) or (nx==len(reps) and (npass or after!=-1)):
        raise RuntimeError("Near cursor mismatch")
    # Validate actual memberships and committed representative identities,
    # not merely membership counts. Work scales with the stored state.
    rep_set=set(reps)
    rep_rows = {idx:(split,pixel,dh) for idx,split,pixel,dh in db.execute(
        "SELECT idx,split,pixel,dhash FROM rows WHERE pixel <> ''")
        if idx in rep_set}
    hashes = {}
    for idx,(split,pixel,dh) in rep_rows.items():
        if len(dh)!=16 or any(c not in "0123456789abcdef" for c in dh):
            raise RuntimeError("Invalid representative dHash")
        hashes[idx]=int(dh,16)
    committed=set(reps[:nx])
    current=reps[nx] if nx<len(reps) else None
    expected={(idx,part,key) for idx in committed for part,key in keys_for(hashes[idx])}
    for idx,part,key in db.execute("SELECT idx,part,key FROM buckets"):
        entry=(idx,part,key)
        if entry not in expected:
            raise RuntimeError("Bucket checkpoint mismatch")
        expected.remove(entry)
    if expected:
        raise RuntimeError("Missing committed bucket memberships")
    expected_crowded={(part,key) for part,key in db.execute(
        "SELECT part,key FROM buckets GROUP BY part,key HAVING COUNT(*)>?",(DENSE_LIMIT,))}
    if set(db.execute("SELECT part,key FROM crowded"))!=expected_crowded:
        raise RuntimeError("Crowded bucket checkpoint mismatch")
    if after!=-1:
        if (current is None or after not in committed or
            (rep_rows[after][0]!=rep_rows[current][0]) != (npass==0) or
            not set(keys_for(hashes[after])).intersection(keys_for(hashes[current]))):
            raise RuntimeError("Near page cursor mismatch")
    for a,b,distance,cross in db.execute("SELECT a,b,distance,cross_split FROM pairs"):
        if a not in committed or (b not in committed and b!=current) or a>=b:
            raise RuntimeError("Invalid candidate pair checkpoint")
        sa,pa,_=rep_rows[a]
        sb,pb,_=rep_rows[b]
        if (pa==pb or distance!=(hashes[a]^hashes[b]).bit_count() or
            not 0<=distance<=4 or cross!=int(sa!=sb)):
            raise RuntimeError("Invalid candidate pair checkpoint")
        if b==current and ((npass==0 and not cross) or
                          ((npass==0 or not cross) and a>after)):
            raise RuntimeError("Invalid candidate pair checkpoint")
    if phase in ("reports","summary_ready","complete") and nx!=len(reps):
        raise RuntimeError("Near scan incomplete in final phase")

def images(db,jobs,batch,workers,out,max_batches=None):
    start=meta(db,"image_next")
    completed_batches=0
    with ThreadPoolExecutor(max_workers=workers) as pool:
        for i in range(start,len(jobs),batch):
            reserve(out)
            tasks=[]
            for root,split,image in jobs[i:i+batch]:
                key=image.relative_to(root).as_posix(); label=label_key(root,split,image)
                expected_image=db.execute("SELECT size,sha FROM source WHERE path=?",(key,)).fetchone()
                expected_label=db.execute("SELECT size,sha FROM source WHERE path=?",(label,)).fetchone()
                if expected_image is None: raise RuntimeError("Image absent from source manifest")
                tasks.append((root,split,image,expected_image,expected_label))
            chunk=list(pool.map(audit_captured,tasks))
            with db:
                for k,row in enumerate(chunk,i):
                    expected=jobs[k][2].relative_to(jobs[k][0]).as_posix()
                    if row["image"]!=expected or row["split"]!=jobs[k][1]:
                        raise RuntimeError("Unexpected audit result")
                    db.execute("INSERT INTO rows VALUES (?,?,?,?,?,?,?,?)",
                               (k,row["split"],row["image"],row["label"],row["pixel_sha256"],
                                row["dhash"],row["label_sha256"],json_text(row)))
                put(db,"image_next",i+len(chunk))
            print(f"Committed images {i+len(chunk)}/{len(jobs)}",flush=True)
            completed_batches+=1
            if max_batches is not None and completed_batches>=max_batches and i+len(chunk)<len(jobs):
                return
    with db: put(db,"phase","near")

def keys_for(v):
    return [(b,(v>>shift)&((1<<width)-1)) for b,(shift,width) in enumerate(((0,13),(13,13),(26,13),(39,13),(52,12)))]

def candidate_page(db,keys,after,split,cross):
    union=" UNION ".join("SELECT idx FROM buckets WHERE part=? AND key=? AND idx>?" for _ in keys)
    params=[value for part,key in keys for value in (part,key,after)]
    cmp="<>" if cross else "="
    return db.execute(f"""SELECT c.idx,r.split,r.pixel,r.dhash FROM ({union}) c
                     JOIN rows r ON r.idx=c.idx WHERE r.split {cmp} ? ORDER BY c.idx LIMIT ?""",
                     (*params,split,PAGE)).fetchall()

def near_workload(db):
    """Conservative pair-count bounds from complete image metadata, CPU only."""
    chunks=Counter(); hashes=Counter(); same_pixels=Counter()
    max_path_bytes=0
    reps=representative_ids(db)
    for idx in reps:
        pixel,dh,image=db.execute("SELECT pixel,dhash,image FROM rows WHERE idx=?",(idx,)).fetchone()
        if len(dh)!=16 or any(c not in "0123456789abcdef" for c in dh):
            raise RuntimeError("Invalid representative dHash")
        v=int(dh,16)
        chunks.update(keys_for(v)); hashes[v]+=1; same_pixels[(v,pixel)]+=1
        max_path_bytes=max(max_path_bytes,len(image.encode("utf-8")))
    choose2=lambda n:n*(n-1)//2
    # A qualifying pair must share one or more chunks. Duplicate chunk hits
    # inflate this upper bound; identical hashes guarantee distance zero.
    upper=min(choose2(len(reps)),sum(choose2(n) for n in chunks.values()))
    lower=sum(choose2(n) for n in hashes.values())-sum(choose2(n) for n in same_pixels.values())
    # Disk planning heuristic (not a guarantee): allow 64 bytes for DB
    # pair/index overhead and worst-case CSV path quoting + row fields.
    estimated_bytes=upper*(64+4*max_path_bytes+32)
    return dict(representatives=len(reps),pair_lower_bound=lower,
                candidate_upper_bound=upper,max_bucket=max(chunks.values(),default=0),
                estimated_pair_and_csv_bytes=estimated_bytes)

def near_gate(db,out,max_work):
    plan=near_workload(db)
    print("NEAR_WORKLOAD "+json.dumps(plan,sort_keys=True),flush=True)
    if plan["candidate_upper_bound"]>max_work:
        raise RuntimeError("Near-work budget exceeded; checkpoint preserved. Review the workload before resuming.")
    spare=max(0,shutil.disk_usage(out).free-MIN_FREE)
    if plan["estimated_pair_and_csv_bytes"]>spare:
        raise RuntimeError("Near-work disk estimate exceeds usable free space; checkpoint preserved.")
    return plan

def near_scan(db,batch,out,max_pages=None):
    # All five bucket memberships are retained: no silent cap. Deduplicate
    # candidates in SQL, step through bounded pages, persist each pair page and
    # cursor together. Every earlier representative sharing any chunk is tested.
    reps=representative_ids(db)
    completed_pages=0
    while meta(db,"near_next")<len(reps):
        reserve(out)
        pos=meta(db,"near_next"); idx=reps[pos]
        split,pixel,dh=db.execute("SELECT split,pixel,dhash FROM rows WHERE idx=?",(idx,)).fetchone()
        if len(dh)!=16: raise RuntimeError(f"Missing dHash for decoded image index {idx}")
        v=int(dh,16); keys=keys_for(v)
        stage=meta(db,"near_pass"); after=meta(db,"near_after")
        rows=candidate_page(db,keys,after,split,cross=(stage==0))
        with db:
            if rows:
                for other,osplit,opixel,odh in rows:
                    if other>=idx: raise RuntimeError("Candidate is not an earlier representative")
                    if opixel==pixel: continue
                    distance=(v^int(odh,16)).bit_count()
                    if distance<=4:
                        db.execute("INSERT INTO pairs VALUES (?,?,?,?)",(other,idx,distance,int(osplit!=split)))
                put(db,"near_after",rows[-1][0])
            elif stage==0:
                put(db,"near_pass",1); put(db,"near_after",-1)
            else:
                for part,key in keys:
                    if db.execute("SELECT 1 FROM buckets WHERE part=? AND key=? LIMIT 1 OFFSET ?",(part,key,DENSE_LIMIT-1)).fetchone():
                        db.execute("INSERT OR IGNORE INTO crowded VALUES (?,?)",(part,key))
                    db.execute("INSERT INTO buckets VALUES (?,?,?)",(part,key,idx))
                put(db,"near_next",pos+1); put(db,"near_pass",0); put(db,"near_after",-1)
        if not rows and stage==1 and ((pos+1)%batch==0 or pos+1==len(reps)):
            print(f"Committed exact near scan {pos+1}/{len(reps)}",flush=True)
        completed_pages+=1
        if max_pages is not None and completed_pages>=max_pages and meta(db,"near_next")<len(reps):
            return
    with db: put(db,"phase","reports")

def atomic_csv(path, fields, rows):
    tmp=path.with_suffix(path.suffix+".partial")
    with tmp.open("w",newline="",encoding="utf-8") as f:
        writer=csv.DictWriter(f,fieldnames=fields,extrasaction="ignore")
        writer.writeheader(); writer.writerows(rows)
        f.flush(); os.fsync(f.fileno())
    os.replace(tmp,path)

def atomic_json(path,obj):
    tmp=path.with_suffix(path.suffix+".partial")
    with tmp.open("w",encoding="utf-8") as f:
        json.dump(obj,f,indent=2); f.flush(); os.fsync(f.fileno())
    os.replace(tmp,path)

def audit_rows(db):
    for (payload,) in db.execute("SELECT payload FROM rows ORDER BY idx"):
        yield json.loads(payload)

def reports(db, root, out, cfg):
    # Aggregate all committed image and near-scan results. No partial result
    # is treated as complete; recovery can regenerate reports from the DB.
    reserve(out)
    image_counts=Counter(); counts=defaultdict(Counter); issue_counts=Counter()
    blocks=0
    for r in audit_rows(db):
        image_counts[r["split"]]+=1
        counts[r["split"]].update({int(k):v for k,v in r["instances"].items()})
        for sev,kind,detail in r["issues"]:
            issue_counts[kind]+=1
            blocks+=int(sev=="block")
    atomic_csv(out/"manifest.csv",["split","image","label","sha256","pixel_sha256","dhash","width","height","label_sha256","instances","issues"],
               ({**r,"instances":json.dumps(r["instances"]),"issues":json.dumps(r["issues"])} for r in audit_rows(db)))
    atomic_csv(out/"review_queue.csv",["split","image","severity","issue","detail"],
               (dict(image=r["image"],split=r["split"],severity=s,issue=k,detail=d)
                for r in audit_rows(db) for s,k,d in r["issues"]))
    group_query="""SELECT pixel,COUNT(*),COUNT(DISTINCT split),COUNT(DISTINCT labelsha)
                   FROM rows WHERE pixel <> '' GROUP BY pixel HAVING COUNT(*)>1"""
    exact_groups=0; cross_groups=0
    for pixel,n,ns,nl in db.execute(group_query):
        exact_groups+=1; cross_groups+=int(ns>1)
    def duplicates():
        for pixel,n,ns,nl in db.execute(group_query):
            kind="cross_split_exact" if ns>1 else "same_split_exact"
            if nl>1: kind+="_label_conflict"
            for image,split,labelsha in db.execute("SELECT image,split,labelsha FROM rows WHERE pixel=? ORDER BY idx",(pixel,)):
                yield dict(group=pixel,kind=kind,image=image,split=split,label_sha256=labelsha)
    atomic_csv(out/"exact_duplicates.csv",["group","kind","image","split","label_sha256"],duplicates())
    atomic_csv(out/"near_duplicate_candidates.csv",["image_a","image_b","distance","cross_split"],
               (dict(image_a=a,image_b=b,distance=d,cross_split=bool(c)) for a,b,d,c in db.execute(
                  """SELECT x.image,y.image,p.distance,p.cross_split FROM pairs p
                      JOIN rows x ON x.idx=p.a JOIN rows y ON y.idx=p.b ORDER BY p.b,p.a""")))
    expected={r[0] for r in db.execute("SELECT label FROM rows")}
    orphans=[p for (p,) in db.execute("SELECT path FROM source ORDER BY path")
             if any(p.startswith(f"labels/{split}/") for split in SPLITS)
             and Path(p).suffix.lower()==".txt" and p not in expected]
    atomic_csv(out/"orphan_labels.csv",["label"],(dict(label=p) for p in orphans))
    atomic_csv(out/"class_distribution.csv",["split","class","instances"],
               (dict(split=s,**{"class":name},instances=c[i]) for s,c in counts.items() for i,name in enumerate(original.NAMES)))
    result=dict(status="audit_complete_review_required",source=str(root),images=dict(image_counts),
                issues=dict(issue_counts),blocking_issues=blocks,exact_duplicate_groups=exact_groups,
                cross_split_exact_groups=cross_groups,
                near_pairs=db.execute("SELECT COUNT(*) FROM pairs").fetchone()[0],
                cross_split_near_candidates=db.execute("SELECT COUNT(*) FROM pairs WHERE cross_split=1").fetchone()[0],
                crowded_hash_buckets=db.execute("SELECT COUNT(*) FROM crowded").fetchone()[0],
                crowded_hash_buckets_unresolved=0,near_candidate_scan_complete=True,
                elapsed_wall_seconds_since_init=round(time.time()-meta(db,"created_utc"),2),
                near_scan_enabled=True,polygon_geometry_checked=True,orphan_labels=len(orphans),
                independent_test_present=bool(image_counts.get("test")),manifest_sha256=sha(out/"manifest.csv"),
                dataset_identity=cfg["dataset"],checkpoint_schema=SCHEMA,training_allowed=False,
                report_hashes={p.name:sha(p) for p in sorted(out.glob("*.csv"))},
                limitations=["dHash candidates are not proof of duplication or semantic errors.",
                    "All matching chunk entries scanned, including dense buckets; dHash threshold still misses visually similar pairs outside distance four.",
                    "Exact pixel representatives per split omit repeated member-pair counts by design; missing/empty labels need review.",
                    "No semantic label verification, annotation repair, independent-test provenance or model accuracy verification.",
                    "Captured bytes are checked against the identity manifest; full-tree checks are not filesystem snapshots. Keep dataset immutable."])
    # Recheck the complete data identity before committing a final report.
    if fingerprint(root)!=cfg["dataset"]:
        raise RuntimeError("Dataset changed during audit; refusing final report")
    # Commit the proposed summary into SQLite first. Publish exactly this
    # summary via atomic replace; resume can finish either side of the boundary.
    with db:
        put(db,"final_summary",result)
        put(db,"phase","summary_ready")
    publish_summary(db,out)

def publish_summary(db,out):
    result=meta(db,"final_summary")
    for name,expected in result["report_hashes"].items():
        if sha(out/name)!=expected: raise RuntimeError(f"Final report hash mismatch: {name}")
    path=out/"audit_summary.json"
    if path.exists():
        if json.loads(path.read_text(encoding="utf-8"))!=result:
            raise RuntimeError("Existing final summary differs from checkpoint")
    else:
        if meta(db,"phase")=="complete": raise RuntimeError("Completed summary missing; manual review required")
        atomic_json(path,result)
    if meta(db,"phase")!="complete":
        with db: put(db,"phase","complete")
    print(json.dumps(result,indent=2),flush=True)

def main():
    ap=argparse.ArgumentParser(__doc__)
    ap.add_argument("--resume",action="store_true")
    ap.add_argument("--dataset",type=Path,default=ROOT,help="Existing immutable dataset directory")
    ap.add_argument("--out",type=Path,default=OUT,help="Separate checkpoint directory")
    ap.add_argument("--max-image-batches",type=int,help="Pause after this many committed image batches")
    ap.add_argument("--max-near-pages",type=int,help="Pause after this many committed near-scan transactions")
    ap.add_argument("--batch",type=int,default=500)
    ap.add_argument("--workers",type=int,default=1)
    ap.add_argument("--images-only",action="store_true",help="Stop after image phase and report near-scan workload")
    ap.add_argument("--max-near-work",type=int,default=10_000_000,help="Maximum conservative candidate count; never silently truncates")
    args=ap.parse_args()
    if any(n is not None and n<1 for n in (args.max_image_batches,args.max_near_pages)):
        ap.error("chunk limits must be positive")
    if args.max_near_work<0: ap.error("max-near-work must be nonnegative")
    if not 1<=args.workers<=2 or not 1<=args.batch<=1000:
        ap.error("workers: 1-2, batch: 1-1000")
    if Path("/dev/nvidia0").exists() or Path("/proc/driver/nvidia/gpus").exists():
        raise RuntimeError("GPU runtime detected; CPU audit only")
    root_arg=args.dataset
    out_arg=args.out
    check_plain(root_arg)
    root=root_arg.resolve(); out=out_arg.resolve()
    if not root_arg.is_dir() or out==root or root in out.parents or out in root.parents:
        raise RuntimeError("Restored dataset missing or unsafe output path")
    if args.resume:
        if not out_arg.is_dir():
            raise RuntimeError("No matching output directory; do not overwrite existing outputs")
    else:
        out_arg.mkdir(exist_ok=False)
    check_plain(out_arg)
    check_output_files(out)
    # Interprocess lock survives normal checkpoint commits and releases on exit.
    lock=(out/"runner.lock").open("a+b")
    db=None
    try:
        lock.seek(0,os.SEEK_END)
        if lock.tell()==0:
            lock.write(b"0");lock.flush();os.fsync(lock.fileno())
        lock.seek(0)
        if os.name=="nt":
            import msvcrt
            msvcrt.locking(lock.fileno(),msvcrt.LK_NBLCK,1)
        else:
            import fcntl
            fcntl.flock(lock.fileno(),fcntl.LOCK_EX|fcntl.LOCK_NB)
        reserve(out)
        identity,records=scan_identity(root)
        jobs=jobs_for(root,records)
        cfg=settings(root,jobs,args.batch,identity)
        db=sqlite3.connect(str(out/"checkpoint.sqlite3"),timeout=5)
        db.execute("PRAGMA journal_mode=DELETE")
        db.execute("PRAGMA synchronous=FULL")
        tables={name for (name,) in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        if not tables:
            # An interrupted bootstrap may leave an empty DB. Never initialize
            # over existing reports or unrelated files.
            allowed={"runner.lock","checkpoint.sqlite3","checkpoint.sqlite3-journal"}
            if any(p.name not in allowed for p in out.iterdir()):
                raise RuntimeError("Unrecognized files in uninitialized checkpoint")
            init(db,cfg,records)
        elif not args.resume:
            raise RuntimeError("Existing checkpoint requires explicit resume")
        validate_checkpoint(db,cfg,jobs,records)
        if meta(db,"phase")=="images":
            images(db,jobs,args.batch,args.workers,out,args.max_image_batches)
        if meta(db,"phase")=="images":
            print("CHECKPOINT_PAUSED "+json.dumps({"phase":"images","committed":meta(db,"image_next"),"total":len(jobs)}),flush=True)
            return
        if args.images_only:
            if meta(db,"phase")!="near":
                raise RuntimeError("Image-only plan requires a checkpoint in the near phase")
            print("NEAR_WORKLOAD "+json.dumps(near_workload(db),sort_keys=True),flush=True)
            return
        if meta(db,"phase")=="near":
            near_gate(db,out,args.max_near_work)
            near_scan(db,args.batch,out,args.max_near_pages)
        if meta(db,"phase")=="near":
            print("CHECKPOINT_PAUSED "+json.dumps({"phase":"near","committed":meta(db,"near_next"),"total":len(representative_ids(db))}),flush=True)
            return
        if meta(db,"phase")=="reports": reports(db,root,out,cfg)
        elif meta(db,"phase") in ("summary_ready","complete"):
            publish_summary(db,out)


    finally:
        if db is not None: db.close()
        lock.close()

if __name__=="__main__":
    main()
