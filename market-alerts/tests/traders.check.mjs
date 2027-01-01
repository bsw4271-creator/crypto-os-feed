import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { parseConfig } from '../lib/config.mjs';
import { makeHttp } from '../lib/http.mjs';
import { render } from '../lib/telegram.mjs';
import * as traders from '../sources/traders.mjs';
import { fakeFetch, noSleep } from './helpers.mjs';

const MIN = 60_000;
const cfg = parseConfig(readFileSync(new URL('../config.json', import.meta.url), 'utf8'));
const ADDR = '0x0748e296e5a350ec36c8487a1cea406e1b57d4b2';
/** { 종목: [개수, 값] } → 하이퍼리퀴드 응답 모양 */
const state = (pos) => ({ assetPositions: Object.entries(pos).filter(([, [sz]]) => sz !== 0).map(([coin, [sz, px]]) => ({ type: 'oneWay', position: { coin, szi: String(sz), entryPx: '100', positionValue: String(Math.abs(sz) * px), unrealizedPnl: '-25000', leverage: { type: 'cross', value: 5 } } })) });

function rig(pos) {
  const r = { now: Date.parse('2026-12-20T16:00:00Z'), pos, xyz: {}, sst: {}, dead: null };
  const http = makeHttp({ sleep: noSleep, fetchImpl: fakeFetch([[/hyperliquid/, (u, init) => {
    const b = JSON.parse(init.body);
    assert.equal(b.type, 'clearinghouseState');
    if (r.dead === (b.dex ?? 'main')) return 503;
    return state(b.dex ? r.xyz : r.pos);
  }]]) });
  r.run = async (mins = 5) => { r.now += mins * MIN; return (await traders.check({ now: r.now, cfg, sst: r.sst, http })).items; };
  return r;
}

test('설정에 적은 지갑을 읽는다', () => {
  assert.deepEqual(cfg.wallets, [{ name: '롱숏고래', address: ADDR }]);
  assert.throws(() => parseConfig('{"켜기": {}, "추적지갑": {"a": "0x12"}}'), /42자리/);
  assert.throws(() => parseConfig(`{"켜기": {}, "추적지갑": {"a": "${ADDR}", "b": "${ADDR.toUpperCase().replace('0X', '0x')}"}}`), /같은 주소/);
});

test('처음에는 지금 포지션을 한 번 보여 주고, 값만 움직이면 조용하다', async () => {
  const r = rig({ BTC: [10, 50000], XRP: [-1_000_000, 0.8] });
  const [a] = await r.run();
  assert.match(a.title, /롱숏고래 추적 시작/);
  assert.match(a.lines.join('\n'), /XRP 숏 80만 달러 \(-3만 달러\)[\s\S]*비트코인 롱 50만 달러[\s\S]*롱 50만 달러 · 숏 80만 달러/);
  r.pos = { BTC: [10, 80000], XRP: [-1_000_000, 0.4] };
  assert.equal((await r.run()).length, 0);
});

test('새 진입, 늘림, 줄임, 뒤집기, 정리를 각각 알린다', async () => {
  const r = rig({ BTC: [10, 50000] });
  await r.run();
  const title = async (pos, mins = 40) => { r.pos = pos; return (await r.run(mins)).map((x) => x.title).join(); };
  assert.equal(await title({ BTC: [10, 50000], ZEC: [-500, 800] }), '롱숏고래: 지캐시 숏 새로 진입 (40만 달러)');
  assert.equal(await title({ BTC: [20, 50000], ZEC: [-500, 800] }), '롱숏고래: 비트코인 롱 늘림 (50만 달러 → 100만 달러)');
  assert.equal(await title({ BTC: [12, 50000], ZEC: [-500, 800] }), '롱숏고래: 비트코인 롱 줄임 (100만 달러 → 60만 달러)');
  assert.equal(await title({ BTC: [-8, 50000], ZEC: [-500, 800] }), '롱숏고래: 비트코인 롱에서 숏으로 뒤집음 (40만 달러)');
  assert.equal(await title({ BTC: [-8, 50000] }), '롱숏고래: 지캐시 숏 전부 정리 (40만 달러)');
  assert.equal(await title({ BTC: [-8, 50000] }), '');
});

test('작은 변화는 조용하고, 잘게 나눠 모으면 기준을 넘을 때 알린다', async () => {
  const r = rig({ BTC: [20, 50000] });
  await r.run();
  const got = [];
  for (const [b, e] of [[21, 20], [22, 40], [23, 60], [24, 80], [25, 100], [26, 110]]) { r.pos = { BTC: [b, 50000], ETH: [e, 2000] }; got.push((await r.run(5)).map((x) => x.title)); }
  assert.deepEqual(got, [[], [], ['롱숏고래: 이더리움 롱 새로 진입 (12만 달러)'], ['롱숏고래: 비트코인 롱 늘림 (100만 달러 → 120만 달러)'], [], []]);
});

test('주식 선물도 보고, 한쪽이라도 못 읽으면 정리로 착각하지 않는다', async () => {
  const r = rig({ BTC: [10, 50000] });
  r.xyz = { 'xyz:NVDA': [2000, 190] };
  assert.match((await r.run())[0].lines.join(), /엔비디아 롱 38만 달러/);
  for (const d of ['xyz', 'main']) { r.dead = d; await assert.rejects(r.run(), /HTTP 503/); }
  r.dead = null;
  assert.equal((await r.run()).length, 0);
});

test('포지션이 한꺼번에 사라지면 한 번 더 확인한 뒤 알린다', async () => {
  const all = { BTC: [10, 50000], ETH: [200, 2000], ZEC: [500, 800] };
  const r = rig(all);
  await r.run();
  r.pos = {};
  assert.equal((await r.run()).length, 0);
  r.pos = all;
  assert.equal((await r.run()).length, 0);
  r.pos = {};
  await r.run();
  assert.match((await r.run())[0].title, /포지션 3개 바뀜/);
});

// 2026-12-20~2027-01-01 실제 체결(하이퍼리퀴드 공개 기록). [5분 칸, 종목, 그 칸이 시작될 때 개수, 끝날 때 개수, 값]
const REAL = [[5992618,"VVV",79990.67,79737.09,31.92],[5992619,"VVV",79737.09,80968.59,32.09],[5992620,"VVV",80968.59,64737.09,31.5],[5992626,"VVV",64737.09,60000,30.99],[5992634,"VVV",60000,50000,30.5],[5993241,"BTC",0,100,46731],[5993276,"BTC",100,50,48225],[5993306,"BTC",50,0,46760],[5993750,"ZEC",0,500,777.4],[5993750,"BTC",0,30,49339],[5993751,"XRP",-1216000,-608000,0.8229],[5994733,"PUMP",700000000,699928000,0.00333],[5994733,"HYPE",10000,0,69.36],[5994734,"PUMP",699928000,693502400,0.00333],[5994969,"PUMP",693502400,642600400,0.00333],[5994972,"PUMP",642600400,500000000,0.00333],[5995171,"BTC",30,0,48211],[5995190,"VVV",50000,40000,37.5],[5995190,"PUMP",500000000,499310700,0.003416],[5995191,"PUMP",499310700,400000000,0.0033938],[5995236,"PUMP",400000000,297673900,0.003404],[5995242,"PUMP",297673900,200000000,0.0033544],[5995594,"ZEC",500,1000,978]];

test('실제 열이틀 치를 돌려 보면 쏟아지지 않고 큰 변화는 다 잡는다', async () => {
  const pos = { VVV: [79990.67, 31.92], XRP: [-1216000, 0.82], PUMP: [700000000, 0.00333], HYPE: [10000, 69.36], ADA: [-7000000, 0.124] };
  const r = rig(pos);
  await r.run();
  const got = [];
  for (let t = REAL[0][0]; t <= REAL.at(-1)[0] + 12; t++) {
    for (const [b, c, , end, px] of REAL) if (b === t) pos[c] = [end, px];
    for (const x of await r.run(5)) got.push(render(x).replace(/<[^>]+>/g, ''));
  }
  if (process.env.SHOW) console.log(`${got.length}건\n\n${got.join('\n\n')}`);
  assert.equal(got.length, 14);
  const all = got.join('\n');
  for (const re of [/비트코인 롱 새로 진입 \(467만 달러\)/, /비트코인 롱 전부 정리/, /지캐시 롱 새로 진입/, /XRP 숏 줄임/, /HYPE 롱 전부 정리/, /지캐시 롱 늘림/]) assert.match(all, re);
});
