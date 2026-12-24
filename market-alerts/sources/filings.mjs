// 국내 상장사 전체의 공시 가운데 회사 크기에 비해 큰 것만. 출처: 공개 텔레그램 채널 @darthacking(DART·KIND 공시 정리)의 미리보기.
// 관심 종목의 공시는 dart.mjs가 DART에서 직접 읽는다.
import { HOUR, MIN } from '../lib/time.mjs';
import { parseChannel } from '../lib/channel.mjs';

export const id = 'filings';
export const label = '전 종목 공시';
const URL_ = 'https://t.me/s/darthacking';

/** "1조 9,190억" → 억 단위 숫자 */
export const eok = (s) => {
  const jo = /([\d.,]+)\s*조/.exec(s ?? '')?.[1];
  const ek = /([\d.,]+)\s*억/.exec(s ?? '')?.[1];
  const n = (x) => Number(x.replace(/,/g, ''));
  return jo || ek ? (jo ? n(jo) * 1e4 : 0) + (ek ? n(ek) : 0) : null;
};

/** 채널 글 → 알릴 것 또는 null */
export function judge(text) {
  const all = text.join('\n');
  const field = (k) => new RegExp(`(?:^|\\n)[-*\\s]*${k}\\s*:\\s*([^\\n]+)`).exec(all)?.[1]?.trim() ?? null;
  const corp = /기업명:\s*([^(\n]+)\(시가총액:\s*([^)]+)\)/.exec(all);
  const report = field('보고서명')?.replace(/ㆍ/g, '·');
  if (!corp || !report || /기재정정|첨부정정/.test(report)) return null;
  const name = corp[1].trim();
  const cap = eok(corp[2]);
  const pct = (k) => Number(/([\d.]+)\s*%/.exec(field(k) ?? '')?.[1] ?? NaN);
  const capLine = `시가총액 ${corp[2].trim()}`;
  const hit = (icon, what, ...lines) => ({ icon, title: `${name} ${what}`, lines: [...lines.filter(Boolean), capLine] });
  if (/횡령|배임|거래정지|상장폐지|회생절차|파산|부도|감사의견 ?거절/.test(report) && !/해제|기각|우려/.test(report)) return hit('🚨', report.replace(/\s*\(.*$/, ''), field('제목'));
  if (cap === null || cap < 500) return null;
  if (/공급계약해지/.test(report)) return pct('매출대비') >= 10 ? hit('⚠️', `공급계약 해지: 매출의 ${pct('매출대비')}%`, field('해지사유')) : null;
  if (/공급계약체결/.test(report)) {
    const won = eok(field('계약금액')) ?? 0;
    return (pct('매출대비') >= 30 && won >= 50) || won >= 5000 ? hit('📝', `공급계약 ${field('계약금액')}${pct('매출대비') ? `: 매출의 ${pct('매출대비')}%` : ''}`, `상대: ${field('계약상대') ?? '비공개'}`, field('계약내용')?.slice(0, 80)) : null;
  }
  if (/주식소각/.test(report)) return pct('시총대비') >= 5 ? hit('🔥', `자사주 소각: 시총의 ${pct('시총대비')}%`, field('예정금액')) : null;
  if (/자기주식취득/.test(report)) return pct('시총대비') >= 5 ? hit('📄', `자사주 매입: 시총의 ${pct('시총대비')}%`, field('취득수량') ?? field('계약금액')) : null;
  if (/무상증자결정/.test(report)) return hit('📄', '무상증자 결정', field('증자비율'));
  if (/유상증자결정/.test(report) && !/자회사|종속회사/.test(report)) return pct('발행비율') >= 20 ? hit('⚠️', `유상증자: 기존 주식의 ${pct('발행비율')}%`) : null;
  if (/공개매수신고서/.test(report)) return hit('📄', `공개매수 ${field('매수가격') ?? ''}`.trim(), field('대상회사') && `대상: ${field('대상회사')}`);
  if (/^최대주주변경/.test(report)) return /증여|수증|상속|특수관계인간/.test(field('변경사유') ?? '') ? null : hit('📄', '최대주주 변경', field('변경사유')?.slice(0, 80));
  if (/투자판단관련주요경영사항|기술이전|라이선스/.test(report) && /FDA|품목허가|판매승인|기술이전|라이선스|LOA|독점공급/.test(`${report} ${field('제목') ?? ''}`) && !/신청(?!등결정)|취하|1상|개시/.test(field('제목') ?? '')) return hit('📄', (field('제목') ?? /\(([^()]*(?:\([^()]*\)[^()]*)*)\)$/.exec(report)?.[1] ?? report).slice(0, 90));
  return null;
}

export const due = ({ now, sst }) => now - (sst.at ?? 0) >= 5 * MIN - 20_000;

export async function check({ now, sst, http }) {
  const posts = parseChannel(await http.text(URL_));
  const num = (p) => Number(p.id.split('/')[1]);
  const last = sst.last ?? null;
  const items = [];
  for (const p of posts.sort((a, b) => num(a) - num(b))) {
    if (last === null || num(p) <= last || now - p.at > 6 * HOUR) continue;
    const x = judge(p.text);
    if (x) items.push({ key: p.id, ...x, url: /https:\/\/(?:dart\.fss|kind\.krx)\S+/.exec(p.text.join('\n'))?.[0] ?? p.url, source: '공시', at: p.at });
  }
  sst.last = Math.max(last ?? 0, ...posts.map(num));
  sst.at = now;
  return { items, note: `최근 글 ${posts.length}개` };
}
