"""Turn a captured getOrder response into a sanitized test fixture.
Keeps only parser-relevant fields; replaces order ids, product names and card details.
usage: python -I tools/make-fixture.py <raw.json> <out.json> <fake-order-number>"""
import json, sys

src, out, n = sys.argv[1], sys.argv[2], int(sys.argv[3])
o = json.load(open(src, encoding="utf-8"))["response"]["data"]["order"]
fake_id = f"2000000{n:08d}"
pd = o.get("priceDetails") or {}

def money(x):
    return None if x is None else {"value": x.get("value"), "displayValue": x.get("displayValue")}

item_no = 0
def item(i):
    global item_no
    item_no += 1
    pi = i.get("productInfo") or {}
    return {
        "quantity": i.get("quantity"),
        "productInfo": {"usItemId": pi.get("usItemId"), "name": f"Product {item_no}", "categoryPathId": pi.get("categoryPathId")},
        "priceInfo": {"linePrice": money((i.get("priceInfo") or {}).get("linePrice"))},
    }

groups = []
for gk in [k for k in o if k.startswith("groups")]:
    for g in o[gk] or []:
        groups.append({
            "fulfillmentType": g.get("fulfillmentType"),
            "categories": [{"type": c.get("type"), "items": [item(i) for i in c.get("items") or []]} for c in g.get("categories") or []],
        })

fixture = {"data": {"order": {
    "id": fake_id,
    "displayId": f"{fake_id[:7]}-{fake_id[7:]}",
    "type": o.get("type"),
    "orderDate": o.get("orderDate"),
    "priceDetails": {
        "subTotal": money(pd.get("subTotal")),
        "taxTotal": money(pd.get("taxTotal")),
        "grandTotal": money(pd.get("grandTotal")),
        "driverTip": money(pd.get("driverTip")),
        "fees": [{"label": f.get("label"), "value": f.get("value")} for f in pd.get("fees") or []],
        "discounts": [{"label": f.get("label"), "value": f.get("value")} for f in pd.get("discounts") or []],
        "refund": pd.get("refund"),
    },
    "paymentMethods": [{"paymentType": p.get("paymentType"), "title": "Card", "description": "Ending in 0000",
                        "displayValues": p.get("displayValues")} for p in o.get("paymentMethods") or []],
    "groups_2101": groups,
}}}
json.dump(fixture, open(out, "w", encoding="utf-8"), indent=1)
print(out, len(groups), "groups,", item_no, "items")
