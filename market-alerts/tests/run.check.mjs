import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { ConfigError, parseConfig, parseNews } from '../lib/config.mjs';
import { makeHttp } from '../lib/http.mjs';
import { deliver, freshState, healthItems, loadConfig, tick, weeklyItem } from '../run.mjs';
import { NVIDIA_HEADLINES, TWENTY, auction, channel, fakeFetch, noSleep, rss } from './helpers.mjs';

const ROOT = new URL('../', import.meta.url);
const cfg = { ...parseConfig(readFileSync(new URL('config.json', ROOT), 'utf8')), news: parseNews(readFileSync(new URL('news.json', ROOT), 'utf8')) };
const T = (s) => Date.parse(s);
const MIN = 60_000;
const quiet = () => {};

/** 모든 출처를 흉내 내는 작은 세계. 값을 바꾸면 다음 확인 때 새 소식이 된다. */
function world() {
  const w = {
    clock: T('2026-12-22T17:30:00Z'), // 뉴욕 12:30, 한국 02:30
    auctions: [auction('2026-12-21', 5, '4.700000', '2.400000', '70000000000', [60, 28, 12])],
    nvda: 190,
    dart: [],
    news: [],
    dead: [],
  };
  const ctx = (px) => ({ markPx: String(px), prevDayPx: String(px) });
  const codes = { main: cfg.prices.filter((p) => !p.xyz).map((p) => p.code), xyz: cfg.prices.filter((p) => p.xyz).map((p) => p.code) };
  const calls = [];
  const routes = fakeFetch([
    [/TA_WS\/securities\/announced/, [auction('2026-12-22', 20, '', '', '13000000000', null)]],
    [/TA_WS\/securities\/auctioned\?format=json&days=4/, () => w.auctions],
    [/TA_WS\/securities\/auctioned\?format=json&type/, TWENTY],
    [/fredgraph/, (u) => `observation_date,${/id=(\w+)/.exec(u)[1]}\n2026-11-01,100\n`],
    [/press_all/, rss('FRB', [])],
    [/federalregister\.gov/, { count: 0, results: [] }],
    [/api\.hyperliquid\.xyz/, (u, init) => {
      if (JSON.parse(init.body).type === 'clearinghouseState') return { assetPositions: [] };
      const dex = JSON.parse(init.body).dex;
      const list = dex ? codes.xyz : codes.main;
      return [{ universe: list.map((n) => ({ name: dex ? `xyz:${n}` : n })) }, list.map((n) => ctx(n === 'NVDA' ? w.nvda : 100))];
    }],
    [/dart\.fss\.or\.kr/, (u) => rss(`DART : (유가)${cfg.dart.find((x) => u.includes(x.corp)).name}의 공시`, u.includes('00126380') ? w.dart : [])],
    [/binance/, { data: { catalogs: [{ articles: [] }] } }],
    [/bithumb/, []],
    [/coinbase\.com\/products/, [{ base_currency: 'BTC', quote_currency: 'USD' }]],
    [/stockanalysis\.com/, '<table><tr><th>No.</th><th>Symbol</th><th>Company Name</th><th>Market Cap</th><th>Stock Price</th><th>% Change</th></tr><tr><td>1</td><td>AAPL</td><td>Apple Inc.</td><td>4.98T</td><td>342.43</td><td>0.26%</td></tr></table>'],
    [/kraken/, { result: { USDTZUSD: { c: ['0.9988'] }, USDCUSD: { c: ['0.9997'] } } }],
    [/rpc\.mevblocker/, (u, init) => ({ result: /blockNumber/.test(init.body) ? '0x1980a00' : [] })],
    [/coins\.llama\.fi/, { coins: { 'coingecko:tether': { price: 0.9988 }, 'coingecko:usd-coin': { price: 0.9998 } } }],
    [/t\.me\/s\//, (u) => channel(u.split('/').at(-1), [])],
    [/.*/, (u) => {
      const f = cfg.news.feeds.find((x) => x.url === u);
      return f ? rss(f.outlet, w.news.filter((x) => x.outlet === f.outlet)) : 404;
    }],
  ], calls);
  w.http = makeHttp({ sleep: noSleep, fetchImpl: async (u, i) => (w.dead.some((h) => String(u).includes(h)) ? new Response('', { status: 503 }) : routes(u, i)) });
  w.sent = [];
  w.sendFails = false;
  w.send = async (m) => {
    if (w.sendFails) throw new Error('TELEGRAM_HTTP_502');
    w.sent.push(m);
  };
  w.st = freshState(w.clock);
  w.calls = calls;
  w.tick = () => tick({ cfg, st: w.st, http: w.http, send: w.send, clock: () => w.clock, sleep: async (ms) => { w.clock += ms; w.onSleep?.(); }, log: quiet });
  return w;
}

test('처음 켜면 인사와 예시 한 건만 보내고, 지난 소식을 쏟아내지 않는다', async () => {
  const w = world();
  w.dart = [{ title: '(유가)삼성전자 - 자기주식취득결정', url: 'https://dart.fss.or.kr/api/link.jsp?rcpNo=20261222800100', at: w.clock - 60 * MIN }];
  await w.tick();
  assert.equal(w.sent.length, 1);
  assert.match(w.sent[0].text, /이 방으로 시장 속보도 보냅니다/);
  assert.match(w.sent[0].text, /\(예시\) 미 국채 5년물 입찰/);
  assert.doesNotMatch(w.sent[0].text, /삼성전자/);
  assert.equal(w.sent[0].silent, false); // 한국 새벽 2시 30분에도 소리가 난다(2026-12-24 소유자 요청)
  w.clock += 5 * MIN;
  await w.tick();
  assert.equal(w.sent.length, 1);
});

test('하룻밤 흐름: 신용등급 뉴스, 급락, 입찰 결과가 각각 한 번씩 온다', async () => {
  const w = world();
  await w.tick();
  w.clock += 10 * MIN;
  // 서로 다른 매체 2곳이 보도 (실제 제목)
  w.news = [
    { outlet: '한국경제', title: NVIDIA_HEADLINES[5][1], url: 'https://www.hankyung.com/article/1', at: w.clock - 3 * MIN },
    { outlet: '연합뉴스', title: NVIDIA_HEADLINES[0][1], url: 'https://www.yna.co.kr/view/1', at: w.clock - 2 * MIN },
  ];
  await w.tick();
  assert.equal(w.sent.length, 2);
  assert.match(w.sent[1].text, /엔비디아 · 신용등급 · 매체 2곳 보도/);

  w.clock += 5 * MIN;
  w.nvda = 181;
  await w.tick();
  assert.match(w.sent[2].text, /엔비디아 -4\.7%/);

  // 뉴욕 13:00:30에 시작한 실행이 13:02에 나온 결과를 붙어서 잡아낸다
  w.clock = T('2026-12-22T18:00:30Z');
  w.onSleep = () => { if (w.clock >= T('2026-12-22T18:02:00Z')) w.auctions = [TWENTY[0], ...w.auctions.filter((a) => a.cusip !== TWENTY[0].cusip)]; };
  await w.tick();
  assert.match(w.sent[3].text, /미 국채 20년물 입찰 — 수요 강함/);
  assert.ok(w.clock <= T('2026-12-22T18:02:20Z'), '결과가 나온 뒤 20초 안에 보냄');

  const before = w.sent.length;
  for (let i = 0; i < 6; i++) { w.clock += 5 * MIN; await w.tick(); }
  assert.equal(w.sent.length, before, '같은 소식을 되풀이하지 않음');
});

test('텔레그램이 안 되면 모아 두었다가 다음 실행 때 보낸다', async () => {
  const w = world();
  await w.tick();
  w.clock += 5 * MIN;
  w.nvda = 175;
  w.sendFails = true;
  assert.equal(await w.tick(), false);
  assert.equal(w.st.pending.length, 1);
  w.clock += 5 * MIN;
  w.sendFails = false;
  assert.equal(await w.tick(), true);
  assert.match(w.sent.at(-1).text, /엔비디아 -7\.9%/);
  assert.equal(w.st.pending.length, 0);
});

test('첫 인사가 실패하면 다음에 다시 인사한다', async () => {
  const w = world();
  w.sendFails = true;
  await w.tick();
  assert.equal(w.st.hello, false);
  w.sendFails = false;
  w.clock += 5 * MIN;
  await w.tick();
  const all = w.sent.map((x) => x.text).join('\n');
  assert.equal(all.match(/이 방으로 시장 속보도 보냅니다/g).length, 1);
});

test('한 출처가 막혀도 나머지는 오고, 3시간 넘게 막히면 한 번만 알린다', async () => {
  const w = world();
  await w.tick();
  w.dead = ['api.hyperliquid.xyz'];
  const n = w.sent.length;
  for (let i = 0; i < 60; i++) { w.clock += 5 * MIN; await w.tick(); }
  const mine = w.sent.slice(n).filter((m) => /가격 급변 자료를 못 읽고 있어요/.test(m.text));
  assert.equal(mine.length, 1);
  assert.match(mine[0].text, /HTTP 503/);
  w.dead = [];
  w.clock += 5 * MIN;
  await w.tick();
  assert.equal(w.st.health.prices.since, null);
});

test('번역이 거절된 소식은 다음 실행에서 우리말로 한 번만 나간다', async () => {
  const w = world();
  await w.tick();
  w.sent.length = 0;
  w.st.untranslated = [{ key: 'x', src: 'news', icon: '🌏', title: 'Nissan shares jump 13%', lines: [], url: 'https://example.com/', source: 'CNBC', at: w.clock, tr: true }];
  const json = w.http.json;
  let ok = false;
  w.http.json = (u, o) => (String(u).includes('mymemory') ? (ok ? Promise.resolve({ responseStatus: 200, responseData: { translatedText: '닛산 주가 13% 급등' } }) : Promise.reject(new Error('429'))) : json(u, o));
  w.clock += 5 * MIN; await w.tick();
  assert.equal(w.sent.length, 0);
  ok = true;
  w.clock += 5 * MIN; await w.tick();
  w.clock += 5 * MIN; await w.tick();
  assert.equal(w.sent.length, 1);
  assert.match(w.sent[0].text, /닛산 주가 13% 급등/);
});

test('요청 수: 정한 간격보다 자주 부르지 않는다', async () => {
  const w = world();
  for (let i = 0; i < 12; i++) { await w.tick(); w.clock += 5 * MIN; }
  for (const f of cfg.news.feeds) assert.ok(w.calls.filter((c) => c.url === f.url).length <= 60 / f.every + 1, f.url);
});

test('긴 묶음의 뒷부분만 실패하면 뒷부분만 다시 보낸다', async () => {
  const st = freshState(0);
  const items = Array.from({ length: 40 }, (_, i) => ({ key: String(i), src: 'news', icon: '•', title: `${i} ${'가'.repeat(150)}`, lines: [], source: 's' }));
  let n = 0;
  const now = T('2026-12-23T03:00:00Z');
  const sent = [];
  const ok = await deliver({ now, cfg, st, items, send: async (m) => { if (++n === 2) throw new Error('TELEGRAM_NETWORK'); sent.push(m.text); } });
  assert.equal(ok, false);
  assert.ok(st.pending.length > 0 && st.pending.length < 40);
  await deliver({ now: now + 5 * MIN, cfg, st, items: [], send: async (m) => sent.push(m.text) });
  const all = sent.join('\n');
  for (let i = 0; i < 40; i++) assert.equal(all.split(`<b>${i} `).length - 1, 1, `${i}번`);
});

test('소리: 밤에도 나고, 끄면 늘 없고, 시간을 정하면 그때만 없다', async () => {
  const one = [{ key: 'a', src: 'news', icon: '•', title: 't', lines: [], source: 's' }];
  const at = async (c, t) => { let m; await deliver({ now: T(t), cfg: c, st: freshState(0), items: one, send: async (x) => { m = x; } }); return m.silent; };
  assert.equal(await at(cfg, '2026-12-22T18:00:00Z'), false); // 실제 설정: 새벽 3시에도 소리(2026-12-24 소유자 요청)
  const night = { ...cfg, quiet: ['00:00', '07:00'] };
  assert.equal(await at({ ...cfg, sound: false }, '2026-12-23T03:00:00Z'), true); // 한국 낮 12시
  assert.equal(await at(night, '2026-12-23T03:00:00Z'), false);
  assert.equal(await at(night, '2026-12-22T18:00:00Z'), true); // 한국 새벽 3시
});

test('월요일 아침 점검은 한 번만', () => {
  const st = { ...freshState(T('2026-12-23T00:00:00Z')), sent: [{ t: T('2026-12-27T00:00:00Z'), src: 'news', key: 'x' }] };
  const now = T('2026-12-27T23:05:00Z'); // 한국 월요일 08:05
  const x = weeklyItem({ now, cfg, st });
  assert.equal(x[0].title, '지난 한 주 알림 1건');
  assert.equal(weeklyItem({ now: now + 5 * MIN, cfg, st }).length, 0);
  assert.equal(healthItems({ now, cfg, st }).length, 0);
});

test('설정: 저장소의 기본 설정은 올바르고, 오타는 줄 번호와 함께 짚어 준다', () => {
  assert.equal(cfg.prices.find((p) => p.code === 'NVDA').id, 'xyz:NVDA');
  assert.throws(() => parseConfig('{\n  "켜기": {\n    "뉴스": true\n    "국채입찰": true\n  }\n}'), (e) => e instanceof ConfigError && /4번째 줄/.test(e.message));
  assert.throws(() => parseConfig('{"켜기": {"뉴스 ": true}}'), /모르는 이름/);
  assert.throws(() => parseConfig('{"켜기": {}, "소리나게": "예"}'), /true나 false/);
  assert.throws(() => parseConfig('{"켜기": {}, "가격급변_코인": {"BTC": "3"}}'), /BTC 기준은 0보다 큰 숫자/);
  assert.throws(() => parseConfig('{"켜기": {}, "한국공시_종목": {"삼성전자": 126380}}'), /따옴표 안 8자리/);
});

test('설정이 깨지면 직전 설정으로 계속 돌고, 직전 설정이 없으면 멈춘다', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cfg-'));
  copyFileSync(new URL('news.json', ROOT), join(dir, 'news.json'));
  copyFileSync(new URL('config.json', ROOT), join(dir, 'config.json'));
  const good = loadConfig(dir);
  assert.equal(good.problem, null);
  writeFileSync(join(dir, 'config.json'), '{ "켜기": ');
  const r = loadConfig(dir, good.raw);
  assert.match(r.problem, /config\.json/);
  assert.equal(r.cfg.prices.length, cfg.prices.length);
  assert.throws(() => loadConfig(dir), ConfigError);
});

test('답을 못 받은 글은 되풀이하지 않고, 다음 글에 제목만 한 번 덧붙인다', async () => {
  const st = freshState(0);
  const now = T('2026-12-30T01:16:05Z');
  const item = (key, title) => ({ key, src: 'filings', icon: '📝', title, lines: ['상대: 시리우스금성피에프브이 주식회사'], source: '공시' });
  const sent = [];
  let reply = false;
  const send = async (m) => { sent.push(m.text); if (!reply) throw new Error('TELEGRAM_NO_REPLY'); };
  const run = (m, items) => deliver({ now: now + m * MIN, cfg, st, items, send });
  assert.equal(await run(0, [item('a', '대우건설 공급계약 6,500억')]), true);
  reply = true;
  await run(5, []);
  assert.equal(sent.length, 1);
  await run(10, [item('b', '다른 공시')]);
  assert.match(sent[1], /다른 공시[\s\S]*12\/30 10:16에 보낸 글이 빠졌을 수 있습니다[\s\S]*· 대우건설 공급계약/);
  assert.doesNotMatch(sent[1], /시리우스[\s\S]*시리우스/);
  await run(15, [item('c', '또 다른 공시')]);
  assert.doesNotMatch(sent[2], /대우건설/);
});

test('여러 글 가운데 답을 못 받은 뒤의 것만 다음 실행에 보낸다', async () => {
  const st = freshState(0);
  const now = T('2026-12-30T01:16:05Z');
  const items = Array.from({ length: 40 }, (_, i) => ({ key: String(i), src: 'news', icon: '•', title: `${i} ${'가'.repeat(150)}`, lines: [], source: 's' }));
  const sent = [];
  await deliver({ now, cfg, st, items, send: async (m) => { sent.push(m.text); throw new Error('TELEGRAM_NO_REPLY'); } });
  assert.equal(sent.length, 1);
  await deliver({ now: now + 5 * MIN, cfg, st, items: [], send: async (m) => sent.push(m.text) });
  for (let i = 0; i < 40; i++) assert.equal(sent.join('\n').split(`<b>${i} `).length - 1, 1, `${i}번`);
  assert.equal(st.pending.length, 0);
});
