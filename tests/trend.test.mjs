import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, readFileSync as rf, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BAR_MS, COINS, DEFENSE, NORMAL, buildSignal, defenseStates, ema, extraStates, fundingSummary, parseCandles, countGaps } from '../lib/trend.mjs';
import { ALLOWED, INFO_URL, drillSignal, makeInfoClient, save } from '../signal.mjs';

const golden = JSON.parse(readFileSync(new URL('./fixtures/trend_golden.json', import.meta.url), 'utf8'));

test('state, V1 and V3 match the Python backtest code bar for bar (3000 synthetic bars, 9 changes)', () => {
  const { states } = defenseStates(golden.bars);
  assert.deepEqual(states, golden.h);
  assert.deepEqual(extraStates(golden.bars, states, 'bull').states, golden.v1);
  assert.deepEqual(extraStates(golden.bars, states, 'short').states, golden.v3);
});

test('ema starts at the first value and follows k = 2/(n+1)', () => {
  assert.deepEqual(ema([10, 20, 20], 3), [10, 15, 17.5]);
});

// A flat market at 100 for 260 bars, then a fall. Highs/lows are close +-1.
const flat = (n, c, t0 = 0) => Array.from({ length: n }, (_, i) => ({ t: t0 + i * BAR_MS, o: c, h: c + 1, l: c - 1, c }));
test('defense needs both: below the EMA and below the prior 25-bar low; equality does not trigger', () => {
  const bars = flat(260, 100);
  bars.push({ t: 260 * BAR_MS, o: 100, h: 100, l: 99, c: 99 }); // equals prior low 99: no change
  assert.equal(defenseStates(bars).states.at(-1), 0);
  bars.push({ t: 261 * BAR_MS, o: 99, h: 99, l: 97, c: 97.5 }); // below EMA (~100) and below prior 25-bar low 99
  assert.equal(defenseStates(bars).states.at(-1), 1);
});

test('back to normal needs close above the EMA and above the prior 25-bar high', () => {
  const bars = flat(260, 100);
  bars.push({ t: 260 * BAR_MS, o: 100, h: 100, l: 90, c: 90 }); // defense
  for (let i = 261; i < 270; i++) bars.push({ t: i * BAR_MS, o: 99, h: 100.5, l: 98.5, c: 99.5 }); // below EMA: stays defense
  assert.equal(defenseStates(bars).states.at(-1), 1);
  bars.push({ t: 270 * BAR_MS, o: 100, h: 102, l: 100, c: 101.6 }); // above EMA and above prior high 101
  assert.equal(defenseStates(bars).states.at(-1), 0);
});

test('parseCandles drops the bar still forming, sorts, dedupes and rejects bad rows', () => {
  const now = 10 * BAR_MS + 60000; // bar 9 closed exactly 1 minute ago: counts
  const row = (i, c = '100') => ({ t: i * BAR_MS, T: i * BAR_MS + BAR_MS - 1, o: '100', h: '101', l: '99', c, s: 'BTC', i: '4h' });
  const bars = parseCandles([row(9), row(8), row(8), row(10)], now);
  assert.deepEqual(bars.map((b) => b.t / BAR_MS), [8, 9]);
  assert.deepEqual(parseCandles([row(9)], now - 1).length, 0, 'not settled yet');
  assert.equal(bars[1].T, 10 * BAR_MS);
  assert.throws(() => parseCandles([{ ...row(1), c: 'x' }], now));
  assert.throws(() => parseCandles([{ ...row(1), h: '99.5' }], now), /inconsistent/);
  assert.throws(() => parseCandles({ error: 1 }, now));
  assert.equal(countGaps([{ t: 0 }, { t: 3 * BAR_MS }]), 2);
});

test('funding summary: 7-day sum and annualized rate from hourly rows', () => {
  const now = 1e12;
  const rows = Array.from({ length: 168 }, (_, i) => ({ time: now - i * 3600000, fundingRate: '0.0000125' }));
  rows.push({ time: now - 8 * 86400000, fundingRate: '0.01' }); // older than 7 days: ignored
  const f = fundingSummary(rows, now);
  assert.equal(f.hours, 168);
  assert.equal(f.sum_pct, 0.21);
  assert.equal(f.annualized_pct, 10.95);
  assert.equal(fundingSummary(null, now), null);
});

test('buildSignal: targets follow the state, evidence is the last closed bar, too few bars is an error', () => {
  const bars = golden.bars.map((b) => ({ ...b, T: b.t + BAR_MS }));
  const now = bars.at(-1).T + 60000;
  const s = buildSignal({ bars, fundingRows: null, nowMs: now });
  assert.equal(s.status, 'ok');
  assert.equal(s.state, golden.h.at(-1) ? DEFENSE : NORMAL);
  assert.deepEqual(s.targets, golden.h.at(-1) ? { P: '현금', S: 'USDC' } : { P: '롱 1배', S: 'UBTC 보유' });
  assert.equal(s.bar.close, bars.at(-1).c);
  assert.equal(s.recent_changes.length, 9);
  assert.equal(s.data.gaps, 0);
  assert.equal(buildSignal({ bars: bars.slice(-1000), fundingRows: null, nowMs: now }).status, 'error');
  assert.equal(buildSignal({ bars, fundingRows: null, nowMs: now + 3 * BAR_MS }).status, 'stale');
});

test('info client refuses anything outside the read-only list and only calls the info URL', async () => {
  const calls = [];
  const fake = async (url, opt) => (calls.push([url, JSON.parse(opt.body).type]), { ok: true, json: async () => [] });
  const post = makeInfoClient(fake, async () => {});
  for (const type of ['order', 'cancel', 'usdSend', 'withdraw3', 'updateLeverage', 'clearinghouseState', undefined])
    await assert.rejects(post({ type }), /HL_REQUEST_REJECTED/);
  await post({ type: 'candleSnapshot', req: {} });
  assert.deepEqual(calls, [[INFO_URL, 'candleSnapshot']]);
  assert.deepEqual([...ALLOWED].sort(), ['candleSnapshot', 'fundingHistory']);
  assert.equal(INFO_URL, 'https://api.hyperliquid.xyz/info');
});

test('save writes once per closed bar and logs one line per bar', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sig-'));
  const bars = golden.bars.map((b) => ({ ...b, T: b.t + BAR_MS }));
  const now = bars.at(-1).T + 60000;
  assert.equal(save(dir, buildSignal({ bars, fundingRows: null, nowMs: now })).written, true);
  assert.equal(save(dir, buildSignal({ bars, fundingRows: null, nowMs: now + 3600000 })).written, false);
  const next = [...bars, { t: bars.at(-1).T, T: bars.at(-1).T + BAR_MS, o: 1, h: 1, l: 1, c: 1 }];
  assert.equal(save(dir, buildSignal({ bars: next, fundingRows: null, nowMs: now + BAR_MS })).written, true);
  const lines = rf(join(dir, 'btc_trend_log.jsonl'), 'utf8').trim().split('\n');
  assert.equal(lines.length, 2);
  assert.deepEqual(lines.map((l) => JSON.parse(l).computed_at), [now, now + BAR_MS].map((t) => new Date(t).toISOString()));
  assert.ok(existsSync(join(dir, 'btc_trend.json')));
});

test('status: old gaps are only reported, recent gaps / >5h old bar / no change in window are not ok', () => {
  const bars = golden.bars.map((b) => ({ ...b, T: b.t + BAR_MS }));
  const now = bars.at(-1).T + 60000;
  const old = bars.filter((_, i) => i !== 1000);
  const a = buildSignal({ bars: old, fundingRows: null, nowMs: now });
  assert.equal(a.status, 'ok');
  assert.equal(a.data.gaps, 1);
  assert.equal(a.data.recent_gaps, 0);
  const recent = bars.filter((_, i) => i !== bars.length - 10);
  assert.equal(buildSignal({ bars: recent, fundingRows: null, nowMs: now }).status, 'gaps');
  assert.equal(buildSignal({ bars, fundingRows: null, nowMs: bars.at(-1).T + 5 * 3600000 + 1 }).status, 'stale');
  assert.equal(buildSignal({ bars, fundingRows: null, nowMs: bars.at(-1).T + 5 * 3600000 }).status, 'ok');
  const calm = flat(1600, 100);
  calm.forEach((b) => (b.T = b.t + BAR_MS));
  assert.equal(buildSignal({ bars: calm, fundingRows: null, nowMs: calm.at(-1).T + 60000 }).status, 'no_change_in_window');
});

test('drill copy forces the state and targets, marks drill, and rejects other values', () => {
  const bars = golden.bars.map((b) => ({ ...b, T: b.t + BAR_MS }));
  const sig = buildSignal({ bars, fundingRows: null, nowMs: bars.at(-1).T + 60000 });
  const d = drillSignal(sig, NORMAL, 1e12);
  assert.equal(d.drill, true);
  assert.deepEqual([d.state, d.targets.P, d.status], [NORMAL, '롱 1배', 'ok']);
  assert.equal(drillSignal(sig, DEFENSE, 1e12).targets.P, '현금');
  assert.throws(() => drillSignal(sig, 'long', 1e12));
  assert.equal(sig.drill, undefined);
});

test('shadow coins: same state as BTC logic, own targets and files, BTC file untouched', () => {
  const bars = golden.bars.map((b) => ({ ...b, T: b.t + BAR_MS }));
  const now = bars.at(-1).T + 60000;
  const btc = buildSignal({ bars, fundingRows: null, nowMs: now });
  const eth = buildSignal({ bars, fundingRows: null, nowMs: now, coin: 'ETH' });
  assert.equal(btc.coin, 'BTC');
  assert.equal(eth.state, btc.state);
  assert.deepEqual(eth.evidence, btc.evidence);
  assert.match(eth.role, /그림자/);
  assert.equal(btc.targets.S === 'USDC' ? 'USDC' : btc.targets.S, btc.state === DEFENSE ? 'USDC' : 'UBTC 보유');
  if (eth.state === NORMAL) assert.equal(eth.targets.S, 'UETH 보유');
  assert.throws(() => buildSignal({ bars, fundingRows: null, nowMs: now, coin: 'SOL' }));
  const dir = mkdtempSync(join(tmpdir(), 'sh-'));
  save(dir, eth);
  save(dir, buildSignal({ bars, fundingRows: null, nowMs: now, coin: 'HYPE' }));
  assert.ok(existsSync(join(dir, 'eth_trend.json')) && existsSync(join(dir, 'hype_trend_log.jsonl')));
  assert.ok(!existsSync(join(dir, 'btc_trend.json')));
  assert.deepEqual(Object.keys(COINS), ['BTC', 'ETH', 'HYPE']);
});

test('the normal-state S target names the right spot token', () => {
  const up = flat(1600, 100);
  for (let i = 1600; i < 1700; i++) up.push({ t: i * BAR_MS, o: 100 + (i - 1599), h: 101 + (i - 1599), l: 99 + (i - 1599), c: 100.5 + (i - 1599) });
  up.forEach((b) => (b.T = b.t + BAR_MS));
  const now = up.at(-1).T + 60000;
  for (const [coin, tok] of [['BTC', 'UBTC'], ['ETH', 'UETH'], ['HYPE', 'HYPE']]) {
    const s = buildSignal({ bars: up, fundingRows: null, nowMs: now, coin });
    assert.equal(s.state, NORMAL);
    assert.equal(s.targets.S, `${tok} 보유`);
  }
});
