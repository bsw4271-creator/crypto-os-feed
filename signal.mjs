// Writes signals/btc_trend.json and appends signals/btc_trend_log.jsonl (one line per new closed 4h bar).
// Network: Hyperliquid public info API only, through a client that refuses every request type outside a read-only list.
// No account, no signing, no orders. Usage: node signal.mjs [--out signals] [--dump-bars file]
import { mkdirSync, readFileSync, writeFileSync, appendFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { BAR_MS, COINS, DEFENSE, NORMAL, buildSignal, logLine, parseCandles } from './lib/trend.mjs';
import { paperStep } from './lib/paper.mjs';

export const INFO_URL = 'https://api.hyperliquid.xyz/info';
export const ALLOWED = new Set(['candleSnapshot', 'fundingHistory']);

export function makeInfoClient(fetchImpl = globalThis.fetch, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), allowed = ALLOWED) {
  return async function post(body) {
    if (!allowed.has(body?.type)) throw new Error('HL_REQUEST_REJECTED');
    for (let attempt = 1; ; attempt++) {
      try {
        const res = await fetchImpl(INFO_URL, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(30000),
        });
        if (res.ok) return await res.json();
        if ((res.status === 429 || res.status >= 500) && attempt < 3) {
          await sleep(15000 * attempt);
          continue;
        }
        throw new Error(`HTTP ${res.status} from Hyperliquid`);
      } catch (e) {
        if (attempt < 3 && !String(e?.message).startsWith('HTTP ')) {
          await sleep(5000 * attempt);
          continue;
        }
        throw e;
      }
    }
  };
}

export async function compute(post, nowMs, coin = 'BTC') {
  const start = nowMs - 5000 * BAR_MS; // Hyperliquid returns at most the latest 5000 bars
  const raw = await post({ type: 'candleSnapshot', req: { coin, interval: '4h', startTime: start, endTime: nowMs } });
  const bars = parseCandles(raw, nowMs);
  let fundingRows = null;
  try {
    fundingRows = await post({ type: 'fundingHistory', coin, startTime: nowMs - 7 * 86400000, endTime: nowMs });
  } catch {
    fundingRows = null; // funding is reference only; the state does not depend on it
  }
  return { bars, fundingRows, sig: buildSignal({ bars, fundingRows, nowMs, coin }) };
}

/** Write only when the closed bar or the state changed, so the file's computed_at is the time of the latest bar. */
export function save(outDir, sig) {
  mkdirSync(outDir, { recursive: true });
  const name = COINS[sig.coin ?? 'BTC'].file;
  const file = join(outDir, `${name}.json`);
  const prev = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
  const same = prev && prev.status === sig.status && prev.state === sig.state && prev.bar?.close_time === sig.bar?.close_time;
  if (same) return { written: false };
  writeFileSync(file, JSON.stringify(sig, null, 2) + '\n');
  const line = logLine(sig);
  if (line && prev?.bar?.close_time !== sig.bar.close_time) appendFileSync(join(outDir, `${name}_log.jsonl`), JSON.stringify(line) + '\n');
  return { written: true };
}

/**
 * Drill file for testing the bot's change path (owner-started only; the bot reads it only while the owner says a drill is on).
 * A copy of the real signal with the state forced. Never touches btc_trend.json.
 */
export function drillSignal(sig, state, nowMs) {
  if (![NORMAL, DEFENSE].includes(state)) throw new Error(`drill state must be ${NORMAL} or ${DEFENSE}`);
  return {
    ...sig,
    drill: true,
    status: 'ok',
    computed_at: new Date(nowMs).toISOString(),
    computed_at_kst: new Date(nowMs + 9 * 3600000).toISOString().replace('T', ' ').slice(0, 16) + ' KST',
    state,
    targets: state === DEFENSE ? { P: '현금', S: 'USDC' } : { P: '롱 1배', S: 'UBTC 보유' },
    disclaimer: '훈련용 가짜 신호입니다. 실제 상태는 btc_trend.json을 보세요.',
  };
}

/** Shadow paper ledger (ETH, HYPE): one step per new bar, stored next to the signal. */
export function savePaper(outDir, sig, fundingRows) {
  const file = join(outDir, `${COINS[sig.coin].file.replace('_trend', '')}_paper.json`);
  const prev = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
  const next = paperStep(prev, sig, fundingRows);
  if (next && next !== prev) writeFileSync(file, JSON.stringify(next, null, 2) + '\n');
  return next;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const arg = (k, d) => {
    const i = process.argv.indexOf(k);
    return i > 0 ? process.argv[i + 1] : d;
  };
  const now = Date.now();
  const post = makeInfoClient();
  const { bars, sig } = await compute(post, now, 'BTC');
  const dump = arg('--dump-bars', null);
  if (dump) writeFileSync(dump, JSON.stringify({ now, bars }));
  const drill = arg('--drill', '');
  if (drill) {
    if (sig.status !== 'ok') throw new Error(`drill needs a valid real signal, status=${sig.status}`);
    writeFileSync(join(arg('--out', 'signals'), 'btc_trend_drill.json'), JSON.stringify(drillSignal(sig, drill, now), null, 2) + '\n');
    console.log(`drill file written: state=${drill}`);
  }
  const r = save(arg('--out', 'signals'), sig);
  console.log(`status=${sig.status} state=${sig.state} bar=${sig.bar?.close_time_kst} close=${sig.bar?.close} ema200=${sig.evidence?.ema200} written=${r.written}`);
  // shadow signals: a failure here never blocks the BTC file above
  for (const coin of ['ETH', 'HYPE']) {
    try {
      const { sig: s, fundingRows } = await compute(post, now, coin);
      const w = save(arg('--out', 'signals'), s);
      const pp = savePaper(arg('--out', 'signals'), s, fundingRows);
      if (pp) console.log(`[그림자 모의] ${coin} ${pp.position ?? (pp.long ? '롱(보유)' : '현금')} S ${pp.return_S_pct ?? 0}% P ${pp.return_P_pct ?? 0}% 거래 ${pp.trades.length}`);
      console.log(`[그림자] ${coin} status=${s.status} state=${s.state} bar=${s.bar?.close_time_kst} close=${s.bar?.close} written=${w.written}`);
    } catch (e) {
      console.log(`[그림자] ${coin} ERROR ${String(e?.message ?? e).slice(0, 200)}`);
    }
  }
  if (sig.status === 'error') process.exit(1);
}
