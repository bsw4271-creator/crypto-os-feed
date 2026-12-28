// "갑자기 크게 움직인 회사"를 찾고, 그 이유를 종목 뉴스와 공시에서 찾아 붙인다. 출처: stockanalysis.com 의 시가총액순 목록(robots.txt가 허용하는 화면).
// 미국·일본·홍콩 장중에만 10분에 한 번 읽는다. 시세는 늦을 수 있다.
import { DAY, HOUR, MIN, et, isWeekday, kst } from '../lib/time.mjs';
import { plain } from '../lib/xml.mjs';
import { context, lookup } from '../lib/reasons.mjs';

export const id = 'overseas';
export const label = '해외 급등주';
const B = 1e9;
export const MARKETS = [
  // 큰 회사일수록 작은 움직임도 큰 소식이다. [시가총액 하한, 기준 %]
  { code: 'US', name: '미국', flag: '🇺🇸', pages: ['nasdaq-100-stocks', 'sp-500-stocks', 'large-cap-stocks', 'mid-cap-stocks', 'small-cap-stocks'], steps: [[50 * B, 8], [10 * B, 10], [2 * B, 13], [1 * B, 20]], big: 50 * B, unit: '달러', open: (now) => { const z = et(now); return isWeekday(z) && z.mins >= 590 && z.mins < 980 ? z.ymd : null; } },
  { code: 'JP', name: '일본', flag: '🇯🇵', pages: ['tokyo-stock-exchange', 'tokyo-stock-exchange/?page=2', 'tokyo-stock-exchange/?page=3'], steps: [[1000 * B, 8], [300 * B, 10], [50 * B, 13]], big: 1000 * B, unit: '엔', open: (now) => { const z = kst(now); return isWeekday(z) && z.mins >= 565 && z.mins < 950 ? z.ymd : null; } },
  { code: 'HK', name: '홍콩', flag: '🇭🇰', pages: ['hong-kong-stock-exchange'], steps: [[200 * B, 7], [30 * B, 12], [10 * B, 18]], big: 200 * B, unit: '홍콩달러', open: (now) => { const z = kst(now); return isWeekday(z) && z.mins >= 655 && z.mins < 1035 ? z.ymd : null; } },
];

const capOf = (x) => {
  const m = /([\d.,]+)\s*([KMBT])?/.exec(x ?? '');
  return m ? Number(m[1].replace(/,/g, '')) * ({ K: 1e3, M: 1e6, B, T: 1e12 }[m[2]] ?? 1) : 0;
};
export const won = (n, unit) => (n >= 1e12 ? `${(n / 1e12).toFixed(n >= 1e13 ? 0 : 1)}조` : `${Math.round(n / 1e8).toLocaleString('en-US')}억`) + ` ${unit}`;

/** 목록 화면 → [{ sym, name, ch, cap }] */
export function parseList(html) {
  const rows = [...String(html).replace(/<!--[\s\S]*?-->/g, '').matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)].map((m) => [...m[1].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/g)].map((x) => plain(x[1])));
  const h = rows[0] ?? [];
  const at = (re) => h.findIndex((x) => re.test(x));
  const [s, n, p, c] = [at(/^Symbol$/i), at(/Company Name/i), at(/% ?Change/i), at(/Market Cap/i)];
  if (Math.min(s, n, p, c) < 0) throw new Error('목록 형식이 바뀜');
  return rows.slice(1).filter((r) => r.length === h.length).map((r) => ({ sym: r[s], name: r[n], ch: Number(r[p].replace(/[%,+]/g, '')), cap: capOf(r[c]) })).filter((r) => r.sym && Number.isFinite(r.ch));
}

export const passes = (r, steps) => {
  const th = steps.find(([min]) => r.cap >= min)?.[1];
  return th !== undefined && Math.abs(r.ch) >= th;
};

const short = (n) => n.replace(/,?\s*(Inc\.?|Corporation|Corp\.?|Co\.,? ?Ltd\.?|Company Limited|Holdings? Limited|Limited|Ltd\.?|PLC|plc|N\.V\.|S\.A\.|PBC|Incorporated|Company)$/i, '').trim();

export const due = ({ now, sst }) => now - (sst.at ?? 0) >= 10 * MIN - 20_000 && MARKETS.some((m) => m.open(now));

/** 처음에 이유를 못 찾은 종목은 3시간 동안 다시 찾아보고, 기사가 나오면 한 번 더 알린다 */
async function followUp({ now, m, st, rows, http, pause, items }) {
  st.open = (st.open ?? []).filter((o) => now - o.t < 3 * HOUR);
  const o = st.open.filter((x) => now - (x.tried ?? x.t) >= 20 * MIN - 20_000).sort((a, b) => (a.tried ?? a.t) - (b.tried ?? b.t))[0];
  if (!o) return;
  o.tried = now;
  const r = rows.find((x) => x.sym === o.sym);
  if (!r) return;
  const w = await lookup({ now, market: m.code, r, http, pause, withIndustry: false });
  if (!w.strong || w.lines[0]?.t === o.had) return;
  st.open = st.open.filter((x) => x !== o);
  items.push({ key: `why|${m.code}|${o.sym}|${now}`, icon: '🔎', title: `${m.name} ${o.name} ${r.ch > 0 ? '+' : ''}${r.ch.toFixed(1)}% 이유를 찾았습니다`, lines: w.lines, url: w.url, source: '관련 기사', at: now });
}

export async function check({ now, sst, http, force = false, pause }) {
  sst.m ??= {};
  const items = [];
  const notes = [];
  const errors = [];
  for (const m of MARKETS) {
    const day = m.open(now) ?? (force ? kst(now).ymd : null);
    if (!day) continue;
    const st = (sst.m[m.code] ??= { told: {}, sig: null, day: null, sentAt: 0, ready: false });
    const got = await Promise.all(m.pages.map((p) => http.text(`https://stockanalysis.com/list/${p.includes('?') ? p : `${p}/`}`, { timeout: 20_000 }).then(parseList).catch((e) => (errors.push(`${m.name}: ${e.message}`), []))));
    const rows = [...new Map(got.flat().map((r) => [r.sym, r])).values()];
    if (!rows.length) continue;
    notes.push(`${m.name} ${rows.length}개`);
    // 휴장일에는 어제 등락률이 그대로 남아 있다. 어제 마지막 값과 똑같으면 쉰다
    const sig = got[0].slice(0, 60).map((r) => r.ch).join(',');
    if (st.day !== day && st.sig === sig) continue;
    if (st.day !== day) Object.assign(st, { told: {}, peers: [], open: [] });
    Object.assign(st, { day, sig });
    await followUp({ now, m, st, rows, http, pause, items });
    const hits = rows
      .filter((r) => passes(r, m.steps) && !(m.code === 'HK' && /^(43\d\d|8\d{4})$/.test(r.sym)))
      .filter((r) => st.told[r.sym] === undefined || (Math.sign(st.told[r.sym]) === Math.sign(r.ch) ? Math.abs(r.ch) >= Math.abs(st.told[r.sym]) * 1.6 : true))
      .sort((a, b) => b.cap - a.cap);
    if (!st.ready) {
      // 처음 켠 날은 이미 움직인 종목을 쏟아내지 않는다
      for (const r of hits) st.told[r.sym] = r.ch;
      st.ready = true;
      continue;
    }
    // 아주 큰 회사는 바로, 나머지는 30분에 한 번 묶어서
    if (!hits.length || (!hits.some((r) => r.cap >= m.big) && now - st.sentAt < 30 * MIN)) continue;
    for (const r of hits) st.told[r.sym] = r.ch;
    st.sentAt = now;
    const pct = (x) => `${x > 0 ? '+' : ''}${x.toFixed(1)}%`;
    const top = hits.slice(0, 6);
    // 이유 찾기: 큰 회사부터 최대 4곳
    const why = new Map();
    for (const r of top.slice(0, 4)) why.set(r.sym, await lookup({ now, market: m.code, r, http, pause }));
    st.peers = [...(st.peers ?? []).filter((p) => !why.has(p.sym)), ...top.map((r) => ({ sym: r.sym, name: short(r.name), ch: r.ch, sector: why.get(r.sym)?.sector ?? null }))].slice(-40);
    const lines = [];
    for (const r of top) {
      lines.push(`${short(r.name)}(${r.sym}) ${pct(r.ch)} · 시총 ${won(r.cap, m.unit)}`);
      const w = why.get(r.sym);
      if (!w) continue;
      const more = w.lines.length ? null : context({ r, sector: w.sector, peers: st.peers, all: rows, market: m.name });
      lines.push(...w.lines, ...(w.lines.length ? [] : [more ?? `이유를 설명하는 기사나 공시를 아직 못 찾았습니다${w.sector ? ` (업종: ${w.sector})` : ''}. 찾으면 다시 알려 드립니다.`]));
      if (!w.strong) st.open = [...(st.open ?? []).filter((o) => o.sym !== r.sym), { sym: r.sym, name: short(r.name), ch: r.ch, t: now, had: w.lines.map((l) => l.t).find(Boolean) ?? null }].slice(-10);
      else st.open = (st.open ?? []).filter((o) => o.sym !== r.sym);
    }
    items.push({
      key: `${m.code}|${day}|${top.map((r) => r.sym).join(',')}`,
      icon: hits[0].ch > 0 ? '🚀' : '📉',
      title: `${m.name} 급등락: ${top.slice(0, 2).map((r) => `${short(r.name)} ${pct(r.ch)}`).join(', ')}${hits.length > 2 ? ` 외 ${hits.length - 2}곳` : ''}`,
      lines,
      url: why.get(top[0].sym)?.url ?? `https://stockanalysis.com/${m.code === 'US' ? 'stocks/' + top[0].sym.toLowerCase().replace(/\./g, '-') : `quote/${m.code === 'JP' ? 'tyo' : 'hkg'}/${top[0].sym}`}/`,
      source: why.get(top[0].sym)?.url ? '관련 기사' : 'StockAnalysis',
      at: now,
    });
  }
  sst.at = now;
  if (errors.length && !notes.length) throw new Error(errors[0]);
  return { items, note: `${notes.join(', ') || '열린 시장 없음'}${errors.length ? ` / ${errors.slice(0, 2).join('; ')}` : ''}`, errors };
}
