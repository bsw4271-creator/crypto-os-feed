// Records what a market order would cost right now on Hyperliquid (public l2Book only), for BTC/ETH/HYPE spot and perp.
// Appends one line per market to costs/book_YYYY-MM.jsonl and rewrites costs/book_summary.json (last 30 days).
// Network: Hyperliquid public info API through a client that accepts only spotMeta and l2Book. No account, no orders.
// Usage: node book.mjs [--out costs]
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { MARKETS, bookCosts, needsDeeper, parseBook, spotCoin, summarize } from './lib/book.mjs';
import { makeInfoClient } from './signal.mjs';

export const BOOK_ALLOWED = new Set(['spotMeta', 'l2Book']);

export async function measure(post, nowMs) {
  let meta = null;
  let metaError = null;
  try {
    meta = await post({ type: 'spotMeta' });
  } catch (e) {
    metaError = String(e?.message ?? e);
  }
  const t = new Date(nowMs).toISOString();
  const lines = [];
  for (const m of MARKETS) {
    try {
      if (m.kind === 'spot' && !meta) throw new Error(`spotMeta: ${metaError}`);
      const coin = m.kind === 'spot' ? spotCoin(meta, m.base) : m.coin;
      const books = [{ book: parseBook(await post({ type: 'l2Book', coin })), nSigFigs: null }];
      let costs = bookCosts(books);
      // 20 levels may not hold the largest size: look again on coarser price buckets (gives an upper bound)
      for (const nSigFigs of [4, 3]) {
        if (!needsDeeper(costs)) break;
        books.push({ book: parseBook(await post({ type: 'l2Book', coin, nSigFigs })), nSigFigs });
        costs = bookCosts(books);
      }
      lines.push({ t, market: m.id, coin, ...costs });
    } catch (e) {
      lines.push({ t, market: m.id, error: String(e?.message ?? e).slice(0, 200) });
    }
  }
  return lines;
}

const monthFile = (outDir, ms) => join(outDir, `book_${new Date(ms).toISOString().slice(0, 7)}.jsonl`);

export function readLog(outDir, nowMs) {
  const files = [...new Set([monthFile(outDir, nowMs - 31 * 86400000), monthFile(outDir, nowMs)])];
  const lines = [];
  for (const f of files)
    if (existsSync(f))
      for (const s of readFileSync(f, 'utf8').split('\n'))
        if (s.trim()) {
          try {
            lines.push(JSON.parse(s));
          } catch {
            // a broken line is skipped, not fatal
          }
        }
  return lines;
}

export function save(outDir, lines, nowMs) {
  mkdirSync(outDir, { recursive: true });
  appendFileSync(monthFile(outDir, nowMs), lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
  const summary = summarize(readLog(outDir, nowMs), nowMs);
  writeFileSync(join(outDir, 'book_summary.json'), JSON.stringify(summary, null, 2) + '\n');
  return summary;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const i = process.argv.indexOf('--out');
  const out = i > 0 ? process.argv[i + 1] : 'costs';
  const now = Date.now();
  const lines = await measure(makeInfoClient(undefined, undefined, BOOK_ALLOWED), now);
  save(out, lines, now);
  for (const l of lines) {
    if (l.error) console.log(`${l.market}: ERROR ${l.error}`);
    else
      console.log(
        `${l.market} ${l.coin} mid=${l.mid} spread=${l.spread_pct}% depth(bid/ask)=$${l.depth_usd.bid}/$${l.depth_usd.ask} ` +
          ['buy', 'sell'].map((s) => `${s} ` + Object.entries(l[s]).map(([k, c]) => `$${k}:${c.slip_pct}%${c.complete ? '' : '(부족)'}${c.approx ? '(상한)' : ''}`).join(' ')).join(' | '),
      );
  }
  if (lines.every((l) => l.error)) process.exit(1);
}
