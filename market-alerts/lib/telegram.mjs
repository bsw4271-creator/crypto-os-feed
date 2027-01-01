// 텔레그램 전송과 글 모양. 토큰과 채팅 번호는 어디에도 출력하지 않는다(이 저장소와 실행 기록은 공개다).
import { stampKst } from './time.mjs';

export const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const attr = (s) => esc(s).replace(/"/g, '&quot;');
const LIMIT = 3800; // 텔레그램 한도는 4,096자

/** 알림 한 건 → 텔레그램 글. 바깥에서 온 글자는 모두 여기서 안전하게 바꾼다. */
export function render(item) {
  const out = [`${item.icon} <b>${esc(item.title)}</b>`, ...(item.lines ?? []).map(esc)];
  const from = item.url ? `<a href="${attr(item.url)}">${esc(item.source)}</a>` : esc(item.source ?? '');
  if (from) out.push(`${from}${item.at ? ` · ${stampKst(item.at)}` : ''}`);
  return out.join('\n');
}

// 매매 신호, LP 알림, 브리핑과 한 방을 쓰므로 꼬리표를 단다. 텔레그램에서 누르면 그 종류만 모아 볼 수 있다.
export const TAGS = { auctions: '국채입찰', macro: '미국지표', prices: '급변', news: '뉴스', dart: '한국공시', listings: '거래소공지', whales: '고래', stables: '스테이블코인', filings: '한국공시', overseas: '급등주', fedreg: '정책', mints: '코인', traders: '지갑추적' };

/** 한 묶음 → 메시지 하나 */
export function compose(group) {
  const tags = [...new Set(group.map((x) => x.tag ?? TAGS[x.src] ?? '봇점검'))].map((t) => `#${t}`);
  const text = `${group.map(render).join('\n\n')}\n\n#속보 ${tags.join(' ')}`;
  return text.length > LIMIT ? text.replace(/<[^>]+>/g, '').slice(0, LIMIT) : text; // 이미 안전하게 바꾼 글이라 꾸밈만 뗀다
}

/** 여러 건을 메시지로 묶는다. 길면 나눈다. */
export function pack(items) {
  const groups = [];
  let size = 0;
  for (const x of items) {
    const n = render(x).length + 2;
    if (groups.length && size + n <= LIMIT - 80) groups.at(-1).push(x);
    else {
      groups.push([x]);
      size = 0;
    }
    size += n;
  }
  return groups;
}

// 연결조차 안 된 오류. 글이 텔레그램에 닿지 않은 것이 확실하므로 다시 보내도 겹치지 않는다
const NOT_SENT = new Set(['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'EHOSTUNREACH', 'ENETUNREACH', 'UND_ERR_CONNECT_TIMEOUT']);
/** 글을 건넨 뒤 답만 못 받았다는 뜻. 이미 도착했을 가능성이 커서 다시 보내지 않는다. */
export const UNSURE = 'TELEGRAM_NO_REPLY';

/**
 * 답이 늦다고 다시 보내면 같은 글이 여러 번 간다(2026-12-30 10:16에 한 글이 거듭 갔다).
 * 그래서 닿지 않은 것이 확실할 때만 다시 보내고, 답만 못 받았으면 UNSURE를 던진다.
 * 짧은 오류 이름만 던진다. 통신 오류 글에는 토큰이 든 주소가 섞일 수 있다. */
export async function sendTelegram({ token, chat, text, silent = false, fetchImpl = globalThis.fetch, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  const t = String(token ?? '').trim().replace(/^bot/i, '');
  const c = String(chat ?? '').trim();
  if (!/^\d+:[\w-]+$/.test(t)) throw new Error('TELEGRAM_BOT_TOKEN_FORMAT');
  if (!/^-?\d+$/.test(c)) throw new Error('TELEGRAM_CHAT_ID_FORMAT');
  let html = true;
  for (let attempt = 1; ; attempt++) {
    let code;
    let wait = 4000;
    try {
      const res = await fetchImpl(`https://api.telegram.org/bot${t}/sendMessage`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          chat_id: c,
          text: html ? text : text.replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&'),
          ...(html ? { parse_mode: 'HTML' } : {}),
          disable_notification: silent,
          link_preview_options: { is_disabled: true },
        }),
        redirect: 'error',
        signal: AbortSignal.timeout(40_000),
      });
      if (res.ok) return; // 텔레그램은 글을 올렸을 때만 200을 준다. 본문이 늦어도 보낸 것이다
      const body = await res.json().catch(() => null);
      code = `TELEGRAM_HTTP_${res.status}`;
      if (res.status === 400 && html) {
        html = false; // 글 모양 때문에 거절되면 꾸밈 없이 한 번 더
        wait = 0;
      } else if (res.status === 429) wait = Math.min(30, Number(body?.parameters?.retry_after) || 5) * 1000;
      else if (res.status === 504) throw Object.assign(new Error(UNSURE), { final: true });
      else if (res.status < 500) throw Object.assign(new Error(code), { final: true });
    } catch (e) {
      if (e?.final) throw e;
      if (!code && !NOT_SENT.has(e?.cause?.code)) throw new Error(UNSURE);
      code ??= 'TELEGRAM_NETWORK';
    }
    if (attempt >= 3) throw new Error(code);
    if (wait) await sleep(wait);
  }
}
