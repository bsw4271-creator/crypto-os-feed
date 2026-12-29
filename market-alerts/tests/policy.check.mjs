// 정부 조치 속보와 미국 관보. 제목·문서·시각은 2026-12-22~28의 실제 자료.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as fedreg from '../sources/fedreg.mjs';
import * as newsSource from '../sources/news.mjs';
import { isPolicy, policyItems } from '../lib/themes.mjs';
import { parseConfig, parseNews } from '../lib/config.mjs';
import { SOURCES, freshState, tick } from '../run.mjs';
import { channel } from './helpers.mjs';

const T = Date.parse;
const M = 60_000;
const WIRE = 'US REMOVES CHANGXIN MEMORY TECHNOLOGIES FROM CHINA 1260H LIST.';
const HUB = '미국, 창신메모리테크놀로지스를 중국 1260H 목록에서 제외.';
const DOC = { title: 'Removal of Designated Chinese Military Company ', document_number: '2026-26493', type: 'Notice', agency_names: ['Defense Department'], filed_at: '2026-12-28T08:45:00.000-05:00', html_url: 'https://www.federalregister.gov/public-inspection/2026-26493/removal-of-designated-chinese-military-company', raw_text_url: 'https://www.federalregister.gov/public-inspection/raw_text/202/626/493.txt' };
const BODY = 'has decided to delist the following entity from the list of “Chinese military companies” in accordance with section 1260H, without prejudice to relisting the entity on additional or supplementary grounds: ChangXin Memory Technologies, Inc. (CXMT) • The Deputy Secretary of Defense has determined that CXMT should be removed from the most recent Section 1260H List that was announced in the Federal Register on June 10, 2026, in compliance with the August 18, 2026, decision issued by the United States Court of Appeals for the District of Columbia Circuit in Hesai Technology Co., Ltd. v. Department of Defense. The entity delisted from the list of “Chinese military companies” is also identified in Mandarin.';

test('정부가 한 조치만 고르고 발언·전망·시황은 뺀다', () => {
  for (const t of [WIRE, HUB, 'TRUMP IMPOSES 100% TARIFF ON U.S. ANTHRACITE COAL IMPORTS', 'HOUSE PASSES AI CHIP EXPORT CONTROLS BILL, SENDING IT TO TRUMP', 'CONGO LIFTS TEMPORARY EXPORT RESTRICTIONS FOR SOME COPPER FIRMS – BBG', '중국, 핵심 연료전지 부품 수입 관세 인하 계획 - 신화통신 보도', '[속보] 美재무 "중국과 무역휴전 내년 7월10일까지 6개월 연장합의"']) assert.equal(isPolicy(t), true, t);
  for (const t of ['CHINA WEIGHS RARE EARTH EXPORT CURBS', '트럼프 대통령, 중국 대상 첨단 AI 반도체 수출 제한이 3차 세계대전으로 이어질 수 있다고 경고', '중국 외교부, 미국 수출통제 법안에 대해: "이 법은 양국 관계에 타격을 줄 것"', '프리마켓, AI 반도체 법안 우려에 미국 반도체 하락', '마이크론, 하락 폭 빠르게 확대…5% 하락']) assert.equal(isPolicy(t), false, t);
});

test('속보 채널 한 곳이면 바로, 우리말 제목으로 한 번만 (2026-12-28 창신메모리)', () => {
  const now = T('2026-12-28T22:50:00+09:00');
  const t = [{ o: '마켓피드', use: '뉴스', title: WIRE, at: now - M }, { o: '스톡허브', use: '정책', title: HUB, at: now - M }];
  const stories = [];
  const r = policyItems({ now, titles: t, stories, room: 5 });
  assert.deepEqual(r.map((x) => x.title), [HUB]);
  assert.match(r[0].lines.join('\n'), /한 곳 보도[\s\S]*국방부와 직접 계약[\s\S]*중국 D램 업체/);
  assert.equal(policyItems({ now: now + 5 * M, titles: t, stories, room: 5 }).length, 0);
  assert.equal(policyItems({ now, titles: t.slice(0, 1), stories: [], room: 5 }).length, 1);
  // 일반 언론사 한 곳의 보통 기사는 기다린다
  assert.equal(policyItems({ now, titles: [{ ...t[1], o: '이데일리' }], stories: [], room: 5 }).length, 0);
  // 상한이 차서 못 보낸 것은 알렸다고 적지 않는다
  const s = [];
  policyItems({ now, titles: t, stories: s, room: 0 });
  assert.equal(s.length, 0);
});

test('스톡허브: 머리말 글은 정책에, 다른 매체를 옮긴 글은 기업 사고에만 쓴다', async () => {
  const cfg = parseConfig(readFileSync(new URL('../config.json', import.meta.url), 'utf8'));
  const all = parseNews(readFileSync(new URL('../news.json', import.meta.url), 'utf8'));
  cfg.news = { ...all, feeds: all.feeds.filter((f) => f.outlet === '스톡허브') };
  const now = T('2026-12-28T13:45:00Z');
  let posts = [[1, now - 20 * M, '[StockHub 해외속보] 옛 글']];
  const http = { changed: async () => channel('stockhubkr', posts) };
  const sst = {};
  await newsSource.check({ now, cfg, sst, http });
  posts = [...posts, [2, now + 4 * M, `[StockHub 해외속보] ${HUB}`], [3, now + 4 * M, '[연합뉴스] 美, 철강 관세 인상 승인']];
  const r = await newsSource.check({ now: now + 5 * M, cfg, sst, http });
  assert.deepEqual(r.items.map((x) => [x.title, x.tag]), [[HUB, '정책']]);
  assert.equal(sst.all.find((x) => /철강/.test(x.title)).use, '기업');
});

test('관보: 시장에 닿는 문서만 고른다', () => {
  const k = (title, agency, type = 'Notice') => fedreg.judge({ title, agency_names: [agency], type })?.kind ?? null;
  assert.equal(k(DOC.title, 'Defense Department'), '1260H-out');
  assert.equal(k('Notice of Designation of Chinese Military Companies', 'Defense Department'), '1260H-in');
  assert.equal(k('Additions and Revisions to the Entity List', 'Industry and Security Bureau', 'Rule'), 'entity');
  assert.equal(k('Implementation of Certain Controls on Critical Quantum and Semiconductor Technologies', 'Industry and Security Bureau', 'Rule'), 'text');
  for (const [t, a] of [['Certain Steel Products From China: Antidumping Duty Administrative Review', 'International Trade Administration'], ['Order Temporary Denial of Export Privileges', 'Industry and Security Bureau'], ['Agency Information Collection Activities', 'Defense Department'], ['Foreign-Trade Zone 12', 'Foreign-Trade Zones Board']]) assert.equal(k(t, a), null, t);
});

test('관보: 처음에는 기준선만, 새 문서는 회사 이름을 본문에서 뽑아 알린다', async () => {
  let results = [];
  const http = { json: async () => ({ results }), text: async () => BODY };
  const sst = {};
  const now = T('2026-12-28T13:40:00Z');
  results = [{ ...DOC, document_number: 'old' }];
  assert.equal((await fedreg.check({ now, sst, http })).items.length, 0);
  results = [...results, DOC];
  const { items } = await fedreg.check({ now: now + 6 * M, sst, http });
  assert.deepEqual(items.map((x) => x.title), ["창신메모리(CXMT), 미 국방부 '중국 군사기업' 명단(1260H)에서 제외"]);
  assert.match(items[0].lines.join(' '), /중국 D램 업체/);
  assert.doesNotMatch(items[0].lines.join(' '), /Hesai/); // 까닭에 적힌 판례 이름
  assert.deepEqual(fedreg.companies(BODY.replace('(CXMT) •', '(CXMT) • Yangtze Memory Technologies Co., Ltd. (YMTC) •')), ['CXMT', 'YMTC']);
  assert.equal((await fedreg.check({ now: now + 12 * M, sst, http })).items.length, 0);
  // 본문을 못 읽어도 소식은 보낸다
  results = [...results, { ...DOC, document_number: 'x' }];
  const r = await fedreg.check({ now: now + 18 * M, sst, http: { ...http, text: async () => { throw new Error('막힘'); } } });
  assert.match(r.items[0].title, /^중국 기업, 미 국방부/);
});

test('관보와 속보 채널이 같은 일을 알리면 한 번만 보낸다', async () => {
  const cfg = parseConfig(readFileSync(new URL('../config.json', import.meta.url), 'utf8'));
  const all = parseNews(readFileSync(new URL('../news.json', import.meta.url), 'utf8'));
  cfg.news = { ...all, feeds: all.feeds.filter((f) => f.outlet === '스톡허브') };
  for (const s of SOURCES) cfg.on[s.id] = ['fedreg', 'news'].includes(s.id);
  const go = async (docAt, hubAt) => {
    const start = T('2026-12-28T13:40:00Z');
    const st = freshState(start);
    const sent = [];
    for (let m = 0; m <= 20; m += 5) {
      const now = start + m * M;
      const http = { json: async () => ({ results: m >= docAt ? [DOC] : [{ ...DOC, title: 'Meeting', document_number: 'a' }] }), text: async () => BODY, changed: async () => channel('stockhubkr', [[1, start - 9 * M, '[StockHub 해외속보] 옛 글'], ...(m >= hubAt ? [[2, start + hubAt * M, `[StockHub 해외속보] ${HUB}`]] : [])]) };
      await tick({ clock: () => now, cfg, st, http, send: async (x) => sent.push(x), log: () => {} });
    }
    return sent.map((x) => JSON.stringify(x)).filter((x) => /1260H/.test(x)).length;
  };
  assert.equal(await go(5, 5), 1);
  assert.equal(await go(5, 10), 1);
  assert.equal(await go(10, 5), 1);
});
