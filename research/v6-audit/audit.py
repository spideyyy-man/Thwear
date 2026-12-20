"""Wardrobe V6: read-only CPU audit. No training; no source mutation."""
import argparse, csv, hashlib, json, math, os, tarfile, time
from pathlib import Path
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from PIL import Image, ImageOps
try:
    from shapely.geometry import Polygon
except ImportError:
    Polygon = None

NAMES = "t_shirt tank_camisole sweater_pullover sweatshirt_hoodie jeans shorts leggings skirt jacket cardigan dress jumpsuit belt watch cap_hat tie gloves socks".split()
EXT = {'.jpg','.jpeg','.png','.webp','.bmp','.tif','.tiff'}
ROOT = Path('/content/drive/MyDrive/wardrobe-os')
ARCHIVE = ROOT/'training_runs/v5_accuracy_intelligence_01/v5_automated_research_01/prepared_dataset.tar.gz'

def atomic_json(path, obj):
    tmp = path.with_suffix('.tmp')
    tmp.write_text(json.dumps(obj, indent=2), encoding='utf-8')
    tmp.replace(path)

def digest(data):
    return hashlib.sha256(data).hexdigest()

def restore(archive, target):
    if target.exists():
        raise RuntimeError(f'Restore destination already exists: {target}')
    target.mkdir(parents=True)
    with tarfile.open(archive) as tar:
        # Python's data filter blocks traversal, links outside destination and special files.
        for member in tar:
            if not (member.isfile() or member.isdir()):
                raise RuntimeError(f'Unsupported archive entry: {member.name}')
            tar.extract(member, path=target, filter='data')
    candidates = [p.parent.parent for p in target.rglob('images/train') if p.is_dir()]
    if len(candidates) != 1:
        raise RuntimeError(f'Expected one dataset root, found {candidates}')
    return candidates[0]

def audit_one(job):
    root, split, image = job
    key = image.relative_to(root).as_posix()
    label = root/'labels'/split/image.relative_to(root/'images'/split).with_suffix('.txt')
    issues, classes, labels = [], Counter(), []
    sha, pixels, phash, w, h, labelsha = '', '', '', 0, 0, ''
    try:
        sha = digest(image.read_bytes())
        with Image.open(image) as src:
            im = ImageOps.exif_transpose(src).convert('RGB')
            w,h = im.size
            pixels = digest(f'{w}x{h}:'.encode()+im.tobytes())
            gray = im.convert('L').resize((9,8), Image.Resampling.LANCZOS)
            vals = list(gray.getdata())
            v=0
            for y in range(8):
                for x in range(8):
                    v=(v<<1)|int(vals[y*9+x]>vals[y*9+x+1])
            phash = f'{v:016x}'
            if min(w,h)<64: issues.append(('review','tiny_image',''))
    except Exception as exc:
        issues.append(('block','invalid_image',str(exc)))
    try:
        raw=label.read_bytes()
        labelsha=digest(raw)
        for n,line in enumerate(raw.decode('utf-8-sig').splitlines(),1):
            if not line.strip(): continue
            try:
                tok=line.split()
                c=int(tok[0])
                xy=list(map(float,tok[1:]))
                if not 0<=c<len(NAMES): raise ValueError('invalid class')
                if len(xy)<6 or len(xy)%2: raise ValueError('invalid polygon length')
                if any(not math.isfinite(a) or a<0 or a>1 for a in xy): raise ValueError('nonfinite/out-of-range coordinate')
                pts=list(zip(xy[::2],xy[1::2]))
                if len(set(pts))<3: raise ValueError('fewer than 3 unique vertices')
                area=abs(sum(a[0]*b[1]-b[0]*a[1] for a,b in zip(pts,pts[1:]+pts[:1])))/2
                if area<=1e-12: raise ValueError('zero polygon area')
                classes[c]+=1
                labels.append((c,area))
                if Polygon is not None and not Polygon(pts).is_valid:
                    issues.append(('review','self_intersection_or_invalid_geometry',str(n)))
                if w*h*area<16:
                    issues.append(('review','tiny_polygon',str(n)))
            except Exception as exc:
                issues.append(('block','invalid_label',f'line {n}: {exc}'))
        if not raw.strip(): issues.append(('review','empty_label','may be valid background'))
    except FileNotFoundError:
        issues.append(('review','missing_label','may be valid background'))
    except Exception as exc:
        issues.append(('block','unreadable_label',str(exc)))
    return dict(split=split,image=key,label=label.relative_to(root).as_posix(),sha256=sha,
                pixel_sha256=pixels,dhash=phash,width=w,height=h,label_sha256=labelsha,
                instances=dict(classes),issues=issues)

def csvwrite(path, rows, fields):
    with path.open('w',newline='',encoding='utf-8') as f:
        wr=csv.DictWriter(f,fieldnames=fields,extrasaction='ignore')
        wr.writeheader(); wr.writerows(rows)

def audit(root,out,workers=4,near=True):
    root=root.resolve(); out=out.resolve()
    if out==root or root in out.parents: raise ValueError('report must be outside source dataset')
    out.mkdir(parents=True,exist_ok=False)
    jobs=[]
    for split in ('train','val','test'):
        base=root/'images'/split
        if base.is_dir():
            jobs.extend((root,split,p) for p in sorted(base.rglob('*')) if p.is_file() and p.suffix.lower() in EXT)
    if not jobs or not any(j[1]=='train' for j in jobs) or not any(j[1]=='val' for j in jobs):
        raise ValueError('train and val images required')
    rows=[]; start=time.monotonic()
    with ThreadPoolExecutor(max_workers=workers) as ex:
        for i,row in enumerate(ex.map(audit_one,jobs),1):
            rows.append(row)
            if i%1000==0: print(f'Audited {i}/{len(jobs)} images',flush=True)
    issues=[dict(image=r['image'],split=r['split'],severity=s,issue=k,detail=d) for r in rows for s,k,d in r['issues']]
    groups=defaultdict(list)
    counts=defaultdict(Counter)
    for i,r in enumerate(rows):
        counts[r['split']].update(r['instances'])
        if r['pixel_sha256']: groups[r['pixel_sha256']].append(i)
    duplicates=[]; nearpairs=[]; crowded=set()
    for sha, ids in groups.items():
        if len(ids)<2: continue
        splits={rows[i]['split'] for i in ids}
        labs={rows[i]['label_sha256'] for i in ids}
        kind='cross_split_exact' if len(splits)>1 else 'same_split_exact'
        if len(labs)>1: kind+='_label_conflict'
        for i in ids:
            duplicates.append(dict(group=sha,kind=kind,image=rows[i]['image'],split=rows[i]['split'],label_sha256=rows[i]['label_sha256']))
    if near:
        # Five disjoint chunks: every pair within Hamming distance 4 shares one chunk.
        # Very crowded buckets are explicitly reported rather than silently exhausting memory.
        buckets=defaultdict(list)
        representatives=[ids[0] for ids in groups.values()]
        # Keep representatives per split so a duplicate group does not hide leakage.
        representatives=[i for ids in groups.values() for i in {next(j for j in ids if rows[j]['split']==s) for s in {rows[j]['split'] for j in ids}}]
        for pos,i in enumerate(representatives):
            r=rows[i]; v=int(r['dhash'],16); keys=[]; candidates=set()
            for b,(shift,width) in enumerate(((0,13),(13,13),(26,13),(39,13),(52,12))):
                k=(b,(v>>shift)&((1<<width)-1)); keys.append(k)
                if len(buckets[k])>=256: crowded.add(k)
                else: candidates.update(buckets[k])
            for j in sorted(candidates):
                other=rows[j]
                if r['pixel_sha256']==other['pixel_sha256']: continue
                d=(v^int(other['dhash'],16)).bit_count()
                if d<=4:
                    nearpairs.append(dict(image_a=other['image'],image_b=r['image'],distance=d,cross_split=other['split']!=r['split']))
            for k in keys:
                if len(buckets[k])<256: buckets[k].append(i)
            if (pos+1)%5000==0: print(f'Near-duplicate scan {pos+1}/{len(representatives)}',flush=True)
    expected={r['label'] for r in rows}
    orphans=[]
    for split in ('train','val','test'):
        base=root/'labels'/split
        if base.exists():
            orphans.extend(p.relative_to(root).as_posix() for p in base.rglob('*.txt') if p.relative_to(root).as_posix() not in expected)
    csvwrite(out/'manifest.csv',({**r,'instances':json.dumps(r['instances']),'issues':json.dumps(r['issues'])} for r in rows),
             ['split','image','label','sha256','pixel_sha256','dhash','width','height','label_sha256','instances','issues'])
    csvwrite(out/'review_queue.csv',issues,['split','image','severity','issue','detail'])
    csvwrite(out/'exact_duplicates.csv',duplicates,['group','kind','image','split','label_sha256'])
    csvwrite(out/'near_duplicate_candidates.csv',nearpairs,['image_a','image_b','distance','cross_split'])
    csvwrite(out/'orphan_labels.csv',({'label':p} for p in orphans),['label'])
    csvwrite(out/'class_distribution.csv',({'split':s,'class':name,'instances':c[i]} for s,c in counts.items() for i,name in enumerate(NAMES)),['split','class','instances'])
    result=dict(status='audit_complete_review_required',source=str(root),images=dict(Counter(r['split'] for r in rows)),
                issues=dict(Counter(x['issue'] for x in issues)),blocking_issues=sum(x['severity']=='block' for x in issues),
                exact_duplicate_groups=sum(len(ids)>1 for ids in groups.values()),
                cross_split_exact_groups=sum(len({rows[i]['split'] for i in ids})>1 for ids in groups.values()),
                near_pairs=len(nearpairs),cross_split_near_candidates=sum(x['cross_split'] for x in nearpairs),
                crowded_hash_buckets=len(crowded),near_scan_enabled=near,polygon_geometry_checked=Polygon is not None,
                orphan_labels=len(orphans),independent_test_present=any(r['split']=='test' for r in rows),
                manifest_sha256=digest((out/'manifest.csv').read_bytes()),elapsed_seconds=round(time.monotonic()-start,2),
                training_allowed=False,limitations=['Perceptual hashes are candidate signals, not proof of duplicates or semantic errors.',
                'Crowded hash buckets may omit pairs. Missing/empty labels require review.',
                'No semantic label verification, annotation repair, new data acquisition, or independent-test provenance verification has been performed.'])
    atomic_json(out/'audit_summary.json',result)
    print(json.dumps(result,indent=2),flush=True)
    return result

def main():
    p=argparse.ArgumentParser()
    p.add_argument('--dataset',type=Path,default=Path('/content/wardrobe_v3/dataset'))
    p.add_argument('--archive',type=Path,default=ARCHIVE)
    p.add_argument('--restore-dir',type=Path,default=Path('/content/wardrobe_v6_restore'))
    p.add_argument('--out',type=Path,default=ROOT/'training_runs/v6_data_curation/audit_01')
    p.add_argument('--workers',type=int,default=4)
    p.add_argument('--no-near',action='store_true')
    args=p.parse_args()
    if not 1<=args.workers<=16: p.error('workers must be 1..16')
    # Colab GPU allocations may consume units even when doing CPU work.
    if Path('/dev/nvidia0').exists() or Path('/proc/driver/nvidia/gpus').exists():
        raise RuntimeError('GPU runtime detected. Select a CPU runtime before running the audit.')
    root=args.dataset
    if not (root/'images/train').is_dir():
        print('Restoring existing V5 dataset archive to a new directory...',flush=True)
        root=restore(args.archive,args.restore_dir)
    audit(root,args.out,args.workers,not args.no_near)

if __name__=='__main__': main()
