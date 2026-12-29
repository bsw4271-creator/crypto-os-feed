// 외국어 제목을 우리말로. MyMemory 무료 번역(키 없음)에 공개된 기사 제목만 보낸다.
// 무료 한도는 접속 주소별로 세는데 GitHub 서버 주소는 여럿이 나눠 써서, 남이 다 써 버린 주소에 걸리면 거절된다
// (2026-12-24에 네 번 가운데 한 번). 그때는 보내지 않고 두었다가 5분 뒤 다음 실행에서 다시 옮긴다.
// 세 번 모두 안 되면 소식이 사라지지 않게 원문으로 보낸다.
// 정책·기업·긴급 속보(now)는 번역을 기다리다 늦지 않게, 한 번 안 되면 바로 원문으로 보낸다.
import { plain } from './xml.mjs';

const TRIES = 3;
export const langOf = (t) => (/[가-힣]/.test(t) ? 'ko' : /[\u3040-\u30ff]/.test(t) ? 'ja' : /[\u4e00-\u9fff]/.test(t) ? 'zh-CN' : 'en');

async function toKorean(title, http) {
  const q = title.replace(/\s*(?:\.{3}|…)\s*$/, '').slice(0, 400);
  const j = await http.json(`https://api.mymemory.translated.net/get?q=${encodeURIComponent(q)}&langpair=${langOf(q)}|ko`, { timeout: 8000, tries: 1 });
  const ko = plain(j?.responseData?.translatedText);
  if (Number(j?.responseStatus) !== 200 || !/[가-힣]/.test(ko)) throw new Error('번역 거절');
  return ko;
}

/** items → { ready: 지금 보낼 것, wait: 다음 실행에서 다시 옮길 것 } */
export async function translateItems(items, http) {
  const ready = [];
  const wait = [];
  const done = await Promise.all(
    items.map(async (x) => {
      // 줄 가운데 { pre, t }는 t만 옮겨 붙인다(급등락 이유로 찾은 기사 제목)
      const flat = (l) => (typeof l === 'string' ? l : `${l.pre}${l.t}`);
      const lines = x.lines ?? [];
      const title = x.tr && langOf(x.title) !== 'ko';
      if (!title && !lines.some((l) => typeof l !== 'string' && langOf(l.t) !== 'ko')) return { ...x, lines: lines.map(flat) };
      try {
        const t = title ? await toKorean(x.title, http) : x.title;
        const ls = await Promise.all(lines.map(async (l) => (typeof l === 'string' || langOf(l.t) === 'ko' ? flat(l) : `${l.pre}${await toKorean(l.t, http)}`)));
        return { ...x, title: t, lines: [...ls, title || x.firm !== undefined ? '자동 번역 (원문은 링크)' : '이유는 자동 번역'], tr: false };
      } catch {
        const n = (x.trTries ?? 0) + 1;
        return n < TRIES && !x.now ? { ...x, trTries: n, hold: true } : { ...x, lines: [...lines.map(flat), '번역이 되지 않아 원문으로 보냅니다'], tr: false };
      }
    }),
  );
  for (const { hold, ...x } of done) (hold ? wait : ready).push(x);
  return { ready, wait };
}
