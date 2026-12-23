// 뉴스 묶음. 언론사가 공개한 RSS의 제목만 읽는다. 규칙은 news.json.
// 한 매체의 단독 기사나 소문이 바로 울리지 않게, 서로 다른 매체 여러 곳이 같은 일을 보도할 때만 알린다.
import { createHash } from 'node:crypto';
import { HOUR, MIN, kst } from '../lib/time.mjs';
import { parseFeed } from '../lib/xml.mjs';

export const id = 'news';
export const label = '뉴스';
const KEEP = 3 * HOUR;
const COOL = 12 * HOUR;

const cache = new Map();

/**
 * 낱말 속 빈칸은 "붙여 써도 같음"을 뜻한다("수출 통제" = "수출통제").
 * 제목의 띄어쓰기는 그대로 둔다. 다 붙이면 "외국인 수급"이 "인수"에 걸린다.
 * 영어는 낱말 경계를 지킨다("Meta"가 "metal"에 걸리지 않게).
 */
export function has(title, word) {
  let re = cache.get(word);
  if (!re) {
    const body = word.trim().split(/\s+/).map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    re = /^[\x20-\x7e]+$/.test(word) ? new RegExp(`(?<![A-Za-z0-9])${body.join('\\s+')}(?![A-Za-z0-9])`, 'i') : new RegExp(body.join('\\s*'), 'i');
    cache.set(word, re);
  }
  return re.test(title);
}

export function match(title, rules) {
  if (rules.skip.some((x) => title.includes(x))) return [];
  let t = title;
  for (const x of rules.strip) t = t.split(x).join(' ');
  const targets = rules.targets.filter((g) => g.words.some((w) => has(t, w)));
  if (!targets.length) return [];
  const out = [];
  for (const e of rules.events) {
    if (!e.words.some((w) => has(t, w)) || e.not.some((w) => has(t, w))) continue;
    for (const g of targets) if (e.groups.has(g.group)) out.push({ key: `${g.name}|${e.name}`, target: g.name, event: e.name, need: e.need });
  }
  return out;
}

/** 가장 읽기 좋은 제목: 한글 우선, 너무 짧거나 길지 않은 것, 그다음 먼저 나온 것 */
function headline(list) {
  const score = (x) => (/[가-힣]/.test(x.t) ? 0 : 100) + Math.max(0, 14 - x.t.length) * 3 + Math.max(0, x.t.length - 42);
  return [...list].sort((a, b) => score(a) - score(b) || a.at - b.at)[0];
}

export function pick({ now, cand, told, rules, room }) {
  const groups = new Map();
  for (const c of cand)
    for (const k of c.p) {
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(c);
    }
  const need = new Map(rules.events.map((e) => [e.name, e.need]));
  const ready = [];
  for (const [k, list] of groups) {
    if (now - (told[k] ?? 0) < COOL) continue;
    const outlets = new Set(list.map((x) => x.o));
    const n = need.get(k.split('|')[1]) ?? 99;
    const flash = n <= 2 && list.some((x) => /[[(]속보[\])]/.test(x.t));
    if (outlets.size >= n || flash) ready.push({ k, list, outlets: outlets.size });
  }
  ready.sort((a, b) => b.outlets - a.outlets);
  const items = [];
  for (const r of ready) {
    if (now - (told[r.k] ?? 0) < COOL) continue; // 앞의 묶음에서 같은 기사들로 이미 알림
    told[r.k] = now;
    // 같은 기사들이 다른 사건 이름으로도 걸리면 한 번만 알린다
    const ids = new Set(r.list.map((x) => x.id));
    for (const [k, list] of groups) if (k !== r.k && list.filter((x) => ids.has(x.id)).length * 2 >= list.length) told[k] = now;
    if (items.length >= room) continue;
    const h = headline(r.list);
    const [target, event] = r.k.split('|');
    items.push({ key: `${r.k}|${now}`, icon: '🗞', title: h.t, lines: [`${target} · ${event} · 매체 ${r.outlets}곳 보도`], url: h.u, source: h.o, at: h.at });
  }
  return items;
}

export const due = ({ now, sst }) => now - (sst.at ?? 0) >= 10 * MIN - 20_000;

export async function check({ now, cfg, sst, http }) {
  const rules = cfg.news;
  sst.memo ??= {};
  sst.cand ??= [];
  sst.told ??= {};
  const errors = [];
  let read = 0;
  const lists = await Promise.all(
    rules.feeds.map(async (f) => {
      try {
        const xml = await http.changed(f.url, (sst.memo[f.url] ??= {}), { timeout: 12_000, tries: 1 });
        read++;
        return xml === null ? [] : parseFeed(xml).items.map((x) => ({ ...x, o: f.outlet }));
      } catch (e) {
        delete sst.memo[f.url];
        errors.push(`${f.outlet}: ${e.message}`);
        return [];
      }
    }),
  );
  if (!read) throw new Error('언론사 RSS를 하나도 못 읽음');
  const have = new Set(sst.cand.map((c) => c.id));
  for (const x of lists.flat()) {
    if (!x.title || !x.at || now - x.at > KEEP || x.at - now > 10 * MIN) continue;
    const p = match(x.title, rules).map((m) => m.key);
    const cid = createHash('sha1').update(`${x.o}|${x.title}`).digest('hex').slice(0, 12);
    if (!p.length || have.has(cid)) continue;
    have.add(cid);
    sst.cand.push({ id: cid, o: x.o, t: x.title, u: x.url, at: x.at, p });
  }
  sst.cand = sst.cand.filter((c) => now - c.at <= KEEP);
  for (const [k, t] of Object.entries(sst.told)) if (now - t > COOL) delete sst.told[k];
  for (const k of Object.keys(sst.memo)) if (!rules.feeds.some((f) => f.url === k)) delete sst.memo[k];

  const day = kst(now).ymd;
  if (sst.day?.ymd !== day) sst.day = { ymd: day, n: 0 };
  const first = !sst.ready;
  const items = pick({ now, cand: sst.cand, told: sst.told, rules, room: first ? 0 : Math.max(0, cfg.newsMax - sst.day.n) });
  sst.day.n += items.length;
  sst.at = now;
  sst.ready = true;
  return { items, note: `RSS ${read}/${rules.feeds.length}개 읽음, 후보 ${sst.cand.length}건${errors.length ? ` / ${errors.join('; ')}` : ''}`, errors };
}
