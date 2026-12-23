// 시간대 계산. 미국 발표 시각은 서머타임에 따라 바뀌므로 언제나 뉴욕 시간으로 판단한다.
export const MIN = 60_000;
export const HOUR = 60 * MIN;
export const DAY = 24 * HOUR;

const cache = new Map();

export function zoned(ms, timeZone) {
  let f = cache.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone,
      weekday: 'short',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
    cache.set(timeZone, f);
  }
  const p = Object.fromEntries(f.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return {
    wd: p.weekday,
    ymd: `${p.year}-${p.month}-${p.day}`,
    mins: Number(p.hour) * 60 + Number(p.minute),
    hhmm: `${p.hour}:${p.minute}`,
  };
}

export const et = (ms) => zoned(ms, 'America/New_York');
export const kst = (ms) => zoned(ms, 'Asia/Seoul');
export const isWeekday = (z) => z.wd !== 'Sat' && z.wd !== 'Sun';

/** "08:30" 또는 "01:00 PM" → 자정부터 지난 분. 못 읽으면 null */
export function toMins(text) {
  const m = /^(\d{1,2}):(\d{2})\s*(AM|PM)?$/i.exec(String(text ?? '').trim());
  if (!m) return null;
  let h = Number(m[1]);
  if (m[3]) h = (h % 12) + (/pm/i.test(m[3]) ? 12 : 0);
  return h * 60 + Number(m[2]);
}

/** z가 [from, to) 안인가. from > to면 자정을 넘는 구간으로 본다. */
export function within(z, from, to) {
  const a = toMins(from);
  const b = toMins(to);
  if (a === null || b === null || a === b) return false;
  return a < b ? z.mins >= a && z.mins < b : z.mins >= a || z.mins < b;
}

export const stampKst = (ms) => {
  const z = kst(ms);
  return `${Number(z.ymd.slice(5, 7))}/${Number(z.ymd.slice(8, 10))} ${z.hhmm}`;
};
