// 미국 연방 관보의 공개 열람분. 기사보다 먼저 나오는 정부 조치의 원본이다(보통 미 동부 오전 8시 45분에 올라온다).
// 2026-12-28에 CXMT의 1260H 명단 제외가 여기 먼저 올라왔는데 봇은 다른 매체를 기다리다 놓쳤다.
import { DAY, MIN, et, isWeekday } from '../lib/time.mjs';
import { gloss } from '../lib/glossary.mjs';

export const id = 'fedreg';
export const label = '미국 관보';
const LIST = 'https://www.federalregister.gov/api/v1/public-inspection-documents/current.json?' + ['title', 'document_number', 'type', 'agency_names', 'filed_at', 'html_url', 'raw_text_url'].map((f) => `fields[]=${f}`).join('&');
const SKIP = /information collection|foreign-trade zone|temporary denial|comment period|meeting|paperwork|antidumping|countervailing|correction$/i;

/** 문서 한 건 → { kind, title, tr } 또는 null. 시장에 닿는 조치만 고른다. */
export function judge(d) {
  const t = String(d.title ?? '').replace(/\s+/g, ' ').trim();
  const by = (d.agency_names ?? []).join(' / ');
  if (!t || SKIP.test(t)) return null;
  if (/Chinese Military Compan/i.test(t)) return { kind: /remov|delist|delet/i.test(t) ? '1260H-out' : '1260H-in' };
  if (/Entity List/i.test(t) && !/Uyghur|Forced Labor/i.test(t)) return { kind: 'entity' };
  const rule = /rule/i.test(d.type ?? '');
  if (/Industry and Security/i.test(by) && rule && /semiconductor|advanced comput|artificial intelligence|quantum|critical mineral|rare earth|remote access|connected vehicle|export control/i.test(t)) return { kind: 'text', head: '미 상무부 새 규정' };
  if (/Section (232|301|122)\b/i.test(t) && /Industry and Security|Trade Representative|Commerce|Executive Office|Presidential/i.test(by)) return { kind: 'text', head: '미국 관세 절차' };
  if (/president|executive office/i.test(`${d.type} ${by}`) && /tariff|dut(y|ies)|imports?|export|china|semiconductor|critical mineral|digital asset|cryptocurrenc|energy emergency/i.test(t)) return { kind: 'text', head: '미 대통령 문서' };
  if (/Outbound Investment/i.test(t)) return { kind: 'text', head: '미국 대외투자 규제' };
  if (rule && /digital asset|cryptocurrenc|crypto asset|stablecoin|bitcoin/i.test(t)) return { kind: 'text', head: '미국 가상자산 규정' };
  return null;
}

/** 1260H 공고 본문에서 회사 이름을 뽑는다 */
export function companies(text) {
  const x = String(text).replace(/<bullet>/g, '•').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  const part = /(?:supplementary grounds|in accordance with section 1260H)\s*:\s*([\s\S]{3,3000}?)(?:The entit(?:y|ies) (?:delisted|listed)|Any correspondence|Dated:)/i.exec(x)?.[1]?.replace(/The (?:Deputy )?Secretary of Defense has determined[^•]*/g, ' ') ?? ''; // 까닭에 적힌 판례의 회사 이름(Hesai v. …)은 뺀다
  return [...new Set([...part.matchAll(/([A-Z][\w.,&'’\- ]{2,80}?(?:Inc\.|Ltd\.|Limited|Corporation|Corp\.|Group|Company))\s*(?:\(([A-Za-z0-9 .\-]{2,20})\))?/g)].map((m) => (m[2] && m[2].length < m[1].length ? m[2] : m[1]).trim()))].slice(0, 8);
}
// 속보 채널의 우리말·영어 제목과 같은 회사인지 맞춰 볼 이름
const ALSO = { CXMT: ['changxin', '창신메모리'], YMTC: ['yangtze memory', '양쯔메모리'], Novogene: ['노보진'], Hesai: ['허사이'] };
const KO = { CXMT: '창신메모리(CXMT)', YMTC: '양쯔메모리(YMTC)', SMIC: 'SMIC', Novogene: '노보진(Novogene)', Hesai: '허사이(Hesai)' };

export const due = ({ now, sst }) => {
  const z = et(now);
  const busy = isWeekday(z) && z.mins >= 520 && z.mins < 1050;
  return now - (sst.at ?? 0) >= (busy ? 5 : 30) * MIN - 20_000;
};

export async function check({ now, sst, http }) {
  const j = await http.json(LIST, { timeout: 20_000 });
  if (!Array.isArray(j?.results)) throw new Error('관보 목록 형식이 바뀜');
  const first = !sst.seen;
  sst.seen ??= {};
  const items = [];
  const told = new Set();
  for (const d of j.results) {
    const n = d.document_number;
    if (!n || sst.seen[n]) continue;
    sst.seen[n] = now;
    const hit = judge(d);
    if (first || !hit) continue;
    const at = Date.parse(d.filed_at) || now;
    const base = { key: n, icon: '🏛', url: d.html_url, source: '미국 관보(공식)', at, tag: '정책' };
    if (hit.kind === 'text') {
      const same = d.title.replace(/\s+/g, ' ').trim().slice(0, 60); // 나라만 다른 같은 공고가 수십 건씩 나온다
      if (told.has(same)) continue;
      told.add(same);
      items.push({ ...base, title: hit.head, lines: [{ pre: '', t: d.title.replace(/\s+/g, ' ').trim().slice(0, 220) }, ...gloss(d.title)], aliases: [] });
      continue;
    }
    const body = await http.text(d.raw_text_url, { timeout: 15_000, tries: 1 }).catch(() => '');
    if (hit.kind === 'entity') {
      const count = /(?:adding|adds|add)\s+([\w-]+(?:\s\w+)?)\s+(?:entities|entity|entries)/i.exec(body.replace(/\s+/g, ' '))?.[1];
      items.push({ ...base, title: '미 상무부 수출통제 명단(Entity List) 변경', lines: [{ pre: '', t: d.title.trim() }, ...(count && /^\d+$/.test(count) ? [`추가 ${count}곳`] : []), ...gloss('Entity List')], aliases: ['entity list', '엔티티', '블랙리스트', '수출통제 명단'] });
      continue;
    }
    const who = companies(body);
    const names = who.map((x) => KO[x] ?? x);
    const out = hit.kind === '1260H-out';
    items.push({
      ...base,
      title: `${names.length ? names.slice(0, 4).join(', ') + (names.length > 4 ? ` 외 ${names.length - 4}곳` : '') : '중국 기업'}, 미 국방부 '중국 군사기업' 명단(1260H)${out ? '에서 제외' : '에 추가·지정'}`,
      lines: gloss(`1260H ${who.join(' ')}`),
      aliases: ['1260h', '군사기업', ...who.map((x) => x.toLowerCase())],
      who: who.flatMap((x) => [x.toLowerCase(), ...(ALSO[x] ?? [])]),
    });
  }
  for (const [k, t] of Object.entries(sst.seen)) if (now - t > 30 * DAY) delete sst.seen[k];
  for (const d of j.results) if (sst.seen[d.document_number]) sst.seen[d.document_number] = now;
  sst.at = now;
  return { items, note: `열람 문서 ${j.results.length}건` };
}
