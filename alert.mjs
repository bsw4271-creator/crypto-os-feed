// Sends one Telegram message when a signal flips, something breaks or a planned buy day comes (what and when: lib/alert.mjs).
// Runs inside the hourly feed workflow, after signal.mjs and watch.mjs. Plain fetch to one address, no AI, no orders.
// Needs two repository secrets, TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID; without them it does nothing.
// Neither value is ever printed or written, only error codes are: this repository and its run logs are public.
// Usage: node alert.mjs [--dir signals] [--dry]   (--dry prints the message; sends and writes nothing)
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { alertStep } from './lib/alert.mjs';

export const STATE_FILE = 'telegram_state.json';

const readJson = (file) => {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
};

/** Throws a short code only. A network error can carry the address, and the address contains the token. */
export async function sendTelegram({ token, chat, text, fetchImpl = globalThis.fetch, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  const t = String(token ?? '').trim().replace(/^bot/i, '');
  const c = String(chat ?? '').trim();
  if (!/^\d+:[\w-]+$/.test(t)) throw new Error('TELEGRAM_BOT_TOKEN_FORMAT');
  if (!/^-?\d+$/.test(c)) throw new Error('TELEGRAM_CHAT_ID_FORMAT');
  for (let attempt = 1; ; attempt++) {
    let code;
    try {
      const res = await fetchImpl(`https://api.telegram.org/bot${t}/sendMessage`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ chat_id: c, text, disable_web_page_preview: true }),
        redirect: 'error',
        signal: AbortSignal.timeout(15000),
      });
      const body = await res.json().catch(() => null);
      if (res.ok && body?.ok === true) return;
      code = `TELEGRAM_HTTP_${res.status}`;
      if (res.status < 500 && res.status !== 429) throw Object.assign(new Error(code), { final: true });
    } catch (e) {
      if (e?.final) throw e;
      code ??= 'TELEGRAM_NETWORK';
    }
    if (attempt >= 2) throw new Error(code);
    await sleep(5000);
  }
}

export async function run({ dir, env, nowMs, dry = false, send = sendTelegram, log = console.log }) {
  const token = env.TELEGRAM_BOT_TOKEN?.trim();
  const chat = env.TELEGRAM_CHAT_ID?.trim();
  if (!dry && (!token || !chat)) {
    log('[알림] 텔레그램 비밀값 없음 — 건너뜀');
    return 0;
  }
  const file = join(dir, STATE_FILE);
  const prev = readJson(file);
  // an unreadable record must not look like a first run, or every hour would say hello again
  if (!prev && existsSync(file)) {
    log('[알림] 기록 파일을 읽지 못함');
    return 1;
  }
  const files = {
    signals: { BTC: readJson(join(dir, 'btc_trend.json')), ETH: readJson(join(dir, 'eth_trend.json')), HYPE: readJson(join(dir, 'hype_trend.json')) },
    watch: readJson(join(dir, 'grok_watch.json')),
  };
  const { text, told } = alertStep(prev?.told ?? null, files, nowMs);
  if (dry) {
    log(text || '(보낼 것 없음)');
    return 0;
  }
  const save = (rec) => {
    const body = JSON.stringify({ schema: 'telegram_state/1', note: '소유자에게 마지막으로 알린 상태(중복 알림 방지용). 신호가 아니며 그록봇은 읽지 않음.', ...rec }, null, 2) + '\n';
    if (!existsSync(file) || readFileSync(file, 'utf8') !== body) writeFileSync(file, body);
  };
  if (!text) {
    save({ told, last_sent_at: prev?.last_sent_at ?? null, failed_since: null, last_error: null });
    log('[알림] 바뀐 것 없음');
    return 0;
  }
  try {
    await send({ token, chat, text });
  } catch (e) {
    // `told` stays as it was, so the next run sends this again
    if (prev) save({ told: prev.told, last_sent_at: prev.last_sent_at ?? null, failed_since: prev.failed_since ?? new Date(nowMs).toISOString(), last_error: e.message });
    log(`[알림] 전송 실패 ${e.message} — 다음 실행 때 다시 보냄`);
    return 1;
  }
  save({ told, last_sent_at: new Date(nowMs).toISOString(), failed_since: null, last_error: null });
  log(`[알림] 보냄: ${text.split('\n')[0]}`);
  return 0;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const i = process.argv.indexOf('--dir');
  process.exitCode = await run({ dir: i > 0 ? process.argv[i + 1] : 'signals', env: process.env, nowMs: Date.now(), dry: process.argv.includes('--dry') });
}
