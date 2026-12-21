# MIDLERTIDIG: henter rutekart fra kugo.no-innlegg til et kortlivet workflow-vedlegg. Slettes etter bruk.
import re, os, json, io, urllib.request, html
from PIL import Image
UA = {"User-Agent": "Mozilla/5.0 (engangshenting av rutekart)"}
def get(url, binary=False):
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=40) as r:
        b = r.read(); return b if binary else b.decode("utf-8", "replace")
CAMERA = re.compile(r"(P\d{6,}|SAM_\d|IMG_\d|DSC|DSCN|GOPR|_\d{5,}|^\d{8})", re.I)
HINT = re.compile(r"kart|rute|map|track|spor|gps|tur", re.I)
os.makedirs("out", exist_ok=True); index = []
for line in open("tools/kugo-kart/urls.txt", encoding="utf-8"):
    if "|" not in line: continue
    name, url = line.strip().split("|", 1)
    slug = re.sub(r"[^a-z0-9]+", "-", name.lower().replace("å","a").replace("ø","o").replace("æ","ae")).strip("-")
    try: page = get(url)
    except Exception as e: index.append({"navn": name, "url": url, "feil": str(e)}); continue
    body = page.split("<article", 1)[-1].split("</article>", 1)[0]
    cands = {}
    for m in re.finditer(r'<(?:a[^>]+href|img[^>]+src)="([^"]+\.(?:jpe?g|png|gif))"[^>]*>', body, re.I):
        src = html.unescape(m.group(1)); fn = src.rsplit("/", 1)[-1]
        ctx = re.sub(r"<[^>]+>", " ", body[m.end():m.end() + 300])
        alt = " ".join(re.findall(r'(?:alt|title)="([^"]*)"', m.group(0)))
        hint = bool(HINT.search(fn + " " + alt + " " + ctx[:120]))
        if CAMERA.search(fn) and not hint: continue
        full = re.sub(r"-\d+x\d+(?=\.\w+$)", "", src)  # full størrelse i stedet for miniatyr
        cands.setdefault(full, {"src": full, "hint": hint, "tekst": (alt + " " + ctx[:120]).strip()})
    got = []
    for c in list(cands.values())[:10]:
        try:
            b = get(c["src"], True)
            if len(b) > 4_000_000: continue
            im = Image.open(io.BytesIO(b)).convert("RGB"); w, h = im.size
            sm = im.resize((max(1, w // 4), max(1, h // 4)))
            px = list(sm.getdata()); n = len(px)
            red = sum(1 for r, g, bl in px if r > 170 and g < 80 and bl < 90 and r - g > 110) / n
            pale = sum(1 for r, g, bl in px if r > 200 and g > 190 and bl > 160) / n
            c.update({"bytes": b, "rod": round(red, 4), "lys": round(pale, 3), "w": w, "h": h}); got.append(c)
        except Exception as e: pass
    got.sort(key=lambda c: (c["rod"] > 0.002 and c["lys"] > 0.2, c["hint"], c["rod"]), reverse=True)
    keep = [c for c in got if c["rod"] > 0.0015][:3] or got[:1]
    os.makedirs(f"out/{slug}", exist_ok=True)
    for i, c in enumerate(keep):
        ext = c["src"].rsplit(".", 1)[-1].lower()
        open(f"out/{slug}/{i+1}.{ext}", "wb").write(c.pop("bytes"))
    for c in got: c.pop("bytes", None)
    index.append({"navn": name, "url": url, "mappe": slug, "beholdt": [c["src"] for c in keep], "kandidater": got})
    print(name, len(cands), "kandidater,", len(keep), "beholdt", [(c["rod"], c["lys"]) for c in keep])
json.dump(index, open("out/index.json", "w"), ensure_ascii=False, indent=1)
