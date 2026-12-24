// 외국어 제목을 우리말로. MyMemory 무료 번역(키 없음, 하루 5천 자)에 공개된 기사 제목만 보낸다.
// 번역이 안 되면 원문 그대로 보낸다. 번역 때문에 속보가 늦거나 사라지지 않게 한다.
import { plain } from './xml.mjs';

export const langOf = (t) => (/[가-힣]/.test(t) ? 'ko' : /[\u3040-\u30ff]/.test(t) ? 'ja' : /[\u4e00-\u9fff]/.test(t) ? 'zh-CN' : 'en');

export async function translateItems(items, http) {
  return Promise.all(
    items.map(async (x) => {
      if (!x.tr || langOf(x.title) === 'ko') return x;
      try {
        const j = await http.json(`https://api.mymemory.translated.net/get?q=${encodeURIComponent(x.title.slice(0, 400))}&langpair=${langOf(x.title)}|ko`, { timeout: 8000, tries: 1 });
        const ko = plain(j?.responseData?.translatedText);
        if (Number(j?.responseStatus) !== 200 || !/[가-힣]/.test(ko)) return x;
        return { ...x, title: ko, lines: [...x.lines, `원문(자동 번역): ${x.title.slice(0, 120)}`] };
      } catch {
        return x;
      }
    }),
  );
}
