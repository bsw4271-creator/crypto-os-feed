import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MARKETS, TAKER_FEE_PCT, bookCosts, bucketWidth, needsDeeper, parseBook, slipPct, spotCoin, summarize, walk } from '../lib/book.mjs';
import { BOOK_ALLOWED, measure, save } from '../book.mjs';
import { INFO_URL, makeInfoClient } from '../signal.mjs';

const lv = (rows) => rows.map(([px, sz]) => ({ px: String(px), sz: String(sz), n: 1 }));
// bids 99/98/97, asks 101/102/103, 10 units each: $990.. per level
const BOOK = { coin: 'X', time: 0, levels: [lv([[99, 10], [98, 10], [97, 10]]), lv([[101, 10], [102, 10], [103, 10]])] };

test('parseBook reads [bids, asks], sorts best first, refuses crossed / swapped / bad books', () => {
  const b = parseBook(BOOK);
  assert.deepEqual([b.bids[0].px, b.asks[0].px], [99, 101]);
  const shuffled = parseBook({ levels: [lv([[97, 1], [99, 1]]), lv([[103, 1], [101, 1]])] });
  assert.deepEqual([shuffled.bids[0].px, shuffled.asks[0].px], [99, 101]);
  assert.throws(() => parseBook({ levels: [BOOK.levels[1], BOOK.levels[0]] }), /crossed/);
  assert.throws(() => parseBook({ levels: [lv([[101, 1]]), lv([[101, 1]])] }), /crossed/);
  assert.throws(() => parseBook({ levels: [lv([[99, 0]]), lv([[101, 1]])] }), /bad level/);
  assert.throws(() => parseBook({ levels: [[], lv([[101, 1]])] }), /empty/);
  assert.throws(() => parseBook({ error: 'x' }), /shape/);
});

test('walk fills level by level and reports partial fills', () => {
  const { asks } = parseBook(BOOK);
  const a = walk(asks, 1010); // 1010 at 101: exactly the first level
  assert.equal(a.complete, true);
  assert.equal(a.levels, 1);
  assert.ok(Math.abs(a.avg_px - 101) < 1e-9);
  const b = walk(asks, 2030); // 1010 at 101 + 1020 at 102
  assert.ok(Math.abs(b.avg_px - 2030 / (10 + 10)) < 1e-9);
  const c = walk(asks, 5000);
  assert.equal(c.complete, false);
  assert.equal(Math.round(c.filled_usd), 1010 + 1020 + 1030);
  const d = walk(asks, 1010, 1); // every level one unit worse
  assert.ok(Math.abs(d.avg_px - 1010 / (1010 / 102)) < 1e-9);
});

test('slippage is a cost on both sides, bucket width follows significant figures', () => {
  assert.ok(Math.abs(slipPct('buy', 101, 100) - 1) < 1e-9);
  assert.ok(Math.abs(slipPct('sell', 99, 100) - 1) < 1e-9);
  assert.equal(bucketWidth(47123, 4), 10);
  assert.equal(bucketWidth(47123, 3), 100);
  assert.equal(bucketWidth(31.5, 4), 0.01);
});

test('bookCosts: mid, spread, depth, per size; falls back to a coarser book as an upper bound', () => {
  const fine = parseBook(BOOK);
  const c = bookCosts([{ book: fine, nSigFigs: null }], [100, 2030, 5000]);
  assert.equal(c.mid, 100);
  assert.equal(c.spread_pct, 2);
  assert.deepEqual(c.depth_usd, { bid: 2940, ask: 3060 });
  assert.equal(c.buy[100].slip_pct, 1);
  assert.equal(c.buy[100].complete, true);
  assert.equal(c.buy[5000].complete, false);
  assert.ok(needsDeeper(c));
  const coarse = parseBook({ levels: [lv([[99, 100]]), lv([[101, 100]])] });
  const c2 = bookCosts([{ book: fine, nSigFigs: null }, { book: coarse, nSigFigs: 2 }], [100, 5000]);
  assert.equal(c2.buy[100].approx, false); // the fine book was enough
  assert.equal(c2.buy[5000].approx, true);
  assert.equal(c2.buy[5000].complete, true);
  assert.ok(c2.buy[5000].slip_pct > 1); // bucket width (1) moved against us
  assert.equal(needsDeeper(c2), false);
});

test('spotCoin resolves BASE/USDC from spotMeta and refuses ambiguity', () => {
  const meta = {
    tokens: [{ name: 'USDC', index: 0 }, { name: 'PURR', index: 1 }, { name: 'HYPE', index: 150 }, { name: 'UBTC', index: 197 }],
    universe: [
      { name: 'PURR/USDC', tokens: [1, 0], index: 0 },
      { name: '@107', tokens: [150, 0], index: 107 },
      { name: '@142', tokens: [197, 0], index: 142 },
    ],
  };
  assert.equal(spotCoin(meta, 'HYPE'), '@107');
  assert.equal(spotCoin(meta, 'UBTC'), '@142');
  assert.equal(spotCoin(meta, 'PURR'), 'PURR/USDC');
  assert.throws(() => spotCoin(meta, 'UETH'), /0 matches/);
  assert.throws(() => spotCoin({ ...meta, universe: [...meta.universe, { name: '@999', tokens: [150, 0] }] }, 'HYPE'), /2 matches/);
  assert.throws(() => spotCoin({}, 'HYPE'), /shape/);
});

test('book client accepts only spotMeta and l2Book', async () => {
  const calls = [];
  const fake = async (url, opt) => (calls.push([url, JSON.parse(opt.body).type]), { ok: true, json: async () => ({}) });
  const post = makeInfoClient(fake, async () => {}, BOOK_ALLOWED);
  for (const type of ['order', 'cancel', 'usdSend', 'withdraw3', 'candleSnapshot', 'clearinghouseState', undefined])
    await assert.rejects(post({ type }), /HL_REQUEST_REJECTED/);
  await post({ type: 'l2Book', coin: 'BTC' });
  assert.deepEqual(calls, [[INFO_URL, 'l2Book']]);
  assert.deepEqual([...BOOK_ALLOWED].sort(), ['l2Book', 'spotMeta']);
});

test('measure + save: one line per market, errors are recorded per market, summary has fee and median', async () => {
  const meta = {
    tokens: [{ name: 'USDC', index: 0 }, { name: 'UBTC', index: 1 }, { name: 'HYPE', index: 2 }], // no UETH: ETH-spot errors
    universe: [{ name: '@5', tokens: [1, 0] }, { name: '@6', tokens: [2, 0] }],
  };
  const post = async (b) => (b.type === 'spotMeta' ? meta : BOOK);
  const now = Date.parse('2026-12-13T00:00:00Z');
  const lines = await measure(post, now);
  assert.equal(lines.length, MARKETS.length);
  assert.match(lines.find((l) => l.market === 'ETH-spot').error, /UETH/);
  assert.equal(lines.find((l) => l.market === 'BTC-spot').coin, '@5');
  const dir = mkdtempSync(join(tmpdir(), 'book-'));
  save(dir, lines, now);
  const s = save(dir, lines, now + 3600000);
  assert.deepEqual(readdirSync(dir).sort(), ['book_2026-12.jsonl', 'book_summary.json']);
  const btc = s.markets['BTC-perp'];
  assert.equal(btc.samples, 2);
  assert.equal(btc.buy[100].median_slip_pct, 1);
  assert.equal(btc.buy[100].one_way_median_pct, TAKER_FEE_PCT.perp + 1);
  assert.equal(btc.buy[10000].incomplete, 2);
  assert.equal(s.markets['ETH-spot'].samples, 0);
  assert.equal(summarize([], now).markets['HYPE-spot'].buy[1000].median_slip_pct, null);
});
