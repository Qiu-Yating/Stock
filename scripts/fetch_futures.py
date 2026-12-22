#!/usr/bin/env python3
"""台指期（TX）每一盤的開高低收，輸出 data/futures.json，供網頁計算觀察點。

一個交易日有兩盤：夜盤（前一交易日 15:00～次日 05:00）在前、日盤（08:45～13:45）在後。
每一盤只留成交量最大的月份（近月）。抓不到時保留舊資料，不讓整個流程失敗。
格式：{"updated": "...", "bars": [["20261222", "N", "202701", 開, 高, 低, 收], ...]}  N 夜盤、D 日盤
"""
import datetime as dt
import json
import re
import sys
import time
import urllib.parse
import urllib.request
from pathlib import Path

PATH = Path(__file__).resolve().parent.parent / "data" / "futures.json"
TZ = dt.timezone(dt.timedelta(hours=8))
KEEP = 160


def log(*a):
    print(*a, file=sys.stderr, flush=True)


def post(path, form):
    req = urllib.request.Request("https://www.taifex.com.tw/cht/3/" + path, data=urllib.parse.urlencode(form).encode(),
                                 headers={"User-Agent": "Mozilla/5.0"})
    for i in range(3):
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                return r.read()
        except Exception as e:  # noqa: BLE001
            log(f"  ! {path} {e}")
            time.sleep(10 * (i + 1))
    raise RuntimeError(path)


def num(s):
    s = re.sub(r"<[^>]+>|[,\s]", "", s)
    return float(s) if re.fullmatch(r"\d+(\.\d+)?", s) else None


def put(best, day, ses, month, o, h, l, c, vol):
    if None in (o, h, l, c, vol) or not re.fullmatch(r"\d{6}", month) or vol <= 0:
        return
    k = (day, ses)
    if k not in best or vol > best[k][1]:
        best[k] = ([day, ses, month, o, h, l, c], vol)


def from_csv(best, a, b):
    """歷史下載，一次最多一個月。"""
    t = post("futDataDown", {"down_type": "1", "commodity_id": "TX", "queryStartDate": f"{a:%Y/%m/%d}", "queryEndDate": f"{b:%Y/%m/%d}"})
    for line in t.decode("cp950", "ignore").splitlines()[1:]:
        p = [x.strip() for x in line.split(",")]
        if len(p) > 17 and p[1] == "TX":
            put(best, p[0].replace("/", ""), "N" if p[17] == "盤後" else "D", p[2], *map(num, p[3:7]), num(p[9]))


def from_report(best, d, ses, month):
    """每日行情頁，補歷史下載還沒收錄的最新一盤（例如清晨剛收的夜盤）。沿用目前的近月 month。"""
    t = post("futDailyMarketReport", {"queryType": "2", "marketCode": "1" if ses == "N" else "0", "MarketCode": "1" if ses == "N" else "0",
                                      "commodity_id": "TX", "queryDate": f"{d:%Y/%m/%d}"}).decode("utf-8", "ignore")
    if f"{d:%Y/%m/%d}" not in t:
        return
    for row in re.findall(r"<tr[^>]*>(.*?)</tr>", t, re.S):
        p = [re.sub(r"<[^>]+>|\s", "", x) for x in re.findall(r"<td[^>]*>(.*?)</td>", row, re.S)]
        if len(p) > 6 and p[0] == "TX" and p[1] == month:
            put(best, f"{d:%Y%m%d}", ses, month, *map(num, p[2:6]), 1)
            return


def main():
    now = dt.datetime.now(TZ)
    old = json.loads(PATH.read_text("utf-8")) if PATH.exists() else {"bars": []}
    bars = {(b[0], b[1]): b for b in old["bars"]}
    best = {}
    spans = 1 if len(bars) >= 60 else 3
    end = now.date()
    try:
        for _ in range(spans):
            a = end - dt.timedelta(days=29)
            from_csv(best, a, end)
            end = a - dt.timedelta(days=1)
            time.sleep(2)
        d = now.date()
        while d.weekday() >= 5:
            d += dt.timedelta(days=1)
        month = max([(k[0], k[1] == "D", v[2]) for k, v in bars.items()] + [(k[0], k[1] == "D", v[0][2]) for k, v in best.items()])[2]
        for ses in ("N", "D"):
            if (f"{d:%Y%m%d}", ses) not in best:
                from_report(best, d, ses, month)
                time.sleep(2)
    except Exception as e:  # noqa: BLE001
        log(f"  ! 台指期取得失敗，保留舊資料：{e}")
    # 還沒收盤的那一盤不能用：日盤要當天 13:45 後；夜盤要前一交易日的隔天 05:00 後
    days = sorted({k[0] for k in [*bars, *best] if k[1] == "D"})
    for k, (row, _) in best.items():
        day = dt.datetime.strptime(k[0], "%Y%m%d").replace(tzinfo=TZ)
        if k[1] == "D":
            done = now >= day + dt.timedelta(hours=13, minutes=50)
        else:
            prev = [x for x in days if x < k[0]]
            start = dt.datetime.strptime(prev[-1], "%Y%m%d").replace(tzinfo=TZ) if prev else day - dt.timedelta(days=1)
            done = now >= start + dt.timedelta(days=1, hours=5, minutes=5)
        if done:
            bars[k] = row
    out = [bars[k] for k in sorted(bars, key=lambda k: (k[0], k[1] == "D"))][-KEEP:]
    PATH.write_text(json.dumps({"updated": now.strftime("%Y-%m-%d %H:%M"), "bars": out}, ensure_ascii=False, separators=(",", ":")), "utf-8")
    log(f"台指期 {len(out)} 盤，最新 {out[-1] if out else '無'}")


if __name__ == "__main__":
    main()
