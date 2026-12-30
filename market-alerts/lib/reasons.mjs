// "왜 움직였나"를 기사와 공시 제목에서 찾는다. 지어내지 않고, 찾은 제목과 숫자만으로 확실한 정도를 나눠 적는다.
//  이유(기사)  : 같은 방향으로 움직였다고 쓴 기사가 까닭까지 적은 경우
//  추정        : 같은 날 나온 관련 소식·공시, 같은 업종이나 시장 전체의 움직임
import { DAY, HOUR } from './time.mjs';
import { plain } from './xml.mjs';

const UP = /\b(climbs?|surges?|jumps?|soars?|rises?|gains?|rall(y|ies)|rockets?|spikes?|higher|up)\b/i;
const DOWN = /\b(falls?|drops?|slumps?|slides?|sinks?|plunges?|tumbles?|dives?|crash(es)?|lower|down|loses?)\b/i;
const CAUSE = /\b(as|after|on|amid|following|due to|because|over|despite|why)\b/i;
const BOILER = /weekly recap|daily news|news recap|midday|HSI |HSTI|week ahead|share buy-?back|next day disclosure|monthly return|files? |list of directors|company secretary|names .* (director|officer)|elects|52-week|price target|earnings call transcript|here'?s how|should you|stocks? to (buy|watch)/i;

/** 롱브리지 종목 뉴스 화면 → [{ title, at, url }] (화면에 든 구조화 자료를 읽는다) */
export function parseLongbridge(html) {
  const out = [];
  for (const m of String(html).matchAll(/"@type":"NewsArticle","headline":"((?:[^"\\]|\\.)*)"[\s\S]{0,400}?"url":"([^"]+)","datePublished":"([^"]+)"/g)) {
    let title = m[1];
    try {
      title = JSON.parse(`"${m[1]}"`);
    } catch {
      // 풀리지 않는 글자는 그대로 둔다
    }
    out.push({ title: plain(title), url: m[2], at: Date.parse(m[3]) });
  }
  return out.filter((x) => x.title && Number.isFinite(x.at));
}

/** 일본 공시 RSS → [{ title, at, url }] */
export function parseTdnet(xml) {
  return [...String(xml).matchAll(/<item>([\s\S]*?)<\/item>/g)]
    .map((m) => ({ title: plain(/<title>([\s\S]*?)<\/title>/.exec(m[1])?.[1] ?? '').replace(/^[^:：]{1,30}[:：]/, ''), url: plain(/<link>([\s\S]*?)<\/link>/.exec(m[1])?.[1] ?? '').replace(/^.*rd\.php\?/, ''), at: Date.parse(/<pubDate>([^<]+)/.exec(m[1])?.[1] ?? '') }))
    .filter((x) => x.title && Number.isFinite(x.at));
}
const TD_BORING = /自己株式の(取得状況|消却)|譲渡制限付|役員|人事|払込完了|コーポレート|議決権|定款|訂正|月次|組織変更|株主優待/;

/** 기사 제목들에서 이 움직임을 가장 잘 설명하는 것. → { strong, lines, url } 또는 null */
export function pickReason({ now, ch, news = [] }) {
  const recent = news.filter((x) => now - x.at < 40 * HOUR && x.at - now < HOUR && !BOILER.test(x.title));
  // 방향은 먼저 나온 동사로 본다("drops 6% as new model priced higher")
  const dir = (t) => {
    const [u, d] = [t.search(UP), t.search(DOWN)];
    return u < 0 && d < 0 ? 0 : d < 0 || (u >= 0 && u < d) ? 1 : -1;
  };
  const want = Math.sign(ch);
  const same = recent.filter((x) => dir(x.title) === want && CAUSE.test(x.title)).sort((a, b) => b.at - a.at)[0];
  if (same) return { strong: true, lines: [{ pre: '이유(기사): ', t: same.title }], url: same.url };
  const plainNews = recent.filter((x) => dir(x.title) === 0).sort((a, b) => b.at - a.at)[0];
  const other = recent.filter((x) => dir(x.title) === -want && CAUSE.test(x.title) && now - x.at < 12 * HOUR).sort((a, b) => b.at - a.at)[0];
  if (other) return { strong: false, lines: [{ pre: '오늘 먼저 나온 소식: ', t: other.title }, want < 0 ? '추정: 이 소식에 올랐다가 차익 매물이 나와 되밀린 것일 수 있습니다.' : '추정: 이 소식에 내렸다가 되오르는 것일 수 있습니다.'], url: other.url };
  if (plainNews) return { strong: false, lines: [{ pre: '추정, 관련 소식: ', t: plainNews.title }], url: plainNews.url };
  return null;
}

/** 일본: 최근 사흘 공시 */
export function pickFiling({ now, filings = [] }) {
  const f = filings.filter((x) => now - x.at < 3 * DAY && !TD_BORING.test(x.title)).sort((a, b) => b.at - a.at)[0];
  return f ? { strong: true, lines: [{ pre: '최근 공시(추정 이유): ', t: f.title.slice(0, 160) }], url: f.url } : null;
}

const median = (a) => (a.length ? [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)] : 0);

/** 기사가 없을 때: 같은 업종, 시장 전체와 견준다 */
export function context({ r, sector, peers, all, market }) {
  const pct = (x) => `${x > 0 ? '+' : ''}${x.toFixed(1)}%`;
  const same = peers.filter((p) => p.sym !== r.sym && p.sector && p.sector === sector && Math.sign(p.ch) === Math.sign(r.ch));
  if (same.length) return `추정: 같은 업종(${sector})의 ${same.slice(0, 2).map((p) => `${p.name} ${pct(p.ch)}`).join(', ')}와 함께 움직였습니다.`;
  const mid = median(all.map((x) => x.ch));
  if (Math.sign(mid) === Math.sign(r.ch) && Math.abs(mid) >= 1.2) return `추정: ${market} 시장 전체가 함께 움직이고 있습니다(가운데값 ${pct(mid)}).`;
  return null;
}

export const industryOf = (html) => plain(/href="\/stocks\/industry\/[^"]+"[^>]*>([^<]+)/.exec(String(html).replace(/<!--[\s\S]*?-->/g, ''))?.[1] ?? '') || null;

const KO = { 'Software - Application': '소프트웨어', 'Software - Infrastructure': '소프트웨어·AI', Biotechnology: '바이오', Semiconductors: '반도체', 'Semiconductor Equipment & Materials': '반도체 장비·소재', 'Auto Manufacturers': '자동차', 'Drug Manufacturers - General': '제약', 'Drug Manufacturers - Specialty & Generic': '제약', 'Medical Devices': '의료기기', 'Diagnostics & Research': '진단·임상연구', 'Capital Markets': '증권·가상자산', 'Oil & Gas E&P': '석유·가스', 'Aerospace & Defense': '방산·우주', 'Utilities - Renewable': '신재생 전력', 'Internet Content & Information': '인터넷', 'Real Estate - Development': '부동산 개발', 'Farm Products': '농축산' };
export const industryKo = (x) => (x ? KO[x] ?? x : null);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 종목 하나의 이유를 찾는다. 출처가 막혀도 알림은 그대로 나가게 실패는 삼킨다. */
export async function lookup({ now, market, r, http, pause = 1500, withIndustry = true }) {
  const text = (u) => http.text(u, { timeout: 12_000, tries: 1 }).catch(() => '');
  let found = null;
  if (market === 'JP') found = pickFiling({ now, filings: parseTdnet(await text(`https://webapi.yanoshin.jp/webapi/tdnet/list/${r.sym}.rss?limit=10`)) });
  else {
    // 짧은 사이에 여러 번 읽으면 거절되므로 쉬어 가며 읽는다
    found = pickReason({ now, ch: r.ch, news: parseLongbridge(await text(`https://longbridge.com/en/quote/${r.sym.replace(/^0+/, '')}.${market}/news`)) });
    await sleep(pause);
  }
  const page = withIndustry && !found?.strong ? await text(`https://stockanalysis.com/${market === 'US' ? `stocks/${r.sym.toLowerCase()}` : `quote/${market === 'JP' ? 'tyo' : 'hkg'}/${r.sym}`}/`) : '';
  return { ...(found ?? { strong: false, lines: [], url: null }), sector: industryKo(industryOf(page)) };
}

/** 가격 급변 알림에 붙일 말: 우리가 이미 모아 둔 최근 기사 제목에서 그 종목 이름을 찾는다 */
export function fromPool({ now, names, titles, big = [] }) {
  // 짧은 영문 종목 코드(TAO, OP)는 다른 낱말 속에서 걸리지 않게 낱말 단위로, 대문자 그대로 찾는다
  const has = (t, n) => (/^[A-Z0-9]{2,6}$/.test(n) ? new RegExp(`(?<![A-Za-z0-9])${n}(?![A-Za-z0-9])`).test(t) : t.toLowerCase().includes(n.toLowerCase()));
  for (const n of names) {
    const hit = titles.filter((x) => now - x.at < 2 * HOUR && has(x.title, n) && !/특징주 ?모음|마감|시황/.test(x.title)).sort((a, b) => (/[가-힣]/.test(b.title) ? 1 : 0) - (/[가-힣]/.test(a.title) ? 1 : 0) || b.at - a.at)[0];
    if (hit) return { pre: `${n} 관련 최근 기사(추정 이유): `, t: hit.title.slice(0, 160) };
  }
  const b = big.filter((x) => now - x.t < 2 * HOUR).at(-1);
  return b ? { pre: '비슷한 때 나온 큰 소식(추정 이유): ', t: b.title } : null;
}
