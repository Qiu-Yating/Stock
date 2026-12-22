#!/usr/bin/env python3
"""抓取與台股連動的美股最近一個交易日收盤，輸出 data/us.json。

要抓哪些股票、對應哪個族群，都寫在 data/us_map.json，改那個檔案就好。

來源順序：Finnhub（需環境變數 FINNHUB_API_KEY）→ Yahoo Finance 備用。
指數（^ 開頭）Finnhub 免費方案不提供，先試 Yahoo，失敗再用對應 ETF 代替並標明。
抓不到的股票不會拿舊價充數：每筆都帶自己的交易日，由網頁判斷是否過期。
"""
from __future__ import annotations

import datetime as dt
import json
import os
import sys
import time
import urllib.parse
import urllib.request
from pathlib import Path
from zoneinfo import ZoneInfo

DATA = Path(__file__).resolve().parent.parent / "data"
NY = ZoneInfo("America/New_York")
TW = dt.timezone(dt.timedelta(hours=8))
KEY = os.environ.get("FINNHUB_API_KEY", "").strip()
RETRY_WAIT = [int(x) for x in os.environ.get("US_RETRY_WAIT", "60,300").split(",") if x]


def log(*a):
    print(*a, file=sys.stderr, flush=True)


def get_json(url: str, headers: dict):
    req = urllib.request.Request(url, headers={"Accept": "application/json", **headers})
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.loads(r.read())


def quote(price, prev, day, src):
    if not price or not prev:
        raise ValueError("沒有價格")
    return {"p": round(price, 2), "pct": round((price - prev) / prev * 100, 2), "d": day, "src": src}


def from_finnhub(sym: str) -> dict:
    j = get_json("https://finnhub.io/api/v1/quote?symbol=" + urllib.parse.quote(sym), {"X-Finnhub-Token": KEY})
    if not j.get("t"):
        raise ValueError("查無資料")
    return quote(j.get("c"), j.get("pc"), dt.datetime.fromtimestamp(j["t"], NY).date().isoformat(), "Finnhub")


def from_yahoo(sym: str) -> dict:
    err = None
    for host in ("query1", "query2"):
        try:
            j = get_json(f"https://{host}.finance.yahoo.com/v8/finance/chart/{urllib.parse.quote(sym)}?range=10d&interval=1d",
                         {"User-Agent": "Mozilla/5.0"})
            r = j["chart"]["result"][0]
            bars = [(t, c) for t, c in zip(r["timestamp"], r["indicators"]["quote"][0]["close"]) if c]
            (_, prev), (t, last) = bars[-2:]
            return quote(last, prev, dt.datetime.fromtimestamp(t, NY).date().isoformat(), "Yahoo")
        except Exception as e:  # noqa: BLE001
            err = e
    raise err


def fetch(sym: str) -> dict:
    sources = ([from_finnhub] if KEY and not sym.startswith("^") else []) + [from_yahoo]
    err = None
    for f in sources:
        try:
            return f(sym)
        except Exception as e:  # noqa: BLE001
            err = e
            log(f"  ! {sym} {f.__name__} 失敗：{e}")
    raise err


def is_open_day(d: dt.date, holidays) -> bool:
    return d.weekday() < 5 and d.isoformat() not in holidays


def expected_date(now: dt.datetime, holidays) -> str:
    """now（紐約時間）當下，最近一個已收盤的美股交易日。"""
    d = now.date()
    if (now.hour, now.minute) < (16, 10):
        d -= dt.timedelta(days=1)
    while not is_open_day(d, holidays):
        d -= dt.timedelta(days=1)
    return d.isoformat()


def main():
    cfg = json.loads((DATA / "us_map.json").read_text("utf-8"))
    now = dt.datetime.now(NY)
    if is_open_day(now.date(), cfg["holidays"]) and (9, 30) <= (now.hour, now.minute) < (16, 10):
        log("美股盤中，還沒有收盤價，這次不更新")
        return
    want = expected_date(now, cfg["holidays"])

    path = DATA / "us.json"
    old = json.loads(path.read_text("utf-8")) if path.exists() else {}
    syms = [i["s"] for i in cfg["indices"]] + [u["s"] for g in cfg["groups"] for u in g["us"]]
    keep = {*syms, *(i["alt"]["s"] for i in cfg["indices"] if i.get("alt"))}  # 對照表移除的股票不留舊資料
    quotes = {s: q for s, q in old.get("quotes", {}).items() if s in keep}
    todo = list(dict.fromkeys(syms))
    for wait in [0, *RETRY_WAIT]:
        if wait:
            log(f"還有 {len(todo)} 檔沒抓到，{wait} 秒後重試")
            time.sleep(wait)
        for s in list(todo):
            try:
                q = fetch(s)
                if q["d"] >= quotes.get(s, {}).get("d", ""):
                    quotes[s] = q
                if q["d"] >= want:
                    todo.remove(s)
            except Exception:  # noqa: BLE001  已在 fetch 記錄
                pass
            time.sleep(1.2)
        if not todo:
            break
    # 指數抓不到時，用 ETF 代替
    for i in cfg["indices"]:
        if i["s"] in todo and i.get("alt"):
            try:
                quotes[i["alt"]["s"]] = fetch(i["alt"]["s"])
            except Exception:  # noqa: BLE001
                pass

    out = {"updated": dt.datetime.now(TW).strftime("%Y-%m-%d %H:%M"), "expected": want, "missing": todo, "quotes": quotes}
    path.write_text(json.dumps(out, ensure_ascii=False, indent=1), "utf-8")
    log(f"美股 {want}：成功 {len(set(syms)) - len(todo)} 檔，未取得 {todo or '無'}")


if __name__ == "__main__":
    main()
