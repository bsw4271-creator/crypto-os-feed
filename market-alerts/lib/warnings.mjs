// 코인 보안 경고. 아직 털리지 않았어도 "빼라, 승인을 끊어라, 업데이트하라"처럼 이용자가 지금 할 일이 있는 소식.
// 2026-12-31 19:47 토네이도캐시·레일건 출금 권고를, 봇은 "탈취 가능성"이라 아직 일어나지 않은 일로 보고 넘겼다.
import { HOUR } from './time.mjs';
import { gloss } from './glossary.mjs';
import { shared, wordsOf } from './themes.mjs';

const ACT_KO = /(?:출금|인출|자금 ?이동|자금 ?대피|승인 ?(?:철회|취소|해제)|사용 ?중단|긴급 ?업데이트)(?:을|를)? ?(?:권고|촉구|당부|요청|하라|해야|안내)/;
const WALLET = '지갑|메타마스크|렛저|트레저|팬텀|콜드카드|크롬|아이폰|안드로이드|iOS';
const RISK_KO = new RegExp(`취약점 ?(?:발견|노출|재노출)|위험 ?노출|보안 ?(?:위험 )?경고|(?:${WALLET}).{0,20}(?:악성 ?코드|긴급 ?패치|취약점)|악성 ?코드.{0,20}(?:${WALLET})`);
const NOT_KO = /(?:탈취|피해|해킹|유출)(?! ?가능)|수정|해결|완료|부인|과거|역대|비중|법안|소송|법원|코인런|이론적|양자|동결|채굴|검토 중|재개|서비스 종료|단계적 중단/;
const ACT_EN = /\b(?:urges?|urged|warns?|tells?|told|asks?|advis\w+)\b.{0,80}\b(?:withdraw\w*|evacuate|revoke|exit|move (?:their |your )?funds)\b|\brevoke (?:your |all |token )?approvals?\b|\bwithdraw (?:your |all )?funds (?:now|immediately|asap)\b/i;
const RISK_EN = /\bcritical (?:bug|flaw|vulnerability)\b|\bvulnerabilit(?:y|ies)\b.{0,60}\b(?:wallets?|funds|protocols?|bridges?|smart contracts?)\b|\b(?:wallets?|funds|protocols?|bridges?)\b.{0,60}\b(?:vulnerabilit(?:y|ies)|malware)\b|\$[\d.]+ ?(?:M|B|million|billion)\b.{0,20}\bat risk\b/i;
const NOT_EN = /\b(?:fixed|patched|resolved|quantum|liquidat\w*|longs|shorts|etf|outflows?|lawsuit|court|bill|senator|price|jobs|theoretical|last year|denies)\b/i;

/** 'act' = 이용자가 할 일이 있음, 'risk' = 취약점이 드러남, null = 해당 없음 */
export function warningOf(title) {
  const ko = /[가-힣]/.test(title);
  if ((ko ? ACT_KO : ACT_EN).test(title) && !(ko ? /법안|소송|법원|ETF|은행/ : /\betf|lawsuit|court|bank/i).test(title)) return 'act';
  return (ko ? RISK_KO : RISK_EN).test(title) && !(ko ? NOT_KO : NOT_EN).test(title) ? 'risk' : null;
}

// 경고마다 나오는 말. 이것만 겹치면 같은 소식이 아니다(버터네트워크 경고와 토네이도캐시 경고가 "탈취·권고"로 묶였다)
const COMMON = new Set(['유출', '출금', '권고', '자금', '자산', '취약점', '위험', '노출', '승인', '철회', '경고', '보안', '연구원', '이더리움', '프로토콜', '지갑', '주소', '악성코드', '암호화폐', '이동', '안내', '패치', '긴급', 'protocol', 'users', 'funds', 'risk', 'warns', 'crypto', 'wallet', 'wallets']);
const same = (a, b) => { const n = shared(a, b); return n >= 4 || (n >= 3 && shared(a.filter((w) => !COMMON.has(w)), b) >= 1) || shared(a.filter((w) => !COMMON.has(w)), b) >= 2; };

/** posts: 이번에 새로 들어온 코인 매체의 글. told: 이미 알린 경고의 낱말 */
export function warningItems({ now, posts, told, room }) {
  const items = [];
  const hits = posts.map((x) => ({ ...x, kind: warningOf(x.title), w: wordsOf(x.title) })).filter((x) => x.kind && x.w.length);
  for (const x of hits.sort((a, b) => (/[가-힣]/.test(b.title) ? 1 : 0) - (/[가-힣]/.test(a.title) ? 1 : 0) || a.at - b.at)) {
    if (told.some((s) => now - s.t < 24 * HOUR && same(x.w, s.w)) || items.length >= room) continue;
    told.push({ t: now, w: x.w });
    items.push({
      key: `warn|${x.title.slice(0, 90)}`, icon: '🛡', title: x.title,
      lines: [
        `코인 보안 경고 · ${x.o} 보도${x.kind === 'risk' ? ' · 피해가 났다는 뜻은 아닙니다' : ''}`,
        ...gloss(x.title),
        '이 서비스를 쓰지 않으면 할 일이 없습니다. 쓴다면 공식 주소에서만 처리하세요. 이런 때 "인출을 도와준다"는 링크는 피싱이 많습니다.',
      ],
      url: x.url, source: x.o, at: x.at, tag: '코인', tr: true, now: true,
    });
  }
  return items;
}
