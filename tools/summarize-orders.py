"""Summarize every getOrder response in an extracted capture dir (no names/addresses printed).
usage: python -I tools/summarize-orders.py <raw-dir>"""
import json, os, sys

def v(x, *path):
    for p in path:
        if x is None: return None
        x = x.get(p) if isinstance(x, dict) else None
    return x

raw = sys.argv[1]
seen = set()
for name in sorted(os.listdir(raw), key=lambda n: int(n.split(".")[0]) if n[0].isdigit() else -1):
    if not name.endswith(".json"): continue
    d = json.load(open(os.path.join(raw, name), encoding="utf-8"))
    if "/getOrder/" not in d["url"] or not isinstance(d["response"], dict): continue
    o = v(d["response"], "data", "order")
    if not o or o["id"] in seen: continue
    seen.add(o["id"])
    pd = o.get("priceDetails") or {}
    print(f"== {name} type={o.get('type')} date={o.get('orderDate')} items={o.get('itemCount')}")
    print(f"   sub={v(pd,'subTotal','value')} tax={v(pd,'taxTotal','value')} tip={v(pd,'driverTip','value')} "
          f"fees={[ (f.get('label'), f.get('value')) for f in pd.get('fees') or []]} "
          f"disc={[ (f.get('label'), f.get('value')) for f in pd.get('discounts') or []]} "
          f"total={v(pd,'grandTotal','value')} withTips={v(pd,'grandTotalWithTips','value')} refund={pd.get('refund')}")
    for p in o.get("paymentMethods") or []:
        print(f"   pay {p.get('paymentType')} {p.get('cardType')} {p.get('displayValues')}")
    groups = [k for k in o if k.startswith("groups")]
    for gk in groups:
        for g in o[gk] or []:
            items = g.get("items") or []
            cats = [i for c in g.get("categories") or [] for i in c.get("items") or []]
            print(f"   {gk} {g.get('fulfillmentType')} status={v(g,'status','statusType')} items={len(items)} catItems={len(cats)} "
                  f"po={v(g,'shipment','purchaseOrderId')} return={bool(g.get('returnInfo') or v(g,'returnTrackerDetails'))}")
            for c in g.get("categories") or []:
                for i in (c.get("items") or [])[:50]:
                    print(f"      q={i.get('quantity')} line={v(i,'priceInfo','linePrice','value')} cat={v(i,'productInfo','categoryPathId')} "
                          f"ret={i.get('returnId')} st={i.get('status') or i.get('itemStatus')}")
