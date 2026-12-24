// 이유를 몰라도 "갑자기 크게 움직인 회사"를 찾는다. 출처: stockanalysis.com 의 시가총액순 목록(robots.txt가 허용하는 화면).
// 미국·일본·홍콩 장중에만 10분에 한 번 읽는다. 시세는 늦을 수 있다.
import { DAY, HOUR, MIN, et, isWeekday, kst } from '../lib/time.mjs';
import { plain } from '../lib/xml.mjs';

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

export async function check({ now, sst, http, force = false }) {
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
    if (st.day !== day) st.told = {};
    Object.assign(st, { day, sig });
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
    items.push({
      key: `${m.code}|${day}|${top.map((r) => r.sym).join(',')}`,
      icon: hits[0].ch > 0 ? '🚀' : '📉',
      title: `${m.name} 급등락: ${top.slice(0, 2).map((r) => `${short(r.name)} ${pct(r.ch)}`).join(', ')}${hits.length > 2 ? ` 외 ${hits.length - 2}곳` : ''}`,
      lines: [...top.map((r) => `${short(r.name)}(${r.sym}) ${pct(r.ch)} · 시총 ${won(r.cap, m.unit)}`), '이유는 아직 모릅니다. 종목 이름으로 뉴스를 확인하세요.'],
      url: `https://stockanalysis.com/${m.code === 'US' ? 'stocks/' + top[0].sym.toLowerCase().replace(/\./g, '-') : `quote/${m.code === 'JP' ? 'tyo' : 'hkg'}/${top[0].sym}`}/`,
      source: 'StockAnalysis',
      at: now,
    });
  }
  sst.at = now;
  if (errors.length && !notes.length) throw new Error(errors[0]);
  return { items, note: `${notes.join(', ') || '열린 시장 없음'}${errors.length ? ` / ${errors.slice(0, 2).join('; ')}` : ''}`, errors };
}
