// Order book cost measurement (trading-hq issue #5: real one-way costs for S spot and P perp, and candidate assets).
// Pure calculation, no network. Walks the public Hyperliquid l2Book for a market order of a given USD size
// and reports the slippage against the mid price. Fees are added separately from the published base tier.

export const SIZES_USD = [100, 1000, 10000];

// Hyperliquid base tier (Tier 0) taker fees in percent, before staking or referral discounts
// (docs: hyperliquid.gitbook.io/hyperliquid-docs/trading/fees, checked 2026-12-13).
export const TAKER_FEE_PCT = { perp: 0.045, spot: 0.07 };

// One-way cost assumptions used in the backtests (trading-hq projects/lab/history_run.py), for comparison.
export const BACKTEST_ONE_WAY_PCT = { perp: 0.065, spot: 0.1 };

// Markets to record. Spot pairs are resolved from spotMeta by token name (BTC/USDC in the app is UBTC/USDC).
export const MARKETS = [
  { id: 'BTC-perp', kind: 'perp', coin: 'BTC' },
  { id: 'BTC-spot', kind: 'spot', base: 'UBTC' },
  { id: 'ETH-perp', kind: 'perp', coin: 'ETH' },
  { id: 'ETH-spot', kind: 'spot', base: 'UETH' },
  { id: 'HYPE-perp', kind: 'perp', coin: 'HYPE' },
  { id: 'HYPE-spot', kind: 'spot', base: 'HYPE' },
];

const num = (x) => {
  const n = Number(x);
  return Number.isFinite(n) ? n : NaN;
};

/** spotMeta -> l2Book coin name for BASE/USDC ("@107", or "PURR/USDC"). Throws if not found or ambiguous. */
export function spotCoin(meta, base, quote = 'USDC') {
  const tokens = meta?.tokens;
  const universe = meta?.universe;
  if (!Array.isArray(tokens) || !Array.isArray(universe)) throw new Error('unexpected spotMeta shape');
  const idx = (name) => {
    const hits = tokens.filter((t) => t?.name === name);
    if (hits.length !== 1) throw new Error(`spot token ${name}: ${hits.length} matches`);
    return hits[0].index;
  };
  const b = idx(base);
  const q = idx(quote);
  const pairs = universe.filter((u) => Array.isArray(u?.tokens) && u.tokens[0] === b && u.tokens[1] === q);
  if (pairs.length !== 1) throw new Error(`spot pair ${base}/${quote}: ${pairs.length} matches`);
  const name = String(pairs[0].name ?? '');
  if (!/^@\d+$/.test(name) && !name.includes('/')) throw new Error(`unexpected spot pair name ${name}`);
  return name;
}

/**
 * l2Book -> {bids, asks} with numbers, best first. Hyperliquid sends [bids, asks]; a book whose best bid is not
 * below its best ask (crossed, or the sides in another order) is refused, so a format change becomes an error, not bad data.
 */
export function parseBook(book) {
  const lv = book?.levels;
  if (!Array.isArray(lv) || lv.length !== 2) throw new Error('unexpected l2Book shape');
  const side = (rows) =>
    rows.map((r) => {
      const px = num(r?.px);
      const sz = num(r?.sz);
      if (!(px > 0) || !(sz > 0)) throw new Error(`bad level ${JSON.stringify(r).slice(0, 80)}`);
      return { px, sz };
    });
  const bids = side(lv[0]).sort((x, y) => y.px - x.px);
  const asks = side(lv[1]).sort((x, y) => x.px - y.px);
  if (!bids.length || !asks.length) throw new Error('empty book side');
  if (!(bids[0].px < asks[0].px)) throw new Error('crossed book or unexpected side order');
  return { bids, asks };
}

/**
 * Walk one side for a market order worth `usd`. `adjust` moves every level price against us
 * (used for aggregated books, where a level stands for a price bucket: the result is then an upper bound).
 */
export function walk(levels, usd, adjust = 0) {
  let left = usd;
  let qty = 0;
  let used = 0;
  for (const l of levels) {
    if (left <= 1e-9) break;
    const px = l.px + adjust;
    const take = Math.min(left, l.px * l.sz);
    qty += take / px;
    left -= take;
    used += 1;
  }
  const filled = usd - left;
  return { filled_usd: filled, avg_px: qty > 0 ? filled / qty : NaN, complete: left <= 1e-6, levels: used };
}

/** Price bucket width when the book is aggregated to n significant figures. */
export function bucketWidth(px, nSigFigs) {
  return 10 ** (Math.floor(Math.log10(px)) - nSigFigs + 1);
}

const r4 = (x) => (Number.isFinite(x) ? Number(x.toFixed(4)) : null);

/** Slippage in percent against the mid for a buy (paid above mid) or a sell (received below mid). Positive = cost. */
export function slipPct(side, avgPx, mid) {
  return side === 'buy' ? (avgPx / mid - 1) * 100 : (1 - avgPx / mid) * 100;
}

/**
 * Costs for each size and side. `books` is a list of parsed books, finest first: [{book, nSigFigs}] (nSigFigs null = full).
 * For each size the finest book that fills it is used; an aggregated book gives an upper bound (approx: true).
 */
export function bookCosts(books, sizes = SIZES_USD) {
  const fine = books[0].book;
  const mid = (fine.bids[0].px + fine.asks[0].px) / 2;
  const out = {
    mid: r4(mid),
    spread_pct: r4(((fine.asks[0].px - fine.bids[0].px) / mid) * 100),
    depth_usd: {
      bid: Math.round(fine.bids.reduce((s, l) => s + l.px * l.sz, 0)),
      ask: Math.round(fine.asks.reduce((s, l) => s + l.px * l.sz, 0)),
    },
    buy: {},
    sell: {},
  };
  for (const side of ['buy', 'sell']) {
    for (const usd of sizes) {
      let res = null;
      for (const { book, nSigFigs } of books) {
        const levels = side === 'buy' ? book.asks : book.bids;
        const w = nSigFigs ? bucketWidth(mid, nSigFigs) : 0;
        const wk = walk(levels, usd, side === 'buy' ? w : -w);
        res = { slip_pct: r4(slipPct(side, wk.avg_px, mid)), complete: wk.complete, approx: Boolean(nSigFigs), levels: wk.levels };
        if (!wk.complete) res.filled_usd = Math.round(wk.filled_usd);
        if (wk.complete) break;
      }
      out[side][usd] = res;
    }
  }
  return out;
}

/** True when some size could not be filled from this book (a coarser book should be fetched). */
export const needsDeeper = (costs) => ['buy', 'sell'].some((s) => Object.values(costs[s]).some((c) => !c.complete));

const quantile = (xs, q) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const i = (s.length - 1) * q;
  const lo = Math.floor(i);
  const hi = Math.ceil(i);
  return s[lo] + (s[hi] - s[lo]) * (i - lo);
};

/** Log lines (one per market per run) -> per market, side and size: n, median, p90, max slippage; with fee and the backtest assumption. */
export function summarize(lines, nowMs, days = 30, sizes = SIZES_USD) {
  const from = nowMs - days * 86400000;
  const recent = lines.filter((l) => Date.parse(l.t) >= from && !l.error);
  const markets = {};
  for (const m of MARKETS) {
    const rows = recent.filter((l) => l.market === m.id);
    const fee = TAKER_FEE_PCT[m.kind];
    const entry = { kind: m.kind, samples: rows.length, taker_fee_pct: fee, backtest_one_way_pct: BACKTEST_ONE_WAY_PCT[m.kind] };
    for (const side of ['buy', 'sell']) {
      entry[side] = {};
      for (const usd of sizes) {
        const cells = rows.map((l) => l[side]?.[usd]).filter(Boolean);
        const xs = cells.filter((c) => c.complete && Number.isFinite(c.slip_pct)).map((c) => c.slip_pct);
        const med = quantile(xs, 0.5);
        entry[side][usd] = {
          n: xs.length,
          incomplete: cells.filter((c) => !c.complete).length,
          approx: cells.filter((c) => c.approx).length,
          median_slip_pct: r4(med),
          p90_slip_pct: r4(quantile(xs, 0.9)),
          max_slip_pct: xs.length ? r4(Math.max(...xs)) : null,
          one_way_median_pct: med === null ? null : r4(fee + med),
        };
      }
    }
    markets[m.id] = entry;
  }
  return {
    schema: 'book_costs_summary/1',
    computed_at: new Date(nowMs).toISOString(),
    window_days: days,
    note: '시장가 주문 한 번에 그 금액을 사고팔 때 중간가 대비 비용(%). one_way = 기본 등급 테이커 수수료 + 중간값 슬리피지. approx는 묶음 호가로 계산한 상한값.',
    markets,
  };
}
