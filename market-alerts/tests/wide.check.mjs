// 낱말 목록 없이 찾는 규칙들의 시험. 제목과 숫자는 2026-12-21~24의 실제 자료.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buzzItems, foreignItems, foreignTheme, stockOf, themeItems, themeOf } from '../lib/themes.mjs';
import { splitPosts } from '../lib/channel.mjs';
import { parseDate } from '../lib/xml.mjs';
import { translateItems } from '../lib/translate.mjs';
import * as filings from '../sources/filings.mjs';
import * as overseas from '../sources/overseas.mjs';
import { channel } from './helpers.mjs';

const T = Date.parse;
const M = 60_000;

test('테마: 정해 둔 낱말 없이 테마 이름을 뽑는다', () => {
  const name = (t) => themeOf(t)?.name ?? null;
  assert.equal(name('[특징주] 美, 대중국 반도체 수출통제 강화…유니온머티리얼 등 희토류株 급등'), '희토류');
  assert.equal(name('[특징주] 아마존 원전 투자·국제유가 급등에 원전·에너지株 강세'), '원전·에너지');
  assert.equal(name('[특징주] 스페이스X 관련주 강세⋯아주IB 18%·미래에셋벤처 6%↑'), '스페이스X');
  assert.equal(name('[특징주] 건설주, 공공기관 지방이전에 일제히 강세'), '건설');
  assert.equal(name('[특징주] 원숭이 관련주 급등'), '원숭이');
  for (const t of ['코스피 5200선 회복…반도체 주춤에도 원전·방산株 강세[fn 마감시황]', '日 증시, 반도체주 약세에 일제히 하락…닛케이 1.34%↓', '美 기술주 강세에 삼전닉스 동반 1%대 상승 출발[핫스탁]', '반도체 수출통제 강화에 관련주 약세']) assert.equal(name(t), null, t);
});

test('급등주: 20%가 넘거나 상한가일 때만, 상장 첫날은 뺀다', () => {
  assert.equal(stockOf('[특징주] 그린광학, 美 국방부 사이버보안 요건 충족에 23% 급등').name, '그린광학');
  assert.equal(stockOf('[특징주] 리브스메드, 수술로봇 연내 허가 불투명해지자 26% 급락').down, true);
  for (const t of ['[특징주] 한화에어로, 국방비 증액 기대ㆍ공급계약에 4%대 강세', '올해 마지막 IPO 제논, 코스닥 상장 첫날 장중 148% 급등 [종목 NOW]', '초고수들, 이번엔 희토류…30% 급등한 LS에코에너지 대거 사들여']) assert.equal(stockOf(t), null, t);
});

test('테마·급등주: 같은 테마는 20시간, 같은 종목은 사흘에 한 번', () => {
  const told = [];
  const at = T('2026-12-23T00:33:00Z');
  const run = (title, now) => themeItems({ now, titles: [{ o: 'x', title, url: null, at: now }], told, room: 9 }).length;
  assert.equal(run('[특징주] 유니온머티리얼 등 희토류株 급등', at), 1);
  assert.equal(run('[특징주] 美 대중 반도체 규제 여파에 희토류株 연일 강세', at + 20 * M), 0);
  assert.equal(run('[특징주] 비트맥스, 비트코인 전량 매각 소식에 30%↑', at), 1);
  assert.equal(run('비트맥스, 3거래일 연속 상한가…비트코인 전량 매각 영향', at + 24 * 60 * M), 0);
  assert.equal(run('[특징주] 美 희토류주 강세에 희토류株 급등', at + 21 * 60 * M), 1);
});

test('화제: 여러 매체가 함께 쓰면 한 번, 영어와 한국어도 한 이야기로 묶는다', () => {
  const now = T('2026-12-23T21:05:00Z');
  const mk = (o, title, m) => ({ o, title, url: 'https://example.com/', at: now - m * M });
  const t = [
    mk('뉴시스', '[속보] 美재무 "미중 무역휴전 6개월 연장…내년 7월10일까지"', 9), mk('연합뉴스', '[속보] 베선트 "미중, 무역휴전 6개월 연장 합의"', 8),
    mk('마켓피드', 'U.S. AND CHINA EXTEND TRADE TRUCE BY SIX MONTHS TO JULY 2027', 13),
  ];
  const stories = [];
  assert.equal(buzzItems({ now, titles: t.slice(0, 2), stories, room: 9 }).length, 0);
  const r = buzzItems({ now, titles: t, stories, room: 9 });
  assert.equal(r.length, 1);
  assert.match(r[0].title, /무역휴전/);
  assert.equal(buzzItems({ now: now + 60 * M, titles: [...t, mk('이데일리', '미중 무역휴전 6개월 연장…나스닥 상승', -50)], stories, room: 9 }).length, 0);
  const dull = ['연합뉴스', '세계일보', '이투데이', '매일경제', '뉴시스'].map((o, i) => mk(o, 'NH농협생명 차기 대표에 백남성 농협중앙회 대외협력실장 내정', i));
  assert.equal(buzzItems({ now, titles: dull, stories: [], room: 9 }).length, 0);
});

test('해외 특징주: 중국어·일본어 테마 기사와 10% 넘게 움직인 영어 제목', () => {
  assert.equal(foreignTheme('港股异动 | CRO概念股涨幅居前 昭衍新药(06127)涨超7% 机构看好AI助力CXO突破人效瓶颈'), 'zh');
  assert.equal(foreignTheme('中国の「報復」警戒でレアアース関連株が急騰、日本の大手も一時12%高'), 'ja');
  assert.equal(foreignTheme('Nissan shares jump 14% on report of engine tie-up talks with Toyota'), 'en');
  for (const t of ['港股异动 | 先健科技(01302)涨近4% 自研Ankura Chimney主动脉覆膜支架系统获欧盟CE MDR认证', '亞股收市 | 中美貿易協議延長 科技股走高 日經指數收漲', '日経平均は782円高、寄り後は上げ幅拡大', 'Nokia shares climb 3.1%', 'Beam Therapeutics surged 63% after InvestingPro’s undervalued call', '코스피 급등']) assert.equal(foreignTheme(t), null, t);
  const told = []; const now = T('2026-12-24T02:55:00Z');
  const two = ['港股异动 | CRO概念股涨幅居前 昭衍新药(06127)涨超7%', '港股異動 | CRO概念股漲幅居前 昭衍新藥(06127)漲超7%'].map((title) => ({ o: 'x', title, url: null, at: now }));
  assert.equal(foreignItems({ now, titles: two, told, room: 9 }).length, 1);
});

test('번역: 외국어 제목만 옮기고, 거절되면 다음 실행까지 두었다가 세 번째에는 원문으로 보낸다', async () => {
  const items = [{ title: 'Nissan shares jump 13% ...', lines: [], tr: true }, { title: '한글 제목', lines: [], tr: true }, { title: 'BTC', lines: [] }];
  const good = { json: async (u) => (assert.match(u, /13%25&langpair=en\|ko/), { responseStatus: 200, responseData: { translatedText: '닛산 주가 13% 급등' } }) };
  const full = { json: async () => ({ responseStatus: 429, responseData: { translatedText: 'MYMEMORY WARNING: YOU USED ALL AVAILABLE FREE TRANSLATIONS FOR TODAY.' } }) };
  const a = await translateItems(items, good);
  assert.deepEqual(a.ready.map((x) => x.title), ['닛산 주가 13% 급등', '한글 제목', 'BTC']);
  assert.deepEqual(a.wait, []);
  const b = await translateItems(items, full);
  assert.deepEqual([b.ready.length, b.wait.length], [2, 1]);
  assert.equal((await translateItems(b.wait, good)).ready[0].title, '닛산 주가 13% 급등');
  const c = await translateItems(b.wait, full);
  const d = await translateItems(c.wait, { json: async () => { throw new Error('막힘'); } });
  assert.deepEqual([d.wait.length, d.ready[0].title], [0, 'Nissan shares jump 13% ...']);
});

test('채널 글 하나에 제목이 여러 개면 나눈다', () => {
  const p = { id: 'c/1', title: 'A', text: ['A', 'https://a.example/1', 'B', 'https://b.example/2'], url: 'https://t.me/c/1', at: 1 };
  assert.deepEqual(splitPosts([p]).map((x) => [x.title, x.url]), [['A', 'https://a.example/1'], ['B', 'https://b.example/2']]);
  assert.equal(splitPosts([{ ...p, text: ['A', '본문'] }]).length, 1);
});

const filing = (cap, report, ...rest) => [`2026.12.24 10:58:00`, `기업명: 파두(시가총액: ${cap}) A440110`, `보고서명: ${report}`, ...rest];
test('전 종목 공시: 회사 크기에 비해 큰 것만', () => {
  assert.equal(filings.eok('1조 9,190억'), 19190);
  assert.equal(filings.judge(filing('1조 6,771억', '단일판매ㆍ공급계약체결', '계약상대 : 해외 Nand Flash Memory 제조사', '계약금액 : 472억', '매출대비 : 51.11%')).title, '파두 공급계약 472억: 매출의 51.11%');
  assert.equal(filings.judge(filing('667억', '단일판매ㆍ공급계약체결', '계약금액 : 3억', '매출대비 : 134.97%')), null);
  assert.equal(filings.judge(filing('1조 9,190억', '단일판매ㆍ공급계약체결', '계약금액 : 310억', '매출대비 : 6.8%')), null);
  assert.equal(filings.judge(filing('11조 1,154억', '주식소각결정', '예정금액 : 8,150억', '시총대비 : 7.42%')).title, '파두 자사주 소각: 시총의 7.42%');
  assert.equal(filings.judge(filing('707억', '최대주주변경', '변경사유 : 기존 최대주주와 특수관계인간 증여/수증에 따른 최대주주의 변경')), null);
  assert.equal(filings.judge(filing('4,221억', '투자판단관련주요경영사항', '제목 : 위식도역류질환 치료제 큐라잔정 한국 품목허가 신청')), null);
  assert.equal(filings.judge(['단기과열/투자경고 종목 현황', '종목명 : 스피어']), null);
});

test('전 종목 공시: 처음에는 기준선만, 그다음부터 새 글만', async () => {
  const now = T('2026-12-24T02:00:00Z');
  const html = (n) => channel('darthacking', Array.from({ length: n }, (_, i) => [i + 1, now, filing('1조 6,771억', '단일판매ㆍ공급계약체결', '계약금액 : 472억', '매출대비 : 51.11%').join('<br/>')]));
  const sst = {};
  assert.equal((await filings.check({ now, sst, http: { text: async () => html(3) } })).items.length, 0);
  assert.equal((await filings.check({ now, sst, http: { text: async () => html(4) } })).items.length, 1);
});

const page = (rows) => `<table><tr>${['No.', 'Symbol', 'Company Name', 'Market Cap', 'Stock Price', '% Change', 'Revenue'].map((x) => `<th><!--[-1-->${x}<!--]--></th>`).join('')}</tr>${rows.map((r, i) => `<tr><td>${i + 1}</td>${r.map((x) => `<td><!--[0--> ${x} <!--]--></td>`).join('')}</tr>`).join('')}</table>`;
const quiet = [['7203', 'Toyota Motor Corporation', '42.04T', '3,583', '-0.33%', '53T']];
test('해외 급등주: 2026-12-23 도쿄의 신일본과학(+13.72%)을 잡는다', async () => {
  const sst = {};
  let rows = quiet;
  const http = { text: async (u) => page(u.endsWith('exchange/') ? rows : []) };
  const at = (h) => T(`2026-12-23T${h}:00Z`);
  const run = (h) => overseas.check({ now: at(h), sst, http });
  assert.equal((await run('01:00')).items.length, 0);
  rows = [...quiet, ['2395', 'Shin Nippon Biomedical Laboratories, Ltd.', '57.62B', '1,384', '13.72%', '30B'], ['9999', 'Tiny Co., Ltd.', '4.1B', '100', '29%', '1B']];
  const r = await run('05:40');
  const jp = r.items.find((x) => x.key.startsWith('JP'));
  assert.match(jp.title, /일본 급등락: Shin Nippon Biomedical Laboratories \+13\.7%/);
  assert.equal(jp.lines[0], 'Shin Nippon Biomedical Laboratories(2395) +13.7% · 시총 576억 엔');
  assert.equal(jp.lines.length, 2);
  assert.equal((await run('05:50')).items.filter((x) => x.key.startsWith('JP')).length, 0);
});

test('해외 급등주: 휴장일에 어제 등락률을 다시 알리지 않는다', async () => {
  const sst = {};
  const rows = [...quiet, ['7201', 'Nissan Motor Co., Ltd.', '998.22B', '400', '11.58%', '12T']];
  let list = quiet;
  const http = { text: async () => page(list) };
  const go = (t) => overseas.check({ now: T(t), sst, http }).then((r) => r.items.filter((x) => x.key.startsWith('JP')).length);
  assert.equal(await go('2026-12-24T01:00:00Z'), 0);
  list = rows;
  assert.equal(await go('2026-12-24T01:10:00Z'), 1);
  assert.equal(await go('2026-12-25T01:10:00Z'), 0);
});

test('시각: 시간대가 없는 날짜는 한국 시간, 인베스팅은 세계 표준시로 읽는다', () => {
  assert.equal(parseDate('2026-12-24 02:51:00'), T('2026-12-23T17:51:00Z'));
  assert.equal(parseDate('2026-12-24 02:51:00', true), T('2026-12-24T02:51:00Z'));
  assert.equal(parseDate('Thu, 24 Dec 2026 02:51:00 GMT', true), T('2026-12-24T02:51:00Z'));
});
