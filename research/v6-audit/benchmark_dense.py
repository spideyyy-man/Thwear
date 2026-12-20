"""Bounded synthetic benchmark: no data, no models, no network."""
import argparse
import contextlib
import io
import json
from pathlib import Path
import random
import sqlite3
import tempfile
import time
from unittest import mock
import audit_checkpointed_v6_exact as runner

def run(n, mode):
    assert 2 <= n <= 2048
    assert mode in ("dense", "shared_chunk", "random")
    rng = random.Random(123)
    values = [0 if mode=="dense" else rng.getrandbits(51)<<13 if mode=="shared_chunk" else rng.getrandbits(64) for _ in range(n)]
    splits = ["val" if i%5==0 else "train" for i in range(n)]
    expected = sum((a^b).bit_count()<=4 for i,a in enumerate(values) for b in values[:i])
    expected_cross = sum((a^b).bit_count()<=4 and splits[i]!=splits[j] for i,a in enumerate(values) for j,b in enumerate(values[:i]))
    with tempfile.TemporaryDirectory(prefix="v6-benchmark-") as directory:
        out=Path(directory)
        p=out/"checkpoint.sqlite3"
        with contextlib.closing(sqlite3.connect(p)) as db:
            db.execute("PRAGMA journal_mode=DELETE")
            db.execute("PRAGMA synchronous=FULL")
            runner.init(db,{})
            with db:
                for i,(s,v) in enumerate(zip(splits,values)):
                    name=f"images/{s}/{i}.png"
                    h=f"{i:064x}"
                    payload=dict(split=s,image=name,label=name,sha256=h,pixel_sha256=h,dhash=f"{v:016x}",width=80,height=80,label_sha256="label",instances={},issues=[])
                    db.execute("INSERT INTO rows VALUES (?,?,?,?,?,?,?,?)",(i,s,name,name,h,payload["dhash"],"label",json.dumps(payload)))
                runner.put(db,"image_next",n)
                runner.put(db,"phase","near")
            t=time.perf_counter()
            with contextlib.redirect_stdout(io.StringIO()):
                runner.near_scan(db,500,out)
            seconds=time.perf_counter()-t
            count,cross=db.execute("SELECT COUNT(*),COALESCE(SUM(cross_split),0) FROM pairs").fetchone()
            assert (count,cross)==(expected,expected_cross),(count,cross,expected,expected_cross)
            result=dict(mode=mode,n=n,seconds=round(seconds,3),pairs=count,cross=cross,sqlite_bytes=p.stat().st_size)
    return result

if __name__=="__main__":
    ap=argparse.ArgumentParser()
    ap.add_argument("--sizes",nargs="+",type=int,default=[128,256,512,1024])
    ap.add_argument("--modes",nargs="+",default=["dense","shared_chunk","random"])
    args=ap.parse_args()
    for mode in args.modes:
        for n in args.sizes:
            print(json.dumps(run(n,mode)),flush=True)
