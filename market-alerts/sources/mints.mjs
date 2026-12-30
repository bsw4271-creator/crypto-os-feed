// 이더리움·베이스·아비트럼 토큰의 비정상 대량 발행. 뉴스보다 먼저 블록체인 기록에서 직접 읽는다(키·지갑 연결 없음, 읽기만).
// 2026-12-30 wTAO: 하루에 12만 개 가까이 새로 발행돼 한 지갑이 시장에 던졌고, 값이 원래 코인의 절반 아래로 갔다.
// 큰 발행 자체는 매일 수십 건(예치 증서, 유동성 증서, 펀드 토큰)이라, 값까지 크게 빠진 토큰만 알린다.
import { DAY, HOUR, MIN, stampKst } from '../lib/time.mjs';

export const id = 'mints';
export const label = '대량 발행';
// rpc: 앞에서부터 해 보고 막히면 다음 곳. long: 토큰 하나의 긴 기록을 한 번에 주는 곳. 모두 키 없이 쓰는 공개 접속점이다
// step: 한 번에 묻는 블록 수, back: 한 실행이 거슬러 보는 최대 블록, day: 합계를 내는 범위, span: 긴 기록을 묻는 단위
export const CHAINS = [
  { id: 'ethereum', name: '이더리움', ms: 12_000, step: 100, back: 300, first: 25, day: 7200, span: 2400, scan: 'https://etherscan.io', rpc: ['https://rpc.mevblocker.io', 'https://eth.drpc.org', 'https://cloudflare-eth.com'], long: ['https://rpc.mevblocker.io', 'https://ethereum-rpc.publicnode.com'] },
  { id: 'base', name: '베이스', ms: 2000, step: 100, back: 900, first: 150, day: 10_800, span: 5400, scan: 'https://basescan.org', rpc: ['https://base.gateway.tenderly.co', 'https://base.drpc.org'], long: ['https://base-rpc.publicnode.com', 'https://base.gateway.tenderly.co'] },
  { id: 'arbitrum', name: '아비트럼', ms: 250, step: 1200, back: 7200, first: 1200, day: 86_400, span: 8640, scan: 'https://arbiscan.io', rpc: ['https://arb1.arbitrum.io/rpc'], long: ['https://arb1.arbitrum.io/rpc'] },
];
const TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const ZERO = `0x${'0'.repeat(64)}`;
const DROP = -5; // 이더리움 값이 빠진 몫을 빼고도 이만큼(%) 넘게 빠졌을 때만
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

export async function rpc(http, method, params, urls) {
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
  throw new Error(`접속점 ${last}`);
}
const fungible = (l) => l.topics?.length === 3 && l.data && l.data !== '0x'; // 넷이면 NFT

/** 토큰 하나의 발행 기록(이더리움은 하루, 베이스·아비트럼은 여섯 시간) */
async function mintsOf(http, c, token, head) {
  const spans = [];
  for (let from = head - c.day; from <= head; from += c.span) spans.push([from, Math.min(head, from + c.span - 1)]);
  const got = await Promise.all(spans.map(([a, b]) => rpc(http, 'eth_getLogs', [{ address: token, fromBlock: hex(a), toBlock: hex(b), topics: [TRANSFER, ZERO] }], c.long)));
  return got.flat().filter(fungible);
}
const chunk = (list, n) => Array.from({ length: Math.ceil(list.length / n) }, (_, i) => list.slice(i * n, i * n + n));

/** 지금 거래되는 값의 변화(%). 덱스 시세가 몇 분 단위로 새로워 가장 먼저 빠진다. 거래쌍이 얇으면 믿지 않는다. */
async function dex(http, c, tokens) {
  const out = {};
  for (const q of chunk(tokens, 30)) {
    const j = await http.json(`https://api.dexscreener.com/tokens/v1/${c.id}/${q.join(',')}`, { tries: 1 }).catch(() => []);
    for (const p of Array.isArray(j) ? j : []) {
      const a = p.baseToken?.address?.toLowerCase();
      if (!a || !(p.liquidity?.usd >= 50_000) || out[a]?.liq >= p.liquidity.usd) continue;
      out[a] = { liq: p.liquidity.usd, price: Number(p.priceUsd), h1: Number(p.priceChange?.h1 ?? NaN), h6: Number(p.priceChange?.h6 ?? NaN), h24: Number(p.priceChange?.h24 ?? NaN) };
    }
  }
  return out;
}

export const due = ({ now, sst }) => now - (sst.at ?? 0) >= 5 * MIN - 20_000;

async function scan({ now, cfg, sst, http, c }) {
  const head = parseInt(await rpc(http, 'eth_blockNumber', [], c.rpc), 16) - 1;
  if (!(head > 0)) throw new Error('블록 번호 형식이 바뀜');
  const from = Math.max(sst.block ? sst.block + 1 : head - c.first, head - c.back);
  const spans = [];
  for (let a = from; a <= head; a += c.step) spans.push([a, Math.min(head, a + c.step - 1)]);
  const logs = (await Promise.all(spans.map(([a, b]) => rpc(http, 'eth_getLogs', [{ fromBlock: hex(a), toBlock: hex(b), topics: [TRANSFER, ZERO] }], c.rpc)))).flat().filter(fungible);
  const minted = new Set(logs.map((l) => l.address.toLowerCase()));
  sst.told ??= {};
  sst.recent = Object.fromEntries(Object.entries(sst.recent ?? {}).filter(([, t]) => now - t < 3 * HOUR)); // 발행 뒤에 값이 빠지는 것도 보려고 세 시간 더 본다
  const look = [...new Set([...minted, ...Object.keys(sst.recent)])];
  const P = {};
  const C = {};
  let market = 0;
  await Promise.all(chunk(look, 60).map(async (some) => {
    const q = some.map((a) => `${c.id}:${a}`).join(',');
    const [p, ch] = await Promise.all([http.json(`https://coins.llama.fi/prices/current/${q}`), http.json(`https://coins.llama.fi/percentage/${q},coingecko:ethereum?period=1d`)]);
    for (const [k, v] of Object.entries(p?.coins ?? {})) P[k.split(':')[1].toLowerCase()] = v;
    for (const [k, v] of Object.entries(ch?.coins ?? {})) k === 'coingecko:ethereum' ? (market = Math.min(0, v)) : (C[k.split(':')[1].toLowerCase()] = v);
  }));
  const known = look.filter((a) => P[a]?.price > 0 && P[a].confidence >= 0.8 && !STOCK.test(P[a].symbol ?? ''));
  const dayAgo = (a) => (C[a] > -100 ? P[a].price / (1 + C[a] / 100) : P[a].price);
  const here = {};
  for (const l of logs) { const a = l.address.toLowerCase(); if (P[a]) here[a] = (here[a] ?? 0) + num(big(l.data), P[a].decimals ?? 18); }
  for (const a of known) if ((here[a] ?? 0) * dayAgo(a) >= cfg.mintMin / 10) sst.recent[a] = now;
  // 발행이 컸던 토큰만 덱스의 지금 값을 본다
  const big1 = known.filter((a) => a in sst.recent || sst.told[a]);
  const D = await dex(http, c, big1);
  const items = [];
  const at = (block) => now - (head - parseInt(block, 16)) * c.ms;
  for (const a of big1) {
    const p = P[a];
    const d = D[a];
    const dec = p.decimals ?? 18;
    const moves = [d?.h1, d?.h6, d?.h24, C[a]].filter(Number.isFinite);
    const drop = Math.min(0, ...moves);
    if (drop > DROP + market) continue;
    const cur = d?.price > 0 ? d.price : p.price;
    const before = Math.max(dayAgo(a), cur / (1 + Math.max(drop, -99) / 100)); // 빠지기 전 값
    const day = await mintsOf(http, c, a, head);
    const total = day.reduce((s, l) => s + num(big(l.data), dec), 0);
    const supply = num(big(await rpc(http, 'eth_call', [{ to: a, data: '0x18160ddd' }, 'latest'], c.long)), dec);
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
    const left = await rpc(http, 'eth_call', [{ to: a, data: `0x70a08231${topic(who).slice(2)}` }, 'latest'], c.long).then((x) => num(big(x), dec), () => null);
    const peg = PEG[a];
    const real = peg ? Number((await http.json(`https://coins.llama.fi/prices/current/${peg[1]}`).catch(() => null))?.coins?.[peg[1]]?.price) : NaN;
    const sym = String(p.symbol ?? '토큰').replace(/[^\w.$₮-]/g, '').slice(0, 15) || '토큰';
    const change = [[d?.h1, '1시간'], [Number.isFinite(d?.h24) ? d.h24 : C[a], '하루']].filter(([x]) => Number.isFinite(x)).map(([x, n]) => `${n} ${x > 0 ? '+' : ''}${Math.round(x)}%`).join(', ');
    sst.told[a] = { t: now, one: Math.max(one, told?.one ?? 0), total };
    items.push({
      key: `${c.id}|${a}|${top.transactionHash ?? now}|${n0(total)}`,
      icon: '🚨',
      title: told && !record ? `${sym} 추가 발행: 합계 ${n0(total)}개` : `${sym} ${n0(one)}개 새로 발행${told ? ': 지금까지 가장 큰 물량' : drop <= -15 ? ', 값 급락' : ', 값 하락 시작'}`,
      lines: [
        `가장 큰 발행: ${stampKst(at(top.blockNumber))} · ${Math.round((c.day * c.ms) / HOUR)}시간 합계 ${n0(total)}개(빠지기 전 값으로 ${usd(total * before)}어치, ${c.name} 공급량의 ${Math.round((total / supply) * 100)}%)`,
        `받은 지갑: ${who.slice(0, 6)}…${who.slice(-4)} · 받은 ${n0(got)}개 중 ${left === null ? '남은 물량 확인 못 함' : `${n0(Math.max(0, got - left))}개를 내보냈고 ${n0(left)}개 남음`}`,
        `값: ${price(cur)}달러(${change})${real > 0 && cur < real * 0.98 ? ` · 원래 코인 ${peg[0]}는 ${price(real)}달러라 ${Math.round((1 - cur / real) * 100)}% 쌈` : ''}`,
        '해킹·무단 발행인지는 이 기록만으로 알 수 없습니다. 싸 보여도 새 물량이 더 나올 수 있고, 원래 코인으로 바꾸는 길이 막히면 묶일 수 있습니다.',
      ],
      url: `${c.scan}/address/${who}`,
      source: `${c.name} 기록(받은 지갑 보기)`,
      at: at(top.blockNumber),
      tag: '코인',
    });
  }
  for (const [a, x] of Object.entries(sst.told)) if (now - x.t > 3 * DAY) delete sst.told[a];
  sst.block = head;
  return { items, note: `${c.name} ${minted.size}종` };
}

export async function check({ now, cfg, sst, http, chains = CHAINS }) {
  sst.chain ??= {};
  const got = await Promise.all(chains.map((c) => scan({ now, cfg, sst: (sst.chain[c.id] ??= {}), http, c }).catch((e) => ({ items: [], error: e, note: `${c.name} ${e.message}` }))));
  if (got[0].error) throw got[0].error; // 이더리움이 막히면 출처 고장으로 본다. 나머지는 기록에만 남긴다
  sst.at = now;
  return { items: got.flatMap((x) => x.items), note: `발행된 토큰: ${got.map((x) => x.note).join(', ')}` };
}
