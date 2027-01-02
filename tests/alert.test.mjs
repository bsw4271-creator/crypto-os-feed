import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BUY_DAYS, alertStep, buyDayDue, keyOf } from '../lib/alert.mjs';
import { STATE_FILE, run, sendTelegram } from '../alert.mjs';

const H = 3600000;
const T0 = Date.parse('2026-12-28T04:47:00Z'); // 13:47 KST, 47 minutes after the 13:00 KST bar close
const iso = (ms) => new Date(ms).toISOString();
const sig = (state, { at = '2026-12-17T04:00:00.000Z', closed = Date.parse('2026-12-28T04:00:00Z'), status = 'ok' } = {}) => ({
  status,
  state,
  targets: state === '방어' ? { P: '현금', S: 'USDC' } : { P: '롱 1배', S: '보유' },
  bar: { close_time: iso(closed), close: 61.2 },
  evidence: { ema200: 64.5 },
  last_change: { at, close: 60.9 },
});
const watch = (o = {}) => ({ checked_at: iso(T0), signal_target: '롱', actual: '롱', alerts: [], ...o });
const files = (o = {}) => ({ signals: { BTC: sig('방어'), ETH: sig('방어'), HYPE: sig('정상'), ...(o.signals ?? {}) }, watch: 'watch' in o ? o.watch : watch() });
const start = () => alertStep(null, files(), T0).told;

test('first run says hello once with the current states; the same files again say nothing', () => {
  const a = alertStep(null, files(), T0);
  assert.match(a.text, /연결됐습니다\n지금: HYPE 정상 · BTC 방어 · ETH 방어 · 그록봇 신호 롱 \/ 실제 롱/);
  assert.equal(alertStep(a.told, files(), T0 + H).text, '');
});

test('HYPE flip names the action, the limit and the next bar close; it is told once', () => {
  const f = files({ signals: { HYPE: sig('방어', { at: '2026-12-28T04:00:00.000Z' }) } });
  const a = alertStep(start(), f, T0);
  assert.match(a.text, /^🔔 \[HYPE 실매매\] 정상 → 방어\n12\/28 13:00 봉 종가 60\.9 · 지금 종가 61\.2 · 200 EMA 64\.5\n/);
  assert.match(a.text, /현물 규칙 절반 매도 \(그 HYPE 전부 → USDC\)\n지정가, 중간가 ±0\.5% 안에서\. 다음 봉이 닫히는 17:00 전까지\./);
  assert.match(a.text, /보유 절반은 그대로/);
  assert.equal(alertStep(a.told, f, T0 + H).text, '');
  const back = alertStep(a.told, files({ signals: { HYPE: sig('정상', { at: '2026-12-28T08:00:00.000Z' }) } }), T0 + 4 * H);
  assert.match(back.text, /방어 → 정상/);
  assert.match(back.text, /매수 \(그 USDC 전부 → HYPE\)/);
  assert.match(back.text, /21:00 전까지/);
});

test('BTC is labelled paper with no end date, ETH is a shadow signal', () => {
  const f = { signals: { BTC: sig('정상', { at: '2026-12-28T04:00:00.000Z' }), ETH: sig('정상', { at: '2026-12-28T04:00:00.000Z' }) } };
  const a = alertStep(start(), files(f), T0);
  assert.match(a.text, /\[BTC 추세\] 방어 → 정상[\s\S]*목표: 선물 롱 1배 · 현물 보유\n모의 단계라 실제 주문은 없습니다/);
  assert.match(a.text, /\[ETH 그림자\] 방어 → 정상[\s\S]*주문은 없습니다/);
  const at = (t) => alertStep(start(), files({ signals: { BTC: sig('정상', { at: iso(t - H), closed: t - H }), ETH: sig('방어', { closed: t - H }), HYPE: sig('정상', { closed: t - H }) }, watch: watch({ checked_at: iso(t) }) }), t).text;
  assert.match(at(Date.parse('2027-01-10T15:01:00Z')), /모의 단계라 실제 주문은 없습니다/); // past the 4 weeks: paper goes on until the owner ends it
});

test('changed and came back between two messages; a corrected old bar', () => {
  const round = alertStep(start(), files({ signals: { HYPE: sig('정상', { at: '2026-12-28T04:00:00.000Z' }) } }), T0);
  assert.match(round.text, /정상 → 방어 → 정상 \(알림이 끊긴 사이/);
  assert.match(round.text, /할 일이 없습니다/);
  assert.doesNotMatch(round.text, /매수|매도/);
  const undone = alertStep(start(), files({ signals: { HYPE: sig('방어', { at: '2026-12-03T04:00:00.000Z' }) } }), T0);
  assert.match(undone.text, /정상 → 방어 \(거래소 자료가 고쳐져/);
  assert.match(undone.text, /매도/);
});

test('one outage is one line for all coins, is not repeated every hour, and its end is told with the states', () => {
  const old = Date.parse('2026-12-27T20:00:00Z');
  const f = (t) => files({ signals: { BTC: sig('방어', { closed: old }), ETH: sig('방어', { closed: old }), HYPE: sig('정상', { closed: old }) }, watch: watch({ checked_at: iso(t) }) });
  assert.equal(alertStep(start(), f(old + 8 * H), old + 8 * H).text, '', 'exactly 8 hours is still fine');
  const a = alertStep(start(), f(T0), T0);
  assert.equal(a.text.match(/⚠️/g).length, 1);
  assert.match(a.text, /신호 파일 이상 \(HYPE·BTC·ETH\): 8시간째 새 봉 없음\n풀릴 때까지 이 신호로 매매하지 말고/);
  assert.equal(alertStep(a.told, f(T0 + H), T0 + H).text, '');
  const ok = alertStep(a.told, files({ watch: watch({ checked_at: iso(T0 + H) }) }), T0 + H);
  assert.equal(ok.text, '✅ 신호 파일이 다시 정상입니다 (지금 HYPE 정상 · BTC 방어 · ETH 방어)');
});

test('a flip that happens while the file is unusable is told after it clears', () => {
  const bad = alertStep(start(), files({ signals: { HYPE: sig('방어', { at: '2026-12-28T04:00:00.000Z', status: 'gaps' }) } }), T0);
  assert.match(bad.text, /신호 파일 이상 \(HYPE\): 빠진 봉이 있음/);
  assert.doesNotMatch(bad.text, /매도/);
  const ok = alertStep(bad.told, files({ signals: { HYPE: sig('방어', { at: '2026-12-28T04:00:00.000Z' }) } }), T0 + H);
  assert.match(ok.text, /정상 → 방어[\s\S]*매도[\s\S]*다시 정상입니다 \(지금 HYPE 방어\)/);
});

test('missing files are a problem, not a crash', () => {
  const a = alertStep(start(), { signals: { BTC: null, ETH: undefined, HYPE: { status: 'ok' } }, watch: null }, T0);
  assert.match(a.text, /\(BTC·ETH\): 파일을 읽지 못함/);
  assert.match(a.text, /\(HYPE\): 상태 값이 없음/);
  assert.match(a.text, /바깥 감시가 멈췄습니다: 감시 파일을 읽지 못함/);
});

test('bot trouble: once per problem, again when it changes, and when it clears', () => {
  const w = (alerts, t) => files({ watch: watch({ alerts, checked_at: iso(t), signal_target: '없음' }) });
  const m = (h) => `신호는 현금인데 ${h}시간째 포지션 있음 — 그록봇 청산 확인`;
  const a = alertStep(start(), w([m('3.0')], T0), T0);
  assert.match(a.text, /^🚨 그록봇 HYPE 이상: 신호는 현금인데 3\.0시간째[\s\S]*신호 현금 \/ 실제 롱 \(확인 12\/28 13:47\)[\s\S]*비상-그록봇-직접-닫기/);
  const b = alertStep(a.told, w([m('4.0')], T0 + H), T0 + H);
  assert.equal(b.text, '', 'same problem, only hours grew');
  assert.match(alertStep(b.told, w([m('5.0'), '마진 방식 cross — 격리가 아님'], T0 + 2 * H), T0 + 2 * H).text, /격리가 아님/);
  assert.match(alertStep(b.told, w([], T0 + 2 * H), T0 + 2 * H).text, /✅ 그록봇 이상이 풀렸습니다/);
  assert.equal(alertStep(start(), w(['신호 파일 상태 stale'], T0), T0).text, '', 'the signal part reports this one');
  assert.match(alertStep(start(), files({ watch: watch({ checked_at: iso(T0 - 4 * H) }) }), T0).text, /바깥 감시가 멈췄습니다: 4시간째 기록 없음/);
  assert.equal(keyOf('가격 40.1 < 진입가의 65% — 비상 청산선'), keyOf('가격 39.8 < 진입가의 65% — 비상 청산선'));
});

// every signal and the watch fresh at t, nothing flipped
const quiet = (t) => files({ signals: { BTC: sig('방어', { closed: t - H }), ETH: sig('방어', { closed: t - H }), HYPE: sig('정상', { closed: t - H }) }, watch: watch({ checked_at: iso(t) }) });

test('planned HYPE buy day: told once from 09:00 KST, no amount in it, silent on other days', () => {
  const at = (s) => Date.parse(`${s}+09:00`);
  const step = (told, s) => alertStep(told, quiet(at(s)), at(s));
  assert.equal(step(start(), '2027-01-04T08:47:00').text, '');
  const a = step(start(), '2027-01-04T09:47:00');
  assert.match(a.text, /^🛒 \[HYPE 현물\] 1\/4 보유 절반 예정 매수일입니다\n/);
  assert.match(a.text, /보유 절반의 1\/4 회차 금액[\s\S]*규칙 절반 금액이 아닙니다[\s\S]*승인되지 않았으면/);
  assert.doesNotMatch(a.text, /달러|USD|\$|\d{3}/, 'public repository: no amounts');
  assert.equal(step(a.told, '2027-01-04T10:47:00').text, '');
  const idle = step(a.told, '2027-01-07T09:47:00');
  assert.equal(idle.text, '');
  assert.match(step(idle.told, '2027-01-11T09:47:00').text, /1\/11 보유 절반/);
  assert.match(step(idle.told, '2027-01-18T23:47:00').text, /1\/18 보유 절반/, 'a late run still tells it');
  assert.equal(step(start(), '2027-01-05T09:00:00').text, '', 'over after a day');
  assert.equal(step(start(), '2027-01-25T09:47:00').text, '', 'nothing after the last day');
  assert.deepEqual(BUY_DAYS.map((d) => buyDayDue(at(`${d}T09:00:00`))), BUY_DAYS);
});

test('buy day comes along with a flip and with the first hello', () => {
  const t = Date.parse('2027-01-04T00:47:00Z');
  const f = quiet(t);
  f.signals.HYPE = sig('방어', { at: '2027-01-04T00:00:00.000Z', closed: t - H });
  assert.match(alertStep(start(), f, t).text, /정상 → 방어[\s\S]*규칙 절반 매도[\s\S]*예정 매수일/);
  assert.match(alertStep(null, quiet(t), t).text, /연결됐습니다[\s\S]*예정 매수일/);
});

const env = { TELEGRAM_BOT_TOKEN: ' 123:AbC_d-e\n', TELEGRAM_CHAT_ID: ' 456 ' };
function box(f) {
  const dir = mkdtempSync(join(tmpdir(), 'alert-'));
  const put = (x) => {
    for (const c of ['BTC', 'ETH', 'HYPE']) writeFileSync(join(dir, `${c.toLowerCase()}_trend.json`), JSON.stringify(x.signals[c]));
    writeFileSync(join(dir, 'grok_watch.json'), JSON.stringify(x.watch));
  };
  put(f);
  return { dir, put, state: () => JSON.parse(readFileSync(join(dir, STATE_FILE), 'utf8')) };
}

test('without secrets nothing is sent and nothing is written', async () => {
  const b = box(files());
  const logs = [];
  assert.equal(await run({ dir: b.dir, env: { TELEGRAM_CHAT_ID: '1' }, nowMs: T0, send: () => assert.fail('must not send'), log: (s) => logs.push(s) }), 0);
  assert.match(logs[0], /비밀값 없음/);
  assert.ok(!existsSync(join(b.dir, STATE_FILE)));
});

test('a failed send is kept and sent by the next run; the run reports failure', async () => {
  const b = box(files());
  const sent = [];
  const go = (nowMs, send) => run({ dir: b.dir, env, nowMs, send, log: () => {} });
  assert.equal(await go(T0, async (m) => sent.push(m.text)), 0);
  b.put(files({ signals: { HYPE: sig('방어', { at: '2026-12-28T04:00:00.000Z' }) } }));
  assert.equal(await go(T0 + H, async () => { throw new Error('TELEGRAM_HTTP_502'); }), 1);
  assert.equal(b.state().told.signals.HYPE.state, '정상');
  assert.equal(b.state().last_error, 'TELEGRAM_HTTP_502');
  assert.equal(b.state().failed_since, iso(T0 + H));
  assert.equal(await go(T0 + 2 * H, async (m) => sent.push(m.text)), 0);
  assert.equal(sent.length, 2);
  assert.match(sent[1], /정상 → 방어/);
  assert.equal(b.state().told.signals.HYPE.state, '방어');
  assert.equal(b.state().failed_since, null);
  const before = readFileSync(join(b.dir, STATE_FILE), 'utf8');
  assert.equal(await go(T0 + 2 * H, () => assert.fail('nothing new')), 0);
  assert.equal(readFileSync(join(b.dir, STATE_FILE), 'utf8'), before, 'a quiet run does not touch the file');
});

test('a buy day reminder that failed to go out is sent by the next run', async () => {
  const t = Date.parse('2027-01-04T00:47:00Z');
  const b = box(files());
  const sent = [];
  const go = (nowMs, send) => run({ dir: b.dir, env, nowMs, send, log: () => {} });
  await go(T0, async () => {});
  b.put(quiet(t));
  assert.equal(await go(t, async () => { throw new Error('TELEGRAM_HTTP_502'); }), 1);
  assert.equal(b.state().told.buy_day, '');
  assert.equal(await go(t + H, async (m) => sent.push(m.text)), 0);
  assert.match(sent[0], /예정 매수일/);
  assert.equal(b.state().told.buy_day, '2027-01-04');
});

test('a damaged record fails loudly instead of saying hello every hour', async () => {
  const b = box(files());
  writeFileSync(join(b.dir, STATE_FILE), '<<<<<<< HEAD');
  assert.equal(await run({ dir: b.dir, env, nowMs: T0, send: () => assert.fail('must not send'), log: () => {} }), 1);
});

test('sendTelegram: trims pasted secrets, plain text, retries once, never leaks the token', async () => {
  const calls = [];
  const reply = (...r) => async (url, init) => {
    calls.push([url, init]);
    const x = r.shift();
    if (x instanceof Error) throw x;
    return { ok: x === 200, status: x, json: async () => ({ ok: x === 200 }) };
  };
  const send = (fetchImpl, o = {}) => sendTelegram({ token: env.TELEGRAM_BOT_TOKEN, chat: env.TELEGRAM_CHAT_ID, text: '안녕', fetchImpl, sleep: async () => {}, ...o });
  await send(reply(200));
  assert.equal(calls[0][0], 'https://api.telegram.org/bot123:AbC_d-e/sendMessage');
  assert.deepEqual(JSON.parse(calls[0][1].body), { chat_id: '456', text: '안녕', disable_web_page_preview: true });
  await send(reply(502, 200));
  await send(reply(new Error('fetch failed https://api.telegram.org/bot123:AbC_d-e/'), 200));
  const code = async (p) => (await p.then(() => assert.fail('should throw'), (e) => e)).message;
  assert.equal(await code(send(reply(new Error('bot123:AbC_d-e'), new Error('bot123:AbC_d-e')))), 'TELEGRAM_NETWORK');
  calls.length = 0;
  assert.equal(await code(send(reply(400, 200))), 'TELEGRAM_HTTP_400');
  assert.equal(calls.length, 1, 'a rejected message is not retried');
  assert.equal(await code(send(reply(200), { token: 'not a token' })), 'TELEGRAM_BOT_TOKEN_FORMAT');
  assert.equal(await code(send(reply(200), { chat: '@name' })), 'TELEGRAM_CHAT_ID_FORMAT');
});
