// 기업 사고 속보. 해킹·리콜·인수·경영진 교체처럼 이미 일어난 일은 속보 채널 한 곳만 써도 바로 알린다.
// 2026-12-29 구글의 제미나이 코드 유출은 23:14에 속보 채널 두 곳에 떴는데, 세 곳을 기다리다 36분을 흘려보냈다.
import { HOUR } from './time.mjs';
import { RELAY, WIN, knownStory, shared, wordsOf } from './themes.mjs';

// news.json의 "기업"·"거래소"에 더해 살피는 큰 회사. 해킹·유출은 이 목록에 없는 곳도 알린다.
const MORE = {
  오라클: 'Oracle', 팔란티어: 'Palantir', 넷플릭스: 'Netflix', 퀄컴: 'Qualcomm', ASML: 'ASML', 'Arm|암홀딩스': 'Arm Holdings', 소프트뱅크: 'SoftBank', 알리바바: 'Alibaba', 텐센트: 'Tencent', 바이두: 'Baidu', 바이트댄스: 'ByteDance', 딥시크: 'DeepSeek', 화웨이: 'Huawei', 샤오미: 'Xiaomi', 'BYD|비야디': 'BYD', 폭스콘: 'Foxconn', 'xAI': 'xAI', 미스트랄: 'Mistral',
  코어위브: 'CoreWeave', '슈퍼마이크로': 'Super ?Micro', 델: 'Dell', 시스코: 'Cisco', 세일즈포스: 'Salesforce', 클라우드플레어: 'Cloudflare', 크라우드스트라이크: 'CrowdStrike', 버크셔: 'Berkshire', 'JP모건|JP모간': 'JPMorgan', 골드만삭스: 'Goldman Sachs', 모건스탠리: 'Morgan Stanley', '뱅크오브아메리카': 'Bank of America', 씨티그룹: 'Citigroup', 블랙록: 'BlackRock', 비자: 'Visa', 마스터카드: 'Mastercard',
  보잉: 'Boeing', 에어버스: 'Airbus', 도요타: 'Toyota', 혼다: 'Honda', 닛산: 'Nissan', 폭스바겐: 'Volkswagen', '제너럴모터스|GM': 'General Motors', 포드: 'Ford', 일라이릴리: 'Eli Lilly', 노보노디스크: 'Novo Nordisk', 화이자: 'Pfizer', 모더나: 'Moderna', 유나이티드헬스: 'UnitedHealth', 월마트: 'Walmart', 나이키: 'Nike', 디즈니: 'Disney', 엑손모빌: 'Exxon', 셰브론: 'Chevron', 로빈후드: 'Robinhood',
  '기아': 'Kia', 'LG에너지솔루션': 'LG Energy', 'LG전자': 'LG Electronics', '삼성SDI': 'Samsung SDI', 삼성바이오로직스: 'Samsung Biologics', 셀트리온: 'Celltrion', 네이버: 'Naver', 카카오: 'Kakao', 한화에어로스페이스: 'Hanwha Aerospace', 포스코: 'POSCO', 쿠팡: 'Coupang', 알테오젠: 'Alteogen', 하이브: 'HYBE', KT: 'KT Corp', SK텔레콤: 'SK Telecom', 키옥시아: 'Kioxia',
};
const reOf = (words) => new RegExp(words.map((w) => (/^[\x20-\x7e]+$/.test(w) ? `(?<![A-Za-z0-9])${w}(?![A-Za-z0-9])` : w)).join('|'), 'i');
/** news.json의 대상 묶음과 위 목록을 합친 회사 목록 */
export const firmList = (targets = []) => [
  ...targets.filter((g) => g.group === '기업' || g.group === '거래소').map((g) => ({ name: g.name, re: reOf(g.words) })),
  ...Object.entries(MORE).map(([ko, en]) => ({ name: ko.split('|')[0], re: reOf([...ko.split('|'), en]) })),
];

const NOT_KO = /우려|경고|전망|가능성|위협|대응|대책|대비|비상|예방|방지|예산|보안 ?(?:강화|주|기업)|재점화|관련주|특징주|수혜|주가|보고서|훈련|모의|만에|이유|왜|분석|검토|추진|논의|협의|루머|부인|않|아니|목표가|투자의견|매력|주목|시너지|\?|피고|기념|사칭|피싱|당한다|폭증/;
const NOT_EN = /\b(?:may|might|could|would|consider\w*|weigh\w*|warns?|warning|risks?|fears?|concerns?|if|says no|no (?:sign|indication|evidence|customer)|not|denies|rumou?r\w*|odds|urges?|mulls?|explor\w*|in talks|seeks?|expected|digest|pinned|price target|analysts?|efforts|response|recap|why|how)\b|\?/i;
const EVENTS = [
  { name: '해킹·유출', any: true, ko: /해킹 ?(?:피해|사고|당|으로|에)|해킹.{0,14}(?:유출|탈취)|(?:코드|정보|자료|기밀|데이터|비밀번호|자금|도면|모델|문서).{0,10}(?:유출|탈취)|뚫렸|뚫려|랜섬웨어.{0,8}(?:감염|공격|피해)|사이버 ?(?:공격|침입|침해).{0,12}(?:피해|받|당|입)|또 침해|무단 ?(?:침입|접근|반출)/, en: /\bhacked\b|hackers? (?:stole|breach\w*|broke|accessed|access)|(?:hit|suffer\w*|disrupted|crippled) (?:by |a |an )*(?:cyber ?-?attack|ransomware|data breach|hack)|suffered cyber ?-?attack|cyber (?:intrusion|breach)|unauthori[sz]ed (?:\S+ )?(?:exfiltration|access|intrusion)|data breach|breach (?:at|hits)|(?:attackers?|hackers?|thieves) (?:stole|stolen|obtained|exploited)|(?:stole|stolen|leaked) (?:\S+ ){0,3}(?:code|data|records|source|credentials|funds)|hacks? leaked/i },
  { name: '리콜·결함', ko: /리콜|결함 ?조사/, en: /\brecall(?:s|ed|ing)\b|defect (?:probe|investigation)/i },
  { name: '생산·서비스 중단', ko: /생산 ?중단|가동 ?중단|서비스 ?(?:장애|중단)|먹통|접속 ?장애/, en: /\b(?:halts?|suspends?|stops?) (?:\S+ ){0,2}(?:production|output|shipments|sales|deliveries|services?)|\boutage\b/i },
  { name: '경영진 교체', ko: /(?:CEO|회장|대표|의장|창업자|CFO).{0,16}(?:사임|사퇴|퇴진|해임|경질|별세)|(?:사임|사퇴|퇴진|해임|경질).{0,10}(?:CEO|회장|대표|의장)/i, en: /\b(?:CEO|chairman|chief executive|CFO|founder)\b.{0,40}\b(?:steps? down|resigns?|ousted|fired|to leave|departs?|dies)\b/i },
  { name: '대형 계약', ko: /(?:조|억) ?(?:달러|원|유로).{0,14}(?:공급 ?계약|수주|계약 ?체결|구매 ?계약)/, en: /\b(?:to buy|buys|orders)\b.{0,60}\b(?:chips|gpus|jets|aircraft|planes)\b/i },
  { name: '인수·합병', ko: /인수 ?(?:합의|계약|확정|완료|발표|키로|하기로|한다)|합병 ?(?:합의|계약|확정|발표|무산|키로)|전격 ?인수/, en: /\b(?:to (?:acquire|buy|merge)|agrees? to (?:acquire|buy|merge|sell)|acquires|merger agreement|takeover (?:bid|offer))\b/i },
  { name: '수사·제재·소송', ko: /압수 ?수색|구속|기소|과징금.{0,8}(?:부과|억|조)|벌금.{0,8}(?:부과|억|조)|(?:판매|수입|사용) ?금지 ?(?:명령|판결|조치)|제소|(?:소송|손배소) ?(?:제기|패소|승소)|조사 ?(?:착수|개시)|반독점/, en: /\b(?:sues|sued|fined|indict(?:s|ed)?|charged with|subpoena\w*|raided|antitrust (?:suit|lawsuit|probe|case)|(?:opens?|launch\w*) (?:\S+ ){0,3}(?:probe|investigation)|loses? (?:\S+ ){0,2}(?:case|appeal|lawsuit))\b/i },
  { name: '감원', ko: /감원|정리해고|구조조정 ?(?:착수|발표|돌입)|\d+ ?명 ?(?:해고|감축)/, en: /\blay(?:s|ing)? off\b|\blayoffs\b|\b(?:cuts?|cutting|slash\w*|eliminat\w*) (?:\S+ ){0,4}(?:jobs|staff|workforce)\b/i },
  { name: '실적 전망 변경', ko: /(?:실적|매출|이익) ?전망(?:치)? ?(?:하향|상향|철회)|가이던스 ?(?:하향|상향|철회)|잠정 ?실적|어닝 ?(?:쇼크|서프라이즈)/, en: /\b(?:cuts?|raises?|lowers?|withdraws?|slashes) (?:\S+ ){0,4}(?:guidance|forecast|outlook)\b|profit warning/i },
  { name: '신용등급·부도', ko: /신용 ?등급.{0,8}(?:강등|하향|상향)|파산 ?(?:신청|보호)|회생 ?(?:절차|신청)|디폴트|부도/, en: /\bfiles? for (?:chapter 11|bankruptcy)|credit rating (?:cut|downgrad\w*)|downgrades? \S+(?:'s)? (?:credit|debt) rating/i },
];
const ko = (t) => /[가-힣]/.test(t);
// 사고 기사마다 나오는 말은 같은 사고인지 가리는 데 쓰지 않는다(키프로스 은행과 보다폰이 한 사고로 묶였다)
const COMMON = /^(just|hit|hits|cyber\w*|사이버\S*|해킹\S*|해커\S*|유출\S*|탈취\S*|피해\S*|사고\S*|정보\S*|개인정보\S*|고객\S*|customers?|personal|records?|services?|systems?|suffers?|suspends?|largest|online|website|other|some)$/i;
const nameWords = (t) => wordsOf(t).filter((w) => !COMMON.test(w));

/** 제목 하나 → { firm, event, k } 또는 null. 큰 회사이거나, 해킹·유출이면 어느 곳이든. */
export function firmEvent(title, firms, { loose = false } = {}) {
  if (!loose && (ko(title) ? NOT_KO : NOT_EN).test(title)) return null;
  const e = EVENTS.find((x) => (ko(title) ? x.ko : x.en).test(title));
  if (!e) return null;
  // 제목 앞쪽에 나온 회사가 주인공이다
  const f = firms.map((x) => ({ name: x.name, i: title.search(x.re) })).filter((x) => x.i >= 0).sort((a, b) => a.i - b.i)[0];
  if (!f && !e.any) return null;
  return { firm: f?.name ?? null, event: e.name, k: f ? `${f.name}|${e.name}` : null };
}

export function firmItems({ now, titles, stories, firms, room, known = () => false }) {
  const items = [];
  const hits = titles.filter((x) => now - x.at < WIN && (RELAY.has(x.o) || /[[(](?:속보|긴급)[\])]/.test(x.title))).map((x) => ({ ...x, e: firmEvent(x.title, firms), w: nameWords(x.title) })).filter((x) => x.e && x.w.length >= 1);
  for (const x of hits.filter((h) => !h.old).sort((a, b) => a.at - b.at)) {
    const g = hits.filter((y) => y === x || (x.e.k ? y.e.k === x.e.k : y.e.event === x.e.event && !y.e.k && shared(x.w, y.w) >= 2));
    if (stories.some((s) => s.k && s.k === x.e.k && now - s.t < 24 * HOUR) || g.some((y) => knownStory(stories, y.w, now)) || known(x)) continue;
    if (items.length >= room) continue;
    // 뒤에 다른 규칙이 같은 일을 또 알리지 않게 낱말을 모두 남긴다
    stories.push({ t: now, k: x.e.k, ev: x.e.event, w: [...new Set(g.flatMap((y) => y.w))] });
    const best = [...g].sort((a, b) => ko(b.title) - ko(a.title) || a.at - b.at)[0];
    const outlets = new Set(g.filter((y) => y.use !== '정책' && y.use !== '기업').map((y) => y.o)).size;
    const text = best.title.replace(/\s*\|\s*FJ$/, '').replace(/\s*(?:\.{3}|…)$/, '');
    const head = x.e.firm ? `${x.e.firm} ${x.e.event}` : `${x.e.event} 사고`;
    items.push({
      key: `firm|${x.e.k ?? text.slice(0, 60)}|${now}`,
      icon: x.e.event === '해킹·유출' ? '🚨' : '🏢',
      title: ko(text) ? text : head,
      lines: [...(ko(text) ? [] : [{ pre: '', t: text }]), `${head} · ${outlets > 1 ? `매체 ${outlets}곳` : '아직 한 곳 보도'}`],
      url: best.url, source: best.o, at: x.at, tag: '기업', now: true, firm: x.e.firm, event: x.e.event, from: text,
    });
  }
  return items;
}
