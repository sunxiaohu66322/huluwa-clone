# -*- coding: utf-8 -*-
"""用葫芦娃自己落盘的 keyword/*.json 回填 products.jsonl 里空缺的 shop / salesText / shopSold。
只按 productId 精确匹配；已有值的字段不覆盖。"""
import json, glob, os, shutil, sys, time

SRC = r"G:\Users\Administrator\Documents\葫芦娃采集数据\keyword\*.json"
DB = r"D:\huluwa_clone\data\products.jsonl"

# 1) 建索引
idx = {}
files = sorted(glob.glob(SRC))
for fp in files:
    try:
        raw = open(fp, "r", encoding="utf-8").read()
        j = json.loads(raw)
    except Exception as e:
        print("SKIP", os.path.basename(fp), e); continue
    prods = j.get("products") if isinstance(j, dict) else j
    if not isinstance(prods, list):
        continue
    for p in prods:
        pid = str(p.get("productId") or "").strip()
        if not pid:
            continue
        rec = idx.setdefault(pid, {})
        for k_src, k_dst in (("shop", "shop"), ("salesText", "salesText"), ("shopSold", "shopSold"), ("sales", "sales")):
            v = p.get(k_src)
            if v not in (None, "", 0) and not rec.get(k_dst):
                rec[k_dst] = v
print("索引: %d 个文件, %d 个 productId" % (len(files), len(idx)))

# 2) 备份
ts = time.strftime("%Y%m%d%H%M%S")
bakdir = r"D:\huluwa_clone\_backup"
os.makedirs(bakdir, exist_ok=True)
bak = os.path.join(bakdir, "products.jsonl.bak-%s" % ts)
shutil.copy2(DB, bak)
print("备份:", bak)

# 3) 回填
lines = open(DB, "r", encoding="utf-8").read().splitlines()
out, hit, miss, changed = [], 0, 0, 0
for ln in lines:
    if not ln.strip():
        continue
    try:
        o = json.loads(ln)
    except Exception:
        out.append(ln); continue
    pid = str(o.get("productId") or "")
    src = idx.get(pid)
    if src:
        hit += 1
        dirty = False
        if not o.get("shop") and src.get("shop"):
            o["shop"] = src["shop"]; dirty = True
        if not o.get("salesText") and src.get("salesText"):
            o["salesText"] = src["salesText"]; dirty = True
        if not o.get("shopSold") and src.get("shopSold"):
            o["shopSold"] = src["shopSold"]; dirty = True
        if not o.get("sales") and src.get("sales"):
            o["sales"] = src["sales"]; dirty = True
        if dirty:
            changed += 1
            o["backfilledAt"] = time.strftime("%Y-%m-%dT%H:%M:%S")
    else:
        miss += 1
    out.append(json.dumps(o, ensure_ascii=False))

open(DB, "w", encoding="utf-8", newline="\n").write("\n".join(out) + "\n")
print("总计:%d  命中:%d  未命中:%d  实际修改:%d" % (len(out), hit, miss, changed))

# 4) 读回校验
chk = [json.loads(l) for l in open(DB, "r", encoding="utf-8").read().splitlines() if l.strip()]
for f in ("shop", "salesText", "shopSold"):
    n = sum(1 for r in chk if r.get(f))
    print("  有 %-10s %d / %d" % (f, n, len(chk)))
