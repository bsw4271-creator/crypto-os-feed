// 낱말을 미리 정해 두지 않고 찾는 두 가지: 테마·급등주 제목, 여러 매체가 한꺼번에 쓰기 시작한 일.
// 2026-12-23 "실험용 원숭이" 관련주처럼 목록에 없던 주제를 놓친 뒤에 더했다.
import { HOUR } from './time.mjs';

const clean = (t) => t.replace(/^[^\p{L}\p{N}[("'“‘$]+/u, '').replace(/^(\[[^\]]{1,16}\]\s*)+/, '').replace(/…$|\.\.\.$/, '').trim();

/* ---------- 테마·급등주 ---------- */
const MOVE = /급등|상한가|폭등|치솟|껑충|들썩|급락|하한가|강세|약세|질주|폭락|↑|↓/;
const THEME_NOT = /마감|개장|코스피|코스닥|증시|지수|시황|ETF|ETN|프리마켓|애프터마켓|나스닥|다우|상승주|급등주|브리핑|오늘의|주요 ?특징주|삼전닉스|신고가|나홀로|순매수|초고수|상장 첫날|공모가|IPO|하는 법|주의보|사기|리딩방|선 (회복|붕괴|돌파)|개미|수익률/;
const THEME = /([\p{L}\p{N}·‧&]{2,}?)\s?(?:관련주|수혜주|테마주|테마|株|주(?=\s?(?:동반|일제히|줄줄이|연일|급등|급락|강세|약세|들썩|상한가)|,))/gu;
const NOT_THEME = /^(특징|관련|기술|성장|대형|중소형|소형|우량|종목|개별|전|금|이번|다음|최대|공모|자사|배당|신|구|美|中|日|유통|지주|해당|일부|상장|주도|테마|수혜|국내|해외|미국|중국|일본|급등|동반|차|제약바이오)$/;

export function themeOf(title) {
  const t = clean(title);
  if (!MOVE.test(t) || THEME_NOT.test(t)) return null;
  for (const m of t.matchAll(THEME)) {
    const name = m[1].replace(/^[·‧&]+|[·‧&]+$/g, '').replace(/^(?:확정|기대|강화|부각|급등)[·‧]/, '');
    if (name.length >= 2 && !NOT_THEME.test(name) && !/(에|으로|에서|에도|속|등)$/.test(name)) return { name, title: t, down: /급락|하한가|약세|폭락|↓/.test(t) && !/급등|강세|상한가|폭등/.test(t) };
  }
  return null;
}

/** "그린광학, ... 23% 급등" → 회사와 폭. 20%가 넘거나 상·하한가일 때만 */
export function stockOf(title) {
  const t = clean(title);
  if (!MOVE.test(t) || THEME_NOT.test(t)) return null;
  const name = /^["'“‘]?([\p{L}\p{N}&·.()\- ]{2,20}?)["'”’]?\s*,/u.exec(t)?.[1]?.trim();
  if (!name || /^[美中日韓]|관련주|株|테마/.test(name) || name.split(' ').length > 3) return null;
  const pct = Math.max(0, ...[...t.matchAll(/(\d+(?:\.\d+)?)\s?%/g)].map((m) => Number(m[1])).filter((x) => x <= 31));
  if (pct < 20 && !/상한가|하한가/.test(t)) return null;
  return { name, title: t, down: /급락|하한가|폭락|↓|내려|하락/.test(t) };
}

const same = (a, b) => a === b || (Math.min(a.length, b.length) >= 2 && (a.startsWith(b) || b.startsWith(a) || a.split(/[·‧]/).some((x) => x.length >= 2 && b.split(/[·‧]/).includes(x))));

/** 새 제목들 → 알릴 것. told: [{t, k}] 는 스스로 고친다. */
export function themeItems({ now, titles, told, room }) {
  const items = [];
  const push = (k, hours, x, item) => {
    if (told.some((y) => y.k[0] === k[0] && now - y.t < hours * HOUR && same(y.k.slice(2), k.slice(2)))) return;
    told.push({ t: now, k });
    if (items.length < room) items.push({ key: `${k}|${now}`, title: item.title, lines: [], url: x.url, source: x.o, at: x.at, ...item });
  };
  for (const x of [...titles].sort((a, b) => a.at - b.at)) {
    if (!/[가-힣]/.test(x.title)) continue;
    const g = themeOf(x.title);
    if (g) {
      push(`t|${g.name}`, 20, x, { icon: g.down ? '📉' : '🔥', title: g.title, lines: [`테마: ${g.name}`], tag: '테마' });
      continue;
    }
    const s = stockOf(x.title);
    if (s) push(`s|${s.name}`, 72, x, { icon: s.down ? '📉' : '🚀', title: s.title, tag: '급등주' });
  }
  return items;
}

/* ---------- 여러 매체가 한꺼번에 쓰는 일 ---------- */
const WIN = 3 * HOUR;
const STOP_KO = /^(속보|단독|종합|특징주|포토|영상|인터뷰|마감|개장|오늘|내일|올해|내년|지난해|작년|상반기|하반기|분기|이번|오전|오후|장중|장초반|전망|기대|기대감|우려|영향|확대|강화|추진|발표|검토|계획|가능성|이유|때문|위해|대비|관련|이상|이하|만에|동안|최대|최고|최저|최초|역대|전년|전월|억원|조원|만원|달러|원대|퍼센트|상승|하락|급등|급락|강세|약세|반등|출발|돌파|주가|시장|투자|기업|정부|미국|중국|일본|한국|글로벌|서울|국내|해외|그룹|대표|회장|사장|공개|개최|선정|체결|지원|도입|운영|진행|시작|본격화|주목|성장|경쟁|서비스|사업|기술|산업|고객|상품)$/;
const STOP_EN = /^(the|and|for|with|from|after|over|into|says?|said|its|has|have|was|were|will|are|new|stocks?|shares?|markets?|deal|years?|amid|than|that|this|what|why|how|reports?|sources?|could|may|more|billion|million|percent|first|week|wall|street|data|banks?|company|companies|their|his|her|not|but|you|your|about|against|before|inc|corp|plans?|set|get|off|out|all|top|best|just|here|president|tax|end|day|today|talks|ceo|group|global|2026|2027|2025|dec|december)$/i;
const DULL = /내정|연임|선임|취임|임명|사임|퇴임|조직 ?개편|임원 ?인사|승진|노조|포용금융|MOU|업무 ?협약|맞손|목표가|목표주가|공모주|청약|분양|상장 첫날|상장 추진|이벤트|출시|수상|기부|봉사|장학|마감|출발|개장|코스피|코스닥|증시|환율|새벽배송|클릭 ?e?종목|종목 ?NOW|핫스탁|주간 ?전망|부고|게시판|포토|칼럼|사설|기고|오늘의|날씨|운세|기준금리 전망|주담대|지방 ?이전|세종 ?이전|삭발|연봉|퇴직|캠페인|동참|시장조성/;
const DULL_EN = /\b(stocks? (rise|fall|gain|set|open|close|end|mixed|slip|climb|jump)|stock indexes|stocks were|futures|wall st|market wrap|how to|should you|here's|best|opinion|dow|nasdaq|s&p|nikkei|topix|hang seng|premarket|ASX|FTSE|DAX|yields?|opening|closing)\b/i;
const josa = (w) => w.replace(/(으로|에서|에게|까지|부터|이라|라며|라고|에는|에도|하며|이며|들은|들이|들의|은|는|이|가|을|를|의|에|로|과|와|도|만)$/, (m) => (w.length - m.length >= 2 ? '' : m));

// 영어와 한국어 기사가 같은 일을 다루면 한 이야기로 묶기 위한 짧은 낱말표
const LEX = { trump: '트럼프', nvidia: '엔비디아', truce: '휴전', ceasefire: '휴전', trade: '무역', chip: '반도체', chips: '반도체', semiconductor: '반도체', semiconductors: '반도체', bill: '법안', export: '수출', exports: '수출', tariff: '관세', tariffs: '관세', fed: '연준', spacex: '스페이스x', openai: '오픈ai', anthropic: '앤트로픽', iran: '이란', israel: '이스라엘', russia: '러시아', ukraine: '우크라이나', toyota: '도요타', 토요타: '도요타', nissan: '닛산', honda: '혼다', micron: '마이크론', hynix: '하이닉스', sk하이닉스: '하이닉스', samsung: '삼성전자', extend: '연장', extends: '연장', extended: '연장', extension: '연장', inflation: '물가', rate: '금리', rates: '금리', tesla: '테슬라', apple: '애플', google: '구글', alphabet: '구글', meta: '메타', amazon: '아마존', microsoft: '마이크로소프트', rare: '희토류', earths: '희토류', merger: '합병', acquire: '인수', acquires: '인수', acquisition: '인수', sanctions: '제재', hack: '해킹', hacked: '해킹', bankruptcy: '파산', oil: '유가', bitcoin: '비트코인', asml: 'asml', 미중: null, 대중: null };
const canon = (w) => (Object.hasOwn(LEX, w) ? LEX[w] : w);

export const wordsOf = (t) =>
  [...new Set(t.replace(/무역휴전/g, '무역 휴전').replace(/\[[^\]]{1,14}\]|\([^)]{1,12}\)/g, ' ').replace(/[^\p{L}\p{N}\s.%]/gu, ' ').split(/\s+/).map((w) => (/[가-힣]/.test(w) ? josa(w) : w.toLowerCase().replace(/\.$/, ''))).map(canon))].filter(
    (w) => w && w.length >= (/[가-힣]/.test(w) ? 2 : 3) && !/^[\d.,%]+(만|천|억|조|원|달러|명|개|년|월|일|배|%)*$/.test(w) && !STOP_KO.test(w) && !STOP_EN.test(w),
  );
const near = (a, b) => a === b || (/[가-힣]/.test(a) && /[가-힣]/.test(b) && Math.min(a.length, b.length) >= 3 && (a.startsWith(b) || b.startsWith(a)));
export const shared = (a, b) => a.filter((x) => b.some((y) => near(x, y))).length;

/** 알릴 때마다 stories에 남겨, 같은 일을 다른 규칙이 또 알리지 않게 한다 */
export const knownStory = (stories, w, now) => stories.some((s) => now - s.t < 24 * HOUR && (shared(w, s.w) >= 3 || (s.w.length <= 4 && shared(w, s.w) >= 2)));

/** 3시간 안에 서로 다른 매체 여러 곳이 같은 일을 쓰면 알린다. 국내 4곳([속보]가 있으면 3곳), 영어 3곳. */
export function buzzItems({ now, titles, stories, room }) {
  const list = titles.filter((x) => now - x.at < WIN && !(/[가-힣]/.test(x.title) ? DULL : DULL_EN).test(x.title)).map((x) => ({ ...x, w: wordsOf(x.title), ko: /[가-힣]/.test(x.title) })).filter((x) => x.w.length >= 3).sort((a, b) => a.at - b.at);
  const items = [];
  for (const x of list) {
    const g = list.filter((y) => y === x || shared(x.w, y.w) >= 3);
    const outlets = new Set(g.map((y) => y.o));
    const flash = g.some((y) => /[[(]속보[\])]/.test(y.title));
    if (outlets.size < (g.every((y) => !y.ko) || flash ? 3 : 4) || g.every((y) => y.old)) continue;
    // 이야기의 뼈대: 두 곳 이상이 쓴 낱말
    const core = [...new Set(g.flatMap((y) => y.w))].filter((w) => g.filter((y) => y.w.some((z) => near(z, w))).length >= 2);
    if (g.some((y) => knownStory(stories, y.w, now)) || knownStory(stories, core, now)) continue;
    stories.push({ t: now, w: core });
    if (items.length >= room) continue;
    const score = (y) => (y.ko ? 25 : 0) + shared(y.w, core) * 10 - Math.max(0, y.title.length - 55);
    const best = [...g].sort((a, b) => score(b) - score(a) || a.at - b.at)[0];
    items.push({ key: `buzz|${best.title}`, icon: '📰', title: best.title, lines: [`매체 ${outlets.size}곳이 함께 보도`], url: best.url, source: best.o, at: g[0].at, tag: '화제', tr: true });
  }
  return items;
}

/* ---------- 해외 특징주 제목 (중국어·일본어·영어) ---------- */
const CN = /(概念股|概念|板块|板塊|行业股|行業股|股)(集体|集體|普涨|普漲|走强|走強|走高|拉升|大涨|大漲|爆发|爆發|涨幅居前|漲幅居前|齐涨|齊漲|走低|大跌|齐跌|齊跌|跌幅居前|再度走强|再度走強|持续走高|持續走高)/;
const JP = /(関連株|関連銘柄|関連)が?.{0,6}(急騰|急伸|大幅高|軒並み高|一斉高|急落|ストップ高)/;
export function foreignTheme(title) {
  if (/[\u3040-\u30ff]/.test(title)) return JP.test(title) ? 'ja' : null;
  if (/[\u4e00-\u9fff]/.test(title) && !/[가-힣]/.test(title)) return CN.test(title) && !/收评|收評|收市|收盘|收盤|午评|午評|开盘|開盤|亚股|亞股|ETF|指数|指數|大盘|恒指/.test(title) ? 'zh' : null;
  // "Nissan shares jump 14% on ..." : 큰 회사 한 곳이 10% 넘게 움직인 영어 제목
  const pct = [...title.matchAll(/(\d+(?:\.\d+)?)\s?%/g)].map((m) => Number(m[1]));
  return /\b(shares|stock)\b.{0,20}\b(jumps?|soars?|surges?|rockets?|plunges?|tumbles?|sinks?|crash(es)?)\b/i.test(title) && pct.some((x) => x >= 10 && x <= 90) && !/InvestingPro|transcript|year to date|ytd|since|this year|months?|after hours call/i.test(title) ? 'en' : null;
}

export function foreignItems({ now, titles, told, room }) {
  const items = [];
  for (const x of [...titles].sort((a, b) => a.at - b.at)) {
    const lang = foreignTheme(x.title);
    if (!lang) continue;
    // 간체와 번체로 두 번 나오는 같은 기사를 종목 번호로 묶는다
    const code = /[(（](\d{4,6})/.exec(x.title)?.[1];
    const who = lang === 'en' ? x.title.replace(/^(why|update \d-|update:)\s*/i, '').split(/\s+/).slice(0, 1).join(' ').replace(/['’]s$/, '') : (code ?? x.title.slice(0, 12));
    const k = `f|${who.toLowerCase()}`;
    if (told.some((y) => y.k === k && now - y.t < (lang === 'en' ? 48 : 20) * HOUR)) continue;
    told.push({ t: now, k });
    if (items.length < room) items.push({ key: `${k}|${now}`, icon: '🌏', title: x.title, lines: [], url: x.url, source: x.o, at: x.at, tag: '해외', tr: true });
  }
  return items;
}
