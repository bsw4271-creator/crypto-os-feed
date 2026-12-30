// 대량 발행, 거래소 입출금 중단, 코인 사고 한 곳 보도. 발행 물량·시각·제목은 2026-12-30 wTAO의 실제 기록.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as mints from '../sources/mints.mjs';
import * as prices from '../sources/prices.mjs';
import { fromPool } from '../lib/reasons.mjs';
import * as newsSource from '../sources/news.mjs';
import { haltOf, storyNeed } from '../sources/news.mjs';
import { parseConfig, parseNews } from '../lib/config.mjs';
import { channel } from './helpers.mjs';

const M = 60_000;
const cfg = parseConfig(readFileSync(new URL('../config.json', import.meta.url), 'utf8'));
const at = (hm) => Date.parse(`2026-12-30T${hm}:00+09:00`);
const WTAO = '0x77e06c9eccf2e797fd462a92b6d7642ef85b0a44';
const DUMP = '0xbace839997feaa8bdb0e2ca9485d8d4cfbfc913a';
const MINTS = [['13:06', 9949.998806, '0x1cff623a8828038e7a57da40f07429705231d52d'], ['13:56', 6964.998806, DUMP], ['14:07', 3995.84189873, DUMP], ['14:07', 9949.998806, DUMP], ['14:17', 9949.998806, DUMP], ['14:17', 8843.558806, DUMP], ['14:38', 19899.998806, DUMP], ['14:57', 19899.998806, DUMP], ['15:15', 49749.998806, DUMP]];
const BASE = 26_741_000; // 13:00의 블록
const block = (t) => BASE + Math.floor((t - at('13:00')) / 12_000);
const pad = (a) => `0x${a.slice(2).padStart(64, '0')}`;
const word = (n) => `0x${BigInt(Math.round(n * 1e9)).toString(16).padStart(64, '0')}`;

function chain({ price = 60, change = -65, symbol = 'wTAO', confidence = 0.99, down = [], dex = null } = {}) {
  const w = { now: at('13:00'), price, change, dex };
  const logs = MINTS.map(([hm, n, to], i) => ({ address: WTAO, topics: ['0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef', pad('0x0'), pad(to)], data: word(n), blockNumber: `0x${block(at(hm)).toString(16)}`, transactionHash: `0xt${i}`, n }));
  w.http = { json: async (u, o) => {
    if (down.some((d) => u.includes(d))) throw new Error('HTTP 403');
    if (/dexscreener/.test(u)) return w.dex ? [{ baseToken: { address: WTAO }, priceUsd: String(w.dex.price), liquidity: { usd: 3e6 }, priceChange: { h1: w.dex.h1, h24: w.dex.h1 } }] : [];
    if (/percentage/.test(u)) return { coins: { [`ethereum:${WTAO}`]: w.change } };
    if (/bittensor/.test(u)) return { coins: { 'coingecko:bittensor': { price: 167.33 } } };
    if (/llama/.test(u)) return { coins: { [`ethereum:${WTAO}`]: { decimals: 9, symbol, price: w.price, confidence } } };
    const { method, params } = JSON.parse(o.body);
    const seen = logs.filter((l) => parseInt(l.blockNumber, 16) <= block(w.now));
    if (method === 'eth_blockNumber') return { result: `0x${(block(w.now) + 1).toString(16)}` };
    if (method === 'eth_getLogs') return { result: seen.filter((l) => parseInt(l.blockNumber, 16) >= parseInt(params[0].fromBlock, 16) && parseInt(l.blockNumber, 16) <= parseInt(params[0].toBlock, 16)) };
    return { result: params[0].data === '0x18160ddd' ? word(105_000 + seen.reduce((s, l) => s + l.n, 0)) : word(42_195) };
  } };
  return w;
}
const run = async (w, sst, hm) => { w.now = at(hm); return (await mints.check({ now: w.now, cfg, sst, http: w.http, chains: ETH })).items; };
const ETH = mints.CHAINS.slice(0, 1);

test('wTAO: 값이 빠진 뒤의 대량 발행을 알리고, 더 큰 발행이 나오면 다시 알린다', async () => {
  const w = chain({ price: 170, change: -2 });
  const sst = {};
  for (const hm of ['13:00', '13:05', '13:10', '13:55', '14:00']) assert.equal((await run(w, sst, hm)).length, 0, hm); // 값이 그대로면 보통의 전환으로 본다
  Object.assign(w, { price: 120, change: -30 });
  const a = await run(w, sst, '14:10');
  assert.equal(a.length, 1);
  assert.match(a[0].title, /^wTAO 9,950개 새로 발행, 값 급락$/);
  assert.equal((await run(w, sst, '14:15')).length, 0);
  Object.assign(w, { price: 61, change: -65 });
  await run(w, sst, '14:40');
  const b = await run(w, sst, '15:20');
  assert.equal(b[0].title, 'wTAO 49,750개 새로 발행: 지금까지 가장 큰 물량');
  const text = b[0].lines.join('\n');
  assert.match(text, /12\/30 15:15 · 24시간 합계 139,204개/);
  assert.match(text, /0xbace…913a · 받은 129,254개 중 87,059개를 내보냈고 42,195개 남음/);
  assert.match(text, /원래 코인 TAO는 167달러라 64% 쌈/);
  assert.match(text, /알 수 없습니다/);
  assert.match(b[0].url, new RegExp(DUMP));
  assert.equal((await run(w, sst, '15:25')).length, 0);
});

test('토큰화 주식, 믿기 어려운 시세, 작은 발행은 알리지 않는다', async () => {
  for (const o of [{ symbol: 'JBHTx' }, { symbol: 'TSLAon' }, { confidence: 0.5 }, { price: 0.5 }]) {
    const sst = {};
    const w = chain(o);
    await run(w, sst, '14:55');
    assert.equal((await run(w, sst, '15:20')).length, 0, JSON.stringify(o));
  }
});

test('접속점 하나가 막히면 다음 곳으로, 모두 막히면 어디까지 읽었는지 그대로 둔다', async () => {
  const sst = {};
  assert.equal((await run(chain({ down: ['mevblocker'] }), sst, '15:16')).length, 1);
  const before = sst.chain.ethereum.block;
  await assert.rejects(run(chain({ down: ['mevblocker', 'drpc', 'cloudflare', 'publicnode'] }), sst, '15:25'), /접속점/);
  assert.equal(sst.chain.ethereum.block, before);
  // 베이스·아비트럼이 막혀도 이더리움 알림은 간다
  const w = chain({ down: ['base', 'arbitrum'] });
  w.now = at('15:16');
  const all = await mints.check({ now: w.now, cfg, sst: {}, http: w.http });
  assert.equal(all.items.length, 1);
  assert.match(all.note, /베이스 접속점/);
});

test('거래소 입출금 중단 제목 읽기', () => {
  assert.deepEqual(haltOf('업비트, TAO 입출금 중단'), { ex: ['업비트'], coin: 'TAO' });
  assert.deepEqual(haltOf('업비트·빗썸, XCN 입출금 일시 중단'), { ex: ['업비트', '빗썸'], coin: 'XCN' });
  for (const t of ['빗썸, 12/31 전체 가상자산 입출금 일시 중단', '업비트, 디지털 자산 입출금 서비스 일시 중단', '빗썸, ICX 출금 재개...12/31 이후엔 영구 중단', '익명 고래, OKX서 $2320만 BTC 출금']) assert.equal(haltOf(t), null, t);
});

test('TAO 흐름 재현: 첫 보도, 거래소 중단, 디페깅, 블록 중단이 각각 한 번씩', async () => {
  const all = parseNews(readFileSync(new URL('../news.json', import.meta.url), 'utf8'));
  const c = { ...cfg, news: { ...all, feeds: all.feeds.filter((f) => ['코인니스', '룩온체인'].includes(f.outlet)) } };
  const posts = [['coinnesskr', '14:30', '[암호화폐 커뮤니티서 ‘TAO 해킹설’ 확산]'], ['lookonchainchannel', '14:32', 'It looks like a hacker is dumping $TAO! 🚨'], ['lookonchainchannel', '14:40', 'Whale 0x9671 spent another 720 $ETH ($1.11M) to buy 242,959 $UNI 4 hours ago.'], ['coinnesskr', '15:00', '[업비트, TAO 입출금 중단]'], ['coinnesskr', '15:06', '[빗썸, TAO 입출금 일시 중단]'], ['coinnesskr', '15:32', '[wTAO 디페깅 심화...해커 의심 주소 10.5만개 투매]'], ['coinnesskr', '15:43', '[비트텐서, 20분째 신규 블록 생성 중단]']];
  const sst = {};
  const got = [];
  for (let now = at('14:20'); now <= at('15:50'); now += 5 * M) {
    const http = { changed: async (u) => channel(u.split('/').at(-1), [[1, at('14:10'), '옛 글'], ...posts.map((p, i) => [i + 2, at(p[1]), p[2], p[0]]).filter((p) => u.endsWith(p[3]) && p[1] <= now)]) };
    got.push(...(await newsSource.check({ now, cfg: c, sst, http })).items.map((x) => [new Date(now + 9 * 3_600_000).toISOString().slice(11, 16), x.title]));
  }
  assert.deepEqual(got.map((x) => x[0]), ['14:30', '15:00', '15:35', '15:45']);
  assert.equal(got[1][1], '업비트, TAO 입출금 중단');
  assert.equal(storyNeed(['버터네트워크, $280만 해킹 피해 발생'], 5e6), Infinity); // 작은 사고는 그대로 넘긴다
});

test('시세 집계가 아직 그대로여도 덱스 값이 빠지기 시작하면 바로 알린다', async () => {
  const w = chain({ price: 173, change: -3 });
  const sst = {};
  for (const hm of ['13:50', '13:55', '14:00']) assert.equal((await run(w, sst, hm)).length, 0, hm);
  w.dex = { price: 158, h1: -9 };
  const [x] = await run(w, sst, '14:08');
  assert.equal(x.title, 'wTAO 9,950개 새로 발행, 값 하락 시작');
  assert.match(x.lines.join('\n'), /158달러\(1시간 -9%/);
  assert.equal((await run(w, sst, '14:13')).length, 0);
});

test('설정에 없는 코인도 거래가 활발하면 급변을 알리고, 이유는 낱말 단위로 찾는다 (TAO 14:15~14:30)', async () => {
  const main = { BTC: { px: 48000, prev: 48000, vol: 9e9 }, TAO: { px: 165.78, prev: 178, vol: 5.8e7 }, BANANA: { px: 94, prev: 100, vol: 1e7 }, DUST: { px: 50, prev: 100, vol: 1e5 } };
  const watch = [...cfg.prices, ...prices.others(main, cfg.prices)];
  assert.deepEqual(watch.filter((w) => w.alt).map((w) => [w.code, w.th]), [['TAO', 5], ['BANANA', 8]]);
  const now = at('14:30');
  const hits = prices.detect({ now, cur: main, ring: [[now - 15 * M, { BTC: 48000, TAO: 174.59, BANANA: 100, DUST: 100 }]], watch, told: {} });
  assert.deepEqual(hits.map((h) => h.code), ['TAO']);
  assert.equal(prices.format(hits, now).title, 'TAO -5.0% (15분 새)');
  const t = (title) => [{ title, at: now - 5 * M }];
  assert.match(fromPool({ now, names: ['TAO'], titles: t('암호화폐 커뮤니티서 ‘TAO 해킹설’ 확산') }).t, /해킹설/);
  assert.equal(fromPool({ now, names: ['OP'], titles: t('코스피 TOP10 종목은') }), null);
});
