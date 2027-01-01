// 가격 급변. 출처: 하이퍼리퀴드 공개 시세(키 없음). 코인과, trade.xyz에 상장된 주식·지수·원자재 선물을 한 번에 본다.
// 주식은 선물 가격이라 본시장과 조금 다를 수 있고, 한국 종목은 달러로 표시돼 환율 변화가 섞인다.
// 주말에는 주식·지수·원자재 선물이 자체 호가로만 움직이므로 코인만 본다.
import { HOUR, MIN, et } from '../lib/time.mjs';
import { nameOf, unitOf } from '../lib/config.mjs';

export const id = 'prices';
export const label = '가격 급변';
const API = 'https://api.hyperliquid.xyz/info';
const WINDOW = 62 * MIN;
const COOL = 6 * HOUR;
const DAY = 24 * HOUR;

const num = (v) => {
  const x = Number(v);
  return v === null || v === undefined || v === '' || !Number.isFinite(x) || x <= 0 ? null : x;
};

/** metaAndAssetCtxs 응답 → { 이름: { px, prev } } */
export function parseCtxs(raw, xyz = false) {
  if (!Array.isArray(raw) || !Array.isArray(raw[0]?.universe) || !Array.isArray(raw[1])) throw new Error('시세 형식이 바뀜');
  const out = {};
  raw[0].universe.forEach((u, i) => {
    if (!u?.name || u.isDelisted) return;
    const px = num(raw[1][i]?.markPx);
    const key = xyz && !u.name.includes(':') ? `xyz:${u.name}` : u.name;
    if (px !== null) out[key] = { px, prev: num(raw[1][i]?.prevDayPx), vol: num(raw[1][i]?.dayNtlVlm) ?? 0 };
  });
  return out;
}

/** 주식 선물이 본시장 가격을 따르는 시간인가 (뉴욕 금 20:00 ~ 일 20:05 는 아님) */
export function weekend(now) {
  const z = et(now);
  return (z.wd === 'Fri' && z.mins >= 1200) || z.wd === 'Sat' || (z.wd === 'Sun' && z.mins < 1205);
}

// 설정에 없는 코인도 거래가 활발하면 함께 본다. 거래가 많은 코인은 덜 흔들리므로 기준을 낮춘다.
// 2026-12-30 TAO는 14:15~14:30에 5% 빠졌다(하루 거래 5,800만 달러).
export const others = (main, watch) => {
  const have = new Set(watch.map((w) => w.id));
  return Object.entries(main).filter(([k, v]) => !have.has(k) && v.vol >= 3e6).map(([k, v]) => ({ code: k, id: k, th: v.vol >= 2e7 ? 5 : 8, alt: true }));
};

/**
 * 또 알릴 만한가. last: { t, ch, h: [알린 시각들] }
 * 설정에 적은 종목은 6시간에 한 번이고, 더 크게 움직이거나 방향이 바뀌면 그 안에도 알린다.
 * 그 밖의 코인은 하루 한 번이다. 방향이 바뀌어도 되풀이하지 않고, 지난번의 두 배로 움직일 때만 다시 알린다.
 * 이레 안에 알린 적이 있으면 그때마다 기준을 절반씩 올린다. 늘 출렁이는 코인은 웬만한 움직임이 새 소식이 아니다.
 * (2026-12-30 18:35 ~ 2027-01-02 06:40 에 BANANA 한 종목이 23번 울렸다)
 */
export function again({ now, w, ch, last }) {
  if (!last) return true;
  const size = Math.abs(ch);
  if (!w.alt) return now - last.t > COOL || size >= 1.5 * Math.abs(last.ch) || (Math.sign(last.ch) !== Math.sign(ch) && now - last.t >= HOUR);
  const times = (last.h ?? [last.t]).filter((t) => now - t < 7 * DAY).length;
  return size >= w.th * (1 + 0.5 * times) && (now - last.t >= DAY || size >= 2 * Math.abs(last.ch));
}

export function detect({ now, cur, ring, watch, told }) {
  const hits = [];
  const off = weekend(now);
  for (const w of watch) {
    const p = cur[w.id];
    if (!p || (w.xyz && off)) continue;
    let best = null;
    for (const [t, snap] of ring) {
      const age = now - t;
      const q = snap[w.id];
      if (!q || age < 2 * MIN || age > WINDOW || (w.xyz && weekend(t))) continue;
      const ch = (p.px / q - 1) * 100;
      if (!best || Math.abs(ch) > Math.abs(best.ch)) best = { ch, mins: Math.round(age / MIN) };
    }
    if (!best || Math.abs(best.ch) < w.th) continue;
    // 직전 세 번(약 15분) 값이 똑같이 멈춰 있다가 뛰었으면 배당·분할 조정이거나 시세가 멈췄던 것일 수 있다
    // (2026-12-15 EWY가 몇 시간 멈췄다가 한 번에 -9.1%로 바뀐 실제 사례. 같은 시각 코스피200은 -1.2%)
    const near = ring.filter(([t]) => now - t >= 2 * MIN && now - t <= 22 * MIN).map(([, s]) => s[w.id]).filter(Boolean).slice(-3);
    const frozen = w.xyz && near.length === 3 && near.every((x) => x === near[0]);
    if (again({ now, w, ch: best.ch, last: told[w.id] })) hits.push({ ...w, ...best, px: p.px, day: p.prev ? (p.px / p.prev - 1) * 100 : null, frozen });
  }
  return hits.sort((a, b) => Math.abs(b.ch) / b.th - Math.abs(a.ch) / a.th);
}

const pct = (x) => `${x > 0 ? '+' : ''}${x.toFixed(1)}%`;
const money = (x) => x.toLocaleString('en-US', { maximumFractionDigits: x >= 1000 ? 0 : x >= 1 ? 2 : 5 });
const ago = (m) => (m >= 55 ? '1시간 새' : `${m}분 새`);

export function format(hits, now) {
  const top = hits[0];
  return {
    key: `${now}|${hits.map((h) => h.id).join(',')}`,
    icon: top.ch > 0 ? '📈' : '📉',
    title: hits.length === 1 ? `${nameOf(top.code)} ${pct(top.ch)} (${ago(top.mins)})` : `가격 급변 ${hits.length}종목`,
    lines: [
      ...(hits.length === 1
        ? [`지금 ${money(top.px)}${unitOf(top.code)}${top.day !== null ? ` · 24시간 ${pct(top.day)}` : ''}`]
        : hits.map((h) => `${h.ch > 0 ? '▲' : '▼'} ${nameOf(h.code)} ${pct(h.ch)} (${ago(h.mins)})${h.day !== null ? ` · 24시간 ${pct(h.day)}` : ''}`)),
      ...hits.filter((h) => h.frozen).map((h) => `※ ${nameOf(h.code)}은(는) 직전까지 값이 멈춰 있었어요. 배당·분할 조정일 수 있으니 본시장 가격을 확인하세요.`),
    ],
    url: null,
    source: '하이퍼리퀴드 시세',
    at: now,
  };
}

export const due = ({ cfg }) => cfg.prices.length > 0;

export async function check({ now, cfg, sst, http }) {
  const needXyz = cfg.prices.some((w) => w.xyz);
  const [main, xyz] = await Promise.all([
    http.post(API, { type: 'metaAndAssetCtxs' }).then((r) => parseCtxs(r)),
    needXyz ? http.post(API, { type: 'metaAndAssetCtxs', dex: 'xyz' }).then((r) => parseCtxs(r, true)) : {},
  ]);
  const cur = { ...main, ...xyz };
  sst.ring ??= [];
  sst.told ??= {};
  const watch = [...cfg.prices, ...(cfg.alts ? others(main, cfg.prices) : [])];
  const hits = detect({ now, cur, ring: sst.ring, watch, told: sst.told });
  for (const h of hits) {
    const was = sst.told[h.id];
    sst.told[h.id] = { t: now, ch: Math.round(h.ch * 100) / 100, ...(h.alt ? { h: [...(was ? was.h ?? [was.t] : []), now].filter((t) => now - t < 7 * DAY) } : {}) };
  }
  for (const [k, v] of Object.entries(sst.told)) if (now - v.t > 7 * DAY) delete sst.told[k];
  const snap = {};
  for (const w of watch) if (cur[w.id]) snap[w.id] = cur[w.id].px;
  sst.ring = [...sst.ring.filter(([t]) => now - t <= WINDOW), [now, snap]];
  sst.ready = true;
  const missing = cfg.prices.filter((w) => !cur[w.id]).map((w) => w.code);
  return { items: hits.length ? [{ ...format(hits, now), names: hits.slice(0, 4).map((h) => nameOf(h.code)), alt: hits.every((h) => h.alt) }] : [], note: `${cfg.prices.length - missing.length}/${cfg.prices.length}종목, 그 밖의 코인 ${watch.length - cfg.prices.length}${missing.length ? ` / 없는 이름: ${missing.join(', ')}` : ''}` };
}
