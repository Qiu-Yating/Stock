#!/usr/bin/env python3
"""產業價值鏈資訊平台（櫃買中心）的產業鏈與細分類，輸出 data/chains.json。

分類很少變動，需要時手動執行即可。
格式：[{"id": "D000", "n": "半導體", "cats": [{"n": "IC/晶圓製造－晶圓製造", "tw": ["2303", ...]}, ...]}, ...]
"""
import html
import json
import re
import sys
import time
import urllib.request
from pathlib import Path

DATA = Path(__file__).resolve().parent.parent / "data"
BASE = "https://ic.tpex.org.tw/"


def get(path):
    for i in range(4):
        try:
            with urllib.request.urlopen(urllib.request.Request(BASE + path, headers={"User-Agent": "Mozilla/5.0"}), timeout=60) as r:
                return re.sub(r"\s+", " ", r.read().decode("utf-8", "ignore"))
        except Exception as e:  # noqa: BLE001
            print(f"  ! {path} {e}", file=sys.stderr)
            time.sleep(10 * (i + 1))
    raise RuntimeError(path)


def clean(s):
    s = re.sub(r"\s+", "", html.unescape(re.sub(r"<[^>]+>", "", s)))
    return re.sub(r"[（(](例如|如|Dear-)[^（()）]*[）)]", "", s)  # 去掉「（例如…）」這類說明


def codes(s, known):
    return sorted({c for c in re.findall(r"stk_code=(\w+)\"", s) if c in known})


def parse(page, known):
    body = page[page.find("<noscript>"):]
    cats = []
    for part in re.split(r'<div id="companyList_', body)[1:]:
        title = clean(re.search(r'title="([^"]*)"', part).group(1))
        subs = re.findall(r'<b>([^<]*)</b>\s*<table id="sc_company_\w+"(.*?)</table>', part)
        for name, tb in subs or [("", part)]:
            tw = codes(tb, known)
            if tw:
                cats.append({"n": title + (f"－{clean(name)}" if name else ""), "tw": tw})
    merged = {}  # 上下游同名的細分類合併
    for k in cats:
        merged.setdefault(k["n"], set()).update(k["tw"])
    return [{"n": n, "tw": sorted(v)} for n, v in merged.items()]


def main():
    known = {s["c"] for s in json.loads((DATA / "stocks.json").read_text("utf-8"))["stocks"]}
    ids = list(dict.fromkeys(re.findall(r"introduce\.php\?ic=(\w+)", get("index.php"))))
    out = []
    for i in ids:
        page = get(f"introduce.php?ic={i}")
        name = clean(re.search(r"<title>(.*?)</title>", page).group(1)).split(">")[-1].replace("產業鏈簡介", "").removesuffix("產業")
        out.append({"id": i, "n": name, "cats": parse(page, known)})
        time.sleep(1)
    (DATA / "chains.json").write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), "utf-8")
    print(f"{len(out)} 條產業鏈、{sum(len(x['cats']) for x in out)} 個細分類、"
          f"{len({c for x in out for k in x['cats'] for c in k['tw']})} 檔", file=sys.stderr)


if __name__ == "__main__":
    main()
