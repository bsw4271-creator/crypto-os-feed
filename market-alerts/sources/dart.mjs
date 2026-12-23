// 한국 상장사 공시. 출처: 금융감독원 전자공시(DART)의 회사별 RSS(키 없음).
// 지분 변동 신고처럼 잦고 뜻이 작은 것은 빼고, 실적·계약·자금조달·거래정지 같은 것만 알린다.
import { DAY, HOUR, MIN, isWeekday, kst } from '../lib/time.mjs';
import { parseFeed } from '../lib/xml.mjs';

export const id = 'dart';
export const label = '한국 공시';

const SERIOUS = /거래정지|상장폐지|횡령|배임|회생|파산|부도|감사의견|영업정지|생산중단|최대주주변경|불성실공시/;
const KEEP = /실적|손익구조|공급계약|유상증자|무상증자|자기주식|배당|합병|분할|영업양수|영업양도|타법인|소송|조회공시|시설투자|신규시설|전환사채|신주인수권|교환사채|공개매수|주식소각|주요사항보고서|풍문|기술도입|기술이전|투자판단/;
const DROP = /소유상황보고서|대량보유상황보고서|소유주식변동신고서|기업설명회|의결권|주주총회소집|동일인등출자계열회사/;

/** "(유가)삼성전자 - [기재정정]단일판매ㆍ공급계약체결" → 나눈 값 */
export function parseTitle(t) {
  const m = /^\((유가|코스닥|코넥스|기타)\)\s*(.+?)\s+-\s+(.+)$/.exec(t);
  return m ? { corp: m[2], report: m[3].replace(/ㆍ/g, '·') } : null;
}

export function classify(report) {
  if (SERIOUS.test(report)) return 'serious';
  if (DROP.test(report)) return null;
  return KEEP.test(report) ? 'normal' : null;
}

const every = (now) => {
  const z = kst(now);
  return isWeekday(z) && z.mins >= 440 && z.mins < 1150 ? 10 * MIN : 3 * HOUR;
};
export const due = ({ now, sst, cfg }) => cfg.dart.length > 0 && now - (sst.at ?? 0) >= every(now) - 20_000;

export async function check({ now, cfg, sst, http }) {
  sst.seen ??= {};
  sst.known ??= {};
  const items = [];
  const errors = [];
  for (const c of cfg.dart) {
    try {
      const feed = parseFeed(await http.text(`https://dart.fss.or.kr/api/companyRSS.xml?crpCd=${c.corp}`));
      if (feed.title && !feed.title.includes(c.name)) throw new Error(`번호가 다른 회사(${feed.title.replace(/^DART\s*:\s*/, '')})예요`);
      const first = !sst.known[c.corp];
      for (const x of feed.items) {
        const no = /rcpNo=(\d{14})/.exec(x.url ?? '')?.[1];
        const p = parseTitle(x.title);
        if (!no || !p || sst.seen[no] || (x.at && now - x.at > 2 * DAY)) continue;
        sst.seen[no] = now;
        const level = first ? null : classify(p.report);
        if (!level) continue;
        items.push({ key: no, icon: level === 'serious' ? '🚨' : '📄', title: `${p.corp} 공시: ${p.report}`, lines: [], url: x.url, source: 'DART', at: x.at ?? now });
      }
      sst.known[c.corp] = true;
    } catch (e) {
      errors.push(`${c.name}: ${e.message}`);
    }
  }
  for (const [k, t] of Object.entries(sst.seen)) if (now - t > 5 * DAY) delete sst.seen[k];
  if (cfg.dart.length && errors.length === cfg.dart.length) throw new Error(errors[0]);
  sst.at = now;
  sst.ready = true;
  return { items, note: `${cfg.dart.length - errors.length}/${cfg.dart.length}곳 읽음${errors.length ? ` / ${errors.join('; ')}` : ''}`, errors };
}
