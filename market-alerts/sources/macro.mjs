// 미국 주요 경제지표와 연준 금리 결정.
// 지표: 세인트루이스 연은 FRED 공개 CSV(키 없음). 발표 기관(노동부·상무부) 숫자가 몇 분~수십 분 뒤 올라온다.
// 금리: 연준 보도자료 RSS → 성명서 본문의 결정 문장. 시장 예상치는 무료 공식 자료에 없어서 넣지 않는다.
import { DAY, HOUR, MIN, et, isWeekday } from '../lib/time.mjs';
import { parseFeed, plain } from '../lib/xml.mjs';

export const id = 'macro';
export const label = '미국 지표·금리';
const FED_FEED = 'https://www.federalreserve.gov/feeds/press_all.xml';

/** "날짜,값" CSV → Map(날짜 → 숫자). 빈칸과 "."은 없는 값으로 둔다. */
export function parseCsv(text, seriesId) {
  const rows = String(text).trim().split(/\r?\n/);
  const head = rows[0]?.split(',') ?? [];
  if (head.length !== 2 || head[1].trim() !== seriesId) throw new Error(`FRED ${seriesId} 형식이 바뀜`);
  const out = new Map();
  for (const r of rows.slice(1)) {
    const [d, v] = r.split(',');
    const x = Number(v);
    if (/^\d{4}-\d{2}-\d{2}$/.test(d) && v !== undefined && v.trim() !== '' && v.trim() !== '.' && Number.isFinite(x)) out.set(d, x);
  }
  return out;
}

const shift = (ymd, months) => {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 + months, d)).toISOString().slice(0, 10);
};
export const lastDate = (s) => [...s.keys()].sort().at(-1) ?? null;
const pct = (s, d, back) => {
  const a = s?.get(d);
  const b = s?.get(shift(d, -back));
  return a === undefined || b === undefined || b === 0 ? null : (a / b - 1) * 100;
};
const sign = (x, d = 1) => `${x > 0 ? '+' : ''}${x.toFixed(d)}`;
const month = (d) => `${Number(d.slice(5, 7))}월`;

/** 물가: 전년비는 원지수, 전월비는 계절조정 지수로 계산(공식 발표와 같은 방식). 지난 값이 없으면 그 칸만 뺀다. */
function inflation(name, s, d, rows) {
  const lines = [];
  for (const [tag, nsa, sa] of rows) {
    const y = pct(s[nsa], d, 12);
    const p = pct(s[nsa], shift(d, -1), 12);
    const m = pct(s[sa], d, 1);
    if (y === null && m === null) continue;
    lines.push([y !== null ? `${tag} 전년비 ${sign(y)}%${p !== null ? ` (전달 ${sign(p)}%)` : ''}` : tag, m !== null ? `전월비 ${sign(m)}%` : null].filter(Boolean).join(' · '));
  }
  return lines.length ? { title: `미국 ${name} ${month(d)}`, lines } : null;
}

export const INDICATORS = [
  { lead: 'CPIAUCNS', more: ['CPIAUCSL', 'CPILFENS', 'CPILFESL'], make: (s, d) => inflation('소비자물가(CPI)', s, d, [['전체', 'CPIAUCNS', 'CPIAUCSL'], ['근원', 'CPILFENS', 'CPILFESL']]) },
  { lead: 'PCEPI', more: ['PCEPILFE'], make: (s, d) => inflation('개인소비지출 물가(PCE)', s, d, [['전체', 'PCEPI', 'PCEPI'], ['근원', 'PCEPILFE', 'PCEPILFE']]) },
  { lead: 'PPIFID', more: ['PPIFIS'], make: (s, d) => inflation('생산자물가(PPI)', s, d, [['최종수요', 'PPIFID', 'PPIFIS']]) },
  {
    lead: 'PAYEMS',
    more: ['UNRATE'],
    make: (s, d) => {
      const jobs = (x) => {
        const a = s.PAYEMS.get(x);
        const b = s.PAYEMS.get(shift(x, -1));
        return a === undefined || b === undefined ? null : `${sign((a - b) / 10)}만 명`;
      };
      const now = jobs(d);
      const before = jobs(shift(d, -1));
      const u = s.UNRATE?.get(d);
      const u0 = s.UNRATE?.get(shift(d, -1));
      const lines = [];
      if (now) lines.push(`새 일자리 ${now}${before ? ` (전달 ${before})` : ''}`);
      if (u !== undefined) lines.push(`실업률 ${u.toFixed(1)}%${u0 !== undefined ? ` (전달 ${u0.toFixed(1)}%)` : ''}`);
      return lines.length ? { title: `미국 고용 ${month(d)}`, lines } : null;
    },
  },
  {
    lead: 'RSAFS',
    more: [],
    make: (s, d) => {
      const m = pct(s.RSAFS, d, 1);
      const p = pct(s.RSAFS, shift(d, -1), 1);
      return m === null ? null : { title: `미국 소매판매 ${month(d)}`, lines: [`전월비 ${sign(m)}%${p !== null ? ` (전달 ${sign(p)}%)` : ''}`] };
    },
  },
  {
    lead: 'A191RL1Q225SBEA',
    more: [],
    make: (s, d) => {
      const v = s.A191RL1Q225SBEA.get(d);
      const p = s.A191RL1Q225SBEA.get(shift(d, -3));
      return { title: `미국 성장률(GDP) ${Math.floor(Number(d.slice(5, 7)) / 3) + 1}분기 첫 발표`, lines: [`전기비 연율 ${sign(v)}%${p !== undefined ? ` (직전 분기 ${sign(p)}%)` : ''}`] };
    },
  },
];

const frac = (t) => {
  const m = /^(\d+)(?:[- ](\d)\/(\d))?$|^(\d)\/(\d)$/.exec(t.trim());
  if (!m) return null;
  return m[4] ? Number(m[4]) / Number(m[5]) : Number(m[1]) + (m[2] ? Number(m[2]) / Number(m[3]) : 0);
};

/** 성명서 본문 → { move, step, low, high }. 못 읽으면 null */
export function parseDecision(html) {
  const text = plain(html).replace(/[\u2010-\u2015\u2212]/g, '-');
  const N = '(\\d+(?:[- ]\\d\\/\\d)?)';
  const m = new RegExp(`decided to (raise|increase|lower|reduce|cut|maintain|keep|leave)\\b[^.]{0,60}?target range for the federal funds rate(?:[^.]{0,20}?by (\\d\\/\\d|\\d+(?:-\\d\\/\\d)?) (?:of a )?percentage points?)?,?\\s*(?:to|at)\\s+${N}\\s+to\\s+${N}\\s+percent`, 'i').exec(text);
  if (!m) return null;
  const low = frac(m[3]);
  const high = frac(m[4]);
  if (low === null || high === null || high <= low || high > 25) return null;
  const move = /raise|increase/i.test(m[1]) ? '인상' : /lower|reduce|cut/i.test(m[1]) ? '인하' : '동결';
  return { move, step: m[2] ? frac(m[2]) : null, low, high };
}

const csvUrl = (sid, now) => `https://fred.stlouisfed.org/graph/fredgraph.csv?id=${sid}&cosd=${new Date(now - 520 * DAY).toISOString().slice(0, 10)}`;

function windows(now) {
  const z = et(now);
  return { data: isWeekday(z) && z.mins >= 510 && z.mins < 660, fed: isWeekday(z) && z.mins >= 838 && z.mins < 900 };
}

export function due({ now, sst }) {
  const w = windows(now);
  return now - (sst.dataAt ?? 0) >= (w.data ? 15 * MIN : 3 * HOUR) || now - (sst.fedAt ?? 0) >= (w.fed ? 4 * MIN : HOUR);
}

export async function check({ now, sst, http }) {
  const w = windows(now);
  const items = [];
  const errors = [];
  let tried = 0;
  sst.last ??= {};

  if (now - (sst.dataAt ?? 0) >= (w.data ? 15 * MIN : 3 * HOUR)) {
    sst.dataAt = now;
    for (const ind of INDICATORS) {
      tried++;
      try {
        const lead = parseCsv(await http.text(csvUrl(ind.lead, now)), ind.lead);
        const d = lastDate(lead);
        if (!d) throw new Error(`FRED ${ind.lead} 값 없음`);
        const before = sst.last[ind.lead];
        if (before === undefined) sst.last[ind.lead] = d;
        else if (d > before) {
          const s = { [ind.lead]: lead };
          for (const x of ind.more) s[x] = await http.text(csvUrl(x, now)).then((t) => parseCsv(t, x)).catch(() => undefined);
          const body = ind.make(s, d);
          if (body) items.push({ key: `${ind.lead}|${d}`, icon: '📊', ...body, url: `https://fred.stlouisfed.org/series/${ind.lead}`, source: 'FRED', at: now });
          sst.last[ind.lead] = d;
        }
      } catch (e) {
        errors.push(e.message);
      }
    }
  }

  if (now - (sst.fedAt ?? 0) >= (w.fed ? 4 * MIN : HOUR)) {
    sst.fedAt = now;
    tried++;
    try {
      const feed = parseFeed(await http.text(FED_FEED)).items.filter((x) => x.url && /^(Federal Reserve issues FOMC statement|Minutes of the Federal Open Market Committee)/i.test(x.title));
      sst.fed ??= null;
      const known = new Set(sst.fed ?? []);
      for (const x of feed) {
        if (sst.fed === null || known.has(x.url) || (x.at && now - x.at > 2 * DAY)) continue;
        if (/^Minutes/i.test(x.title)) {
          items.push({ key: x.url, icon: '🏦', title: '연준 FOMC 의사록 공개', lines: [], url: x.url, source: '연준', at: x.at ?? now });
          continue;
        }
        const r = await http.text(x.url).then(parseDecision).catch(() => null);
        items.push({
          key: x.url,
          icon: '🏦',
          title: r ? `연준 기준금리 ${r.low.toFixed(2)}~${r.high.toFixed(2)}% — ${r.step ? `${r.step.toFixed(2)}%p ` : ''}${r.move}` : '연준 FOMC 성명서 발표',
          lines: r ? [] : ['금리 결정 문장을 자동으로 읽지 못했습니다. 원문을 확인해 주세요.'],
          url: x.url,
          source: '연준 성명서',
          at: x.at ?? now,
        });
      }
      sst.fed = [...new Set([...feed.map((x) => x.url), ...known])].slice(0, 40);
    } catch (e) {
      errors.push(`연준: ${e.message}`);
    }
  }

  if (tried > 0 && errors.length === tried) throw new Error(errors[0]);
  sst.ready = true;
  return { items, note: `최신 달 ${Object.entries(sst.last).map(([k, d]) => `${k} ${d.slice(0, 7)}`).join(', ')}${errors.length ? ` / 못 읽음 ${errors.length}` : ''}` };
}
