import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readAccount, watchStep } from '../lib/watch.mjs';
import { makeInfoClient } from '../signal.mjs';
import { WATCH_ALLOWED } from '../watch.mjs';

const H = 3600000;
const sig = (P, status = 'ok') => ({ status, targets: { P }, bar: { close_time_kst: '2026-12-21 09:00 KST' } });
const ch = (pos) => ({
  marginSummary: { accountValue: '200.5' },
  assetPositions: pos ? [{ position: { coin: 'HYPE', szi: String(pos.szi), entryPx: String(pos.entry ?? 67), positionValue: String(pos.pv ?? 95), unrealizedPnl: '0', marginUsed: String(pos.mu ?? 95), leverage: { type: pos.type ?? 'isolated', value: pos.lev ?? 1 }, liquidationPx: '0.5', cumFunding: { sinceOpen: '0.01' } } }] : [],
});

test('long matches normal signal, no alerts', () => {
  const w = watchStep(null, sig('롱 1배'), readAccount(ch({ szi: 1.4 })), 67, 0);
  assert.equal(w.matches, true);
  assert.equal(w.ok, true);
  assert.equal(readAccount(ch({ szi: 1.4 })).hype.effective_leverage, 1);
});

test('the public file has the side and the leverage setting, but no amounts', () => {
  const keys = ['schema', 'note', 'checked_at', 'checked_at_kst', 'signal_bar_kst', 'signal_target', 'actual', 'matches', 'mismatch_since', 'mismatch_hours', 'hype_mid', 'hype', 'ok', 'alerts', 'alert_changed'];
  const acct = (more) => readAccount(ch({ szi: 1.4321, entry: 66.6123, pv: 96.17, mu: 95.43, ...more }));
  const quiet = watchStep(null, sig('롱 1배'), acct(), 67.5, 0);
  const loud = watchStep(null, sig('롱 1배'), acct({ pv: 296.17, type: 'cross', lev: 3 }), 40, 0); // every alert a long can raise
  const short = watchStep({ mismatch_since: new Date(0).toISOString() }, sig('현금'), acct({ szi: -1.4321 }), 67.5, 4 * H); // and 4 hours against the signal
  assert.deepEqual([quiet, loud, short].map((w) => w.alerts.length), [0, 4, 2]);
  for (const w of [quiet, loud, short]) {
    assert.deepEqual(Object.keys(w), keys); // a new key fails here on purpose: add it only if it may be public
    assert.deepEqual(Object.keys(w.hype), ['leverage_type', 'leverage_set']);
    for (const n of ['1.4321', '66.6123', '96.17', '95.43', '200.5']) assert.ok(!JSON.stringify(w).includes(n), n);
  }
  assert.deepEqual(quiet.hype, { leverage_type: 'isolated', leverage_set: 1 });
  assert.equal(watchStep(null, sig('현금'), readAccount(ch(null)), 67, 0).hype, null);
});

test('mismatch alerts only after 3 hours and keeps its start time', () => {
  const a = readAccount(ch({ szi: 1.4 }));
  let w = watchStep(null, sig('현금'), a, 67, 0);
  assert.equal(w.ok, true);
  w = watchStep(w, sig('현금'), a, 67, 2 * H);
  assert.equal(w.ok, true);
  w = watchStep(w, sig('현금'), a, 67, 3 * H);
  assert.equal(w.ok, false);
  assert.equal(w.alert_changed, true);
  const w2 = watchStep(w, sig('현금'), a, 67, 4 * H);
  assert.equal(w2.alert_changed, false, 'same alert, only hours grew');
  const w3 = watchStep(w2, sig('현금'), readAccount(ch(null)), 67, 5 * H);
  assert.equal(w3.ok, true);
  assert.equal(w3.mismatch_since, null);
});

test('cross margin, short, high leverage and emergency line all alert', () => {
  assert.match(watchStep(null, sig('롱 1배'), readAccount(ch({ szi: 1, type: 'cross' })), 67, 0).alerts.join(), /격리가 아님/);
  assert.match(watchStep(null, sig('현금'), readAccount(ch({ szi: -1 })), 67, 0).alerts.join(), /숏/);
  assert.match(watchStep(null, sig('롱 1배'), readAccount(ch({ szi: 1, pv: 130, mu: 100 })), 67, 0).alerts.join(), /실효 레버리지/);
  assert.match(watchStep(null, sig('롱 1배'), readAccount(ch({ szi: 1 })), 40, 0).alerts.join(), /비상 청산선/);
});

test('bad signal file alerts and does not judge the position', () => {
  const w = watchStep(null, sig('롱 1배', 'stale'), readAccount(ch(null)), 67, 0);
  assert.equal(w.matches, null);
  assert.match(w.alerts.join(), /stale/);
});

test('watch client refuses anything outside its read list', async () => {
  const post = makeInfoClient(async () => ({ ok: true, json: async () => ({}) }), undefined, WATCH_ALLOWED);
  await assert.rejects(post({ type: 'order' }), /HL_REQUEST_REJECTED/);
  await assert.rejects(post({ type: 'candleSnapshot' }), /HL_REQUEST_REJECTED/);
  assert.deepEqual(await post({ type: 'allMids' }), {});
});
