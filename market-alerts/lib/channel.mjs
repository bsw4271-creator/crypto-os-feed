// 텔레그램 공개 채널의 웹 미리보기(t.me/s/채널)를 읽는다. 로그인이 필요 없고, 공개된 최근 글 20개쯤이 보인다.
import { plain } from './xml.mjs';

export const isChannel = (url) => /^https:\/\/t\.me\/s\/\w+$/.test(url);

/** 미리보기 HTML → [{ id, title(첫 줄), text(줄바꿈 유지), url, at }] */
export function parseChannel(html) {
  const blocks = String(html ?? '').split('tgme_widget_message_wrap').slice(1);
  if (!blocks.length) throw new Error('채널 글이 보이지 않음');
  const out = [];
  for (const b of blocks) {
    const id = /data-post="([\w]+\/\d+)"/.exec(b)?.[1];
    const at = Date.parse(/<time[^>]*\bdatetime="([^"]+)"/.exec(b)?.[1] ?? '');
    const raw = /js-message_text"[^>]*>([\s\S]*?)<\/div>/.exec(b)?.[1];
    if (!id || !raw || !Number.isFinite(at)) continue;
    const text = raw.split(/<br\s*\/?>/i).map((x) => plain(x)).filter(Boolean);
    if (text.length) out.push({ id, title: text[0], text, url: `https://t.me/${id}`, at });
  }
  return out;
}

/** 코인니스는 제목을 [ ]로 감싼다. 안쪽만 쓴다. */
export const unbracket = (t) => /^\[(.+)\]$/.exec(t)?.[1] ?? t;

/** 한 글에 "제목 / 주소 / 제목 / 주소"가 여러 번 나오면 제목마다 나눈다 */
export function splitPosts(posts) {
  return posts.flatMap((p) => {
    const urls = p.text.filter((x) => /^https?:\/\/\S+$/.test(x));
    if (!urls.length) return [p];
    const out = [];
    p.text.forEach((x, i) => {
      if (/^https?:/.test(x)) return;
      if (/^https?:\/\/\S+$/.test(p.text[i + 1] ?? '')) out.push({ ...p, title: x, url: p.text[i + 1] });
    });
    // 제목 하나에 주소 하나인 보통 글은 첫 줄을 제목으로 둔다
    return out.length > 1 ? out : [{ ...p, url: urls[0] }];
  });
}
