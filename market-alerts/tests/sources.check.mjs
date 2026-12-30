import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { parseConfig, parseNews } from '../lib/config.mjs';
import { decode, makeHttp } from '../lib/http.mjs';
import { compose, esc, pack, render, sendTelegram } from '../lib/telegram.mjs';
import { et, kst, toMins, within } from '../lib/time.mjs';
import { parseDate, parseFeed, plain } from '../lib/xml.mjs';
import * as auctions from '../sources/auctions.mjs';
import * as dart from '../sources/dart.mjs';
import * as listings from '../sources/listings.mjs';
import * as macro from '../sources/macro.mjs';
import * as news from '../sources/news.mjs';
import * as prices from '../sources/prices.mjs';
import * as stables from '../sources/stables.mjs';
import * as whales from '../sources/whales.mjs';
import { NVIDIA_HEADLINES, TWENTY, auction, bill, channel, fakeFetch, noSleep, rss } from './helpers.mjs';

const ROOT = new URL('../', import.meta.url);
const cfg = { ...parseConfig(readFileSync(new URL('config.json', ROOT), 'utf8')), news: parseNews(readFileSync(new URL('news.json', ROOT), 'utf8')) };
const T = (s) => Date.parse(s);

/* ---------- 국채 입찰 ---------- */

test('20년물 입찰: 텔레그램 채널이 보낸 숫자와 같다 (2026-12-22 실제 결과. 간접은 채널이 61.5, 반올림하면 61.6)', () => {
  const rows = TWENTY.map(auctions.parseAuction);
  const x = auctions.format(rows[0], auctions.compare(rows[0], rows));
  assert.equal(x.title, '미 국채 20년물 입찰 — 수요 강함');
  assert.deepEqual(x.lines, [
    '낙찰금리 5.440% (직전 5.459 · 6회 평균 5.274)',
    '응찰률 2.80배 (직전 2.63 · 6회 평균 2.64)',
    '간접 61.6 · 직접 32.2 · 딜러 6.3%',
    '(6회 평균 62.4 · 25.0 · 12.6%)',
    '규모 130억 달러 (추가 발행)',
    '→ 딜러가 떠안은 몫이 평균보다 적음: 실제 투자자가 많이 사 갔다는 뜻',
  ]);
});

test('낙찰 비율 계산이 보도된 값과 같다 (9월 20년물: 간접 52.5, 직접 30.7, 딜러 16.9)', () => {
  const sep = auctions.parseAuction(TWENTY[3]);
  assert.deepEqual([sep.indirect, sep.direct, sep.dealer].map((x) => x.toFixed(1)), ['52.5', '30.7', '16.9']);
});

test('추가 발행은 원래 만기로 보고, 물가연동채와 단기채는 뺀다', () => {
  assert.equal(auctions.termYears({ securityTerm: '29-Year 11-Month' }), 30);
  assert.equal(auctions.termYears({ securityTerm: '9-Year 10-Month', originalSecurityTerm: '10-Year' }), 10);
  assert.equal(auctions.termYears({ securityTerm: '26-Week' }), null);
  assert.equal(auctions.parseAuction({ ...TWENTY[0], inflationProtected: 'Yes' }).coupon, false);
  assert.equal(auctions.parseAuction(bill('2026-12-21')).coupon, false);
  assert.equal(auctions.parseAuction({ ...TWENTY[0], floatingRate: 'Yes' }).coupon, false);
});

test('지난 기록이 6번보다 적으면 평균 대신 직전 값만 쓴다', () => {
  const rows = TWENTY.slice(0, 3).map(auctions.parseAuction);
  const x = auctions.format(rows[0], auctions.compare(rows[0], rows));
  assert.equal(x.title, '미 국채 20년물 입찰');
  assert.equal(x.lines[0], '낙찰금리 5.440% (직전 5.459)');
});

test('입찰 확인: 첫 실행은 예시만, 새 결과는 한 번만, 과거 기록이 막혀도 결과는 보낸다', async () => {
  // 첫 확인 때의 '최근 결과'는 며칠 전 다른 만기
  const old = auction('2026-12-21', 5, '4.700000', '2.400000', '70000000000', [60, 28, 12]);
  let recent = [old, ...TWENTY.slice(1)];
  let history = true;
  const calls = [];
  const http = makeHttp({
    sleep: noSleep,
    fetchImpl: fakeFetch([
      [/announced/, [auction('2026-12-22', 20, '', '', '13000000000', null)]],
      [/auctioned\?format=json&days=4/, () => recent],
      [/auctioned\?format=json&type=/, () => (history ? [old, ...TWENTY] : 503)],
    ], calls),
  });
  const sst = {};
  const r1 = await auctions.check({ now: T('2026-12-22T17:50:00Z'), cfg, sst, http });
  assert.equal(r1.items.length, 0);
  assert.match(r1.sample.title, /5년물/);
  assert.match(r1.note, /중장기물 결과 1건, 오늘 예정 1건/); // 옛 결과가 섞여 와도 세지 않는다
  assert.deepEqual(sst.calendar, { ymd: '2026-12-22', closings: [780] });
  // 13:00 직후에는 붙어서 확인한다
  assert.ok(auctions.hotUntil({ now: T('2026-12-22T18:00:40Z'), sst }) > T('2026-12-22T18:03:00Z'));
  recent = [TWENTY[0], old, ...TWENTY.slice(1)];
  history = false;
  const r2 = await auctions.check({ now: T('2026-12-22T18:02:00Z'), cfg, sst, http });
  assert.equal(r2.items.length, 1);
  assert.equal(r2.items[0].lines[0], '낙찰금리 5.440%');
  assert.equal(auctions.hotUntil({ now: T('2026-12-22T18:03:00Z'), sst }), null);
  const r3 = await auctions.check({ now: T('2026-12-22T18:07:00Z'), cfg, sst, http });
  assert.equal(r3.items.length, 0);
});

test('입찰: 재무부가 항목 이름을 바꾸면 "입찰 없음"이 아니라 고장으로 알린다', async () => {
  const renamed = TWENTY.slice(0, 2).map(({ competitiveAuctionCloseDate: d, ...r }) => ({ ...r, newDateName: d }));
  const http = makeHttp({ sleep: noSleep, fetchImpl: fakeFetch([[/auctioned/, renamed], [/announced/, []]]) });
  await assert.rejects(auctions.check({ now: T('2026-12-23T05:00:00Z'), cfg, sst: {}, http }), /항목 이름이 바뀜/);
  const onlyBills = makeHttp({ sleep: noSleep, fetchImpl: fakeFetch([[/auctioned/, [bill('2026-12-21')]], [/announced/, []]]) });
  assert.equal((await auctions.check({ now: T('2026-12-23T05:00:00Z'), cfg, sst: {}, http: onlyBills })).items.length, 0);
});

test('입찰이 없는 시간에는 자주 묻지 않는다', () => {
  const sst = { at: T('2026-12-22T14:00:00Z'), calendar: { ymd: '2026-12-22', closings: [780] } };
  assert.equal(auctions.due({ now: T('2026-12-22T15:00:00Z'), sst }), false);
  assert.equal(auctions.due({ now: T('2026-12-22T18:01:00Z'), sst }), true);
  assert.equal(auctions.due({ now: T('2026-12-26T15:00:00Z'), sst: { at: T('2026-12-26T14:00:00Z') } }), false); // 토요일
});

/* ---------- 미국 지표·금리 ---------- */

test('연준 성명서 문장 읽기 (2026-12-09 실제 문장 포함)', () => {
  assert.deepEqual(macro.parseDecision('<p>The Committee decided to raise the target range for the federal funds rate by 1/4 percentage point to 4 to 4&#8209;1/4 percent, in support of its goals.</p>'), { move: '인상', step: 0.25, low: 4, high: 4.25 });
  assert.deepEqual(macro.parseDecision('the Committee decided to maintain the target range for the federal funds rate at 3‑1/2 to 3‑3/4 percent.'), { move: '동결', step: null, low: 3.5, high: 3.75 });
  assert.deepEqual(macro.parseDecision('the Committee decided to lower the target range for the federal funds rate by 1/2 percentage point to 4-3/4 to 5 percent.'), { move: '인하', step: 0.5, low: 4.75, high: 5 });
  assert.equal(macro.parseDecision('Members discussed the target range.'), null);
});

const monthly = (from, n, f) => {
  const [y, m] = from.split('-').map(Number);
  return Array.from({ length: n }, (_, i) => [new Date(Date.UTC(y, m - 1 + i, 1)).toISOString().slice(0, 10), f(i)]);
};
const csv = (sid, rows) => `observation_date,${sid}\n${rows.map((r) => r.join(',')).join('\n')}\n`;

test('물가: 새 달이 올라왔을 때만 한 번 알리고, 전년비와 전월비를 맞게 계산한다', async () => {
  let n = 13;
  const grow = (g) => (i) => (100 * (1 + g) ** i).toFixed(4);
  const http = makeHttp({
    sleep: noSleep,
    fetchImpl: fakeFetch([
      [/id=CPIAUCNS/, () => csv('CPIAUCNS', monthly('2025-10-01', n, grow(0.003)))],
      [/id=CPIAUCSL/, () => csv('CPIAUCSL', monthly('2025-10-01', n, grow(0.003)))],
      [/id=CPILFENS/, () => csv('CPILFENS', monthly('2025-10-01', n, grow(0.002)))],
      [/id=CPILFESL/, () => 500],
      [/press_all/, rss('FRB', [])],
      [/fredgraph/, (u) => csv(/id=(\w+)/.exec(u)[1], [['2026-07-01', '1.0']])],
    ]),
  });
  const sst = {};
  const now = T('2026-12-10T13:40:00Z');
  assert.equal((await macro.check({ now: now - 24 * 3600e3, sst, http })).items.length, 0);
  n = 14;
  const r = await macro.check({ now, sst, http });
  assert.equal(r.items.length, 1);
  assert.equal(r.items[0].title, '미국 소비자물가(CPI) 11월');
  // 근원 전월비는 그 자료만 못 읽은 상황이라 빠진다
  assert.deepEqual(r.items[0].lines, ['전체 전년비 +3.7% (전달 +3.7%) · 전월비 +0.3%', '근원 전년비 +2.4% (전달 +2.4%)']);
  assert.equal((await macro.check({ now: now + 16 * 60e3, sst, http })).items.length, 0);
});

test('물가: 셧다운으로 지난해 값이 빈 달이면 그 칸만 뺀다', () => {
  const s = (sid, rows) => macro.parseCsv(csv(sid, rows), sid);
  const rows = monthly('2025-09-01', 14, (i) => 100 + i).map(([d, v]) => [d, d === '2025-10-01' ? '' : v]);
  const ind = macro.INDICATORS.find((x) => x.lead === 'PCEPI');
  const x = ind.make({ PCEPI: s('PCEPI', rows), PCEPILFE: s('PCEPILFE', rows) }, '2026-10-01');
  assert.match(x.lines[0], /^전체 · 전월비 \+0\.9%$/);
});

test('고용: 천 명 단위를 만 명으로 바꾼다', () => {
  const ind = macro.INDICATORS.find((x) => x.lead === 'PAYEMS');
  const x = ind.make({ PAYEMS: new Map([['2026-09-01', 159000], ['2026-10-01', 159092], ['2026-11-01', 159239]]), UNRATE: new Map([['2026-10-01', 4.4], ['2026-11-01', 4.5]]) }, '2026-11-01');
  assert.deepEqual(x.lines, ['새 일자리 +14.7만 명 (전달 +9.2만 명)', '실업률 4.5% (전달 4.4%)']);
});

test('성장률: 분기 이름', () => {
  const ind = macro.INDICATORS.find((x) => x.lead === 'A191RL1Q225SBEA');
  const x = ind.make({ A191RL1Q225SBEA: new Map([['2026-04-01', 3], ['2026-07-01', 2.8]]) }, '2026-07-01');
  assert.equal(x.title, '미국 성장률(GDP) 3분기 첫 발표');
  assert.deepEqual(x.lines, ['전기비 연율 +2.8% (직전 분기 +3.0%)']);
});

test('연준 RSS: 새 성명서만 알린다', async () => {
  const st = { title: 'Federal Reserve issues FOMC statement', url: 'https://www.federalreserve.gov/newsevents/pressreleases/monetary20261209a.htm', at: T('2026-12-09T19:00:00Z') };
  const other = { title: 'Federal Reserve Board announces something else', url: 'https://www.federalreserve.gov/x.htm', at: T('2026-12-01T19:00:00Z') };
  let items = [other];
  const http = makeHttp({
    sleep: noSleep,
    fetchImpl: fakeFetch([
      [/press_all/, () => rss('FRB', items)],
      [/monetary20261209a/, 'The Committee decided to raise the target range for the federal funds rate by 1/4 percentage point to 4 to 4-1/4 percent, in support'],
      [/fredgraph/, (u) => csv(/id=(\w+)/.exec(u)[1], [['2026-07-01', '1.0']])],
    ]),
  });
  const sst = {};
  assert.equal((await macro.check({ now: T('2026-12-09T18:00:00Z'), sst, http })).items.length, 0);
  items = [st, other];
  const r = await macro.check({ now: T('2026-12-09T19:05:00Z'), sst, http });
  assert.equal(r.items[0].title, '연준 기준금리 4.00~4.25% — 0.25%p 인상');
  assert.equal((await macro.check({ now: T('2026-12-09T19:10:00Z'), sst, http })).items.length, 0);
});

/* ---------- 공시 ---------- */

test('한국 공시: 실제 제목으로 고르기', () => {
  assert.deepEqual(dart.parseTitle('(유가)LG에너지솔루션 - [기재정정]단일판매ㆍ공급계약체결'), { corp: 'LG에너지솔루션', report: '[기재정정]단일판매·공급계약체결' });
  assert.equal(dart.classify('[기재정정]단일판매·공급계약체결'), 'normal');
  assert.equal(dart.classify('주식등의대량보유상황보고서(일반)'), null); // 2026-12-18 삼성전자 실제 공시
  assert.equal(dart.classify('임원·주요주주특정증권등소유상황보고서'), null);
  assert.equal(dart.classify('영업(잠정)실적(공정공시)'), 'normal');
  assert.equal(dart.classify('주권매매거래정지(중요내용공시)'), 'serious');
});

test('한국 공시: 새 공시만 한 번, 회사 번호가 틀리면 표시', async () => {
  let items = [{ title: '(유가)삼성전자 - 주식등의대량보유상황보고서(일반)', url: 'https://dart.fss.or.kr/api/link.jsp?rcpNo=20261222000460', at: T('2026-12-22T08:21:00Z') }];
  const two = { ...cfg, dart: [{ name: '삼성전자', corp: '00126380' }, { name: '엉뚱한회사', corp: '01515323' }] };
  const http = makeHttp({ sleep: noSleep, fetchImpl: fakeFetch([[/crpCd=00126380/, () => rss('DART : (유가)삼성전자의 공시', items)], [/crpCd=01515323/, rss('DART : (유가)LG에너지솔루션의 공시', [])]]) });
  const sst = {};
  const r1 = await dart.check({ now: T('2026-12-23T00:00:00Z'), cfg: two, sst, http });
  assert.equal(r1.items.length, 0);
  assert.match(r1.errors[0], /엉뚱한회사: 번호가 다른 회사/);
  items = [{ title: '(유가)삼성전자 - 자기주식취득결정', url: 'https://dart.fss.or.kr/api/link.jsp?rcpNo=20261223800111', at: T('2026-12-23T07:10:00Z') }, ...items];
  const r2 = await dart.check({ now: T('2026-12-23T07:15:00Z'), cfg: two, sst, http });
  assert.deepEqual(r2.items.map((x) => x.title), ['삼성전자 공시: 자기주식취득결정']);
  assert.equal((await dart.check({ now: T('2026-12-23T07:25:00Z'), cfg: two, sst, http })).items.length, 0);
});

/* ---------- 가격 급변 ---------- */

const watch = [{ code: 'BTC', id: 'BTC', th: 3, xyz: false }, { code: 'NVDA', id: 'xyz:NVDA', th: 4, xyz: true }];
const M = 60_000;

test('급변: 1시간 안에 기준을 넘으면 알리고, 6시간 안에는 되풀이하지 않는다', () => {
  const now = T('2026-12-22T18:00:00Z');
  const ring = [[now - 60 * M, { BTC: 100, 'xyz:NVDA': 200 }], [now - 35 * M, { BTC: 101, 'xyz:NVDA': 199 }], [now - 5 * M, { BTC: 100.5, 'xyz:NVDA': 192 }]];
  const cur = { BTC: { px: 102, prev: 99 }, 'xyz:NVDA': { px: 190, prev: 204 } };
  const hits = prices.detect({ now, cur, ring, watch, told: {} });
  assert.deepEqual(hits.map((h) => [h.code, h.ch.toFixed(1), h.mins]), [['NVDA', '-5.0', 60]]);
  const x = prices.format(hits, now);
  assert.equal(x.title, '엔비디아 -5.0% (1시간 새)');
  assert.deepEqual(x.lines, ['지금 190달러 · 24시간 -6.9%']);
  const told = { 'xyz:NVDA': { t: now - 60 * M, ch: -4.2 } };
  assert.equal(prices.detect({ now, cur, ring, watch, told }).length, 0);
  assert.equal(prices.detect({ now, cur, ring, watch, told: { 'xyz:NVDA': { t: now - 60 * M, ch: 4.2 } } }).length, 1); // 반대로 꺾임
  assert.equal(prices.detect({ now, cur, ring, watch, told: { 'xyz:NVDA': { t: now - 7 * 60 * M, ch: -4.2 } } }).length, 1); // 6시간 지남
});

test('급변: 주말에는 주식 선물을 보지 않고, 월요일 첫 가격을 주말 가격과 비교하지 않는다', () => {
  const sat = T('2026-12-19T18:00:00Z');
  assert.equal(prices.weekend(sat), true);
  const cur = { BTC: { px: 90, prev: null }, 'xyz:NVDA': { px: 150, prev: null } };
  assert.deepEqual(prices.detect({ now: sat, cur, ring: [[sat - 30 * M, { BTC: 100, 'xyz:NVDA': 200 }]], watch, told: {} }).map((h) => h.code), ['BTC']);
  const open = T('2026-12-21T01:10:00Z'); // 뉴욕 일요일 20:10
  assert.equal(prices.weekend(open), false);
  assert.equal(prices.detect({ now: open, cur, ring: [[open - 20 * M, { 'xyz:NVDA': 200 }]], watch, told: {} }).length, 0);
});

test('급변: 멈춰 있다가 한 번에 뛴 값에는 주의 문구를 붙인다 (2026-12-15 EWY 실제 값)', () => {
  const now = T('2026-12-15T01:47:00Z');
  const w = [{ code: 'EWY', id: 'xyz:EWY', th: 3, xyz: true }];
  const cur = { 'xyz:EWY': { px: 120.25, prev: null } };
  const still = [60, 20, 15, 10, 5].map((m) => [now - m * M, { 'xyz:EWY': 132.32 }]);
  const x = prices.format(prices.detect({ now, cur, ring: still, watch: w, told: {} }), now);
  assert.match(x.title, /-9\.1%/);
  assert.match(x.lines[1], /배당·분할 조정일 수 있으니/);
  const moving = still.map(([t, s], i) => [t, { 'xyz:EWY': s['xyz:EWY'] + i / 100 }]);
  assert.equal(prices.format(prices.detect({ now, cur, ring: moving, watch: w, told: {} }), now).lines.length, 1);
});

test('급변: 시세 응답 읽기와 여러 종목 묶기', async () => {
  const main = [{ universe: [{ name: 'BTC' }, { name: 'OLD', isDelisted: true }] }, [{ markPx: '97.0', prevDayPx: '100' }, { markPx: '1' }]];
  const xyz = [{ universe: [{ name: 'xyz:NVDA' }] }, [{ markPx: '190', prevDayPx: '200' }]];
  const http = makeHttp({ sleep: noSleep, fetchImpl: fakeFetch([['https://api.hyperliquid.xyz/info', (u, init) => (JSON.parse(init.body).dex ? xyz : main)]]) });
  const now = T('2026-12-22T18:00:00Z');
  const sst = { ring: [[now - 30 * M, { BTC: 101, 'xyz:NVDA': 200 }]], told: {} };
  const r = await prices.check({ now, cfg: { ...cfg, prices: [...watch, { code: 'NOPE', id: 'NOPE', th: 1, xyz: false }] }, sst, http });
  assert.equal(r.items[0].title, '가격 급변 2종목');
  assert.deepEqual(r.items[0].lines, ['▼ 비트코인 -4.0% (30분 새) · 24시간 -3.0%', '▼ 엔비디아 -5.0% (30분 새) · 24시간 -5.0%']);
  assert.match(r.note, /없는 이름: NOPE/);
  assert.equal(sst.ring.length, 2);
});

/* ---------- 거래소 공지 ---------- */

test('거래소 공지: 3주치 실제 제목 122개에서 상장·폐지·유의만 남는다', () => {
  const rows = JSON.parse(readFileSync(new URL('fixtures/announcements.json', import.meta.url), 'utf8'));
  const seen = new Set();
  const out = [];
  for (const x of rows) {
    if (seen.has(x.url)) continue;
    seen.add(x.url);
    const hit = x.source === 'binance' ? listings.binanceTitle(x.title) : x.source === 'bithumb' ? listings.bithumbTitle(x.title, x.category ?? '') : null;
    if (hit) out.push(hit.title);
  }
  assert.deepEqual(out, [
    '빗썸 원화 상장: 파이트(FIGHT)',
    '빗썸 거래유의 지정: 에이프코인(APE)',
    '빗썸 거래지원 종료: 불칸포지드(PYR)',
    '빗썸 원화 상장: 마인드네트워크(FHE)',
    '바이낸스 상장폐지 예정: GLMR, GNS, HEI, MOVR (12/22)',
    '빗썸 거래유의 지정: 아하토큰(AHT)',
    '빗썸 원화 상장: 새턴(STRN)',
    '바이낸스 현물 상장: Predict (PREDICT)',
    '빗썸 거래유의 지정: 퓨저니스트(ACE)',
    '빗썸 거래지원 종료: 웨이브(WAVES), 맵프로토콜(MAPO)',
    '빗썸 거래유의 지정: 플럭스(FLUX)',
    '빗썸 원화 상장: 밈코인(MEME), 퀀트(QNT)',
    '바이낸스 선물 상장폐지: 여러 종목(공지 확인)',
    '바이낸스 상장폐지 예정: PNUT (12/16)',
    '빗썸 거래유의 지정: 펌프(PUMPBTC)',
    '빗썸 원화 상장: 젠레이어(GEN)',
    '빗썸 거래유의 지정: 카바(KAVA), 멀티버스엑스(EGLD)',
    '빗썸 거래지원 종료: 레이(REI)',
    '빗썸 거래지원 종료: 아하토큰(AHT), 시빅(CVC)',
  ]);
});

test('바이낸스 상장 제목의 군더더기를 뗀다', () => {
  assert.equal(listings.binanceTitle('Binance Will List Espresso (ESP) with Seed Tag Applied').title, '바이낸스 현물 상장: Espresso (ESP)');
  assert.equal(listings.binanceTitle('Binance Will List Foo (FOO) - 2026-12-30').title, '바이낸스 현물 상장: Foo (FOO)');
  assert.equal(listings.binanceTitle('Binance Futures Will Launch Multiple USDⓈ-Margined TradFi Perpetual Contracts (2026-12-23)'), null);
});

test('바이낸스 유의 종목(모니터링 태그) 지정과 해제 (2026년 실제 제목)', () => {
  const b = listings.binanceTitle;
  assert.deepEqual(b('Binance Will Extend the Monitoring Tag to Include BB, JOE, MANTRA, RVN, SAGA, STRAX, TNSR & WAXP on 2026-12-24'), { icon: '⚠️', title: '바이낸스 유의 종목 지정: BB, JOE, MANTRA, RVN, SAGA, STRAX, TNSR, WAXP', lines: ['상장폐지 심사를 받을 수 있다는 표시입니다.'] });
  const both = b('Binance Will Extend the Monitoring Tag to Include BANK, INIT, MITO, ONE, THE & ZIL, Remove the Seed Tag for MORPHO & HYPE on 2026-11-20');
  assert.equal(both.title, '바이낸스 유의 종목 지정: BANK, INIT, MITO, ONE, THE, ZIL');
  assert.equal(both.lines[1], '시드 태그 해제: MORPHO, HYPE');
  assert.equal(b('Binance Will Extend the Monitoring Tag to Include BICO & CVC on 2026-10-09').title, '바이낸스 유의 종목 지정: BICO, CVC');
  assert.equal(b('Binance Will Remove the Monitoring Tag for ABC on 2026-10-09').title, '바이낸스 유의 종목 해제: ABC');
  assert.equal(b('Binance Will List Monad (MON) with Seed Tag Applied').title, '바이낸스 현물 상장: Monad (MON)');
});

test('바이낸스 선물 상장폐지: 코인만, 주식 토큰은 뺀다', () => {
  const b = listings.binanceTitle;
  assert.equal(b('Binance Futures Will Delist PTBUSDT and MITOUSDT USDⓈ-M Perpetual Contracts (2026-10-23)').title, '바이낸스 선물 상장폐지: PTB, MITO (10/23)');
  assert.equal(b('Binance Futures Will Delist Multiple USDⓈ-M Perpetual Contracts').title, '바이낸스 선물 상장폐지: 여러 종목(공지 확인)');
  for (const t of ['Binance Futures Will Delist USDⓈ-M FLEXUSDT TradFi Perpetual Contract (2026-12-29)', 'Binance Margin Will Delist INIT on 2026-12-22', 'Notice of Removal of Spot Trading Pairs - 2026-12-18', 'Binance Futures Will List USDⓈ-M & COIN-M Quarterly 0625 Delivery Contracts (2026-12-25)', 'Binance Futures Will Apply Last Price Protected Mechanism on USDⓈ-Margined INITUSDT Perpetual Contract (2026-12-22)']) assert.equal(b(t), null, t);
});

test('바이낸스: 새 소식 게시판(49)의 유의 종목 공지를 [악재]로 한 번 보낸다', async () => {
  let art = [];
  const http = makeHttp({ sleep: noSleep, fetchImpl: fakeFetch([[/catalogId=49/, () => ({ data: { catalogs: [{ articles: art }] } })], [/catalogId/, { data: { catalogs: [{ articles: [] }] } }], [/bithumb/, []], [/upbit_news/, channel('upbit_news', [])], [/coinbase/, [{ base_currency: 'BTC', quote_currency: 'USD' }]]]) });
  const sst = {};
  await listings.check({ now: T('2026-12-24T03:55:00Z'), sst, http });
  art = [{ code: 'abc', title: 'Binance Will Extend the Monitoring Tag to Include BB, JOE & WAXP on 2026-12-24', releaseDate: T('2026-12-24T04:00:00Z') }];
  const r = await listings.check({ now: T('2026-12-24T04:00:30Z'), sst, http });
  assert.deepEqual(r.items.map((x) => x.title), ['[악재] 바이낸스 유의 종목 지정: BB, JOE, WAXP']);
  assert.equal((await listings.check({ now: T('2026-12-24T04:05:30Z'), sst, http })).items.length, 0);
});

test('공지를 직접 못 읽는 거래소의 상장폐지는 코인 매체 한 곳으로도 알린다', () => {
  const k = (t) => news.match(t, cfg.news, true).map((x) => x.key);
  assert.ok(k('코인베이스, PNUT·DOLO 등 5종 상장 폐지').includes('코인베이스(공지)|상장폐지·유의 지정'));
  for (const t of ['업비트·빗썸 0G 거래 유의 종목 지정 기간 연장', '이더리움 비축 기업 BTCS, 나스닥 상장 유지 조건 미달', '코인베이스, DAWN 상장 로드맵 추가', '바이낸스 8종 코인 거래유의 지정']) assert.ok(!k(t).some((x) => x.endsWith('상장폐지·유의 지정')), t);
});

test('코인베이스: 새 코인의 달러 시장만, 한 곳이 막혀도 나머지는 본다', async () => {
  let products = [{ base_currency: 'BTC', quote_currency: 'USD' }];
  const http = makeHttp({ sleep: noSleep, fetchImpl: fakeFetch([[/catalogId/, { data: { catalogs: [{ articles: [] }] } }], [/bithumb/, 403], [/upbit_news/, channel('upbit_news', [])], [/coinbase/, () => products]]) });
  const sst = {};
  await listings.check({ now: T('2026-12-23T00:00:00Z'), sst, http });
  products = [...products, { base_currency: 'BTC', quote_currency: 'INR' }, { base_currency: 'NEWC', quote_currency: 'USD' }];
  const r = await listings.check({ now: T('2026-12-23T00:05:00Z'), sst, http });
  assert.deepEqual(r.items.map((x) => x.title), ['[호재] 코인베이스 새 달러 시장: NEWC']);
  assert.match(r.note, /5\/6곳 읽음/);
});

/* ---------- 뉴스 ---------- */

test('뉴스: 오늘 엔비디아 신용등급 실제 기사 10건은 알림 한 번이 된다', () => {
  const now = T('2026-12-22T18:30:00Z');
  const cand = NVIDIA_HEADLINES.map(([o, t], i) => ({ id: String(i), o, t, u: `https://example.com/${i}`, at: now - (60 - i) * M, p: news.match(t, cfg.news).map((x) => x.key) }));
  for (const c of cand) assert.ok(c.p.includes('엔비디아|신용등급'), c.t);
  const told = {};
  const items = news.pick({ now, cand, told, rules: cfg.news, room: 5 });
  assert.equal(items.length, 1);
  assert.match(items[0].title, /엔비디아.*신용등급/);
  assert.deepEqual(items[0].lines, ['엔비디아 · 신용등급 · 매체 9곳 보도']);
  assert.equal(news.pick({ now: now + 60 * M, cand, told, rules: cfg.news, room: 5 }).length, 0);
});

test('뉴스: 한 매체만 쓴 기사는 기다리고, [속보]는 바로 알린다', () => {
  const now = T('2026-12-22T17:10:00Z');
  const make = (o, t) => ({ id: o + t, o, t, u: 'https://example.com/', at: now, p: news.match(t, cfg.news).map((x) => x.key) });
  const a = make('연합뉴스', 'S&P, 엔비디아 신용등급 하향');
  assert.equal(news.pick({ now, cand: [a, { ...a, id: 'x' }], told: {}, rules: cfg.news, room: 5 }).length, 0);
  assert.equal(news.pick({ now, cand: [make('연합뉴스', '[속보] S&P, 엔비디아 신용등급 하향')], told: {}, rules: cfg.news, room: 5 }).length, 1);
});

test('뉴스: 엉뚱한 제목에 걸리지 않는다', () => {
  for (const t of [
    '외국인 수급 돌아온 삼성전자, 연말 랠리 이어갈까',
    '업비트 할인 수수료 이벤트 연장',
    'Precious metal prices surge as dollar weakens',
    '신한은행, 비트코인 관련 보고서 발간',
    '[칼럼] 엔비디아 신용등급 강등이 남긴 숙제',
    '금통위 금리 인하 전망 우세…시장은 동결 기대',
    '트리플 악재에 해킹 공포까지',
    '메타버스 기업 A사 파산',
  ]) assert.deepEqual(news.match(t, cfg.news), [], t);
  assert.deepEqual(news.match('업비트서 해킹 발생…출금 정지', cfg.news).map((x) => x.key), ['업비트|해킹']);
  assert.deepEqual(news.match('한국은행 금통위, 기준금리 동결', cfg.news).map((x) => x.key), ['한국은행|금리 결정']); // 결정은 잡고 위의 "전망" 기사는 뺀다
});

test('뉴스: 2026-12-23 점심에 실제 RSS에서 걸린 제목들', () => {
  const key = (t) => news.match(t, cfg.news).map((x) => x.key);
  // 결정이 아니라 발언·의사록이라 뺀다
  assert.deepEqual(key('BOJ 10월 의사록 "금리 인상 지속 필요…조속히 중립금리 도달해야"(상보)'), []);
  assert.deepEqual(key('금통위원 "금리 인상, 금융불안 예방…취약 부문은 주시"[금안보고서]'), []);
  assert.deepEqual(key('환율 22원 급등한 날, 블랙록 ETF 달러 매수 계약 2.4조원↑'), ['원달러 환율|급변']);
  assert.deepEqual(key('엔비디아, 역대 최대 실적에도 신용등급 ‘AA-’로 강등…추가 하향 가능성도'), ['엔비디아|신용등급']);
});

test('뉴스: 하루 상한과 바뀐 것 없음(304) 처리', async () => {
  const now = T('2026-12-22T18:30:00Z');
  const body = (o) => rss(o, [{ title: 'S&P, 엔비디아 신용등급 하향', url: 'https://example.com/1', at: now - 10 * M }]);
  const rules = { ...cfg.news, feeds: ['A', 'B'].map((o) => ({ outlet: o, url: `https://${o.toLowerCase()}.example/rss`, every: 10, coin: false })) };
  const http = { changed: async (url) => (url.includes('a.example') ? body('A') : body('B')) };
  const sst = { ready: true, known: rules.feeds.map((f) => f.url) };
  const r = await news.check({ now, cfg: { ...cfg, news: rules, newsMax: 1 }, sst, http });
  assert.equal(r.items.length, 1);
  assert.equal(sst.day.n, 1);
  const quiet = { changed: async () => null };
  assert.equal((await news.check({ now: now + 10 * M, cfg: { ...cfg, news: rules, newsMax: 1 }, sst, http: quiet })).items.length, 0);
  await assert.rejects(news.check({ now, cfg: { ...cfg, news: rules }, sst: {}, http: { changed: async () => { throw new Error('HTTP 403'); } } }), /하나도 못 읽음/);
});

/* ---------- 코인 소식 (제목과 글은 2026-12-22~23 실제) ---------- */

const keys = (t) => news.match(t, cfg.news, true).map((x) => x.key);

test('코인 뉴스: 사고, 관심 소식, 보유분 매도를 잡는다', () => {
  assert.ok(keys('Crypto exchange Paribu halts withdrawals after hot wallet incident').includes('코인 업계|코인 사고'));
  assert.ok(keys('Crypto exchange Paribu to cover losses after hot wallet theft').includes('코인 업계|코인 사고'));
  assert.ok(keys('USDC issuer Circle commits $300M to Arc derivatives deal with Variational').includes('Variational|관심 소식'));
  assert.ok(keys('Circle backs Variational with $300 million as Omni moves to Arc').includes('Variational|관심 소식'));
  assert.ok(keys("South Korea's top Bitcoin treasury firm plans to sell all its Bitcoin").includes('코인 보유 상장사|보유분 매도'));
  assert.ok(keys('메타플래닛, 보유 비트코인 일부 매도').includes('메타플래닛|보유분 매도'));
  assert.ok(!keys('메타플래닛, 보유 비트코인 일부 매도').some((k) => k.startsWith('메타|')));
});

test('코인 뉴스: 시황, 의견, 사건 뒷이야기는 걸리지 않는다', () => {
  for (const t of [
    'Zcash, bitcoin jump after Anthropic publishes cryptography research, Circle bets $300 million on Variational, and more',
    'How to survive a merry little crypto interrogation this Christmas', 'French working group wants Paris to become a tokenized stock hub by 2030',
    'Bitcoin pares gains after rallying to $49K on Anthropic quantum review', 'China takes another swing at Bitcoin mining, this time targets rig production',
    'Governments take services offline as AI hackers threaten Christmas', 'US lawmakers urge crypto, banks to go post-quantum in ‘no-fail mission’',
    'Bitcoin holds near $45K as chip stocks fall, investors await US inflation data', 'Five of the Best-Performing Crypto Stocks of 2026',
    "Morning Minute: Tom Lee's Bitmine Hits 5% of Ethereum—Now What?", 'DOJ Seizes 48 Domains Behind PO Wealth Sharing Crypto Ponzi Scheme',
    '日 리믹스포인트, 8.09 BTC 추가 매수', '익명 ZEC 고래, 최근 24시간 $545만 ZEC 매집 정황', '美, 미얀마 암호화폐 사기단지 운영 책임자 일본서 송환',
    '외신 "솔라나, 서클 USDC 크로스체인 결제 인프라서 속도 우위"', '업비트·빗썸 0G 거래 유의 종목 지정 기간 연장',
    'USDS 58% 급락...유의 지정 해제 후 디페깅 해소', '스트라이브 CEO "내년 말 BTC $3.5만이면 일부 매도해야 할 수도"', '빗썸, 지케이싱크(ZK) 입출금 중단',
  ]) assert.deepEqual(keys(t), [], t);
  // 코인 매체에서만 보는 묶음은 일반 매체 제목에 쓰지 않는다
  assert.deepEqual(news.match('한화 서클 활동 인수 계약', cfg.news), []);
});

test('코인 사고: 한 곳만 보도해도 알리고, 같은 사고는 다시 알리지 않으며, 다른 사고는 알린다', () => {
  const now = T('2026-12-22T23:05:00Z');
  const make = (o, t, m = 0, more = {}) => ({ id: o + t, o, t, u: 'https://example.com/', at: now + m * M, p: keys(t), ...more });
  const told = {}; const stories = [];
  const a = make('코인텔레그래프', 'Crypto exchange Paribu halts withdrawals after hot wallet incident');
  const run = (cand, m, room = 5) => news.pick({ now: now + m * M, cand, told, stories, rules: cfg.news, room });
  const r = run([a], 0, 0); // 하루 상한이 차도 사고는 보낸다
  assert.equal(r.length, 1);
  assert.equal(r[0].tag, '코인');
  assert.deepEqual(r[0].lines, ['코인 사고 · 한 곳 보도(아직 확인 전일 수 있음)']);
  const b = make('더블록', 'Turkish exchange Paribu hacked, hot wallet drained', 20);
  assert.equal(run([a, b], 25).length, 0);
  assert.equal(run([b], 300).length, 0); // 처음 기사가 목록에서 사라진 뒤에도
  assert.equal(run([make('코인니스', '튀르키예 거래소 파리부, 핫월렛 보안 사고로 입출금 중단', 480)], 485).length, 0); // 한글 제목이어도 같은 사고
  const c = make('코인니스', '갈라게임즈 브릿지 해킹으로 35억 GALA 무단 발행...총 $580만 피해', 30);
  assert.equal(run([a, b, c], 35).length, 1);
  const plainTitle = make('코인니스', '가상자산 거래소 해킹 발생', 40);
  assert.equal(run([plainTitle], 41).length, 1);
  assert.equal(run([plainTitle], 46).length, 0); // 이름 없는 제목도 되풀이하지 않음
  assert.equal(run([make('더블록', 'Zeta bridge exploited for $3 million', 50, { old: true })], 55).length, 0); // 새 매체의 지난 기사
});

test('코인 가격 급변: 매체 3곳이 같은 코인을 쓸 때만', () => {
  const now = T('2026-12-23T11:00:00Z');
  const c = [['더블록', 'Zcash surges 25%, bitcoin edges higher after Anthropic publishes post-quantum research notes'], ['디크립트', 'Zcash, Bitcoin Surge As Anthropic Highlights Post-Quantum Cryptography Efforts'], ['코인니스', '지캐시 25% 급등…앤트로픽 양자내성 연구 공개']]
    .map(([o, t], i) => ({ id: String(i), o, t, u: 'https://example.com/', at: now - i * M, p: keys(t) }));
  const run = (cand) => news.pick({ now, cand, told: {}, rules: cfg.news, room: 5 });
  assert.equal(run(c.slice(0, 2)).length, 0);
  assert.equal(run(c)[0].title, '지캐시 25% 급등…앤트로픽 양자내성 연구 공개');
});

test('새 매체를 더해도 지난 기사를 쏟아내지 않고, 채널 글도 읽는다', async () => {
  const now = T('2026-12-23T11:00:00Z');
  const url = 'https://t.me/s/coinnesskr';
  const rules = { ...cfg.news, feeds: [{ outlet: '코인니스', url, every: 5, coin: true }] };
  let posts = [[1, now - 20 * M, '[심비오시스 해킹 발생]<br/>본문']];
  const http = { changed: async () => channel('coinnesskr', posts) };
  const sst = { ready: true, memo: { 'https://old.example/rss': {} } };
  const c = { ...cfg, news: rules };
  assert.equal((await news.check({ now, cfg: c, sst, http })).items.length, 0);
  posts = [...posts, [2, now + 3 * M, '[파리부 거래소 해킹…출금 중단]<br/>본문 &quot;인용&quot;']];
  const r = await news.check({ now: now + 5 * M, cfg: c, sst, http });
  assert.deepEqual(r.items.map((x) => [x.title, x.url, x.tag]), [['파리부 거래소 해킹…출금 중단', 'https://t.me/coinnesskr/2', '코인']]);
  assert.equal((await news.check({ now: now + 10 * M, cfg: c, sst, http })).items.length, 0);
});

test('업비트 공지: 실제 글 20개에서 신규 상장 한 건만 남는다', () => {
  const t = ["[안내] 업비트 '포켓' 기능 업데이트 안내", '[입출금] NEO N3 네트워크 계열 디지털 자산 입출금 일시 중단 안내 (12/24 18:00 ~)', '[입출금] 이더리움(ETH) 입출금 지원 네트워크 추가 안내 (Arbitrum One, Base 네트워크)', '[입출금] 만트라(MANTRA) 출금 일시 중단 안내 (12/24 09:00 ~)', '[이벤트] [RLUSD FLOW] 거래 미션부터 TOP 트레이딩까지!', '[거래] 디아(DIA), 젠레이어(GEN), 네오소울(DNA) 신규 거래지원 안내', '[디지털 자산] 유통량 계획표 변경 안내 : 왁스(WAXP)', '[거래] 제로지(0G) 거래 유의 종목 지정 기간 연장 안내', '[거래] 디아(DIA), 젠레이어(GEN), 네오소울(DNA) 신규 거래지원 안내 (GEN 거래지원 개시 시점 변경 안내)', '[거래] 스카이프로토콜(SKY), 유에스디에스(USDS) 거래 유의 종목 지정 해제 안내'];
  assert.deepEqual(t.map(listings.upbitTitle).filter(Boolean).map((x) => x.title), ['업비트 신규 상장: 디아(DIA), 젠레이어(GEN), 네오소울(DNA)']);
  assert.equal(listings.upbitTitle('[거래] 제로지(0G) 거래 유의 종목 지정 안내').title, '업비트 거래유의 지정: 제로지(0G)');
  assert.equal(listings.upbitTitle('[거래] 스타크넷(STRK) KRW 마켓 디지털 자산 추가').title, '업비트 원화마켓 추가: 스타크넷(STRK)');
  assert.equal(listings.upbitTitle('[거래] 제로지(0G) 거래지원 종료 안내').title, '업비트 거래지원 종료: 제로지(0G)');
});

test('고래 입금: 들어오는 것만, 연달아 오면 묶고, 두 배가 넘으면 다시 알린다', async () => {
  const at = (h, m) => T(`2026-12-18T${h}:${m}:00Z`);
  const all = [
    [6528, at('01', '40'), '✅ 이상 고래현상 감지<br/>7,995.99 #BTC (4,919억원)<br/>1시간 동안 모든 거래소 밖으로 출금'],
    [6529, at('14', '06'), '🚨 거래소 고래 입금 감지<br/>1,008.19 #BTC (606억원)<br/>#CoinbaseAdvanced 로 입금'],
    [6530, at('16', '05'), '🚨 거래소 고래 입금 감지<br/>1,147.40 #BTC (705억원)<br/>#CoinbaseAdvanced 로 입금'],
    [6532, at('16', '46'), '🚨 이상 고래현상 감지<br/>5,418.84 #BTC (3,351억원)<br/>1시간 동안 여러 현물 거래소로 입금'],
    [6533, at('16', '50'), '🐋 BTC 거래소 고래 비율 급등<br/>거래소 고래 비율 0.96424131 (0.95 위로 진입)<br/>상위 10개 입금 거래가 거래소 총 입금에서 차지하는 비중'],
  ];
  let n = 1;
  const http = { text: async () => channel('cq_alert_kr', all.slice(0, n)) };
  const W = { ...cfg, whaleMin: 1000 };
  const sst = {};
  assert.equal((await whales.check({ now: at('02', '00'), cfg: W, sst, http })).items.length, 0);
  const got = [];
  for (const [k, now] of [[2, at('14', '10')], [3, at('16', '10')], [4, at('16', '48')], [5, at('16', '55')]]) { n = k; got.push(...(await whales.check({ now, cfg: W, sst, http })).items.map((x) => x.title)); }
  assert.deepEqual(got, ['비트코인 1,008개 거래소 입금 (606억원)', '비트코인 5,419개 거래소 입금 (3,351억원)']);
});

test('스테이블코인: 평소 값은 조용하고, 두 곳이 두 번 연속 벗어날 때만, 돌아오면 한 번', async () => {
  let k = 0.99879; let l = 0.99885; // 2026-12-23 실제 테더 값
  const http = { json: async (u) => (u.includes('kraken') ? { result: { USDTZUSD: { c: [String(k)] }, USDCUSD: { c: ['0.9997'] } } } : { coins: { 'coingecko:tether': { price: l }, 'coingecko:usd-coin': { price: 0.9998 } } }) };
  const sst = {}; let now = T('2026-12-23T00:00:00Z');
  const run = async () => { now += 5 * M; return (await stables.check({ now, cfg, sst, http })).items.map((x) => x.title); };
  assert.deepEqual(await run(), []);
  k = 0.95; assert.deepEqual([await run(), await run()], [[], []]); // 한 곳만 튐
  l = 0.96; assert.deepEqual([await run(), await run(), await run()], [[], ['테더(USDT) 1달러 이탈: 0.950달러'], []]);
  k = 0.999; l = 0.999; assert.deepEqual([await run(), await run()], [['테더(USDT) 1달러 부근으로 돌아옴'], []]);
});

test('코인 사고 크기: 작은 사고는 빼고, 금액을 모르면 두 곳을 기다린다', () => {
  assert.equal(news.dollars('갈라게임즈 브릿지 해킹으로 35억 GALA 무단 발행...총 $580만 피해'), 5.8e6);
  assert.equal(news.dollars('BNB체인 MYTH 볼트 공격…77만 USDT 탈취'), 7.7e5);
  assert.equal(news.dollars('Circle backs Variational with $300 million as Omni moves to Arc'), 3e8);
  assert.equal(news.dollars('파놉틱 V2, 보안 사고 발생… 마켓 일시 중단'), null);
  const need = (...t) => news.storyNeed(t, 5e6);
  assert.equal(need('BNB체인 MYTH 볼트 공격…77만 USDT 탈취'), Infinity);
  assert.equal(need('파놉틱 V2, 보안 사고 발생… 마켓 일시 중단 및 자금 회수 방안 평가'), 2);
  assert.equal(need('튀르키예 거래소 파리부, 핫월렛 보안 사고로 입출금 중단'), 1);
  for (const [a, b] of [['파리부', 'paribu'], ['바이낸스', 'binance'], ['업비트', 'upbit'], ['덱스파이', 'dexfi'], ['심비오시스', 'symbiosis']]) assert.ok(news.sameStory([a], [b]), `${a} ${b}`);
  assert.ok(!news.sameStory(['파리부'], ['bybit']));
});

test('코인 사고: 해명, 뒷이야기, 의견은 걸리지 않는다 (2026-12-18~23 실제 제목)', () => {
  for (const t of [
    '사로스 "이상활동 의혹 해킹 아니다...컨트랙트 업그레이드 작업"', '나비 프로토콜 "수이 카이 파이낸스 해킹 피해 없어… 정상 운영"', '칠리즈 "튀르키예 거래소 해킹 의혹에도 체인 보안 이상 없어"',
    '도지코인, 제3자 브리지 해킹 주의…공식 브리지 없어', '옵티미즘, 바이낸스 해킹 피해 4423만 OP 반환안 투표 진행', '아비트럼 보안위원회, 바이낸스 해킹 때 동결했던 $790만 ARB 바이낸스 입금',
    '갤럭시리서치 “콜드카드 취약점 악용 $1.18억 BTC 탈취”', '보안업체, 아이폰 이용자 대상 암호화폐 지갑·SNS 계정 탈취 공격 포착', 'Brazil’s Mercado Bitcoin Reopens Crypto Withdrawals Six Weeks After Hack',
  ]) assert.ok(!keys(t).includes('코인 업계|코인 사고'), t);
  for (const t of ['솔 스트래티지, $403만 SOL 추가 매도', '하이퍼리퀴드, 올해 $6.44억 규모 HYPE 바이백', '피터 시프 "스트래티지, 파산 피하려면 BTC 매각 후 ETF 전환해야"'])
    assert.ok(!keys(t).some((k) => /보유분 매도|주요 소식/.test(k)), t);
});

/* ---------- 밑바탕 ---------- */

test('시간대: 서머타임과 자정을 넘는 구간', () => {
  assert.equal(et(T('2026-12-22T18:03:00Z')).hhmm, '13:03');
  assert.equal(et(T('2026-07-22T17:03:00Z')).hhmm, '13:03');
  assert.equal(kst(T('2026-12-22T15:00:00Z')).hhmm, '00:00');
  assert.equal(toMins('01:00 PM'), 780);
  assert.equal(toMins('11:30 AM'), 690);
  assert.equal(within({ mins: 30 }, '23:00', '07:00'), true);
  assert.equal(within({ mins: 720 }, '23:00', '07:00'), false);
  assert.equal(within({ mins: 419 }, '00:00', '07:00'), true);
});

test('RSS: CDATA, 특수문자, Atom, 시간대 없는 날짜', () => {
  assert.equal(plain('<![CDATA[S&amp;P, <b>엔비디아</b> &#8216;AA-&#8217;]]>'), 'S&P, 엔비디아 ‘AA-’');
  const atom = parseFeed('<feed><title>A</title><entry><title>T</title><link rel="alternate" href="https://x.com/a?b=1&amp;c=2"/><updated>2026-12-22T17:00:00Z</updated></entry></feed>');
  assert.deepEqual(atom.items, [{ title: 'T', url: 'https://x.com/a?b=1&c=2', at: T('2026-12-22T17:00:00Z') }]);
  assert.equal(parseDate('2026-12-23 07:27:38'), T('2026-12-22T22:27:38Z'));
  assert.equal(parseDate('Wed, 23 Dec 2026 07:27:38 +0900'), T('2026-12-22T22:27:38Z'));
  assert.throws(() => parseFeed('<html>차단</html>'), /RSS가 아닌/);
});

test('EUC-KR 응답도 읽는다', () => {
  const buf = Buffer.concat([Buffer.from('<?xml version="1.0" encoding="euc-kr"?><t>'), Buffer.from([0xbb, 0xef, 0xbc, 0xba]), Buffer.from('</t>')]);
  assert.match(decode(buf), /<t>삼성<\/t>/);
});

test('텔레그램: 꾸밈 글자를 안전하게 바꾸고, 긴 글은 나누고, 오류에 토큰을 남기지 않는다', async () => {
  assert.equal(render({ icon: '🗞', title: 'S&P <b>', lines: ['a<c'], url: 'https://x.com/?a=1&b="2"', source: '원문', at: null }), '🗞 <b>S&amp;P &lt;b&gt;</b>\na&lt;c\n<a href="https://x.com/?a=1&amp;b=&quot;2&quot;">원문</a>');
  assert.equal(esc('<'), '&lt;');
  const many = Array.from({ length: 60 }, (_, i) => ({ icon: '•', title: `알림 ${i} ${'가'.repeat(100)}`, lines: [], source: 's' }));
  const parts = pack(many).map(compose);
  assert.ok(parts.length > 1 && parts.every((p) => p.length <= 4096 && p.endsWith('#속보 #봇점검')));
  assert.match(compose([{ src: 'auctions', icon: '•', title: 'a', source: 's' }, { src: 'news', icon: '•', title: 'b', source: 's' }]), /\n\n#속보 #국채입찰 #뉴스$/);
  assert.ok(compose([{ src: 'news', icon: '•', title: '가'.repeat(9000), source: 's' }]).length <= 4096);
  const seen = [];
  const reply = [400, 200];
  await sendTelegram({
    token: '123:abc', chat: '42', text: '<b>S&amp;P</b>', silent: true, sleep: noSleep,
    fetchImpl: async (u, init) => { seen.push(JSON.parse(init.body)); const s = reply.shift(); return new Response(JSON.stringify({ ok: s === 200 }), { status: s }); },
  });
  assert.equal(seen[0].parse_mode, 'HTML');
  assert.equal(seen[1].text, 'S&P');
  assert.equal(seen[1].disable_notification, true);
  await assert.rejects(sendTelegram({ token: '123:abc', chat: '42', text: 'x', sleep: noSleep, fetchImpl: async () => { throw Object.assign(new TypeError('https://api.telegram.org/bot123:abc 실패'), { cause: { code: 'ENOTFOUND' } }); } }), (e) => e.message === 'TELEGRAM_NETWORK');
  await assert.rejects(sendTelegram({ token: '123:abc', chat: '42', text: 'x', sleep: noSleep, fetchImpl: async () => new Response('{"ok":false}', { status: 403 }) }), /TELEGRAM_HTTP_403/);
});

test('텔레그램: 답이 늦으면 다시 보내지 않고, 닿지 않은 것이 확실할 때만 다시 보낸다 (2026-12-30 같은 글이 거듭 온 일)', async () => {
  const go = async (fetchImpl) => {
    let n = 0;
    const e = await sendTelegram({ token: '123:abc', chat: '42', text: 'x', sleep: noSleep, fetchImpl: async () => fetchImpl(++n) }).then(() => null, (x) => x.message);
    return [n, e];
  };
  const fail = (code) => { throw Object.assign(new TypeError('fetch failed'), { cause: { code } }); };
  assert.deepEqual(await go(() => { throw new DOMException('시간 초과', 'TimeoutError'); }), [1, 'TELEGRAM_NO_REPLY']);
  assert.deepEqual(await go(() => fail('ECONNRESET')), [1, 'TELEGRAM_NO_REPLY']);
  assert.deepEqual(await go(() => new Response('', { status: 504 })), [1, 'TELEGRAM_NO_REPLY']);
  assert.deepEqual(await go(() => fail('UND_ERR_CONNECT_TIMEOUT')), [3, 'TELEGRAM_NETWORK']);
  assert.deepEqual(await go((n) => (n < 2 ? fail('ENOTFOUND') : new Response('{"ok":true}'))), [2, null]);
  assert.deepEqual(await go(() => new Response('깨진 본문')), [1, null]);
});
