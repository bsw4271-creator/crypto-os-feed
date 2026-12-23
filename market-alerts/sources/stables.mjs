// 스테이블코인이 1달러에서 벗어나는지. 출처: 크라켄 달러 시세와 DefiLlama 시세(둘 다 키 없음).
// 한 곳의 시세 오류로 울리지 않게, 두 곳이 모두 기준을 넘고 두 번 연속일 때만 알린다.
import { HOUR, MIN } from '../lib/time.mjs';

export const id = 'stables';
export const label = '스테이블코인';
const COINS = [
  { code: 'USDT', name: '테더(USDT)', kraken: 'USDTZUSD', llama: 'coingecko:tether' },
  { code: 'USDC', name: 'USDC', kraken: 'USDCUSD', llama: 'coingecko:usd-coin' },
];

export const due = ({ now, sst }) => now - (sst.at ?? 0) >= 5 * MIN - 20_000;

export async function check({ now, cfg, sst, http }) {
  const [k, l] = await Promise.all([
    http.json('https://api.kraken.com/0/public/Ticker?pair=USDTZUSD,USDCUSD'),
    http.json(`https://coins.llama.fi/prices/current/${COINS.map((c) => c.llama).join(',')}`),
  ]);
  const items = [];
  const seen = [];
  sst.coin ??= {};
  for (const c of COINS) {
    const a = Number(k?.result?.[c.kraken]?.c?.[0]);
    const b = Number(l?.coins?.[c.llama]?.price);
    if (!(a > 0) || !(b > 0)) throw new Error(`${c.code} 시세 형식이 바뀜`);
    seen.push(`${c.code} ${a.toFixed(4)}/${b.toFixed(4)}`);
    const st = (sst.coin[c.code] ??= { hits: 0, told: null });
    const da = (a - 1) * 100;
    const db = (b - 1) * 100;
    const off = Math.sign(da) === Math.sign(db) && Math.min(Math.abs(da), Math.abs(db)) >= cfg.stable;
    st.hits = off ? st.hits + 1 : 0;
    const item = (icon, title, line) => ({ key: `${c.code}|${now}`, icon, title, lines: [`크라켄 ${a.toFixed(4)}달러 · DefiLlama ${b.toFixed(4)}달러`, line].filter(Boolean), url: null, source: '크라켄·DefiLlama', at: now });
    if (st.hits >= 2 && (!st.told || now - st.told.t > 6 * HOUR || Math.abs(da) >= Math.abs(st.told.d) + 1)) {
      st.told = { t: now, d: da };
      items.push(item('🚨', `${c.name} 1달러 이탈: ${a.toFixed(3)}달러`, null));
    } else if (st.told && Math.max(Math.abs(da), Math.abs(db)) < cfg.stable / 2) {
      st.told = null;
      items.push(item('✅', `${c.name} 1달러 부근으로 돌아옴`, null));
    }
  }
  sst.at = now;
  return { items, note: seen.join(', ') };
}
