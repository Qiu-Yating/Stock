// 早上的觀察摘要：直接取用 assets/app.js 裡的函式，跟網頁「今日觀察」算法一致。
// 用法：node scripts/morning_report.mjs   （讀 data/*.json，輸出 JSON）
import fs from "node:fs";
const ROOT = new URL("../", import.meta.url);
const read = f => JSON.parse(fs.readFileSync(new URL("data/" + f, ROOT), "utf8"));
const src = fs.readFileSync(new URL("assets/app.js", ROOT), "utf8");
const take = (kind, name) => {
  const m = src.match(new RegExp(`^  ${kind} ${name}\\b[^\\n]*(?:;$|\\{$[\\s\\S]*?^  \\};?$)`, "m"));
  if (!m) throw new Error(`app.js 找不到 ${name}，請更新 morning_report.mjs`);
  return m[0];
};
const code = [
  ...["tickOf", "roundTick", "limitUpOf", "LV", "FX", "fxName"].map(n => take("const", n)),
  ...["atr", "levelFactors", "levelBands", "computeLevels", "supportTouch", "usExpected", "usSummary", "fxLevels", "fxHistory"].map(n => take("function", n)),
].join("\n");
const F = new Function(`${code}\nreturn { supportTouch, usSummary, fxLevels, fxHistory, fxName };`)();

const MIN_TV = 1; // 近 20 日平均成交金額門檻（億元），與網頁預設相同
const st = read("stocks.json"), map = read("us_map.json"), us = read("us.json"), fx = read("futures.json").bars;
const U = F.usSummary(map, us);
const ix = st.index && st.index.d === st.lastTradeDate && st.index.dv ? st.index : null;
const best = new Map();
if (!U.stale) for (const g of U.groups) if (g.avg != null) for (const c of g.tw) if (!best.has(c)) best.set(c, g);
const r2 = v => v == null ? null : Math.round(v * 100) / 100;
const list = !ix ? [] : st.stocks.filter(x => x.f?.a3 === 1 && x.f.dv?.every((v, i) => v > ix.dv[i]) && x.rev?.hi === 1 && (x.f.tv ?? 0) >= MIN_TV).map(x => {
  const g = best.get(x.c), up = g && g.avg > 0, touch = F.supportTouch(read(`prices/${x.c}.json`));
  return { x, g, touch, score: (x.f.lu === 1) + !!up };
}).sort((p, r) => !!r.touch - !!p.touch || r.score - p.score || (r.g?.avg ?? -99) - (p.g?.avg ?? -99) || (r.x.pct ?? 0) - (p.x.pct ?? 0))
  .map(({ x, g, touch }) => ({ code: x.c, name: x.n, close: x.p, pct: x.pct, limitUp: x.f.lu === 1,
    support: touch ? { which: touch.k + 1, lo: touch.lo, hi: touch.hi } : null, group: g ? { name: g.n, usPct: r2(g.avg) } : null }));
const last = fx[fx.length - 1], L = F.fxLevels(fx), H = F.fxHistory(fx).filter(h => h.hit);
console.log(JSON.stringify({
  tw: { lastTradeDate: st.lastTradeDate, indexOk: !!ix },
  us: { date: U.day ?? null, expected: U.want, stale: U.stale, missing: us.missing ?? [],
    top: U.groups.slice(0, 3).map(g => [g.n, r2(g.avg)]), bottom: U.groups.filter(g => g.avg != null).slice(-3).map(g => [g.n, r2(g.avg)]) },
  futures: { basedOn: F.fxName(last), session: last[1], close: L.c, point: L.down[0]?.p ?? null, below: L.down.map(v => v.p), above: L.up.map(v => v.p),
    touched: H.length, held: H.filter(h => h.ok).length },
  watch: { total: list.length, supportCount: list.filter(v => v.support).length, list },
}, null, 1));
