/* 台股營收行事曆 —— 前端邏輯（純靜態，讀取 data/*.json） */
(() => {
  "use strict";

  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* ignore */ } },
  };

  const MA_DEFS = [
    { n: 5, color: "#f59e0b" },
    { n: 10, color: "#8b5cf6" },
    { n: 20, color: "#2563eb" },
    { n: 60, color: "#10b981" },
    { n: 120, color: "#ec4899" },
  ];
  const PAGE = 100;
  const DOW = "日一二三四五六";

  const state = {
    stocks: [],
    byCode: new Map(),
    revDates: {},
    events: [],          // 實際公布：{date, s, ym}
    eventsByDate: new Map(),
    sortKey: "c", sortAsc: true, page: 0,
    favs: new Set(store.get("favs", [])),
    maOn: store.get("maOn", Object.fromEntries(MA_DEFS.map(m => [m.n, true]))),
    range: store.get("range", 130),
  };

  // ---------------------------------------------------------------- 工具
  const todayStr = () => {
    const d = new Date(Date.now() + 8 * 3600e3); // 台灣時間
    return d.toISOString().slice(0, 10);
  };
  const fmt = (v, d = 2) => v == null || isNaN(v) ? "—" : Number(v).toLocaleString("zh-TW", { minimumFractionDigits: d, maximumFractionDigits: d });
  const cls = v => v > 0 ? "up" : v < 0 ? "down" : "";
  const sign = v => v > 0 ? "+" : "";
  const ymLabel = ym => ym ? `${+ym.slice(0, 4) - 1911}/${ym.slice(5)}` : "—";
  const mdLabel = d => `${+d.slice(5, 7)}/${+d.slice(8, 10)}（${DOW[new Date(d + "T00:00:00").getDay()]}）`;
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

  const mcap = s => s.p != null && s.sh ? s.p * s.sh / 1e8 : null; // 市值（億元）
  // 均線排列：1 多頭（MA20>MA60>MA120）、-1 空頭（MA20<MA60<MA120）、0 糾結；無資料為 undefined
  const AL_TEXT = { 1: "多頭排列", "-1": "空頭排列", 0: "均線糾結" };
  const alBadge = s => s.al == null ? '<span class="muted">—</span>'
    : `<span class="al al-${s.al === 1 ? "bull" : s.al === -1 ? "bear" : "flat"}">${AL_TEXT[s.al]}</span>`;
  const alMatch = (s, v) => v === "" || s.al === +v;

  // ---------------------------------------------------------------- 載入
  async function load() {
    const [st, rd, usMap, us, chains, fx] = await Promise.all([
      fetch("data/stocks.json", { cache: "no-cache" }).then(r => r.json()),
      fetch("data/revenue_dates.json", { cache: "no-cache" }).then(r => r.json()).catch(() => ({})),
      fetch("data/us_map.json", { cache: "no-cache" }).then(r => r.json()).catch(() => null),
      fetch("data/us.json", { cache: "no-cache" }).then(r => r.json()).catch(() => null),
      fetch("data/chains.json", { cache: "no-cache" }).then(r => r.json()).catch(() => []),
      fetch("data/futures.json", { cache: "no-cache" }).then(r => r.json()).catch(() => null),
    ]);
    state.stocks = st.stocks;
    state.revDates = rd;
    st.stocks.forEach(s => state.byCode.set(s.c, s));
    const ltd = st.lastTradeDate ? `${st.lastTradeDate.slice(0, 4)}-${st.lastTradeDate.slice(4, 6)}-${st.lastTradeDate.slice(6)}` : "—";
    $("#updated").textContent = `資料更新：${st.updated}｜行情日期：${ltd}｜共 ${st.stocks.length} 檔`;

    renderUS(usMap, us, ltd);
    renderFutures(fx);
    renderWatch(usMap, us, st);
    buildGroups(usMap, chains);
    renderGroups();
    buildEvents();
    const inds = [...new Set(st.stocks.map(s => s.ind))].sort((a, b) => a.localeCompare(b, "zh-Hant"));
    $("#f-ind").insertAdjacentHTML("beforeend", inds.map(i => `<option>${esc(i)}</option>`).join(""));

    const alCount = { 1: 0, "-1": 0, 0: 0 };
    st.stocks.forEach(s => { if (s.al != null) alCount[s.al]++; });
    $$(".al-select option").forEach(o => { if (o.value !== "") o.textContent = `${AL_TEXT[o.value]}（${alCount[o.value]} 檔）`; });
    renderSoon();
    renderTable();
    renderScreenConds();
    renderScreen();
    if (location.hash.length > 1) openStock(decodeURIComponent(location.hash.slice(1)));
  }

  function buildEvents() {
    const ev = [];
    for (const s of state.stocks) {
      const hist = state.revDates[s.c] || {};
      for (const [ym, d] of Object.entries(hist)) if (d) ev.push({ date: d, s, ym, type: "actual" });
    }
    state.events = ev;
    state.eventsByDate = new Map();
    for (const e of ev) {
      if (!state.eventsByDate.has(e.date)) state.eventsByDate.set(e.date, []);
      state.eventsByDate.get(e.date).push(e);
    }
  }

  // ---------------------------------------------------------------- 美股連動
  // 現在這個時間點，最近一個「已收盤」的美股交易日（紐約時間）
  function usExpected(holidays, now = new Date()) {
    const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", hourCycle: "h23",
      year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(now).map(x => [x.type, x.value]));
    const d = new Date(`${p.year}-${p.month}-${p.day}T00:00:00Z`);
    if (+p.hour * 60 + +p.minute < 16 * 60 + 10) d.setUTCDate(d.getUTCDate() - 1);
    const iso = () => d.toISOString().slice(0, 10);
    while (d.getUTCDay() % 6 === 0 || holidays.includes(iso())) d.setUTCDate(d.getUTCDate() - 1);
    return iso();
  }
  const pctText = v => v == null ? "—" : sign(v) + fmt(v) + "%";

  // 美股資料日期、是否過期，以及依平均漲跌排序的族群
  function usSummary(map, us) {
    const quotes = us?.quotes || {};
    const want = usExpected(map.holidays || []);
    const all = [...map.indices.flatMap(i => [i.s, i.alt?.s]), ...map.groups.flatMap(g => g.us.map(u => u.s))];
    const day = all.map(s => quotes[s]?.d).filter(Boolean).sort().pop(); // 手上最新的美股交易日
    const q = s => quotes[s]?.d === day ? quotes[s] : null;               // 只用同一天的資料，不混舊價
    const groups = map.groups.map(g => {
      const got = g.us.map(u => ({ ...u, q: q(u.s) }));
      const ok = got.filter(u => u.q);
      return { ...g, got, avg: ok.length ? ok.reduce((a, u) => a + u.q.pct, 0) / ok.length : null };
    }).sort((a, b) => (b.avg ?? -Infinity) - (a.avg ?? -Infinity));
    return { want, day, stale: !day || day < want, q, groups };
  }

  // ---------------------------------------------------------------- 台指期觀察點
  // 關卡＝近 40 盤（約 20 個交易日）每一盤的最低點；收盤價下方最近的一個是主要觀察點
  const FX = { look: 40, merge: 0.003 };
  const fxName = b => `${+b[0].slice(4, 6)}/${+b[0].slice(6)} ${b[1] === "N" ? "夜盤" : "日盤"}`;
  function fxLevels(bars) {
    const c = bars[bars.length - 1][6], lows = bars.slice(-FX.look).map(b => ({ p: b[5], b }));
    // 由近到遠，相差 0.3% 以內的低點併成一區，以最近一盤形成的低點為代表
    const pick = dir => lows.filter(v => (v.p - c) * dir > 0).sort((a, b) => (a.p - b.p) * dir)
      .reduce((out, v) => { const l = out[out.length - 1]; if (l && Math.abs(v.p / l[0].p - 1) <= FX.merge) l.push(v); else out.push([v]); return out; }, [])
      .map(z => { const m = z.reduce((a, b) => lows.indexOf(b) > lows.indexOf(a) ? b : a); return { ...m, more: z.filter(v => v !== m) }; });
    return { c, down: pick(-1).slice(0, 3), up: pick(1).slice(0, 3) };
  }
  // 過去每個日盤：用開盤前已知的資料算主要觀察點，看當天有沒有跌到、收盤有沒有站回去
  function fxHistory(bars, n = 40) {
    const out = [];
    for (let i = bars.length - 1; i > 20 && out.length < n; i--) {
      if (bars[i][1] !== "D") continue;
      const m = fxLevels(bars.slice(0, i)).down[0], [, , , o, , l, c] = bars[i];
      if (m) out.push({ b: bars[i], p: m.p, hit: o >= m.p && l <= m.p, gap: o < m.p, ok: c > m.p, low: l, close: c });
    }
    return out;
  }
  function renderFutures(fx) {
    const box = $("#fx-box"), bars = fx?.bars || [];
    if (bars.length < 30) { box.innerHTML = `<p class="muted">台指期資料未取得</p>`; return; }
    const last = bars[bars.length - 1], L = fxLevels(bars), H = fxHistory(bars);
    const hit = H.filter(h => h.hit), ok = hit.filter(h => h.ok), gap = H.filter(h => h.gap).length;
    const n0 = v => fmt(v, 0);
    const row = (v, cl) => `<li><b class="${cl}">${n0(v.p)}</b><span>${fxName(v.b)}最低${v.more.length ? `，附近還有 ${v.more.map(m => n0(m.p)).join("、")}` : ""}</span><span class="muted">${v.p > L.c ? "+" : "−"}${n0(Math.abs(v.p - L.c))}</span></li>`;
    const m = L.down[0];
    const age = (Date.now() - Date.parse(`${last[0].slice(0, 4)}-${last[0].slice(4, 6)}-${last[0].slice(6)}T13:45:00+08:00`)) / 864e5;
    box.innerHTML = `<div class="fx">
      <div class="fx-main"><div><div class="muted">台指期觀察點</div><div class="fx-num">${m ? n0(m.p) : "—"}</div></div>
        <div class="muted">${m ? `${fxName(m.b)}的最低點` : "近 20 日沒有比現價更低的低點"}<br>依 ${fxName(last)}收盤 ${n0(L.c)} 計算${last[1] === "D" ? "，下一盤夜盤收完會再更新" : ""}</div></div>
      ${age > 4 ? `<b class="us-warn">台指期資料可能過期</b>` : ""}
      <details><summary>上下關卡與過去紀錄</summary>
        <div class="fx-t">上方（跌破過的低點，反彈時可能是壓力）</div><ul>${[...L.up].reverse().map(v => row(v, "up")).join("") || '<li class="muted">近 20 日沒有</li>'}</ul>
        <div class="fx-t">下方（還沒跌破的低點，可能是支撐）</div><ul>${L.down.map(v => row(v, "down")).join("") || '<li class="muted">近 20 日沒有</li>'}</ul>
        <div class="fx-t">過去 ${H.length} 個日盤：開盤後跌到 ${hit.length} 次，其中收盤站回 ${ok.length} 次${hit.length ? `（${Math.round(ok.length / hit.length * 100)}%）` : ""}</div>
        <p class="muted">另有 ${gap} 天開盤就低於觀察點，不列入。</p>
        <ul>${hit.slice(0, 8).map(h => `<li><b>${n0(h.p)}</b><span>${fxName(h.b)}　最低 ${n0(h.low)}、收 ${n0(h.close)}</span><span class="${h.ok ? "up" : "down"}">${h.ok ? "站回" : "沒站回"}</span></li>`).join("")}</ul>
        <p class="muted">這是「前低」觀察點，不是預測，也不代表碰到就會漲。每盤只有開高低收，看不出盤中彈了多少。換月時不同月份的價差沒有調整。</p>
      </details></div>`;
  }

  // ---------------------------------------------------------------- 今日觀察
  let watchArgs = null, watchRun = 0;
  const touchCache = new Map(); // 股票 → 回測接手區結果（null＝沒有、undefined＝還沒算、false＝抓不到股價）
  async function loadTouches(codes, run) {
    const todo = codes.filter(c => !touchCache.has(c));
    await Promise.all(Array.from({ length: 6 }, async () => {
      for (let c; (c = todo.pop());) {
        try {
          const r = await fetch(`data/prices/${c}.json`, { cache: "no-cache" });
          if (!r.ok) throw 0;
          touchCache.set(c, supportTouch(await r.json()));
        } catch { touchCache.set(c, false); }
      }
    }));
    if (run === watchRun) renderWatch(...watchArgs);
  }
  function renderWatch(map, us, st) {
    watchArgs = [map, us, st];
    const minTv = +$("#w-tv").value;
    const U = map ? usSummary(map, us) : { stale: true, groups: [] };
    const ix = st.index && st.index.d === st.lastTradeDate && st.index.dv ? st.index : null; // 大盤要跟個股同一天才能比
    const iso = d => d ? `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}` : null;
    const tw = iso(st.lastTradeDate);
    const usOk = !U.stale;
    let s = `台股 <b>${tw ? mdLabel(tw) : "—"}</b> 收盤，美股 <b>${U.day ? mdLabel(U.day) : "—"}</b> 收盤`;
    if (!ix) s += `<br><b class="us-warn">大盤資料未更新</b>　無法判斷強於大盤，名單暫時不顯示`;
    if (!usOk) s += `<br><b class="us-warn">美股資料未更新</b>　美股連動先不計分`;
    else if (tw && U.day < tw) s += `<br><span class="muted">${mdLabel(tw)} 的美股還沒收盤，美股加分用的是前一晚，隔天早上更新後排序會變。</span>`;
    if (ix) s += `<br><span class="muted">大盤離均線：5 日 ${pctText(ix.dv[0])}、10 日 ${pctText(ix.dv[1])}、20 日 ${pctText(ix.dv[2])}</span>`;
    $("#w-status").innerHTML = s;

    const best = new Map(); // 股票 → 所屬族群中美股漲幅最大的一個
    if (usOk) for (const g of U.groups) if (g.avg != null) for (const c of g.tw) if (!best.has(c)) best.set(c, g);
    const a = state.stocks.filter(x => x.f?.a3 === 1);
    const b = ix ? a.filter(x => x.f.dv && x.f.dv.every((v, i) => v > ix.dv[i])) : [];
    const h = b.filter(x => x.rev?.hi === 1);
    const c = h.filter(x => (x.f.tv ?? 0) >= minTv);
    const unknown = b.filter(x => x.rev?.hi == null).length;
    const steps = [["全部", state.stocks.length], ["站上三線", a.length], ["強於大盤", ix ? b.length : "—"], ["營收創高", ix ? h.length : "—"], ["成交夠大", ix ? c.length : "—"]];
    $("#w-funnel").innerHTML = steps.map(([n, v]) => `<div><b>${v}</b><span>${n}</span></div>`).join("");

    const list = c.map(x => {
      const g = best.get(x.c), up = g && g.avg > 0;
      const touch = touchCache.get(x.c);
      return { x, g, up, touch, score: (x.f.lu === 1) + !!up };
    }).sort((p, r) => !!r.touch - !!p.touch || r.score - p.score || (r.g?.avg ?? -99) - (p.g?.avg ?? -99) || (r.x.pct ?? 0) - (p.x.pct ?? 0));
    const run = ++watchRun, pending = list.some(v => v.touch === undefined), failed = list.filter(v => v.touch === false).length;
    if (pending) loadTouches(list.map(v => v.x.c), run);
    const nTouch = list.filter(v => v.touch).length;
    const head = !list.length ? "" : `<p class="muted">${pending ? "正在比對接手區，完成後會重新排序…"
      : `${nTouch} 檔回測接手區並守住，排在最前面${failed ? `；另有 ${failed} 檔抓不到股價，未比對` : ""}`}</p>`;
    $("#w-list").innerHTML = head + (list.map(({ x, g, up, touch }) => `<div class="w-item" data-c="${x.c}">
        <div class="w-top"><span class="w-name">${esc(x.n)} <span class="muted">${x.c}</span></span>
          <span class="w-price ${cls(x.pct)}">${fmt(x.p)}　${pctText(x.pct)}</span></div>
        <div class="w-tags">${touch ? `<span class="w-tag sup">回測${touch.k ? "第二" : "第一"}接手區 ${touch.lo === touch.hi ? fmt(touch.hi) : `${fmt(touch.lo)}～${fmt(touch.hi)}`}</span>` : ""}${x.f.lu === 1 ? '<span class="w-tag hot">漲停</span>' : ""}${g
          ? `<span class="w-tag ${up ? "hot" : ""}">${esc(g.n)} 美股 ${pctText(g.avg)}</span>` : `<span class="w-tag">${esc(x.ind)}</span>`}</div>
        <div class="muted">離 5／10／20 日線 ${x.f.dv.map(pctText).join("／")}</div>
        <div class="muted">日均成交 ${fmt(x.f.tv, x.f.tv < 10 ? 1 : 0)} 億</div>
        <div class="muted">${ymLabel(x.rev.ym)} 營收 ${fmt(x.rev.rev / 1e5)} 億，年增 ${x.rev.yoy == null ? "—" : fmt(x.rev.yoy, 1) + "%"}</div>
      </div>`).join("") || (ix ? '<p class="muted w-none">今天沒有股票同時符合所有必要條件</p>' : ""))
      + (ix && unknown ? `<p class="muted">另有 ${unknown} 檔前兩項符合，但營收歷史不足，無法判斷是否創高。</p>` : "");
    $$("#w-list .w-item").forEach(el => el.onclick = () => openStock(el.dataset.c));
  }

  // ---------------------------------------------------------------- 族群總覽
  // groupList：[{kind 題材／產業鏈／官方產業別, n 名稱, cats: [{n, tw}]}]；groupsOf：股票 → 所屬族群名稱
  let groupList = [];
  const groupsOf = new Map();
  function buildGroups(map, chains) {
    groupList = [
      ...(map?.groups || []).map(g => ({ kind: "題材", n: g.n, cats: [{ n: "", tw: g.tw }] })),
      ...chains.map(x => ({ kind: "產業鏈", n: x.n, cats: x.cats })),
    ];
    const inChain = new Set(chains.flatMap(x => x.cats.flatMap(k => k.tw)));
    const rest = {};
    for (const s of state.stocks) if (!inChain.has(s.c)) (rest[s.ind] ??= []).push(s.c);
    for (const [n, tw] of Object.entries(rest)) groupList.push({ kind: "官方產業別", n, cats: [{ n: "", tw }] });
    groupList.forEach((g, i) => {
      g.i = i;
      for (const k of g.cats) k.tw = k.tw.filter(c => state.byCode.has(c));
      g.tw = [...new Set(g.cats.flatMap(k => k.tw))];
      g.avg = avgPct(g.tw);
      for (const k of g.cats) for (const c of k.tw) {
        if (!groupsOf.has(c)) groupsOf.set(c, []);
        groupsOf.get(c).push(k.n ? `${g.n}：${k.n}` : g.n);
      }
    });
  }
  function avgPct(codes) {
    const v = codes.map(c => state.byCode.get(c)?.pct).filter(x => x != null);
    return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
  }
  function groupBody(g, hit) {
    const chip = c => { const s = state.byCode.get(c); return `<span class="g-chip ${hit(s) ? "hit" : ""}" data-c="${c}">${esc(s.n)} <span class="${cls(s.pct)}">${pctText(s.pct)}</span></span>`; };
    return g.cats.filter(k => k.tw.length).map(k => `${k.n ? `<div class="g-cat">${esc(k.n)} <span class="muted">${k.tw.length} 檔</span> <span class="${cls(avgPct(k.tw))}">${pctText(avgPct(k.tw))}</span></div>` : ""}
      <div class="g-chips">${[...k.tw].sort((a, b) => (state.byCode.get(b).pct ?? -99) - (state.byCode.get(a).pct ?? -99)).map(chip).join("")}</div>`).join("");
  }
  function renderGroups() {
    const q = $("#g-q").value.trim().toLowerCase();
    const hit = s => !!q && (s.c.startsWith(q) || s.n.toLowerCase().includes(q));
    const shown = groupList.map(g => {
      if (!q || g.n.toLowerCase().includes(q)) return g;
      const cats = g.cats.filter(k => k.n.toLowerCase().includes(q) || k.tw.some(c => hit(state.byCode.get(c))));
      return cats.length ? { ...g, cats } : null;
    }).filter(Boolean);
    const all = new Set(groupList.flatMap(g => g.tw)).size;
    $("#g-info").textContent = q ? `找到 ${shown.length} 個族群` : `共 ${groupList.length} 個族群，涵蓋 ${all}／${state.stocks.length} 檔股票`;
    let html = "";
    for (const kind of ["題材", "產業鏈", "官方產業別"]) {
      const l = shown.filter(g => g.kind === kind).sort((a, b) => (b.avg ?? -99) - (a.avg ?? -99));
      if (l.length) html += `<h3 class="g-kind">${kind} <span class="muted">${l.length} 個</span></h3>` + l.map(g =>
        `<details class="us-group" data-i="${g.i}"><summary><span class="us-name">${esc(g.n)} <span class="muted">${g.tw.length} 檔</span></span>
          <b class="us-avg ${cls(g.avg)}">${pctText(g.avg)}</b></summary><div class="g-body"></div></details>`).join("");
    }
    $("#g-list").innerHTML = html || '<p class="muted w-none">找不到符合的族群或股票</p>';
    const byI = new Map(shown.map(g => [String(g.i), g]));
    $$("#g-list details").forEach(d => {
      const fill = () => { const b = $(".g-body", d); if (d.open && !b.innerHTML) b.innerHTML = groupBody(byI.get(d.dataset.i), hit); };
      d.ontoggle = fill;                       // 展開時才產生內容
      if (q && shown.length <= 12) { d.open = true; fill(); }
    });
  }

  // ---------------------------------------------------------------- 美股連動分頁
  function renderUS(map, us, twDate) {
    if (!map) { $("#us-status").innerHTML = `<b class="us-warn">無法載入族群對照表</b>`; return; }
    const { want, day, stale, q, groups } = usSummary(map, us);
    $("#us-status").innerHTML = (stale
      ? `<b class="us-warn">美股資料未更新</b>　${day ? `應為 ${mdLabel(want)} 收盤，以下仍是 <b>${mdLabel(day)}</b> 的舊資料` : "目前沒有任何美股資料"}`
      : `美股 <b>${mdLabel(day)}</b> 收盤`) + `<span class="muted">　抓取時間 ${esc(us?.updated || "—")}｜台股為 ${esc(twDate)} 收盤</span>`;
    $("#us-index").innerHTML = map.indices.map(i => {
      const alt = !q(i.s) && i.alt && q(i.alt.s), v = alt || q(i.s);
      return `<div class="us-card"><div class="muted">${esc(alt ? i.alt.n : i.n)}</div>
        <div class="us-big ${cls(v?.pct)}">${pctText(v?.pct)}</div><div class="muted">${v ? fmt(v.p) : "未取得"}</div></div>`;
    }).join("");
    const open = new Set(store.get("usOpen", []));
    $("#us-groups").innerHTML = groups.map((g, i) => `<details class="us-group" data-n="${esc(g.n)}" ${open.has(g.n) ? "open" : ""}>
      <summary><span class="us-name"><i>${String(i + 1).padStart(2, "0")}</i>${esc(g.n)}</span><b class="us-avg ${cls(g.avg)}">${pctText(g.avg)}</b>
        <span class="us-src">${g.got.map(u => `<span>${esc(u.n)} <span class="${cls(u.q?.pct)}">${u.q ? pctText(u.q.pct) : "未取得"}</span></span>`).join("")}</span></summary>
      ${g.note ? `<p class="us-note">※ ${esc(g.note)}</p>` : ""}
      <table><thead><tr><th>台股</th><th class="r">收盤</th><th class="r">漲跌幅</th><th class="r">站上三線</th></tr></thead><tbody>${g.tw.map(c => {
        const s = state.byCode.get(c);
        if (!s) return "";
        return `<tr data-c="${c}"><td>${esc(s.n)} <span class="muted">${c}</span></td><td class="r ${cls(s.chg)}">${fmt(s.p)}</td>
          <td class="r ${cls(s.pct)}">${pctText(s.pct)}</td><td class="r">${s.f ? (s.f.a3 ? '<span class="ok">✓</span>' : '<span class="no">✗</span>') : "?"}</td></tr>`;
      }).join("")}</tbody></table></details>`).join("");
    $$("#us-groups tr[data-c]").forEach(tr => tr.onclick = () => openStock(tr.dataset.c));
    $$("#us-groups details").forEach(d => d.ontoggle = () =>
      store.set("usOpen", $$("#us-groups details[open]").map(x => x.dataset.n)));
  }

  // ---------------------------------------------------------------- 近期公布
  function renderSoon() {
    const t = todayStr();
    const recent = [...state.eventsByDate.keys()].filter(d => d <= t).sort().reverse().slice(0, 3);
    if (!recent.length) { $("#soon").innerHTML = ""; return; }
    const first = state.eventsByDate.get(recent[0]);
    let html = `<div><b>最近公布營收：</b>` + recent.map(d =>
      `<span class="muted" style="font-size:13px;margin-left:6px">${mdLabel(d)} ${state.eventsByDate.get(d).length} 家</span>`).join("") + `</div>`;
    html += `<div>${chips(first, 40)}</div>`;
    $("#soon").innerHTML = html;
    $$("#soon .chip").forEach(c => c.onclick = () => openStock(c.dataset.c));
  }
  function chips(list, max = 30) {
    const sorted = [...list].sort((a, b) => (state.favs.has(b.s.c) - state.favs.has(a.s.c)) || (b.s.v || 0) - (a.s.v || 0));
    const shown = sorted.slice(0, max).map(e => `<span class="chip" data-c="${e.s.c}">${state.favs.has(e.s.c) ? "★" : ""}${e.s.c} ${esc(e.s.n)}</span>`).join("");
    return shown + (list.length > max ? `<span class="muted"> …等 ${list.length} 家</span>` : "");
  }

  // ---------------------------------------------------------------- 股票列表
  function matches(s, q) {
    if (!q) return true;
    q = q.trim().toLowerCase();
    return s.c.startsWith(q) || s.n.toLowerCase().includes(q);
  }
  function sortVal(s, k) {
    switch (k) {
      case "revYm": return s.rev?.ym ?? "";
      case "rev": return s.rev?.rev ?? -Infinity;
      case "yoy": return s.rev?.yoy ?? -Infinity;
      case "revDate": return s.rev?.date ?? "";
      case "cap": return mcap(s) ?? -Infinity;
      case "al": return s.al ?? -Infinity;
      case "p": case "pct": case "v": return s[k] ?? -Infinity;
      default: return s[k] ?? "";
    }
  }
  function filtered() {
    const q = $("#search").value, m = $("#f-market").value, ind = $("#f-ind").value, fav = $("#f-fav").checked, al = $("#f-al").value;
    const list = state.stocks.filter(s => matches(s, q) && (!m || s.m === m) && (!ind || s.ind === ind) && (!fav || state.favs.has(s.c)) && alMatch(s, al));
    const k = state.sortKey, dir = state.sortAsc ? 1 : -1;
    list.sort((a, b) => {
      const x = sortVal(a, k), y = sortVal(b, k);
      return (typeof x === "string" ? x.localeCompare(y) : x - y) * dir || a.c.localeCompare(b.c);
    });
    return list;
  }
  function renderTable() {
    const list = filtered();
    const pages = Math.max(1, Math.ceil(list.length / PAGE));
    state.page = Math.min(state.page, pages - 1);
    const rows = list.slice(state.page * PAGE, (state.page + 1) * PAGE).map(s => {
      const r = s.rev;
      return `<tr data-c="${s.c}">
        <td><button class="star" data-fav="${s.c}">${state.favs.has(s.c) ? "★" : "☆"}</button></td>
        <td>${s.c}</td><td>${esc(s.n)}</td><td>${s.m}</td><td>${esc(s.ind)}</td>
        <td class="r ${cls(s.chg)}">${fmt(s.p)}</td>
        <td class="r ${cls(s.pct)}">${s.pct == null ? "—" : sign(s.pct) + fmt(s.pct) + "%"}</td>
        <td class="r">${fmt(s.v, 0)}</td>
        <td class="r">${fmt(mcap(s), 0)}</td>
        <td>${alBadge(s)}</td>
        <td>${r ? ymLabel(r.ym) : "—"}</td>
        <td class="r">${r ? fmt(r.rev / 1e5, 2) : "—"}</td>
        <td class="r ${cls(r?.yoy)}">${r?.yoy == null ? "—" : sign(r.yoy) + fmt(r.yoy) + "%"}</td>
        <td>${r?.date ? mdLabel(r.date) : '<span class="muted">—</span>'}</td>
      </tr>`;
    }).join("");
    $("#table tbody").innerHTML = rows || `<tr><td colspan="14" class="muted" style="text-align:center;padding:30px">查無符合的股票</td></tr>`;
    $("#count").textContent = `共 ${list.length} 檔`;
    $("#pageinfo").textContent = `${state.page + 1} / ${pages}`;
    $("#prev").disabled = state.page === 0;
    $("#next").disabled = state.page >= pages - 1;
    $$("#table th").forEach(th => {
      th.classList.toggle("sorted", th.dataset.k === state.sortKey);
      th.classList.toggle("asc", th.dataset.k === state.sortKey && state.sortAsc);
    });
  }

  function toggleFav(c) {
    state.favs.has(c) ? state.favs.delete(c) : state.favs.add(c);
    store.set("favs", [...state.favs]);
    renderTable(); renderSoon();
    if (current?.s.c === c) $("#fav-btn").textContent = state.favs.has(c) ? "★" : "☆";
  }

  // ---------------------------------------------------------------- 價位結構（常見接手區／突破觀察／近端擴展）
  // 台股升降單位
  const tickOf = p => p < 10 ? 0.01 : p < 50 ? 0.05 : p < 100 ? 0.1 : p < 500 ? 0.5 : p < 1000 ? 1 : 5;
  const roundTick = p => { const t = tickOf(p); return +(Math.round(+(p / t).toFixed(6)) * t).toFixed(2); };
  const limitUpOf = prev => { const lim = prev * 1.1, t = tickOf(lim); return +(Math.floor(lim / t + 1e-9) * t).toFixed(2); };
  // 多因子價位：參數以 2026/12/22 的 2TON 畫面（鴻海、聯發科、聯亞、南亞科、台積電）校準
  const LV = {
    minBars: 20, atrN: 20, look: 120,           // 缺口、爆量 K、波段高低點往回看的交易日數
    tolK: 0.6, tolMin: 1, tolMax: 3,            // 波動容差（%）＝ 0.6 × ATR%，夾在 1～3%；價格帶寬度為其一半
    supScore: 4, upScore: 2, minUpDist: 0.6,    // 接手區／上方結構的最低因子分數；突破觀察至少離現價 0.6%
    brkPct: 10, maxPct: 20,
  };

  function atr(rows, n = LV.atrN) {
    const k = rows.length; if (k < 2) return 0;
    let sum = 0, cnt = 0;
    for (let i = Math.max(1, k - n); i < k; i++) {
      const [, , h, l] = rows[i], pc = rows[i - 1][4];
      sum += Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc)); cnt++;
    }
    return sum / cnt;
  }

  // 蒐集所有候選價位：{p 價位, f 因子, w 分數}
  function levelFactors(rows) {
    const n = rows.length, out = [];
    const add = (p, f, w = 2) => { if (p > 0) out.push({ p: roundTick(p), f, w }); };
    for (const m of [5, 10, 13, 20, 60]) if (n >= m) add(rows.slice(-m).reduce((s, r) => s + r[4], 0) / m, `MA${m}`, 1);
    const from = Math.max(1, n - LV.look);
    for (let i = from; i < n; i++) {
      const [, , h, l, c, v] = rows[i], ph = rows[i - 1][2], pl = rows[i - 1][3];
      if (l > ph * 1.003) { add(ph, "缺口下緣", 1.5); add(l, "缺口上緣", 1.5); }
      if (h < pl * 0.997) { add(h, "缺口下緣", 1.5); add(pl, "缺口上緣", 1.5); }
      if (i >= 20) {
        const av = rows.slice(i - 20, i).reduce((s, r) => s + r[5], 0) / 20;
        if (av && v > 1.5 * av) { add(l, "爆量 K 低點", 1); add(c, "爆量 K 收盤", 1); add(h, "爆量 K 高點", 1); }
      }
      if (i >= from + 2 && i < n - 2) {
        const w = rows.slice(i - 2, i + 3);
        if (l === Math.min(...w.map(r => r[3]))) add(l, "波段低點");
        if (h === Math.max(...w.map(r => r[2]))) add(h, "波段高點");
      }
    }
    const w = rows.slice(-60), cl = w.map(r => r[4]);
    add(Math.min(...cl), "近 60 日低點"); add(Math.max(...cl), "近 60 日高點");
    // 成交量密集區：近 60 日高低區間切成 25 格，每日成交量計入收盤價所在的格子
    const lo = Math.min(...w.map(r => r[3])), step = (Math.max(...w.map(r => r[2])) - lo) / 25;
    if (step > 0) {
      const bin = Array(25).fill(0);
      for (const r of w) bin[Math.min(24, Math.floor((r[4] - lo) / step))] += r[5];
      const q = bin.indexOf(Math.max(...bin));
      add(lo + q * step, "成交量密集區下緣"); add(lo + (q + 0.5) * step, "成交量密集區"); add(lo + (q + 1) * step, "成交量密集區上緣");
    }
    return out;
  }

  // 由近到遠把候選價位併成價格帶；同一種因子只計一次分，分數不足就換下一個價位當起點
  function levelBands(cands, close, dir, tol, minScore, minDist) {
    const pct = p => (p - close) / close * 100;
    let ps = cands.filter(v => (v.p - close) * dir > 0 && Math.abs(pct(v.p)) >= minDist && Math.abs(pct(v.p)) <= LV.maxPct)
      .sort((a, b) => (a.p - b.p) * dir);
    const bands = [];
    while (ps.length) {
      const e = ps[0].p, g = ps.filter(v => Math.abs(v.p / e - 1) * 100 <= tol / 2 + 1e-9);
      const fs = new Map(g.map(v => [v.f, v.w]));
      if ([...fs.values()].reduce((a, b) => a + b, 0) >= minScore) {
        const far = g[g.length - 1].p;
        bands.push({ p: e, lo: Math.min(e, far), hi: Math.max(e, far), d: pct(e), f: [...fs.keys()] });
        ps = ps.filter(v => (v.p - far) * dir > 0 && Math.abs(v.p / far - 1) * 100 > tol / 2);
      } else ps = ps.filter(v => (v.p - e) * dir > 0);
    }
    return bands;
  }

  function computeLevels(rows) {
    if (rows.length < LV.minBars) return { status: "資料不足", note: `收盤 K 線不足 ${LV.minBars} 根，不做結構選點。` };
    const close = rows[rows.length - 1][4];
    const tol = Math.max(LV.tolMin, Math.min(LV.tolMax, LV.tolK * atr(rows) / close * 100));
    const cands = levelFactors(rows);
    const zone = b => Math.abs(b.d) <= LV.brkPct ? "近端" : "中期";

    // 常見接手區：先取多因子重疊的強結構，不足兩個再用單一因子補
    let sup = levelBands(cands, close, -1, tol, LV.supScore, 0).slice(0, 2);
    if (sup.length < 2) {
      const weak = levelBands(cands, close, -1, tol, 2, 0).filter(b => sup.every(q => Math.abs(b.p / q.p - 1) * 100 > tol));
      sup = [...sup, ...weak].slice(0, 2).sort((a, b) => b.p - a.p);
    }
    sup = sup.map((b, k) => ({ ...b, name: k ? "第二常見接手區" : "第一常見接手區", zone: zone(b) }));

    // 突破觀察：現價上方 10% 內最近的結構；近端擴展：再往上、間距大於容差的下一道
    const up = levelBands(cands, close, 1, tol, LV.upScore, LV.minUpDist);
    let brk = null, ext = [];
    if (up.length && up[0].d <= LV.brkPct) {
      brk = { ...up[0], name: "突破觀察", zone: "近端" };
      const x = up.slice(1).find(b => (b.p / brk.p - 1) * 100 > tol);
      if (x) ext = [{ ...x, name: "近端擴展", zone: zone(x) }];
    }
    const lu = cands.some(v => v.p > close) ? null : limitUpOf(close); // 創新高、上方沒有歷史結構
    return { status: "ok", close, tol, sup, brk, ext, lu };
  }

  // 回測接手區：用前一日收盤算出的接手區，看最新一日是否跌進去且收盤守住（收在價格帶內，或站回上緣 1% 以內）。
  // 不用當天算的接手區，因為它定義上就是現價下方最近的價位，幾乎每檔都會「很近」。
  function supportTouch(rows) {
    if (rows.length <= LV.minBars) return null;
    const L = computeLevels(rows.slice(0, -1)), [, , , low, close] = rows[rows.length - 1];
    if (L.status !== "ok") return null;
    const k = L.sup.findIndex(b => low <= b.hi && close >= b.lo && close <= b.hi * 1.01);
    return k < 0 ? null : { k, lo: L.sup[k].lo, hi: L.sup[k].hi };
  }

  const LV_GROUPS = [
    { key: "support", pill: "常見接手區", icon: "🛡", color: "#14b8a6" },
    { key: "breakout", pill: "突破觀察", icon: "⚡", color: "#0ea5e9" },
    { key: "pressure", pill: "近端擴展", icon: "🔥", color: "#f97316" },
  ];
  const lvState = { on: store.get("lvOn", { support: true, breakout: true, pressure: true }), lines: [] };

  function lvItem(b, color) {
    return `<li><span class="lv-dot" style="background:${color}"></span>
      <span class="lv-name">${b.name}<span class="lv-zone">${b.zone}</span></span>
      <span class="lv-price">${fmt(b.p)}</span>
      <span class="lv-dist ${cls(b.d)}">${sign(b.d)}${fmt(b.d, 1)}%</span>
      <span class="muted lv-n">${b.lo === b.hi ? "" : `價格帶 ${fmt(b.lo)}～${fmt(b.hi)}`}</span>
      <span class="muted lv-f">${b.f.join("／")}</span></li>`;
  }

  function renderLevels() {
    if (!current) return;
    const L = current.levels;
    const box = $("#levels");
    if (L.status !== "ok") { box.innerHTML = `<div class="muted">價位結構：${L.status}。${L.note || ""}</div>`; drawLevelLines(); return; }
    const empty = msg => `<li class="muted">${msg}</li>`;
    const body = {
      support: L.sup.length ? L.sup.map(b => lvItem(b, LV_GROUPS[0].color)).join("")
          + (L.sup.length === 1 ? empty("現價下方 20% 內沒有第二個獨立接手區") : "")
        : empty("尚未形成（現價下方 20% 內沒有有效結構）"),
      breakout: L.brk ? lvItem(L.brk, LV_GROUPS[1].color)
        : L.lu ? `<li><span class="lv-dot" style="background:${LV_GROUPS[1].color}"></span><span class="lv-name">明日漲停參考價<span class="lv-zone">非結構價位</span></span>
           <span class="lv-price">${fmt(L.lu)}</span><span class="lv-dist up">+${fmt((L.lu - L.close) / L.close * 100, 1)}%</span><span class="muted lv-n">創新高，上方無歷史結構</span></li>`
        : empty("尚未形成（現價上方 10% 內沒有有效結構）"),
      pressure: L.ext.length ? L.ext.map(b => lvItem(b, LV_GROUPS[2].color)).join("")
        : empty(L.brk ? "尚未形成（突破觀察價上方 20% 內沒有下一道獨立結構）" : L.lu ? "上方無歷史結構，以漲停參考價為準" : "突破觀察未形成，近端擴展留白"),
    };
    box.innerHTML = `<div class="lv-pills">${LV_GROUPS.map(g =>
      `<button class="lv-pill ${lvState.on[g.key] ? "on" : ""}" data-k="${g.key}" style="--c:${g.color}">${g.icon} ${g.pill}</button>`).join("")}
      <span class="muted lv-hint">點按切換是否畫在 K 線圖上</span></div>
      <div class="lv-cols">${LV_GROUPS.map(g => `<div class="lv-col"><div class="lv-title" style="color:${g.color}">${g.icon} ${g.pill}</div><ul>${body[g.key]}</ul></div>`).join("")}</div>`;
    $$(".lv-pill", box).forEach(b => b.onclick = () => {
      lvState.on[b.dataset.k] = !lvState.on[b.dataset.k];
      store.set("lvOn", lvState.on);
      renderLevels();
    });
    drawLevelLines();
  }

  function drawLevelLines() {
    lvState.lines.forEach(l => candle.removePriceLine(l));
    lvState.lines = [];
    const L = current?.levels;
    if (!L || L.status !== "ok") return;
    const add = (price, color, title, style = 2) => lvState.lines.push(candle.createPriceLine({
      price, color, lineWidth: 1, lineStyle: style, axisLabelVisible: true, title }));
    const band = (b, color, title) => add(b.p, color, title);
    if (lvState.on.support) L.sup.forEach((b, k) => band(b, LV_GROUPS[0].color, `接手${k + 1}`));
    if (lvState.on.breakout) L.brk ? band(L.brk, LV_GROUPS[1].color, "突破") : L.lu && add(L.lu, LV_GROUPS[1].color, "漲停參考", 1);
    if (lvState.on.pressure) L.ext.forEach(b => band(b, LV_GROUPS[2].color, "擴展"));
  }

  // ---------------------------------------------------------------- 條件選股
  // test 回傳 true / false / null（null = 無法判定）
  const SC_CONDS = [
    { id: "h3", label: "月營收連續三個月創高", desc: "最近三個月營收每月都創收錄期間新高", def: "plus",
      test: s => s.rev?.h3 == null ? null : s.rev.h3 === 1 },
    { id: "mom", label: "單月營收月增", desc: "最新月營收高於上個月", def: "plus",
      test: s => s.rev?.mom == null ? null : s.rev.mom > 0 },
    { id: "h20", label: "收盤創近 20 日新高", desc: "最新收盤價高於前 19 個交易日收盤", def: "plus",
      test: s => s.f ? s.f.h20 === 1 : null },
    { id: "a3", label: "站上 5、10、20 日均線", desc: "收盤價同時高於三條均線", def: "must",
      test: s => s.f ? s.f.a3 === 1 : null },
    { id: "lu", label: "最近一日收盤漲停", desc: "收盤價達漲停價", def: "must",
      test: s => s.f ? s.f.lu === 1 : null },
    { id: "eps", label: "EPS 為正", desc: "最新已公布累計 EPS > 0；沒有 EPS 為無法判定", def: "plus",
      test: s => s.eps == null ? null : s.eps.v > 0 },
    { id: "al", label: "均線多頭排列", desc: "MA20 > MA60 > MA120", def: "off",
      test: s => s.al == null ? null : s.al === 1 },
    { id: "yoy", label: "月營收年增", desc: "最新月營收高於去年同月", def: "off",
      test: s => s.rev?.yoy == null ? null : s.rev.yoy > 0 },
  ];
  const SC_DEFAULT = Object.fromEntries(SC_CONDS.map(c => [c.id, c.def]));
  const scState = { mode: { ...SC_DEFAULT, ...store.get("scMode", {}) }, page: 0 };

  function renderScreenConds() {
    $("#screen-conds").innerHTML = SC_CONDS.map(c => `<div class="sc-cond">
      <div><div class="sc-label">${c.label}</div><div class="muted">${c.desc}</div></div>
      <div class="seg" data-id="${c.id}">${[["must", "必要"], ["plus", "加分"], ["off", "不用"]].map(([v, t]) =>
        `<button data-v="${v}" class="${scState.mode[c.id] === v ? "on " + v : ""}">${t}</button>`).join("")}</div>
    </div>`).join("");
  }
  function renderScreen() {
    const must = SC_CONDS.filter(c => scState.mode[c.id] === "must");
    const plus = SC_CONDS.filter(c => scState.mode[c.id] === "plus");
    const used = [...must, ...plus];
    const mk = $("#sc-market").value;
    const res = [];
    for (const s of state.stocks) {
      if (mk && s.m !== mk) continue;
      const r = Object.fromEntries(used.map(c => [c.id, c.test(s)]));
      if (!must.every(c => r[c.id] === true)) continue;
      res.push({ s, r, score: plus.filter(c => r[c.id] === true).length });
    }
    res.sort((a, b) => b.score - a.score || (b.s.pct ?? -99) - (a.s.pct ?? -99) || a.s.c.localeCompare(b.s.c));
    const pages = Math.max(1, Math.ceil(res.length / PAGE));
    scState.page = Math.min(scState.page, pages - 1);
    const mark = v => v === true ? '<span class="ok">✓</span>' : v === false ? '<span class="no">✗</span>' : '<span class="muted">?</span>';
    $("#sc-head").innerHTML = `<th>#</th><th>代號</th><th>名稱</th><th>產業</th><th class="r">收盤</th><th class="r">漲跌幅</th>`
      + `<th class="r">加分</th>` + used.map(c => `<th class="c" title="${c.desc}">${c.label}<br><span class="tag ${scState.mode[c.id]}">${scState.mode[c.id] === "must" ? "必要" : "加分"}</span></th>`).join("");
    $("#sc-table tbody").innerHTML = res.slice(scState.page * PAGE, (scState.page + 1) * PAGE).map((x, i) => `<tr data-c="${x.s.c}">
      <td class="muted">${scState.page * PAGE + i + 1}</td><td>${x.s.c}</td><td>${esc(x.s.n)}</td><td>${esc(x.s.ind)}</td>
      <td class="r ${cls(x.s.chg)}">${fmt(x.s.p)}</td>
      <td class="r ${cls(x.s.pct)}">${x.s.pct == null ? "—" : sign(x.s.pct) + fmt(x.s.pct) + "%"}</td>
      <td class="r"><b>${x.score}</b><span class="muted">/${plus.length}</span></td>
      ${used.map(c => `<td class="c">${mark(x.r[c.id])}</td>`).join("")}
    </tr>`).join("") || `<tr><td colspan="${7 + used.length}" class="muted" style="text-align:center;padding:30px">${used.length ? "沒有符合必要條件的股票" : "請至少選一個條件"}</td></tr>`;
    $("#sc-count").textContent = `符合 ${res.length} 檔`;
    $("#sc-pageinfo").textContent = `${scState.page + 1} / ${pages}`;
    $("#sc-prev").disabled = scState.page === 0;
    $("#sc-next").disabled = scState.page >= pages - 1;
  }
  function setScMode(mode) {
    scState.mode = mode; scState.page = 0;
    store.set("scMode", mode);
    renderScreenConds(); renderScreen();
  }

  // ---------------------------------------------------------------- 搜尋建議
  let selIdx = -1;
  function renderSuggest() {
    const q = $("#search").value.trim();
    const ul = $("#suggest");
    if (!q) { ul.hidden = true; return; }
    const list = state.stocks.filter(s => matches(s, q))
      .sort((a, b) => (b.c === q) - (a.c === q) || (b.c.startsWith(q) - a.c.startsWith(q)) || a.c.localeCompare(b.c)).slice(0, 12);
    selIdx = list.length ? 0 : -1;
    ul.innerHTML = list.map((s, i) => `<li data-c="${s.c}" class="${i === 0 ? "sel" : ""}"><b>${s.c}</b><span>${esc(s.n)}</span><span class="muted">${s.m}・${esc(s.ind)}</span></li>`).join("")
      || `<li class="muted">查無結果</li>`;
    ul.hidden = false;
    $$("li[data-c]", ul).forEach(li => li.onmousedown = e => { e.preventDefault(); pick(li.dataset.c); });
  }
  function pick(c) { $("#suggest").hidden = true; openStock(c); }

  // ---------------------------------------------------------------- 技術圖
  let chart = null, candle = null, vol = null, maSeries = {}, current = null;

  function isDark() { return matchMedia("(prefers-color-scheme: dark)").matches; }
  function sma(rows, n) {
    const out = []; let sum = 0;
    for (let i = 0; i < rows.length; i++) {
      sum += rows[i][4];
      if (i >= n) sum -= rows[i - n][4];
      if (i >= n - 1) out.push({ time: rows[i].t, value: +(sum / n).toFixed(2) });
    }
    return out;
  }

  function ensureChart() {
    if (chart) return;
    const dark = isDark();
    const css = getComputedStyle(document.documentElement);
    const up = css.getPropertyValue("--up").trim(), down = css.getPropertyValue("--down").trim();
    chart = LightweightCharts.createChart($("#chart"), {
      autoSize: true,
      layout: { background: { color: "transparent" }, textColor: dark ? "#9aa3b2" : "#4b5563", fontFamily: "inherit" },
      grid: { vertLines: { color: dark ? "#232833" : "#f0f1f3" }, horzLines: { color: dark ? "#232833" : "#f0f1f3" } },
      rightPriceScale: { borderColor: dark ? "#2b313c" : "#e5e7eb" },
      timeScale: { borderColor: dark ? "#2b313c" : "#e5e7eb", rightOffset: 3 },
      crosshair: { mode: 0 },
      localization: { locale: "zh-TW", dateFormat: "yyyy-MM-dd" },
    });
    candle = chart.addCandlestickSeries({
      upColor: up, downColor: down, borderUpColor: up, borderDownColor: down, wickUpColor: up, wickDownColor: down,
      priceLineVisible: false,
    });
    candle.priceScale().applyOptions({ scaleMargins: { top: 0.06, bottom: 0.26 } });
    vol = chart.addHistogramSeries({ priceFormat: { type: "volume" }, priceScaleId: "vol", lastValueVisible: false, priceLineVisible: false });
    chart.priceScale("vol").applyOptions({ scaleMargins: { top: 0.8, bottom: 0 } });
    for (const m of MA_DEFS) {
      maSeries[m.n] = chart.addLineSeries({ color: m.color, lineWidth: 1.5, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false, visible: !!state.maOn[m.n] });
    }
    chart.subscribeCrosshairMove(p => updateLegend(p.time ? p : null));
  }

  function updateLegend(p) {
    if (!current) return;
    const rows = current.rows;
    let i = rows.length - 1;
    if (p) i = current.idx.get(p.time) ?? i;
    const r = rows[i];
    if (!r) { $("#legend").innerHTML = ""; return; }
    const prev = rows[i - 1]?.[4];
    const ch = prev ? (r[4] - prev) / prev * 100 : null;
    let html = `<span>${r.t}</span><span>開 <b>${fmt(r[1])}</b></span><span>高 <b>${fmt(r[2])}</b></span><span>低 <b>${fmt(r[3])}</b></span>
      <span>收 <b class="${cls(ch)}">${fmt(r[4])}</b></span>${ch == null ? "" : `<span class="${cls(ch)}">${sign(ch)}${fmt(ch)}%</span>`}<span>量 <b>${fmt(r[5], 0)}</b> 張</span>`;
    for (const m of MA_DEFS) {
      if (!state.maOn[m.n]) continue;
      const v = current.ma[m.n]?.get(r.t);
      html += `<span style="color:${m.color}">MA${m.n} ${v == null ? "—" : fmt(v)}</span>`;
    }
    $("#legend").innerHTML = html;
  }

  function applyRange() {
    if (!current) return;
    const n = current.rows.length;
    const r = state.range;
    if (!r || r >= n) chart.timeScale().fitContent();
    else chart.timeScale().setVisibleLogicalRange({ from: n - r, to: n + 2 });
    $$(".ranges button").forEach(b => b.classList.toggle("active", +b.dataset.range === r));
  }

  async function openStock(code) {
    const s = state.byCode.get(code);
    if (!s) return;
    $("#modal").hidden = false;
    document.body.style.overflow = "hidden";
    history.replaceState(null, "", "#" + code);
    $("#d-title").textContent = `${s.c} ${s.n}`;
    $("#d-price").innerHTML = s.p == null ? "" : `<span class="${cls(s.chg)}">${fmt(s.p)} ${s.chg == null ? "" : `${sign(s.chg)}${fmt(s.chg)} (${sign(s.pct)}${fmt(s.pct)}%)`}</span>`;
    $("#fav-btn").textContent = state.favs.has(code) ? "★" : "☆";
    const r = s.rev;
    $("#d-info").innerHTML = `<span>${s.m}・${esc(s.ind)}</span>`
      + (r ? `<span>${ymLabel(r.ym)} 營收 <b>${fmt(r.rev / 1e5)}</b> 億</span>
        <span>月增 <b class="${cls(r.mom)}">${sign(r.mom)}${fmt(r.mom)}%</b></span>
        <span>年增 <b class="${cls(r.yoy)}">${sign(r.yoy)}${fmt(r.yoy)}%</b></span>
        <span>累計年增 <b class="${cls(r.cumYoy)}">${sign(r.cumYoy)}${fmt(r.cumYoy)}%</b></span>` : "")
      + (r?.date ? `<span>公布日 <b>${mdLabel(r.date)}</b></span>` : "")
      + (s.ma ? `<span>MA20 <b>${fmt(s.ma[0])}</b>／MA60 <b>${fmt(s.ma[1])}</b>／MA120 <b>${fmt(s.ma[2])}</b> ${alBadge(s)}</span>` : "")
      + (mcap(s) != null ? `<span>市值 <b>${fmt(mcap(s), 0)}</b> 億</span>` : "")
      + (groupsOf.has(s.c) ? `<span class="d-groups">族群 ${groupsOf.get(s.c).map(g => `<b>${esc(g)}</b>`).join("、")}</span>` : "");
    $("#legend").textContent = "載入中…";

    ensureChart();
    let rows;
    try {
      rows = await fetch(`data/prices/${code}.json`, { cache: "no-cache" }).then(x => { if (!x.ok) throw 0; return x.json(); });
    } catch { rows = []; }
    rows.forEach(r => { const d = String(r[0]); r.t = `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}`; });
    const css = getComputedStyle(document.documentElement);
    const up = css.getPropertyValue("--up").trim(), down = css.getPropertyValue("--down").trim();
    const maData = Object.fromEntries(MA_DEFS.map(m => [m.n, sma(rows, m.n)]));
    current = { s, rows, idx: new Map(rows.map((r, i) => [r.t, i])),
      ma: Object.fromEntries(MA_DEFS.map(m => [m.n, new Map(maData[m.n].map(d => [d.time, d.value]))])) };
    candle.setData(rows.map(r => ({ time: r.t, open: r[1], high: r[2], low: r[3], close: r[4] })));
    vol.setData(rows.map((r, i) => ({ time: r.t, value: r[5], color: (r[4] >= (rows[i - 1]?.[4] ?? r[1]) ? up : down) + "66" })));
    for (const m of MA_DEFS) maSeries[m.n].setData(maData[m.n]);
    if (!rows.length) $("#legend").textContent = "目前沒有這檔股票的股價資料";
    else updateLegend(null);
    current.levels = rows.length ? computeLevels(rows) : { status: "資料不足" };
    renderLevels();
    applyRange();
  }
  function closeModal() {
    $("#modal").hidden = true;
    document.body.style.overflow = "";
    history.replaceState(null, "", location.pathname + location.search);
    current = null;
  }

  function renderMaToggles() {
    $("#ma-toggles").innerHTML = MA_DEFS.map(m =>
      `<label><input type="checkbox" data-ma="${m.n}" ${state.maOn[m.n] ? "checked" : ""}><i style="background:${m.color}"></i>MA${m.n}</label>`).join("")
      + `<button class="ghost" id="ma-all" style="padding:3px 10px;border-radius:999px">全選/全不選</button>`;
    $$("#ma-toggles input").forEach(cb => cb.onchange = () => {
      state.maOn[cb.dataset.ma] = cb.checked;
      store.set("maOn", state.maOn);
      maSeries[cb.dataset.ma]?.applyOptions({ visible: cb.checked });
      updateLegend(null);
    });
    $("#ma-all").onclick = () => {
      const on = !MA_DEFS.every(m => state.maOn[m.n]);
      MA_DEFS.forEach(m => { state.maOn[m.n] = on; maSeries[m.n]?.applyOptions({ visible: on }); });
      store.set("maOn", state.maOn);
      renderMaToggles(); updateLegend(null);
    };
  }

  // ---------------------------------------------------------------- 事件
  function switchTab(t) {
    $$(".tab").forEach(b => b.classList.toggle("active", b.dataset.tab === t));
    $("#tab-watch").hidden = t !== "watch";
    $("#tab-group").hidden = t !== "group";
    $("#tab-us").hidden = t !== "us";
    $("#tab-list").hidden = t !== "list";
    $("#tab-screen").hidden = t !== "screen";
  }

  function bind() {
    let gt;
    $("#g-q").oninput = () => { clearTimeout(gt); gt = setTimeout(renderGroups, 200); };
    $("#g-list").onclick = e => { const c = e.target.closest(".g-chip"); if (c) openStock(c.dataset.c); };
    $("#w-tv").value = String(store.get("wTv", 1));
    if (!$("#w-tv").value) $("#w-tv").value = "1";
    $("#w-tv").onchange = () => { store.set("wTv", +$("#w-tv").value); if (watchArgs) renderWatch(...watchArgs); };
    $$(".tab").forEach(b => b.onclick = () => switchTab(b.dataset.tab));
    const search = $("#search");
    search.addEventListener("input", () => { state.page = 0; renderTable(); renderSuggest(); });
    search.addEventListener("focus", renderSuggest);
    search.addEventListener("blur", () => setTimeout(() => $("#suggest").hidden = true, 100));
    search.addEventListener("keydown", e => {
      const items = $$("#suggest li[data-c]");
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        if (!items.length) return;
        selIdx = (selIdx + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
        items.forEach((li, i) => li.classList.toggle("sel", i === selIdx));
        items[selIdx].scrollIntoView({ block: "nearest" });
      } else if (e.key === "Enter" && items[selIdx]) {
        pick(items[selIdx].dataset.c);
      } else if (e.key === "Escape") {
        $("#suggest").hidden = true;
      }
    });
    ["#f-market", "#f-ind", "#f-fav", "#f-al"].forEach(s => $(s).onchange = () => { state.page = 0; renderTable(); });
    $$("#table th[data-k]").forEach(th => th.onclick = () => {
      const k = th.dataset.k;
      if (state.sortKey === k) state.sortAsc = !state.sortAsc;
      else { state.sortKey = k; state.sortAsc = ["c", "n", "m", "ind"].includes(k); }
      renderTable();
    });
    $("#table tbody").addEventListener("click", e => {
      const fav = e.target.closest("[data-fav]");
      if (fav) { e.stopPropagation(); toggleFav(fav.dataset.fav); return; }
      const tr = e.target.closest("tr[data-c]");
      if (tr) openStock(tr.dataset.c);
    });
    $("#prev").onclick = () => { state.page--; renderTable(); window.scrollTo({ top: 0 }); };
    $("#next").onclick = () => { state.page++; renderTable(); window.scrollTo({ top: 0 }); };

    $("#screen-conds").addEventListener("click", e => {
      const b = e.target.closest(".seg button");
      if (b) setScMode({ ...scState.mode, [b.parentElement.dataset.id]: b.dataset.v });
    });
    $("#sc-reset").onclick = () => setScMode({ ...SC_DEFAULT });
    $("#sc-allplus").onclick = () => setScMode(Object.fromEntries(SC_CONDS.map(c => [c.id, "plus"])));
    $("#sc-market").onchange = () => { scState.page = 0; renderScreen(); };
    $("#sc-prev").onclick = () => { scState.page--; renderScreen(); };
    $("#sc-next").onclick = () => { scState.page++; renderScreen(); };
    $("#sc-table tbody").addEventListener("click", e => {
      const tr = e.target.closest("tr[data-c]");
      if (tr) openStock(tr.dataset.c);
    });

    $("#close").onclick = closeModal;
    $("#modal").onclick = e => { if (e.target.id === "modal") closeModal(); };
    document.addEventListener("keydown", e => { if (e.key === "Escape" && !$("#modal").hidden) closeModal(); });
    $("#fav-btn").onclick = () => current && toggleFav(current.s.c);
    $$(".ranges button").forEach(b => b.onclick = () => { state.range = +b.dataset.range; store.set("range", state.range); applyRange(); });
    renderMaToggles();
  }

  bind();
  load().catch(err => {
    console.error(err);
    $("#soon").innerHTML = `<b>無法載入資料。</b>請確認已執行 <code>python3 scripts/fetch_data.py</code>，並以網頁伺服器開啟（例如 <code>python3 -m http.server</code>），不能直接雙擊 HTML 檔。`;
  });
})();
