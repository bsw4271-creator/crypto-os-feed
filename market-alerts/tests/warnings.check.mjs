// 코인 보안 경고. 제목과 시각은 2026-12-17~2027-01-01의 실제 글.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as newsSource from '../sources/news.mjs';
import { warningItems, warningOf } from '../lib/warnings.mjs';
import { translateItems } from '../lib/translate.mjs';
import { parseConfig, parseNews } from '../lib/config.mjs';
import { channel } from './helpers.mjs';

const T = Date.parse;
const TORNADO = '이더리움 연구원 “토네이도캐시 등 수일 내 자금 탈취 가능성…출금 권고”';
const BUTTER = '체인바운티, 버터네트워크 약 $420만 탈취 추적…승인 철회 권고';
const EN = 'Ethereum researcher urges privacy protocol withdrawals, warns $500M at risk';

test('할 일이 있는 경고와 드러난 취약점만 고른다', () => {
  for (const t of [TORNADO, BUTTER, EN, '렛저 비트코인 앱 취약점 수정…구버전 탭루트 송금자 자금 이동 권고', 'Justin Drake Urges Tornado Cash, RAILGUN and Privacy Pools Users to Withdraw Over $500M at Risk']) assert.equal(warningOf(t), 'act', t);
  for (const t of ['아이폰 악성코드, 메타마스크 등 암호화폐 지갑 150여 종 겨냥', '구글, 암호화폐 탈취 가능성 대응 크롬 긴급 패치 진행', '프랑켄코인, 0x 프로토콜 취약점으로 72개 주소 위험 노출']) assert.equal(warningOf(t), 'risk', t);
  for (const t of ['갤럭시리서치 “콜드카드 취약점 악용 $1.18억 BTC 탈취”', '양자컴퓨터 공격에 취약한 BTC 비중 27.1%...역대 최저', '아스타, 프런티어 취약점 수정…12/5부터 적용', '비트겟 월렛, 악성 패키지 유포 관련 시스템 침해 부인', 'Bitcoin ETF outflows warn of $2B in longs at risk', 'Senate bill asks banks to exit crypto custody']) assert.equal(warningOf(t), null, t);
});

test('전날의 다른 경고와 흔한 말이 겹쳐도 알리고, 같은 경고의 영문 기사는 되풀이하지 않는다', () => {
  const told = [];
  const run = (iso, o, title) => warningItems({ now: T(iso), posts: [{ o, title, at: T(iso), url: null }], told, room: 10 });
  assert.equal(run('2026-12-30T22:00:00+09:00', '코인니스', BUTTER).length, 1);
  const [x] = run('2026-12-31T19:50:00+09:00', '코인니스', TORNADO);
  assert.equal(x.title, TORNADO);
  assert.match(x.lines.join('\n'), /코인니스 보도[\s\S]*BN254[\s\S]*일반 지갑[\s\S]*피싱/);
  assert.equal(run('2027-01-01T02:00:00+09:00', '코인텔레그래프', EN).length, 0);
  assert.equal(run('2027-01-01T02:05:00+09:00', '더블록', 'Justin Drake Urges Tornado Cash, RAILGUN and Privacy Pools Users to Withdraw Over $500M at Risk').length, 0);
});

test('영문뿐이면 옮겨서, 번역이 거절되면 원문으로 바로 보낸다', async () => {
  const [x] = warningItems({ now: T('2027-01-01T02:00:00+09:00'), posts: [{ o: '코인텔레그래프', title: EN, at: 0, url: null }], told: [], room: 10 });
  const r = await translateItems([x], { json: async () => { throw new Error('막힘'); } });
  assert.equal(r.wait.length, 0);
  assert.match(r.ready[0].title, /urges privacy protocol withdrawals/);
});

test('뉴스 출처 전체: 처음 켤 때의 옛 글은 넘기고, 새 경고는 한 번만', async () => {
  const cfg = parseConfig(readFileSync(new URL('../config.json', import.meta.url), 'utf8'));
  const all = parseNews(readFileSync(new URL('../news.json', import.meta.url), 'utf8'));
  cfg.news = { ...all, feeds: all.feeds.filter((f) => f.outlet === '코인니스') };
  const at = (hm) => T(`2026-12-31T${hm}:00+09:00`);
  let posts = [[1, at('19:20'), `[${BUTTER}]`]];
  const http = { changed: async () => channel('coinnesskr', posts) };
  const sst = {};
  const run = async (hm) => (await newsSource.check({ now: at(hm), cfg, sst, http })).items.map((x) => x.title);
  assert.deepEqual(await run('19:40'), []);
  posts = [...posts, [2, at('19:47'), `[${TORNADO}]`]];
  assert.deepEqual(await run('19:50'), [TORNADO]);
  assert.deepEqual(await run('19:55'), []);
});
