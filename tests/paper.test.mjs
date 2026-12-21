import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { COST, START_CAPITAL, fundingBetween, paperStep } from '../lib/paper.mjs';
import { savePaper } from '../signal.mjs';

const H = 3600000;
const T0 = Date.parse('2026-12-20T00:00:00Z');
const sig = (k, state, close, coin = 'HYPE') => ({ coin, status: 'ok', state, bar: { close_time: new Date(T0 + k * 4 * H).toISOString(), close } });
const fund = (rate) => Array.from({ length: 200 }, (_, i) => ({ time: T0 + i * H, fundingRate: String(rate) }));

test('start takes the current target with no trade and no cost', () => {
  const a = paperStep(null, sig(0, '정상', 50), fund(0));
  assert.equal(a.long, true);
  assert.equal(a.capS, START_CAPITAL);
  assert.equal(a.trades.length, 0);
  const b = paperStep(null, sig(0, '방어', 50), fund(0));
  assert.equal(b.long, false);
  assert.equal(paperStep(null, { ...sig(0, '정상', 50), status: 'stale' }, null), null);
});

test('a round trip: costs both ways, funding only while long, same bar twice is ignored', () => {
  let p = paperStep(null, sig(0, '방어', 100), fund(0.0001));
  p = paperStep(p, sig(1, '정상', 100), fund(0.0001));                 // buy at 100
  assert.equal(p.long, true);
  assert.equal(paperStep(p, sig(1, '정상', 100), fund(0.0001)), p);   // same bar: unchanged
  p = paperStep(p, sig(2, '정상', 110), fund(0.0001));                 // 4 hours of funding
  p = paperStep(p, sig(3, '방어', 110), fund(0.0001));                 // sell at 110, 8 hours total
  const t = p.trades[0];
  const s = (1 - COST.S) * 1.1 * (1 - COST.S);
  const pp = ((1 - COST.P) * 1.1 - (1 - COST.P) * 0.0008) * (1 - COST.P);
  assert.ok(Math.abs(t.S_pct - (s - 1) * 100) < 1e-3);
  assert.ok(Math.abs(t.P_pct - (pp - 1) * 100) < 1e-3);
  assert.equal(t.funding_pct, 0.08);
  assert.equal(p.long, false);
  assert.equal(p.unmatched_funding_hours, 0);
  const q = paperStep(p, sig(4, '방어', 90), fund(0.0001));          // cash: no change in equity
  assert.equal(q.equity_S, Number((START_CAPITAL * s).toFixed(4)));
});

test('missing funding hours are counted, not guessed', () => {
  let p = paperStep(null, sig(0, '정상', 100), []);
  p = paperStep(p, sig(2, '정상', 100), []);
  assert.equal(p.funding_paid, 0);
  assert.equal(p.unmatched_funding_hours, 8);
  assert.deepEqual(fundingBetween(null, 0, 1), { sum: 0, hours: 0 });
});

test('savePaper writes <coin>_paper.json next to the signal and only for new bars', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pp-'));
  savePaper(dir, sig(0, '정상', 60), fund(0));
  savePaper(dir, sig(1, '정상', 66), fund(0));
  const f = JSON.parse(readFileSync(join(dir, 'hype_paper.json'), 'utf8'));
  assert.equal(f.return_S_pct, 10);
  savePaper(dir, sig(1, '방어', 50, 'ETH'), fund(0));
  assert.ok(existsSync(join(dir, 'eth_paper.json')));
});

test('hold and half-half are tracked from the start close', () => {
  let p = paperStep(null, sig(0, '방어', 100), fund(0));
  p = paperStep(p, sig(1, '방어', 120), fund(0));
  assert.ok(Math.abs(p.equity_hold - 100 * (1 - COST.S) * 1.2) < 1e-3);
  assert.ok(Math.abs(p.equity_half_half - (0.5 * p.equity_hold + 0.5 * 100)) < 1e-3);
  assert.equal(p.start_close, 100);
});
