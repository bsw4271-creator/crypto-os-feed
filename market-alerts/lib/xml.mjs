// RSS 2.0과 Atom을 읽는 작은 해석기. 외부 꾸러미를 쓰지 않는다(설치할 것도, 점검할 것도 없게).

const NAMED = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', middot: '·', hellip: '…',
  lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', ndash: '–', mdash: '—', bull: '•',
};

export function unescapeXml(s) {
  return String(s ?? '').replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, k) => {
    if (k[0] === '#') {
      const n = /^#x/i.test(k) ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : all;
    }
    return NAMED[k.toLowerCase()] ?? all;
  });
}

/** 태그를 걷어 내고 한 줄로. CDATA 안의 &amp; 도 푼다. */
export function plain(s) {
  const raw = String(s ?? '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
  return unescapeXml(unescapeXml(raw).replace(/<\/?[a-z][^>]*>/gi, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

const tag = (block, name) => new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i').exec(block)?.[1] ?? null;

/** 날짜 글자 → 밀리초. 시간대가 없으면 한국 시간으로 본다(국내 언론사 RSS). utc면 세계 표준시(Investing.com). */
export function parseDate(s, utc = false) {
  const t = plain(s);
  if (!t) return null;
  const zoned = /(?:Z|GMT|UTC|EST|EDT|PST|PDT|[+-]\d{2}:?\d{2})$/i.test(t);
  const iso = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}/.test(t) ? t.replace(' ', 'T') : t;
  const ms = Date.parse(zoned ? iso : /T/.test(iso) ? `${iso}+09:00` : `${iso} +0900`);
  return Number.isFinite(ms) ? ms + (utc && !zoned ? 9 * 3_600_000 : 0) : null;
}

export function parseFeed(xml, { utc = false } = {}) {
  const text = String(xml ?? '');
  if (!/<(?:rss|feed|rdf:RDF)[\s>]/i.test(text)) throw new Error('RSS가 아닌 응답');
  const firstItem = text.search(/<(?:item|entry)[\s>]/i);
  const title = plain(tag(firstItem > 0 ? text.slice(0, firstItem) : text, 'title'));
  const items = [];
  for (const m of text.matchAll(/<(item|entry)(?:\s[^>]*)?>([\s\S]*?)<\/\1>/gi)) {
    const b = m[2];
    const link = plain(tag(b, 'link')) || unescapeXml(/<link[^>]*\bhref=["']([^"']+)["']/i.exec(b)?.[1] ?? '') || plain(tag(b, 'guid'));
    items.push({
      title: plain(tag(b, 'title')),
      url: /^https?:\/\//.test(link) ? link : null,
      at: parseDate(tag(b, 'pubDate') ?? tag(b, 'published') ?? tag(b, 'updated') ?? tag(b, 'dc:date'), utc),
    });
  }
  return { title, items };
}
