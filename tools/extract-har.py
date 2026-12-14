"""Pull retailer JSON responses out of a HAR file, dropping every header and cookie.

usage: python -I tools/extract-har.py <file.har> <out-dir>
Writes <out-dir>/index.tsv (n, method, status, bytes, url) and <out-dir>/<n>.json bodies.
"""
import base64, json, os, sys
from urllib.parse import urlsplit

HOSTS = ("walmart.com", "samsclub.com")

def main(har_path: str, out_dir: str) -> None:
    with open(har_path, encoding="utf-8") as f:
        har = json.load(f)
    os.makedirs(out_dir, exist_ok=True)
    rows = []
    for n, e in enumerate(har["log"]["entries"]):
        req, res = e["request"], e["response"]
        host = urlsplit(req["url"]).hostname or ""
        content = res.get("content", {})
        if not host.endswith(HOSTS) or "json" not in content.get("mimeType", ""):
            continue
        text = content.get("text") or ""
        if content.get("encoding") == "base64":
            text = base64.b64decode(text).decode("utf-8", "replace")
        body = {"url": req["url"], "method": req["method"], "status": res["status"],
                "requestBody": (req.get("postData") or {}).get("text"), "response": None}
        try:
            body["response"] = json.loads(text) if text else None
        except ValueError:
            body["response"] = text
        with open(os.path.join(out_dir, f"{n}.json"), "w", encoding="utf-8") as f:
            json.dump(body, f, indent=1)
        rows.append(f"{n}\t{req['method']}\t{res['status']}\t{len(text)}\t{req['url'][:200]}")
    with open(os.path.join(out_dir, "index.tsv"), "w", encoding="utf-8") as f:
        f.write("\n".join(rows))
    print(f"{len(rows)} JSON responses -> {out_dir}")

if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
