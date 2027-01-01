// 군사 속보와 급변 알림 되풀이 줄이기. 제목과 시각은 2026-12-28~2027-01-02의 실제 글.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as newsSource from '../sources/news.mjs';
import * as prices from '../sources/prices.mjs';
import { flashItems, flashOf } from '../lib/flash.mjs';
import { translateItems } from '../lib/translate.mjs';
import { parseConfig, parseNews } from '../lib/config.mjs';
import { channel } from './helpers.mjs';

const T = Date.parse;
const H = 3600_000;
const at = (s) => T(`${s}:00+09:00`);
const kind = (t) => flashOf(t)?.kind ?? null;
const PLAN = 'TRUMP EXPECTED TO AUTHORIZE RENEWED AIRSTRIKES AGAINST IRAN';
const BLAST = "THREE EXPLOSIONS HEARD IN IRAN'S NORTHEASTERN CITY OF MASHHAD, LOCATION AND NATURE NOT CLEAR - FARS NEWS AGENCY ...";

test('사용자가 보낸 세 문장과 그때 들어온 영문 속보를 알아본다', () => {
  assert.equal(kind('속보: 트럼프 대통령, 이란에 대한 추가 공습 승인 전망'), 'plan');
  assert.deepEqual(flashOf('마슈하드에서 방공 시스템이 가동되었습니다.'), { place: '이란', kind: 'air', spot: '마슈하드' });
  assert.equal(kind('파르스 통신은 이란 마슈하드에서 3차례의 폭발음이 들렸다는 소식을 보도했습니다.'), 'blast');
  assert.equal(kind(PLAN), 'plan');
  assert.deepEqual(flashOf(BLAST), { place: '이란', kind: 'blast', spot: '마슈하드' });
  assert.equal(kind('AIR DEFENSES ACTIVATED OVER TEHRAN'), 'air');
  assert.equal(kind('[StockHub 해외속보] 트럼프, "미군, 쿠바에 정밀 타격 개시"'), 'hit');
  assert.equal(kind('IRAN LAUNCHES BALLISTIC MISSILES TOWARD ISRAEL'), 'fire');
  assert.equal(kind('[속보] 합참 "北, 동해상으로 탄도미사일 발사"'), 'fire');
});

test('막연한 이야기, 각국 반응, 매일 오가는 전선은 넘긴다', () => {
  for (const t of [
    '트럼프 대통령은 향후 수주 내 미국과 이스라엘의 대이란 합동 공습을 재개하는 방안을 계속 검토 중.',
    'JUST IN: 🇺🇸 🇮🇷 OIL PRICES SURGE 5% TO $80 OVER FEARS US MAY RESUME STRIKES ON IRAN. ...',
    "FRANCE EXPRESSES 'GRAVE CONCERN' OVER US STRIKES ON CUBA ...",
    'DOLLAR RISES FURTHER AFTER US STRIKES CUBA ...',
    "TRUMP: READY TO ATTACK CUBA, BUT DON'T THINK IT'S NECESSARY ...",
    'ISRAEL LAUNCHES MAJOR AIRSTRIKES ON LEBANON AS HEZBOLLAH COMMANDER KILLED',
    'ZELENSKIY SAYS RUSSIA FIRED 55 MISSILES AND ROUGHLY 350 DRONES',
    'WHITE HOUSE WARNS U.S. CHIP BILL COULD TRIGGER CHINESE ATTACK ON TAIWAN',
    "JAPAN'S FINANCE MINISTER KATAYAMA SAYS FY2027 BUDGET STRIKES BALANCE",
    'CHRISTMAS MORNING EXPLOSION ROCKS CRITICAL NYC POWER SUBSTATION',
  ]) assert.equal(flashOf(t), null, t);
});

const runner = () => {
  const told = [];
  const seen = [];
  return (t, o, title) => {
    seen.push({ o, title, at: at(t), url: null });
    return flashItems({ now: at(t) + 60_000, titles: seen, told, room: 30 });
  };
};

test('한 곳만 써도 바로, 같은 단계는 한 번만, 새 단계는 다시', async () => {
  const run = runner();
  const [a] = run('2027-01-02T07:15', '마켓피드', PLAN);
  assert.deepEqual([a.icon, a.tag, a.now], ['🚨', '긴급', true]);
  assert.match(a.lines.join('\n'), /아직 한 곳[\s\S]*시작됐다는 뜻은 아닙니다/);
  assert.equal(run('2027-01-02T07:29', '마켓피드', 'TRUMP MEETS NATIONAL SECURITY TEAM ON IRAN AS POTENTIAL STRIKES LOOM - WSJ ...').length, 0);
  const [b] = run('2027-01-02T07:30', '마켓피드', BLAST);
  assert.match(b.lines.join('\n'), /원인은 아직 확인되지 않았습니다/);
  assert.equal(run('2027-01-02T07:33', '미국주식 인사이더', '파르스 통신은 이란 마슈하드에서 3차례의 폭발음이 들렸다는 소식을 보도했습니다.').length, 0);
  assert.equal(run('2027-01-02T07:35', '스톡허브', '마슈하드에서 방공 시스템이 가동되었습니다.').length, 1);
  assert.equal(run('2027-01-02T08:10', '스톡허브', '이란 이스파한에서 폭발음').length, 1); // 다른 도시
  assert.equal(run('2027-01-02T09:00', '스톡허브', '트럼프, 이란 공습 개시').length, 1);
  assert.equal(run('2027-01-02T09:05', '마켓피드', 'US LAUNCHES AIRSTRIKES ON IRAN').length, 0);
  assert.equal(run('2027-01-02T10:00', '마켓피드', 'IRAN LAUNCHES MISSILES TOWARD ISRAEL').length, 1);
  // 번역이 막히면 원문으로 바로
  const r = await translateItems([a], { json: async () => { throw new Error('막힘'); } });
  assert.deepEqual([r.wait.length, r.ready.length], [0, 1]);
});

test('부인 보도는 앞서 알린 일이 있을 때만, 일반 언론 한 곳은 기다린다', () => {
  const run = runner();
  assert.equal(run('2027-01-01T02:56', '마켓피드', 'TRUMP TO AXIOS: "WE HAVEN\'T MADE A DECISION" ON NEW IRAN STRIKES ...').length, 0);
  assert.equal(run('2027-01-01T08:50', '뉴시스', '이란 남부 반다르아바스에서 폭발음').length, 0);
  assert.equal(run('2027-01-01T08:55', '미국주식 인사이더', '이란 남부 호르모즈간주의 케슘섬과 반다르아바스에서 폭발음이 들렸다는 보도.').length, 1);
  const [x] = run('2027-01-01T09:17', '미국주식 인사이더', '뉴스네이션에 따르면 미 중부사령부(CENTCOM)는 오늘 밤 이란에 대한 공습을 실시했다는 보도를 부인.');
  assert.match(x.lines.join('\n'), /부인하거나/);
});

test('뉴스 출처 전체: 5분 간격 실행에서 전망과 폭발음을 한 번씩 알린다', async () => {
  const cfg = parseConfig(readFileSync(new URL('../config.json', import.meta.url), 'utf8'));
  const all = parseNews(readFileSync(new URL('../news.json', import.meta.url), 'utf8'));
  cfg.news = { ...all, feeds: all.feeds.filter((f) => ['마켓피드', '스톡허브'].includes(f.outlet)) };
  const t = (hm) => at(`2027-01-02T${hm}`);
  const posts = { marketfeed: [[1, t('06:50'), 'FED OFFICIALS SPEAK']], stockhubkr: [[1, t('06:50'), '[StockHub 해외속보] 연준 인사 발언']] };
  const http = { changed: async (url) => { const k = Object.keys(posts).find((c) => url.includes(c)); return channel(k, posts[k]); } };
  const sst = {};
  const run = async (hm) => (await newsSource.check({ now: t(hm), cfg, sst, http })).items.filter((x) => x.key.startsWith('flash|') || x.key.startsWith('buzz|')).map((x) => x.title);
  await run('07:00');
  posts.marketfeed.push([2, t('07:15'), PLAN]);
  assert.deepEqual(await run('07:16'), [PLAN]);
  assert.deepEqual(await run('07:21'), []);
  posts.marketfeed.push([3, t('07:29'), BLAST]);
  posts.stockhubkr.push([2, t('07:29'), '[StockHub 해외속보] 트럼프, 이란 추가 공습 승인 전망']);
  const r = await run('07:31');
  assert.equal(r.length, 1);
  assert.match(r[0], /^THREE EXPLOSIONS/);
  assert.deepEqual(await run('07:36'), []);
});

test('목록에 없는 코인은 하루 한 번, 두 배로 움직일 때만 다시, 자주 울린 코인은 기준을 올린다', () => {
  const w = { th: 8, alt: true };
  const now = at('2027-01-02T06:40');
  const last = { t: now - H, ch: 9.1, h: [now - H] };
  const go = (ch, l = last, n = now) => prices.again({ now: n, w, ch, last: l });
  assert.equal(go(9, null), true);
  assert.equal(go(-8.2), false); // 방향만 바뀜
  assert.equal(go(14), false);
  assert.equal(go(-19), true);
  assert.equal(go(-8.2, last, now + 24 * H), false); // 이레 안에 한 번 알렸으면 12%부터
  assert.equal(go(-12.5, last, now + 24 * H), true);
  assert.equal(go(13, { ...last, h: [now - 50 * H, now - 25 * H, now - H] }, now + 24 * H), false); // 세 번이면 20%부터
  assert.equal(go(-8.2, { t: now - H, ch: -8.1 }), false); // 바꾸기 전 기록
  // 설정에 적은 종목은 전과 같다. 다만 방향 전환은 한 시간 뒤부터
  const b = { th: 3 };
  assert.equal(prices.again({ now, w: b, ch: -3.1, last: { t: now - 0.5 * H, ch: 3.2 } }), false);
  assert.equal(prices.again({ now, w: b, ch: -3.1, last: { t: now - H, ch: 3.2 } }), true);
  assert.equal(prices.again({ now, w: b, ch: -5, last: { t: now - 600_000, ch: -3.2 } }), true);
});
