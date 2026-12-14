"""Print the key structure of a JSON file: types, numbers, and short strings only.
usage: python -I tools/skeleton.py <file.json> [max_depth]"""
import json, sys

def walk(v, path, depth, out, maxd):
    if depth > maxd: return
    if isinstance(v, dict):
        for k, x in v.items(): walk(x, f"{path}.{k}", depth + 1, out, maxd)
    elif isinstance(v, list):
        out.append(f"{path}[] ({len(v)})")
        if v: walk(v[0], f"{path}[0]", depth + 1, out, maxd)
    elif isinstance(v, str):
        out.append(f"{path} = {v!r}" if len(v) <= 30 else f"{path} = str({len(v)})")
    else:
        out.append(f"{path} = {v!r}")

d = json.load(open(sys.argv[1], encoding="utf-8"))
out = []
walk(d.get("response"), "", 0, out, int(sys.argv[2]) if len(sys.argv) > 2 else 12)
print(d["method"], d["url"].split("?")[0])
print("\n".join(out))
