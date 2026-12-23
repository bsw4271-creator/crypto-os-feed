// 미국 국채 입찰 결과. 출처: 미국 재무부 TreasuryDirect 공개 웹 API(키 없음).
// 비교 방식: 직전 = 같은 만기의 바로 앞 입찰, 6회 평균 = 이번을 뺀 앞선 6번의 평균.
// 간접·직접·딜러 몫은 경쟁입찰 낙찰액(셋의 합)에서 차지하는 비율이다.
// 시장 예상금리와의 차이(테일)는 무료 공개 자료에 없어서 넣지 않는다.
import { DAY, HOUR, MIN, et, isWeekday, toMins } from '../lib/time.mjs';

export const id = 'auctions';
export const label = '국채 입찰';
const BASE = 'https://www.treasurydirect.gov/TA_WS/securities';
const PAGE = 'https://www.treasurydirect.gov/auctions/announcements-data-results/';

const num = (v) => {
  const x = Number(v);
  return v === '' || v === null || v === undefined || !Number.isFinite(x) ? null : x;
};
const yes = (v) => /^yes$/i.test(String(v ?? ''));

/** "19-Year 10-Month"(추가 발행)도 20년물로 본다. */
export function termYears(r) {
  const m = /^(\d+)-Year(?:\s+(\d+)-Month)?/i.exec(String(r.originalSecurityTerm || r.securityTerm || ''));
  return m ? Math.round(Number(m[1]) + Number(m[2] ?? 0) / 12) : null;
}

/** 항목 이름은 2026-12-23 실제 응답 기준(전에 쓰이던 이름은 뒤에 둔다). */
export function parseAuction(r) {
  const accepted = [
    num(r.indirectBiddersCompetitiveParAwarded ?? r.indirectBidderAccepted),
    num(r.directBiddersCompetitiveParAwarded ?? r.directBidderAccepted),
    num(r.primaryDealersCompetitiveParAwarded ?? r.primaryDealerAccepted),
  ];
  const sum = accepted.every((x) => x !== null) ? accepted.reduce((a, b) => a + b, 0) : 0;
  const [indirect, direct, dealer] = accepted.map((x) => (sum > 0 ? (x / sum) * 100 : null));
  const date = String(r.competitiveAuctionCloseDate ?? r.auctionDate ?? '').slice(0, 10);
  return {
    key: `${r.cusip}|${date}`,
    date,
    years: termYears(r),
    // 물가연동채(TIPS)와 변동금리채(FRN)는 금리의 뜻이 달라 섞지 않는다
    coupon: /^(note|bond)$/i.test(r.securityType ?? '') && !yes(r.inflationProtected ?? r.tips) && !yes(r.floatingRate) && !/tips|frn/i.test(r.type ?? ''),
    yield: num(r.highYield),
    cover: num(r.bidToCoverRatio),
    size: num(r.offeringAmount),
    indirect,
    direct,
    dealer,
    reopening: yes(r.reopening),
    closing: r.competitiveAuctionCloseTime ?? r.closingTimeCompetitive ?? '',
  };
}

const FIELDS = ['yield', 'cover', 'indirect', 'direct', 'dealer'];

export function compare(cur, history) {
  const prev = history
    .filter((h) => h.coupon && h.years === cur.years && h.date < cur.date && h.yield !== null)
    .sort((a, b) => (a.date < b.date ? 1 : -1))
    .slice(0, 6);
  const avg = {};
  for (const k of FIELDS) {
    const v = prev.map((x) => x[k]).filter((x) => x !== null);
    avg[k] = prev.length === 6 && v.length === 6 ? v.reduce((a, b) => a + b, 0) / 6 : null;
  }
  return { last: prev[0] ?? null, avg };
}

/** 응찰률과 딜러 몫만 본다. 둘 다 평균보다 좋으면 강함, 둘 다 나쁘면 약함. */
export function verdict(cur, { avg }) {
  if (avg.cover === null || avg.dealer === null || cur.cover === null || cur.dealer === null) return null;
  const s = (cur.cover >= avg.cover + 0.05 ? 1 : cur.cover <= avg.cover - 0.05 ? -1 : 0) + (cur.dealer <= avg.dealer - 2 ? 1 : cur.dealer >= avg.dealer + 2 ? -1 : 0);
  return { 2: '수요 강함', 1: '수요 양호', 0: '수요 보통', '-1': '수요 다소 약함', '-2': '수요 약함' }[s];
}

export function format(cur, cmp) {
  const v = verdict(cur, cmp);
  const vs = (k, d) => {
    const parts = [];
    if (cmp.last?.[k] != null) parts.push(`직전 ${cmp.last[k].toFixed(d)}`);
    if (cmp.avg[k] !== null) parts.push(`6회 평균 ${cmp.avg[k].toFixed(d)}`);
    return parts.length ? ` (${parts.join(' · ')})` : '';
  };
  const lines = [`낙찰금리 ${cur.yield.toFixed(3)}%${vs('yield', 3)}`];
  if (cur.cover !== null) lines.push(`응찰률 ${cur.cover.toFixed(2)}배${vs('cover', 2)}`);
  if (cur.dealer !== null) {
    lines.push(`간접 ${cur.indirect.toFixed(1)} · 직접 ${cur.direct.toFixed(1)} · 딜러 ${cur.dealer.toFixed(1)}%`);
    if (cmp.avg.dealer !== null) lines.push(`(6회 평균 ${cmp.avg.indirect.toFixed(1)} · ${cmp.avg.direct.toFixed(1)} · ${cmp.avg.dealer.toFixed(1)}%)`);
  }
  if (cur.size !== null) lines.push(`규모 ${Math.round(cur.size / 1e8).toLocaleString('ko-KR')}억 달러${cur.reopening ? ' (추가 발행)' : ''}`);
  if (cmp.avg.dealer !== null && cur.dealer !== null) {
    const r = cur.dealer / cmp.avg.dealer;
    if (r <= 0.75) lines.push('→ 딜러가 떠안은 몫이 평균보다 적음: 실제 투자자가 많이 사 갔다는 뜻');
    else if (r >= 1.25) lines.push('→ 딜러가 떠안은 몫이 평균보다 큼: 실제 투자자 수요가 모자랐다는 뜻');
  }
  return { icon: '🇺🇸', title: `미 국채 ${cur.years}년물 입찰${v ? ` — ${v}` : ''}`, lines, url: PAGE, source: 'TreasuryDirect' };
}

/** 오늘(뉴욕 날짜) 결과가 나올 입찰의 마감 시각들(분) */
const closingsToday = (sst, z) => (sst.calendar?.ymd === z.ymd ? sst.calendar.closings : null);

export function due({ now, sst }) {
  const z = et(now);
  const since = now - (sst.at ?? 0);
  if (sst.calendar?.ymd !== z.ymd && isWeekday(z) && z.mins >= 8 * 60) return true;
  const times = closingsToday(sst, z);
  if (times ? times.some((t) => z.mins >= t - 2 && z.mins < t + 90) : isWeekday(z) && z.mins >= 690 && z.mins < 870) return true;
  return since >= 3 * HOUR;
}

/** 결과가 곧 나올 시각이면 언제까지 붙어서 볼지. 아니면 null */
export function hotUntil({ now, sst }) {
  const z = et(now);
  const t = closingsToday(sst, z)?.find((x) => z.mins >= x - 1 && z.mins < x + 8 && !(sst.done ?? []).includes(`${z.ymd}|${x}`));
  return t === undefined ? null : now + Math.min(4 * MIN, (t + 8 - z.mins) * MIN);
}

export async function check({ now, cfg, sst, http }) {
  const z = et(now);
  if (sst.calendar?.ymd !== z.ymd && isWeekday(z) && z.mins >= 8 * 60) {
    const rows = await http.json(`${BASE}/announced?format=json&days=20`).catch(() => null);
    if (Array.isArray(rows)) {
      const mine = rows.map(parseAuction).filter((a) => a.coupon && cfg.years.has(a.years) && a.date === z.ymd);
      sst.calendar = { ymd: z.ymd, closings: [...new Set(mine.map((a) => toMins(a.closing) ?? 780))].sort((a, b) => a - b) };
      sst.done = [];
    }
  }
  const recent = await http.json(`${BASE}/auctioned?format=json&days=4`);
  // 항목 이름이 또 바뀌면 "입찰 없음"으로 조용히 넘어가지 말고 고장으로 알린다(4일 안에는 늘 단기채 입찰이 있다)
  const parsed = Array.isArray(recent) ? recent.map(parseAuction) : [];
  if (!Array.isArray(recent) || (recent.length > 0 && !parsed.some((a) => /^\d{4}-\d{2}-\d{2}$/.test(a.date)))) throw new Error('재무부 자료의 항목 이름이 바뀜');
  sst.at = now;
  // 서버가 기간 조건을 무시하고 옛 결과까지 돌려줘도 최근 일주일만 새 소식으로 본다
  const floor = new Date(now - 7 * DAY).toISOString().slice(0, 10);
  const fresh = parsed.filter((a) => a.coupon && cfg.years.has(a.years) && a.yield !== null && a.date >= floor);
  sst.seen ??= {};
  const news = fresh.filter((a) => !sst.seen[a.key]);
  const first = !sst.ready;
  const items = [];
  let sample = null;
  // 첫 실행에서는 가장 최근 한 건만 예시로 만들고 나머지는 본 것으로 둔다
  const todo = first ? fresh.sort((a, b) => (a.date < b.date ? 1 : -1)).slice(0, 1) : news;
  const cache = {};
  for (const a of todo) {
    const type = a.years >= 20 ? 'Bond' : 'Note';
    // 과거 기록을 못 읽어도 결과 자체는 바로 보낸다
    cache[type] ??= await http.json(`${BASE}/auctioned?format=json&type=${type}&days=340`).then((r) => (Array.isArray(r) ? r.map(parseAuction) : []), () => []);
    const item = { key: a.key, ...format(a, compare(a, cache[type])), at: now };
    if (first) sample = { ...item, at: null };
    else items.push(item);
  }
  for (const a of fresh) sst.seen[a.key] = now;
  if (news.length && sst.calendar?.ymd === z.ymd && news.some((a) => a.date === z.ymd))
    sst.done = [...(sst.done ?? []), ...sst.calendar.closings.filter((t) => z.mins >= t - 1).map((t) => `${z.ymd}|${t}`)];
  for (const [k, t] of Object.entries(sst.seen)) if (now - t > 30 * DAY) delete sst.seen[k];
  sst.ready = true;
  return { items, sample, note: `받은 입찰 ${recent.length}건 가운데 중장기물 결과 ${fresh.length}건, 오늘 예정 ${closingsToday(sst, z)?.length ?? '?'}건` };
}
