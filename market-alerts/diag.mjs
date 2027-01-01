import { parseChannel } from './lib/channel.mjs';
import * as prices from './sources/prices.mjs';
import { makeHttp } from './lib/http.mjs';
import { readFileSync } from 'node:fs';
import { parseConfig } from './lib/config.mjs';
const UA = { 'user-agent': 'market-alerts/1.0 (personal alert bot)' };
await Promise.all(['marketfeed', 'financialjuice', 'stockhubkr', 'insidertracking'].map(async (c) => { let b = ''; const all = [];
  for (let i = 0; i < 260; i++) { let p; try { p = parseChannel(await (await fetch(`https://t.me/s/${c}${b}`, { headers: UA, signal: AbortSignal.timeout(20000) })).text()); } catch { break; } if (!p.length) break; all.push(...p); if (Math.min(...p.map((x) => x.at)) < Date.now() - 9 * 86400e3) break; b = `?before=${Math.min(...p.map((x) => +x.id.split('/')[1]))}`; await new Promise((r) => setTimeout(r, 300)); }
  console.log('@@ N', c, all.length); for (const x of all) console.log('@@%%' + JSON.stringify([c, x.at, x.title.slice(0, 230)])); }));
const cfg = parseConfig(readFileSync(new URL('./config.json', import.meta.url), 'utf8')); const http = makeHttp({ owner: 'bsw4271-creator' }); const HL = 'https://api.hyperliquid.xyz/info';
const main = prices.parseCtxs(await http.post(HL, { type: 'metaAndAssetCtxs' }));
for (const w of prices.others(main, cfg.prices)) { const c = await http.post(HL, { type: 'candleSnapshot', req: { coin: w.code, interval: '5m', startTime: Date.now() - 14 * 86400e3, endTime: Date.now() } }).catch(() => []); await new Promise((r) => setTimeout(r, 300)); console.log('@@##' + JSON.stringify([w.code, w.th, main[w.code].vol, c[0]?.t, c.map((x) => +x.c)])); }
