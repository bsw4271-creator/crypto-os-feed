// Automatic paper ledger for the shadow signals (ETH, HYPE; trading-hq issue #7). No orders, no bot.
// Fills at the 4h close that decided the state (same as the backtest), so it is the forward,
// out-of-sample version of the backtest:
//   S spot: buy/sell, one-way cost 0.10%
//   P perp 1x long: one-way cost 0.065%, plus Hyperliquid hourly funding while long
export const COST = { S: 0.001, P: 0.00065 };
export const START_CAPITAL = 100;

const iso = (ms) => new Date(ms).toISOString();
const kst = (ms) => new Date(ms + 9 * 3600000).toISOString().replace('T', ' ').slice(0, 16) + ' KST';
const r4 = (x) => Number(x.toFixed(4));

/** Sum of hourly funding rates with time in (fromMs, toMs]. */
export function fundingBetween(rows, fromMs, toMs) {
  if (!Array.isArray(rows)) return { sum: 0, hours: 0 };
  const xs = rows.filter((r) => Number(r?.time) > fromMs && Number(r?.time) <= toMs).map((r) => Number(r.fundingRate)).filter(Number.isFinite);
  return { sum: xs.reduce((a, b) => a + b, 0), hours: xs.length };
}

/** Equity of S and P right now (marked at `close`). */
export function equity(p, close) {
  if (!p.long) return { S: p.capS, P: p.capP };
  const g = close / p.entry_close;
  return { S: p.capS * g, P: p.capP * g - p.capP * p.funding_paid };
}

/**
 * One step per new closed bar. `prev` is the stored ledger (or null to start), `sig` the new signal file,
 * `fundingRows` the hourly funding rows fetched with it. Returns the new ledger, or `prev` when nothing new.
 * A start takes the current target as the opening position with no trade and no cost.
 */
export function paperStep(prev, sig, fundingRows) {
  if (!sig?.bar || sig.status !== 'ok' || !['정상', '방어'].includes(sig.state)) return prev;
  const t = Date.parse(sig.bar.close_time);
  const close = sig.bar.close;
  const wantLong = sig.state === '정상';
  if (!prev) {
    return {
      schema: 'shadow_paper/1', coin: sig.coin, started_at: iso(t), started_at_kst: kst(t),
      note: '그림자 모의(주문 없음). 상태를 정한 4시간봉 종가에 체결한 것으로 계산. S 한쪽 0.10%, P 한쪽 0.065% + 롱 동안 하이퍼리퀴드 펀딩. 시작 포지션은 시작 시점 목표와 같게(거래·비용 없음).',
      start_capital: START_CAPITAL, capS: START_CAPITAL, capP: START_CAPITAL,
      long: wantLong, entry_close: wantLong ? close : null, entry_at: wantLong ? iso(t) : null, funding_paid: 0,
      last_bar: iso(t), last_close: close, trades: [], unmatched_funding_hours: 0,
      start_close: close,
    };
  }
  if (sig.bar.close_time === prev.last_bar) return prev;
  const p = { ...prev, trades: [...prev.trades] };
  if (p.long) {
    const f = fundingBetween(fundingRows, Date.parse(p.last_bar), t);
    p.funding_paid += f.sum;
    const expected = Math.round((t - Date.parse(p.last_bar)) / 3600000);
    p.unmatched_funding_hours += Math.max(0, expected - f.hours);
  }
  if (p.long && !wantLong) {
    const g = close / p.entry_close;
    const s = p.capS * g * (1 - COST.S);
    const pp = (p.capP * g - p.capP * p.funding_paid) * (1 - COST.P);
    p.trades.push({ entry_at: p.entry_at, exit_at: iso(t), exit_at_kst: kst(t), entry: p.entry_close, exit: close,
      S_pct: r4((s / (p.preS ?? p.capS) - 1) * 100), P_pct: r4((pp / (p.preP ?? p.capP) - 1) * 100), funding_pct: r4(p.funding_paid * 100) });
    Object.assign(p, { capS: s, capP: pp, long: false, entry_close: null, entry_at: null, funding_paid: 0 });
  } else if (!p.long && wantLong) {
    // pre*: capital before the entry cost, so a trade's % includes both costs
    Object.assign(p, { preS: p.capS, preP: p.capP, capS: p.capS * (1 - COST.S), capP: p.capP * (1 - COST.P), long: true, entry_close: close, entry_at: iso(t), funding_paid: 0 });
  }
  const eq = equity(p, close);
  // owner's plan for HYPE (trading-hq issue #8): half bought at the start and held, half following S
  const startClose = p.start_close ?? prev.last_close;
  const hold = START_CAPITAL * (1 - COST.S) * (close / startClose);
  const mix = 0.5 * hold + 0.5 * eq.S;
  return { ...p, start_close: startClose, equity_hold: r4(hold), equity_half_half: r4(mix),
    return_hold_pct: r4((hold / START_CAPITAL - 1) * 100), return_half_half_pct: r4((mix / START_CAPITAL - 1) * 100), last_bar: iso(t), last_bar_kst: kst(t), last_close: close, position: p.long ? '롱(보유)' : '현금',
    equity_S: r4(eq.S), equity_P: r4(eq.P), return_S_pct: r4((eq.S / START_CAPITAL - 1) * 100), return_P_pct: r4((eq.P / START_CAPITAL - 1) * 100) };
}
