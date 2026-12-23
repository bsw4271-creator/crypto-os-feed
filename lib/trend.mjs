// BTC trend-defense signal (trading-hq issue #5, design v3). Pure calculation, no network.
// Rule (fixed before results were seen; do not tune):
//   to defense: 4h close < 200 EMA AND close < lowest low of the previous 25 bars
//   to normal:  4h close > 200 EMA AND close > highest high of the previous 25 bars
//   otherwise keep the previous state. Starts in normal; no decision before bar 200.
// Same logic as trading-hq projects/lab/lab_lib.py hedge_signal(confirm=True); tests/trend.test.mjs pins it.

export const BAR_MS = 4 * 3600000;
export const EMA_N = 200;
export const DON = 25;
export const SMA_BULL = 1200; // shadow layer only: "bull" = close above the 200-day average (1200 x 4h)
export const SHORT_BREAK = 10; // shadow V3: extra layer off when close < lowest low of the previous 10 bars
export const MIN_BARS = 1500; // EMA warm-up + SMA1200 + margin; fewer bars -> error, no state
export const RECENT = 300; // a missing bar inside the last 300 bars makes the status 'gaps' (older gaps are only reported)
export const SETTLE_MS = 60000; // a bar counts as closed 1 minute after its close time
export const STALE_MS = BAR_MS + 3600000; // last closed bar older than 5h -> 'stale'

export const NORMAL = '정상';
export const DEFENSE = '방어';

export function ema(values, n) {
  const k = 2 / (n + 1);
  const out = [];
  let e = null;
  for (const v of values) {
    e = e === null ? v : e + k * (v - e);
    out.push(e);
  }
  return out;
}

export function sma(values, n) {
  const out = new Array(values.length).fill(null);
  let s = 0;
  for (let i = 0; i < values.length; i++) {
    s += values[i];
    if (i >= n) s -= values[i - n];
    if (i >= n - 1) out[i] = s / n;
  }
  return out;
}

const maxHigh = (bars, a, b) => Math.max(...bars.slice(a, b).map((x) => x.h));
const minLow = (bars, a, b) => Math.min(...bars.slice(a, b).map((x) => x.l));

/** 1 = defense, 0 = normal, per bar (decided at that bar's close). */
export function defenseStates(bars, emaN = EMA_N, don = DON) {
  const e = ema(bars.map((b) => b.c), emaN);
  const out = [];
  let h = 0;
  for (let i = 0; i < bars.length; i++) {
    if (i >= Math.max(emaN, don)) {
      const c = bars[i].c;
      const hi = maxHigh(bars, i - don, i);
      const lo = minLow(bars, i - don, i);
      if (h === 0 && c < e[i] && c < lo) h = 1;
      else if (h === 1 && c > e[i] && c > hi) h = 0;
    }
    out.push(h);
  }
  return { states: out, ema: e };
}

/**
 * Shadow-only extra 30% layer (margin experiment, not traded). Same as margin_test.py extra_states:
 *   V1 'bull': on while normal and close > SMA1200.
 *   V3 'short': V1, but turns off when close < lowest low of the previous 10 bars; back on at a new 25-bar high.
 */
export function extraStates(bars, h, mode, don = DON, short = SHORT_BREAK) {
  const c = bars.map((b) => b.c);
  const m = sma(c, SMA_BULL);
  const x = [];
  let cur = 0;
  for (let i = 0; i < bars.length; i++) {
    const bull = m[i] !== null && c[i] > m[i];
    if (h[i] === 1 || !bull) cur = 0;
    else if (mode === 'bull') cur = 1;
    else if (mode === 'short') {
      const brk = i >= short && c[i] < minLow(bars, i - short, i);
      if (cur === 1 && brk) cur = 0;
      else if (cur === 0 && i >= don && c[i] > maxHigh(bars, i - don, i)) cur = 1;
    } else throw new Error(`unknown mode ${mode}`);
    x.push(cur);
  }
  return { states: x, sma: m };
}

const num = (x) => {
  const n = Number(x);
  return Number.isFinite(n) ? n : NaN;
};

/**
 * candleSnapshot rows -> closed 4h bars [{t, T, o, h, l, c}] sorted by open time, T = t + 4h.
 * Drops the bar still forming (T > now). Throws on malformed rows, duplicates are collapsed.
 */
export function parseCandles(raw, nowMs, settleMs = SETTLE_MS) {
  if (!Array.isArray(raw)) throw new Error('unexpected candleSnapshot shape');
  const byT = new Map();
  for (const r of raw) {
    const b = { t: num(r?.t), o: num(r?.o), h: num(r?.h), l: num(r?.l), c: num(r?.c) };
    if (Object.values(b).some((v) => !Number.isFinite(v)) || b.t % BAR_MS !== 0) throw new Error(`bad candle row ${JSON.stringify(r).slice(0, 120)}`);
    if (!(b.l > 0 && b.l <= Math.min(b.o, b.c) && b.h >= Math.max(b.o, b.c))) throw new Error(`inconsistent candle at ${new Date(b.t).toISOString()}`);
    b.T = b.t + BAR_MS;
    byT.set(b.t, b);
  }
  return [...byT.values()].filter((b) => b.T + settleMs <= nowMs).sort((a, b) => a.t - b.t);
}

/** Number of missing 4h bars between the first and last bar. */
export function countGaps(bars) {
  let g = 0;
  for (let i = 1; i < bars.length; i++) g += Math.round((bars[i].t - bars[i - 1].t) / BAR_MS) - 1;
  return g;
}

/** fundingHistory rows -> 7-day sum and annualized rate, in percent. Hourly funding on Hyperliquid. */
export function fundingSummary(rows, nowMs, days = 7) {
  if (!Array.isArray(rows)) return null;
  const from = nowMs - days * 86400000;
  const rates = rows.filter((r) => num(r?.time) >= from && num(r?.time) <= nowMs).map((r) => num(r.fundingRate)).filter(Number.isFinite);
  if (!rates.length) return null;
  const sum = rates.reduce((a, b) => a + b, 0);
  return {
    hours: rates.length,
    sum_pct: round(sum * 100, 4),
    // scaled to a full year from the hours actually seen
    annualized_pct: round(((sum / rates.length) * 24 * 365) * 100, 2),
    note: '양수면 롱이 냄. P(선물 1배 롱)는 정상 상태일 때 이 비용을 낸다.',
  };
}

const round = (x, d) => (Number.isFinite(x) ? Number(x.toFixed(d)) : null);
const iso = (ms) => new Date(ms).toISOString();
const kst = (ms) => new Date(ms + 9 * 3600000).toISOString().replace('T', ' ').slice(0, 16) + ' KST';
const stateName = (h) => (h === 1 ? DEFENSE : NORMAL);

/** State changes over the window: [{at, at_kst, from, to, close}] (at = bar close time). */
export function changes(bars, h) {
  const out = [];
  for (let i = 1; i < bars.length; i++)
    if (h[i] !== h[i - 1]) out.push({ at: iso(bars[i].T), at_kst: kst(bars[i].T), from: stateName(h[i - 1]), to: stateName(h[i]), close: bars[i].c });
  return out;
}

// BTC is the signal the bot trades (paper now). ETH and HYPE are shadow signals (trading-hq issue #7): computed and logged
// with the same rule, never read by the bot, no orders.
export const COINS = {
  BTC: { spot: 'UBTC', file: 'btc_trend', role: '실행용 (그록봇 규칙서 btc_trend_rules.md)', strategy: 'trading-hq 이슈 #5 BTC 추세 방어 (설계서 v3)' },
  ETH: { spot: 'UETH', file: 'eth_trend', role: '그림자 신호 — 주문 없음, 그록봇은 읽지 않음', strategy: 'trading-hq 이슈 #7 후보 ETH (이슈 #5와 같은 규칙)' },
  HYPE: { spot: 'HYPE', file: 'hype_trend', role: '소유자 HYPE 현물 규칙 절반 알림(이슈 #8) + 그록봇 HYPE 선물(이슈 #9, hype_trend_rules.md — 소유자 시작 지시 뒤에만)', strategy: 'trading-hq 이슈 #8·#9 HYPE (이슈 #5와 같은 규칙)' },
};

/** The public signal file. `bars` are closed 4h bars; `fundingRows` from fundingHistory (may be null). */
export function buildSignal({ bars, fundingRows, nowMs, coin = 'BTC' }) {
  const meta = COINS[coin];
  if (!meta) throw new Error(`unknown coin ${coin}`);
  const base = {
    schema: 'btc_trend/1',
    coin,
    role: meta.role,
    strategy: meta.strategy,
    computed_at: iso(nowMs),
    computed_at_kst: kst(nowMs),
    rule: '방어로: 4시간 종가 < 200 EMA 그리고 < 직전 25봉 최저가. 정상으로: 종가 > 200 EMA 그리고 > 직전 25봉 최고가. 그 밖에는 유지.',
    disclaimer: '모의 단계 신호입니다. 투자 권유가 아니며 실거래 여부는 소유자가 정합니다.',
  };
  const gaps = countGaps(bars);
  if (bars.length < MIN_BARS) return { ...base, status: 'error', error: `봉이 ${bars.length}개뿐 (최소 ${MIN_BARS})`, state: null, targets: null };

  const { states: h, ema: e } = defenseStates(bars);
  const i = bars.length - 1;
  const last = bars[i];
  const hi = maxHigh(bars, i - DON, i);
  const lo = minLow(bars, i - DON, i);
  const ch = changes(bars, h);
  const v1 = extraStates(bars, h, 'bull');
  const v3 = extraStates(bars, h, 'short');
  const recentGaps = countGaps(bars.slice(-RECENT));
  const staleMs = nowMs - last.T;
  // no change in the whole window means the state still depends on where the window starts: do not use it
  const status = recentGaps > 0 ? 'gaps' : staleMs > STALE_MS ? 'stale' : ch.length === 0 ? 'no_change_in_window' : 'ok';

  return {
    ...base,
    status,
    state: stateName(h[i]),
    targets: h[i] === 1 ? { P: '현금', S: 'USDC' } : { P: '롱 1배', S: `${meta.spot} 보유` },
    bar: { open_time: iso(last.t), close_time: iso(last.T), close_time_kst: kst(last.T), open: last.o, high: last.h, low: last.l, close: last.c },
    evidence: {
      ema200: round(e[i], 2),
      prior25_high: hi,
      prior25_low: lo,
      close_vs_ema200_pct: round((last.c / e[i] - 1) * 100, 2),
      would_turn_defense: last.c < e[i] && last.c < lo,
      would_turn_normal: last.c > e[i] && last.c > hi,
    },
    last_change: ch.at(-1) ?? null,
    recent_changes: ch.slice(-10),
    funding_7d: fundingSummary(fundingRows, nowMs),
    shadow: {
      note: '추가 30% 층 그림자 계산(주문 없음, 모의 기간 기록용). V1: 정상 + 종가 > 200일 평균. V3: V1 + 종가 < 직전 10봉 최저가면 끔.',
      sma1200: round(v1.sma[i], 2),
      V1_extra_on: v1.states[i] === 1,
      V3_extra_on: v3.states[i] === 1,
    },
    data: {
      source: `Hyperliquid ${coin} 선물 4시간봉 (candleSnapshot, 공개 info API)`,
      bars: bars.length,
      first_bar: iso(bars[0].t),
      gaps,
      recent_gaps: recentGaps,
      // the state depends on history only until the window's first change; after that it is the same as a longer history
      first_change_in_window: ch[0]?.at ?? null,
    },
  };
}

/** One log line per closed bar, for checking against the backtest code later. */
export function logLine(sig) {
  if (!sig.state) return null;
  return {
    close_time: sig.bar.close_time,
    computed_at: sig.computed_at, // minus close_time = how late the feed was
    close: sig.bar.close,
    ema200: sig.evidence.ema200,
    prior25_high: sig.evidence.prior25_high,
    prior25_low: sig.evidence.prior25_low,
    state: sig.state,
    V1: sig.shadow.V1_extra_on,
    V3: sig.shadow.V3_extra_on,
    funding_7d_ann_pct: sig.funding_7d?.annualized_pct ?? null,
    status: sig.status,
  };
}
