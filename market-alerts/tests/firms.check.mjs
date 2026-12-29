// 기업 사고 속보. 제목과 시각은 2026-12-22~29의 실제 자료.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as newsSource from '../sources/news.mjs';
import { firmEvent, firmItems, firmList } from '../lib/firms.mjs';
import { buzzItems } from '../lib/themes.mjs';
import { translateItems } from '../lib/translate.mjs';
import { parseConfig, parseNews } from '../lib/config.mjs';
import { channel } from './helpers.mjs';

const T = Date.parse;
const M = 60_000;
const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const news = parseNews(read('news.json'));
const firms = firmList(news.targets);
const at = (hm) => T(`2026-12-29T${hm}:00+09:00`);
const GOOGLE = [
  ['마켓피드', 'GOOGLE: UNAUTHORIZED EXFILTRATION FROM A TESTING ENVIRONMENT. SECURITY TEAMS SAW CYBER INTRUSION DEC. 24TH AND 25TH $GOOGL ...', '23:14', '뉴스'],
  ['파이낸셜주스', 'Google: On December 24th and 25th, 2026, Google experienced a cyber intrusion into a standalone cloud testing environment hosting Gemini models $GOOGL| FJ', '23:14', '뉴스'],
  ['마켓피드', 'GOOGLE SAYS NO CUSTOMER OR TRAINING DATA ACCESSED ...', '23:16', '뉴스'],
  ['인베스팅', 'Google says attacker stole code of two Gemini AI models in testing environment breach', '23:30', '뉴스'],
  ['스톡허브', '구글, 제미나이 AI 모델 코드 유출 사고 발생', '23:32', '기업'],
].map(([o, title, hm, use]) => ({ o, title, use, url: null, at: at(hm) }));

test('구글 제미나이 코드 유출: 23:15 실행에서 바로, 그 뒤로는 되풀이하지 않는다', () => {
  const stories = [];
  const run = (hm) => firmItems({ now: at(hm), titles: GOOGLE.filter((x) => x.at <= at(hm)), stories, firms, room: 5 });
  const r = run('23:15');
  assert.equal(r.length, 1);
  assert.equal(r[0].title, '구글 해킹·유출');
  assert.match(r[0].lines[1], /매체 2곳/);
  for (const hm of ['23:20', '23:35', '23:50']) assert.equal(run(hm).length, 0, hm);
  // 우리말 제목이 있으면 그것을 쓴다
  assert.equal(firmItems({ now: at('23:35'), titles: GOOGLE, stories: [], firms, room: 5 })[0].title, GOOGLE[4].title);
  // 화제 규칙도 같은 일을 다시 알리지 않는다
  const ko = ['연합뉴스', '이데일리', '한국경제', '매일경제'].map((o) => ({ o, title: '구글 "제미나이 모델 코드 해커가 유출"…수사기관과 공조', url: null, at: at('23:40') }));
  const dup = (t) => stories.some((s) => s.k === firmEvent(t, firms, { loose: true })?.k);
  assert.equal(buzzItems({ now: at('23:45'), titles: ko, stories: [], room: 5 }).length, 1);
  assert.equal(buzzItems({ now: at('23:45'), titles: ko, stories: [], room: 5, dup }).length, 0);
});

test('번역이 거절돼도 기다리지 않고 바로 보낸다', async () => {
  const [x] = firmItems({ now: at('23:15'), titles: GOOGLE.slice(0, 2), stories: [], firms, room: 5 });
  const no = await translateItems([x], { json: async () => { throw new Error('막힘'); } });
  assert.equal(no.wait.length, 0);
  assert.equal(no.ready[0].title, '구글 해킹·유출');
  assert.match(no.ready[0].lines.join('\n'), /EXFILTRATION[\s\S]*원문으로 보냅니다/);
  const ok = await translateItems([x], { json: async () => ({ responseStatus: 200, responseData: { translatedText: '구글: 시험 환경에서 무단 유출' } }) });
  assert.match(ok.ready[0].lines.join('\n'), /무단 유출[\s\S]*자동 번역/);
});

test('일어난 일만 고르고 우려·전망·부인·비유는 뺀다', () => {
  const k = (t) => firmEvent(t, firms)?.k ?? firmEvent(t, firms)?.event ?? null;
  assert.equal(k('NISSAN NORTH AMERICA RECALLS 196,617 VEHICLES IN THE U.S., NHTSA SAYS ...'), '닛산|리콜·결함');
  assert.equal(k("JUST IN: MICROSOFT'S XBOX LIVE SUFFERS MAJOR OUTAGE, LEAVING MANY USERS UNABLE TO SIGN IN"), '마이크로소프트|생산·서비스 중단');
  assert.equal(k('네덜란드 법원, 메타 스마트안경 판매 금지 명령'), '메타|수사·제재·소송');
  assert.equal(k('[단독] 삼성전자도 협력사 해킹에 사내 클라우드 뚫렸다…개인정보위 조사 착수'), '삼성전자|해킹·유출');
  assert.equal(k('JUST IN: BANK OF CYPRUS HIT BY CYBERATTACK, SUSPENDS WEB BANKING AND OTHER SERVICES.'), '해킹·유출');
  for (const t of ['코인베이스 해킹에 거래소 보안 우려 재점화', '중국 대형은행, AI 해킹 대응 위해 2027년 보안 예산 10~15% 증액', "China's foreign minister: we denounce all blatant breaches of international law", 'GOOGLE SAYS NO CUSTOMER OR TRAINING DATA ACCESSED', '[단독] 비밀번호 안 털려도 해킹당한다…MS 서버 악성파일 320배 폭증', '골드만삭스, 스페이스X 투자매력 긍정 평가']) assert.equal(k(t), null, t);
});

test('이름이 다른 사고는 따로 알리고, 상한이 차면 알렸다고 적지 않는다', () => {
  const t = [['JUST IN: BANK OF CYPRUS HIT BY CYBERATTACK, SUSPENDS WEB BANKING AND OTHER SERVICES. ...', '01:40'], ["JUST IN: EUROPE'S SECOND-LARGEST TELECOM COMPANY 'VODAFONE' HIT BY CYBERATTACK. ...", '02:14']].map(([title, hm]) => ({ o: '마켓피드', use: '뉴스', title, url: null, at: at(hm) }));
  const stories = [];
  assert.equal(firmItems({ now: at('01:45'), titles: t.slice(0, 1), stories, firms, room: 5 }).length, 1);
  assert.equal(firmItems({ now: at('02:15'), titles: t, stories, firms, room: 5 }).length, 1);
  const s = [];
  firmItems({ now: at('02:15'), titles: t, stories: s, firms, room: 0 });
  assert.equal(s.length, 0);
});

test('뉴스 출처 전체: 켠 첫 실행은 기준선, 그 뒤 새 사고만 한 번', async () => {
  const cfg = parseConfig(read('config.json'));
  cfg.news = { ...news, feeds: news.feeds.filter((f) => ['마켓피드', '스톡허브'].includes(f.outlet)) };
  const posts = { marketfeed: [[1, at('22:50'), 'NISSAN NORTH AMERICA RECALLS 196,617 VEHICLES IN THE U.S., NHTSA SAYS ...']], stockhubkr: [[1, at('22:50'), '[PR Newswire] 옛 글']] };
  const http = { changed: async (u) => channel(u.split('/').at(-1), posts[u.split('/').at(-1)]) };
  const sst = {};
  const run = (hm) => newsSource.check({ now: at(hm), cfg, sst, http }).then((r) => r.items.map((x) => x.title));
  assert.deepEqual(await run('23:00'), []);
  assert.deepEqual(await run('23:05'), []);
  posts.marketfeed.push([2, at('23:14'), GOOGLE[0].title]);
  assert.deepEqual(await run('23:15'), ['구글 해킹·유출']);
  posts.stockhubkr.push([2, at('23:32'), '[Google] 구글, 제미나이 AI 모델 코드 유출 사고 발생']);
  assert.deepEqual(await run('23:35'), []);
});
