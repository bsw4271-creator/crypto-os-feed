// 이더리움 토큰의 비정상 대량 발행. 뉴스보다 먼저 블록체인 기록에서 직접 읽는다(키·지갑 연결 없음, 읽기만).
// 2026-12-30 wTAO: 하루에 12만 개 가까이 새로 발행돼 한 지갑이 시장에 던졌고, 값이 원래 코인의 절반 아래로 갔다.
// 큰 발행 자체는 매일 수십 건(예치 증서, 유동성 증서, 펀드 토큰)이라, 값까지 크게 빠진 토큰만 알린다.
import { DAY, HOUR, MIN, stampKst } from '../lib/time.mjs';

export const id = 'mints';
export const label = '대량 발행';
// 앞에서부터 해 보고 막히면 다음 곳. 모두 키 없이 쓰는 공개 접속점
const RPCS = ['https://rpc.mevblocker.io', 'https://eth.drpc.org', 'https://cloudflare-eth.com'];
const LONG = ['https://rpc.mevblocker.io', 'https://ethereum-rpc.publicnode.com']; // 토큰 하나의 하루 치를 한 번에 주는 곳
const TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const ZERO = `0x${'0'.repeat(64)}`;
const STEP = 100; // 한 번에 묻는 블록 수
const BACK = 300; // 한 실행이 거슬러 보는 최대 블록(약 1시간)
const DAY_BLOCKS = 7200;
const DROP = -15; // 하루 전보다 이만큼(%) 넘게 빠졌을 때만
const SHARE = 0.05; // 하루 발행이 전체 공급의 이 비율을 넘을 때만
// 원래 코인과 값을 견줄 수 있는 포장 토큰
const PEG = { '0x77e06c9eccf2e797fd462a92b6d7642ef85b0a44': ['TAO', 'coingecko:bittensor'], '0x2260fac5e5542a773aa44fbcfedf7c193bc2c599': ['BTC', 'coingecko:bitcoin'], '0xcbb7c0000ab88b473b1f5afd9ef808440eed33bf': ['BTC', 'coingecko:bitcoin'], '0x18084fba666a33d37592fa2633fd49a74dd93a88': ['BTC', 'coingecko:bitcoin'] };
const STOCK = /^[A-Z0-9]{1,6}(?:x|on)$/; // 토큰화 주식(TSLAx, TSLAon)은 거래가 얇아 값이 튄다

const hex = (n) => `0x${n.toString(16)}`;
const topic = (a) => `0x${a.slice(2).toLowerCase().padStart(64, '0')}`;
const addr = (t) => `0x${t.slice(26).toLowerCase()}`;
const big = (x) => { try { return BigInt(String(x).slice(0, 66)); } catch { return 0n; } };
const num = (v, dec) => Number(v) / 10 ** dec;
const n0 = (x) => Math.round(x).toLocaleString('en-US');
const usd = (x) => (x >= 1e8 ? `${(x / 1e8).toFixed(1)}억 달러` : `${n0(x / 1e4)}만 달러`);
const price = (x) => (x >= 100 ? n0(x) : x >= 1 ? x.toFixed(2) : x.toPrecision(2));

export async function rpc(http, method, params, urls = RPCS) {
  let last;
  for (const u of urls) {
    try {
      const j = await http.json(u, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), timeout: 12_000, tries: 1 });
      if (j?.result !== undefined && j.result !== null) return j.result;
      last = '거절';
    } catch (e) {
      last = e.message;
    }
  }
  throw new Error(`이더리움 접속점 ${last}`);
}
const fungible = (l) => l.topics?.length === 3 && l.data && l.data !== '0x'; // 넷이면 NFT

/** 토큰 하나의 하루 치 기록. topics의 null은 "아무나" */
async function dayLogs(http, token, head, topics) {
  const out = [];
  for (let from = head - DAY_BLOCKS; from <= head; from += 2400) out.push(...(await rpc(http, 'eth_getLogs', [{ address: token, fromBlock: hex(from), toBlock: hex(Math.min(head, from + 2399)), topics }], LONG)));
  return out.filter(fungible);
}

export const due = ({ now, sst }) => now - (sst.at ?? 0) >= 5 * MIN - 20_000;

export async function check({ now, cfg, sst, http }) {
  const head = parseInt(await rpc(http, 'eth_blockNumber', []), 16) - 1;
  if (!(head > 0)) throw new Error('블록 번호 형식이 바뀜');
  const from = Math.max(sst.block ? sst.block + 1 : head - 25, head - BACK);
  const spans = [];
  for (let a = from; a <= head; a += STEP) spans.push([a, Math.min(head, a + STEP - 1)]);
  const logs = (await Promise.all(spans.map(([a, b]) => rpc(http, 'eth_getLogs', [{ fromBlock: hex(a), toBlock: hex(b), topics: [TRANSFER, ZERO] }])))).flat().filter(fungible);
  const minted = new Set(logs.map((l) => l.address.toLowerCase()));
  sst.told ??= {};
  sst.recent = Object.fromEntries(Object.entries(sst.recent ?? {}).filter(([, t]) => now - t < 3 * HOUR)); // 발행 뒤에 값이 빠지는 것도 보려고 세 시간 더 본다
  const look = [...new Set([...minted, ...Object.keys(sst.recent)])];
  const P = {};
  const C = {};
  for (let i = 0; i < look.length; i += 60) {
    const q = look.slice(i, i + 60).map((a) => `ethereum:${a}`).join(',');
    const [p, c] = await Promise.all([http.json(`https://coins.llama.fi/prices/current/${q}`), http.json(`https://coins.llama.fi/percentage/${q}?period=1d`)]);
    for (const [k, v] of Object.entries(p?.coins ?? {})) P[k.slice(9).toLowerCase()] = v;
    for (const [k, v] of Object.entries(c?.coins ?? {})) C[k.slice(9).toLowerCase()] = v;
  }
  const items = [];
  const at = (block) => now - (head - parseInt(block, 16)) * 12_000;
  for (const a of look) {
    const p = P[a];
    if (!(p?.price > 0) || !(p.confidence >= 0.8) || STOCK.test(p.symbol ?? '')) continue;
    const dec = p.decimals ?? 18;
    const change = C[a];
    const before = Number.isFinite(change) && change > -100 ? p.price / (1 + change / 100) : p.price; // 하루 전 값
    const here = logs.filter((l) => l.address.toLowerCase() === a).reduce((s, l) => s + num(big(l.data), dec), 0);
    if (here * before >= cfg.mintMin / 10) sst.recent[a] = now;
    if (!(change <= DROP) || (!(a in sst.recent) && !sst.told[a])) continue;
    const day = await dayLogs(http, a, head, [TRANSFER, ZERO]);
    const total = day.reduce((s, l) => s + num(big(l.data), dec), 0);
    const supply = num(big(await rpc(http, 'eth_call', [{ to: a, data: '0x18160ddd' }, 'latest'], LONG)), dec);
    if (total * before < cfg.mintMin || !(supply > 0) || total < supply * SHARE) continue;
    const top = day.reduce((m, l) => (big(l.data) > big(m.data) ? l : m));
    const one = num(big(top.data), dec);
    const told = sst.told[a];
    // 첫 알림 뒤에는 한 번에 더 큰 발행이 나오거나, 합계가 절반 넘게 늘었을 때만 다시 알린다
    const record = told && one > told.one * 1.02;
    if (told && !record && total < told.total * 1.5) continue;
    const by = {};
    for (const l of day) by[addr(l.topics[2])] = (by[addr(l.topics[2])] ?? 0) + num(big(l.data), dec);
    const [who, got] = Object.entries(by).sort((x, y) => y[1] - x[1])[0];
    const left = await rpc(http, 'eth_call', [{ to: a, data: `0x70a08231${topic(who).slice(2)}` }, 'latest'], LONG).then((x) => num(big(x), dec), () => null);
    const peg = PEG[a];
    const real = peg ? Number((await http.json(`https://coins.llama.fi/prices/current/${peg[1]}`).catch(() => null))?.coins?.[peg[1]]?.price) : NaN;
    const sym = String(p.symbol ?? '토큰').replace(/[^\w.$₮-]/g, '').slice(0, 15) || '토큰';
    sst.told[a] = { t: now, one: Math.max(one, told?.one ?? 0), total };
    items.push({
      key: `${a}|${top.transactionHash ?? now}|${n0(total)}`,
      icon: '🚨',
      title: told && !record ? `${sym} 추가 발행: 하루 합계 ${n0(total)}개` : `${sym} ${n0(one)}개 새로 발행${told ? ': 지금까지 가장 큰 물량' : ', 값 급락'}`,
      lines: [
        `가장 큰 발행: ${stampKst(at(top.blockNumber))} · 하루 합계 ${n0(total)}개(급락 전 값으로 ${usd(total * before)}어치, 지금 공급량의 ${Math.round((total / supply) * 100)}%)`,
        `받은 지갑: ${who.slice(0, 6)}…${who.slice(-4)} · 받은 ${n0(got)}개 중 ${left === null ? '남은 물량 확인 못 함' : `${n0(Math.max(0, got - left))}개를 내보냈고 ${n0(left)}개 남음`}`,
        `값: ${price(p.price)}달러(하루 전보다 ${Math.round(change)}%)${real > 0 ? ` · 원래 코인 ${peg[0]}는 ${price(real)}달러라 ${Math.round((1 - p.price / real) * 100)}% 쌈` : ''}`,
        '해킹·무단 발행인지는 이 기록만으로 알 수 없습니다. 싸 보여도 새 물량이 더 나올 수 있고, 원래 코인으로 바꾸는 길이 막히면 묶일 수 있습니다.',
      ],
      url: `https://etherscan.io/address/${who}`,
      source: '이더리움 기록(받은 지갑 보기)',
      at: at(top.blockNumber),
      tag: '코인',
    });
  }
  for (const [a, x] of Object.entries(sst.told)) if (now - x.t > 3 * DAY) delete sst.told[a];
  sst.block = head;
  sst.at = now;
  return { items, note: `블록 ${head - from + 1}개, 발행된 토큰 ${minted.size}종` };
}
