#!/usr/bin/env python3
"""一次性回補歷月營收到 data/revenue_history.json（公開資訊觀測站每月營收彙總表）。

平常不需要執行；fetch_data.py 每天會自動接上最新月份。
用法：python3 scripts/backfill_revenue.py [月數，預設 60]
"""
import datetime as dt
import json
import re
import sys
import time
import urllib.request
from pathlib import Path

PATH = Path(__file__).resolve().parent.parent / "data" / "revenue_history.json"
ROW = re.compile(r"<tr align=right><td align=center>\s*(\w+)\s*</td><td align=left>[^<]*</td><td nowrap>\s*(-?[\d,]+)\s*</td>", re.I)


def page(mkt, y, m, kind):
    url = f"https://mopsov.twse.com.tw/nas/t21/{mkt}/t21sc03_{y - 1911}_{m}_{kind}.html"
    for i in range(4):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"}), timeout=60) as r:
                return r.read().decode("cp950", "ignore")
        except Exception as e:  # noqa: BLE001
            print(f"  ! {url} {e}", file=sys.stderr)
            time.sleep(20 * (i + 1))
    raise RuntimeError(url)


def main():
    n = int(sys.argv[1]) if len(sys.argv) > 1 else 60
    hist = json.loads(PATH.read_text("utf-8")) if PATH.exists() else {}
    d = dt.date.today().replace(day=1)
    for _ in range(n):
        d = (d - dt.timedelta(days=1)).replace(day=1)
        ym, cnt = f"{d:%Y-%m}", 0
        for mkt in ("sii", "otc"):
            for kind in (0, 1):  # 0 國內公司、1 國外公司（KY）
                for code, v in ROW.findall(page(mkt, d.year, d.month, kind)):
                    if code in hist:  # 只補目前清單內的公司，已有的數字不覆蓋
                        hist[code].setdefault(ym, float(v.replace(",", "")))
                        cnt += 1
                time.sleep(1.5)
        print(ym, cnt, file=sys.stderr, flush=True)
    PATH.write_text(json.dumps(hist, separators=(",", ":"), sort_keys=True), "utf-8")


if __name__ == "__main__":
    main()
