// Writes signals/grok_watch.json: is the Grok bot's HYPE perp where the signal says it should be?
// Address comes from the GROK_HL_ADDRESS secret and is never written out. Read-only client.
// Usage: node watch.mjs [--out signals]
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeInfoClient } from './signal.mjs';
import { readAccount, watchStep } from './lib/watch.mjs';

export const WATCH_ALLOWED = new Set(['clearinghouseState', 'allMids']);

if (import.meta.url === `file://${process.argv[1]}`) {
  const i = process.argv.indexOf('--out');
  const out = i > 0 ? process.argv[i + 1] : 'signals';
  const addr = process.env.GROK_HL_ADDRESS?.trim();
  if (!addr || !/^0x[0-9a-fA-F]{40}$/.test(addr)) {
    console.log('GROK_HL_ADDRESS 없음 — 감시 건너뜀');
    process.exit(0);
  }
  const post = makeInfoClient(globalThis.fetch, undefined, WATCH_ALLOWED);
  const sig = JSON.parse(readFileSync(join(out, 'hype_trend.json'), 'utf8'));
  const [ch, mids] = await Promise.all([post({ type: 'clearinghouseState', user: addr }), post({ type: 'allMids' })]);
  const file = join(out, 'grok_watch.json');
  const prev = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
  const w = watchStep(prev, sig, readAccount(ch), Number(mids?.HYPE) || null, Date.now());
  writeFileSync(file, JSON.stringify(w, null, 2) + '\n');
  console.log(`[감시] 목표=${w.signal_target} 실제=${w.actual} ok=${w.ok} ${w.alerts.join(' / ')}`);
}
