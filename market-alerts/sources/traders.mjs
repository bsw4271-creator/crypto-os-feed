// 지켜볼 하이퍼리퀴드 지갑의 선물 포지션이 크게 바뀌면 알린다. 출처: 하이퍼리퀴드 공개 정보(키 없음, 읽기 전용).
// 체결 목록이 아니라 포지션 크기를 지난번과 비교한다. 잘게 나눠 사고팔아도(TWAP) 합친 변화로 잡힌다.
// 값이 오르내린 것만으로는 울리지 않게, 달러가 아니라 개수로 비교한다.
import { MIN } from '../lib/time.mjs';
import { nameOf } from '../lib/config.mjs';

export const id = 'traders';
export const label = '지갑 추적';
const API = 'https://api.hyperliquid.xyz/info';
const COOL = 30 * MIN; // 같은 종목을 이어서 늘리거나 줄이는 동안은 30분에 한 번

const num = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));

/** clearinghouseState 응답 → { 종목: { sz(숏은 음수), px, ep, lev, pnl } } */
export function parsePositions(raw) {
  if (!Array.isArray(raw?.assetPositions)) throw new Error('포지션 형식이 바뀜');
  const out = {};
  for (const { position: p } of raw.assetPositions) {
    const sz = num(p?.szi);
    const usd = num(p?.positionValue);
    if (!p?.coin || sz === null || usd === null) throw new Error('포지션 형식이 바뀜');
    if (sz !== 0) out[p.coin] = { sz, px: usd / Math.abs(sz), ep: num(p.entryPx), lev: num(p.leverage?.value), pnl: num(p.unrealizedPnl) };
  }
  return out;
}

/** 달러 → "49만 달러". 1억부터는 억 */
export const usd = (x) => {
  const a = Math.abs(x);
  if (a >= 1e8) return `${(a / 1e8).toFixed(a >= 1e9 ? 0 : 1)}억 달러`;
  return a >= 1e4 ? `${Math.round(a / 1e4).toLocaleString('en-US')}만 달러` : `${Math.round(a).toLocaleString('en-US')}달러`;
};
const price = (x) => x.toLocaleString('en-US', x >= 1 ? { maximumFractionDigits: x >= 1000 ? 0 : 2 } : { maximumSignificantDigits: 4 });
const coinName = (c) => nameOf(c.replace(/^xyz:/, ''));
const side = (sz) => (sz > 0 ? '롱' : '숏');
const pnlText = (x) => `${x < 0 ? '-' : '+'}${usd(x)}`;

/**
 * 지난번에 알린 크기(ref)와 지금을 비교한다. mem을 고쳐 가며 쓴다.
 * mem[종목] = { ref: 마지막으로 알린 개수, t: 알린 시각, fresh: 지켜보는 중에 새로 연 것인가, px, pnl: 직전 값 }
 */
export function compare({ now, cur, mem, min, step }) {
  const out = [];
  for (const coin of new Set([...Object.keys(mem), ...Object.keys(cur)])) {
    const p = cur[coin];
    const m = (mem[coin] ??= { ref: 0, t: 0, fresh: true });
    if (!p) {
      if (m.ref !== 0) out.push({ coin, kind: 'close', from: m.ref, to: 0, px: m.px, pnl: m.pnl });
      delete mem[coin];
      continue;
    }
    const big = Math.abs(p.sz) * p.px >= min;
    let kind = null;
    if (m.ref !== 0 && Math.sign(p.sz) !== Math.sign(m.ref)) kind = 'flip';
    else if (m.ref === 0) kind = big ? (m.fresh ? 'open' : 'grow') : null;
    else {
      const d = Math.abs(p.sz) - Math.abs(m.ref);
      if (Math.abs(d) >= (step / 100) * Math.abs(m.ref) && Math.abs(d) * p.px >= min && now - m.t >= COOL) kind = d > 0 ? 'grow' : 'cut';
    }
    if (kind) {
      out.push({ coin, kind, from: m.ref, to: p.sz, px: p.px, ep: p.ep, lev: p.lev, pnl: p.pnl });
      Object.assign(m, { ref: p.sz, t: now });
    }
    Object.assign(m, { px: p.px, pnl: p.pnl });
  }
  return out.sort((a, b) => Math.abs(b.to - b.from) * b.px - Math.abs(a.to - a.from) * a.px);
}

const what = (x) => {
  const n = coinName(x.coin);
  if (x.kind === 'close') return `${n} ${side(x.from)} 전부 정리 (${usd(x.from * x.px)})`;
  if (x.kind === 'flip') return `${n} ${side(x.from)}에서 ${side(x.to)}으로 뒤집음 (${usd(x.to * x.px)})`;
  if (x.kind === 'open') return `${n} ${side(x.to)} 새로 진입 (${usd(x.to * x.px)})`;
  return `${n} ${side(x.to)} ${x.kind === 'grow' ? '늘림' : '줄임'} (${x.from ? `${usd(x.from * x.px)} → ` : ''}${usd(x.to * x.px)})`;
};
const detail = (x) =>
  x.kind === 'close'
    ? `직전 값 ${price(x.px)}달러${x.pnl === null || x.pnl === undefined ? '' : ` · 직전 평가손익 ${pnlText(x.pnl)}`}`
    : [`평균 진입가 ${x.ep === null ? '?' : price(x.ep)} · 지금 ${price(x.px)}달러`, x.pnl === null ? null : `평가손익 ${pnlText(x.pnl)}`].filter(Boolean).join(' · ');

const total = (cur) => {
  const sum = (s) => Object.values(cur).reduce((a, p) => a + (Math.sign(p.sz) === s ? Math.abs(p.sz) * p.px : 0), 0);
  return `지금 전체: 롱 ${usd(sum(1))} · 숏 ${usd(sum(-1))}`;
};
const link = (w) => ({ url: `https://hypurrscan.io/address/${w.address}`, source: '하이퍼리퀴드' });

export function format(w, hits, cur, now) {
  const one = hits.length === 1;
  return {
    key: `${w.address}|${now}`,
    icon: '👤',
    title: `${w.name}: ${one ? what(hits[0]) : `포지션 ${hits.length}개 바뀜`}`,
    lines: [...(one ? [detail(hits[0])] : hits.map((x) => `· ${what(x)}`)), total(cur)],
    ...link(w),
    at: now,
  };
}

/** 지갑을 새로 넣었을 때 한 번. 제대로 읽히는지와 출발점을 보여 준다. */
export function hello(w, cur, min, now) {
  const rows = Object.entries(cur).sort(([, a], [, b]) => Math.abs(b.sz) * b.px - Math.abs(a.sz) * a.px);
  return {
    key: `${w.address}|start`,
    icon: '👤',
    title: `${w.name} 추적 시작`,
    lines: [...rows.slice(0, 15).map(([c, p]) => `· ${coinName(c)} ${side(p.sz)} ${usd(p.sz * p.px)}${p.pnl === null ? '' : ` (${pnlText(p.pnl)})`}`), rows.length ? total(cur) : '지금 열어 둔 선물 포지션이 없습니다.', `앞으로 ${usd(min)} 넘게 새로 열거나, 크게 늘리거나 줄이거나, 정리하면 알립니다.`],
    ...link(w),
    at: now,
  };
}

export const due = ({ cfg }) => cfg.wallets.length > 0;

export async function check({ now, cfg, sst, http }) {
  sst.w ??= {};
  for (const a of Object.keys(sst.w)) if (!cfg.wallets.some((w) => w.address === a)) delete sst.w[a];
  const items = [];
  const notes = [];
  let bad = null;
  for (const w of cfg.wallets) {
    try {
      // 코인 선물과, trade.xyz의 주식·원자재 선물. 둘 다 읽혔을 때만 비교한다(반쪽만 보고 "정리"로 착각하지 않게)
      const [main, xyz] = await Promise.all([http.post(API, { type: 'clearinghouseState', user: w.address }), http.post(API, { type: 'clearinghouseState', user: w.address, dex: 'xyz' })]);
      const cur = { ...parsePositions(main), ...parsePositions(xyz) };
      const n = Object.keys(cur).length;
      notes.push(`${w.name} ${n}개`);
      const s = sst.w[w.address];
      if (!s) {
        const mem = {};
        for (const [c, p] of Object.entries(cur)) mem[c] = { ref: Math.abs(p.sz) * p.px >= cfg.walletMin ? p.sz : 0, t: 0, fresh: false, px: p.px, pnl: p.pnl };
        sst.w[w.address] = { mem };
        items.push(hello(w, cur, cfg.walletMin, now));
        continue;
      }
      // 여러 개가 한꺼번에 사라졌으면 응답이 잘못 온 것일 수 있어 다음 확인까지 기다린다
      if (n === 0 && Object.keys(s.mem).length >= 3 && !s.empty) {
        s.empty = true;
        continue;
      }
      delete s.empty;
      const hits = compare({ now, cur, mem: s.mem, min: cfg.walletMin, step: cfg.walletStep });
      if (hits.length) items.push(format(w, hits, cur, now));
    } catch (e) {
      bad = e;
      notes.push(`${w.name} 실패`);
    }
  }
  if (bad && !notes.some((x) => !x.endsWith('실패'))) throw bad;
  return { items, note: notes.join(', ') };
}
