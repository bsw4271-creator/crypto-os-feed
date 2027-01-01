// 뉴스 묶음. 언론사가 공개한 RSS의 제목만 읽는다. 규칙은 news.json.
// 한 매체의 단독 기사나 소문이 바로 울리지 않게, 보통은 서로 다른 매체 여러 곳이 같은 일을 보도할 때만 알린다.
// 코인 매체의 해킹·출금 중단 같은 사고는 늦으면 쓸모가 없어 한 곳만 보도해도 알리고, 그렇다고 적는다(거래소이거나 금액이 클 때).
import { createHash } from 'node:crypto';
import { HOUR, MIN, kst } from '../lib/time.mjs';
import { parseFeed } from '../lib/xml.mjs';
import { isChannel, parseChannel, splitPosts, unbracket } from '../lib/channel.mjs';
import { firmEvent, firmItems, firmList } from '../lib/firms.mjs';
import { warningItems } from '../lib/warnings.mjs';
import { flashItems, flashKnown, flashOf } from '../lib/flash.mjs';
import { buzzItems, foreignItems, policyItems, themeItems, wordsOf } from '../lib/themes.mjs';

export const id = 'news';
export const label = '뉴스';
const KEEP = 3 * HOUR;
const COOL = 12 * HOUR;
const STORY = 72 * HOUR; // 같은 사고의 뒷이야기는 사흘 동안 다시 알리지 않는다

const cache = new Map();

/**
 * 낱말 속 빈칸은 "붙여 써도 같음"을 뜻한다("수출 통제" = "수출통제").
 * 제목의 띄어쓰기는 그대로 둔다. 다 붙이면 "외국인 수급"이 "인수"에 걸린다.
 * 영어는 낱말 경계를 지킨다("Meta"가 "metal"에 걸리지 않게).
 */
export function has(title, word) {
  if (word === '*') return true;
  let re = cache.get(word);
  if (!re) {
    const body = word.trim().split(/\s+/).map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    re = /^[\x20-\x7e]+$/.test(word) ? new RegExp(`(?<![A-Za-z0-9])${body.join('\\s+')}(?![A-Za-z0-9])`, 'i') : new RegExp(body.join('\\s*'), 'i');
    cache.set(word, re);
  }
  return re.test(title);
}

/** coin: 코인 전문 매체의 제목인가. 코인 매체에서만 보는 대상 묶음이 있다. */
export function match(title, rules, coin = false) {
  if (rules.skip.some((x) => title.includes(x))) return [];
  let t = title;
  for (const x of rules.strip) t = t.split(x).join(' ');
  // "메타플래닛"처럼 빼기 낱말이면서 스스로 대상인 이름은 원래 제목에서 찾는다
  const targets = rules.targets.filter((g) => (coin || !rules.coinOnly.has(g.group)) && g.words.some((w) => has(rules.strip.includes(w) ? title : t, w)));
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

// 사고 제목에서 이름이 아닌 흔한 낱말. 한글은 조사가 붙으므로 앞부분만 본다("해킹으로", "거래소서")
const COMMON_EN = /^(looks|like|hacker|dumping|appears|been|suspected|the|and|for|after|with|from|over|into|says?|said|its|has|was|crypto|bitcoin|ethereum|solana|exchange|protocol|defi|wallets?|hot|users?|funds?|million|billion|hack(s|ed|er|ers)?|exploit(s|ed|er)?|stolen|theft|drain(s|ed)?|halts?|halted|pauses?|paused|suspends?|suspended|withdrawals?|deposits?|security|breach|incident|attack(s|er|ers)?|worth|about|more|than|loses|lost|loss|losses|cover|bridge|vault|chain|network|token|tokens|btc|eth|sol|bnb|usdt|usdc|turkish|korean|first|new|via)$/i;
const COMMON_KO = /^(커뮤니티|확산|심화|투매|디페깅|주소|블록$|생성|신규|암호화폐|가상자산|비트코인$|이더리움|솔라나|코인$|거래소|디파이|프로토콜|해킹|해커|탈취|유출|입출금|출금|입금|중단|정지|발생|피해|규모|달러|긴급|속보|보안|사고|공격|추정|의심|의혹|자산|이용자|사용자|체인$|네트워크|핫월렛|지갑|브리지|브릿지|볼트|취약점|익스플로잇|튀르키예|무단|발행|일시|최소|약$|총$)/;
const tokens = (t) => [...new Set(t.replace(/[^\p{L}\p{N}\s]/gu, ' ').toLowerCase().split(/\s+/))].filter((x) => x.length >= (/[가-힣]/.test(x) ? 2 : 3) && !/^\d/.test(x) && !COMMON_EN.test(x) && !COMMON_KO.test(x));

// 한글 이름과 영어 이름을 견주기 위한 닿소리 뼈대: 파리부 = Paribu = "prp", 바이낸스 = Binance = "pnns"
const CHO = ['k', 'k', 'n', 't', 't', 'r', 'm', 'p', 'p', 's', 's', '', 's', 's', 's', 'k', 't', 'p', 'h'];
const JONG = ['', 'k', 'k', 'ks', 'n', 'n', 'n', 't', 'r', 'rk', 'rm', 'rp', 'rs', 'rt', 'rp', 'r', 'm', 'p', 'ps', 's', 's', 'n', 's', 's', 'k', 't', 'p', 't'];
const SOUND = { b: 'p', f: 'p', v: 'p', p: 'p', g: 'k', c: 'k', q: 'k', k: 'k', d: 't', t: 't', l: 'r', r: 'r', j: 's', z: 's', s: 's', x: 'ks', m: 'm', n: 'n', h: 'h' };
export const bones = (w) =>
  /[가-힣]/.test(w)
    ? [...w].map((c) => { const n = c.charCodeAt(0) - 0xac00; return n < 0 || n > 11171 ? '' : CHO[Math.floor(n / 588)] + JONG[n % 28]; }).join('')
    : [...w.toLowerCase().replace(/c(?=[eiy])/g, 's').replace(/ph/g, 'p').replace(/([a-z])\1/g, '$1')].map((c) => SOUND[c] ?? '').join('');
function near(a, b) {
  if (a === b || a.startsWith(b) || b.startsWith(a)) return true;
  if (/[가-힣]/.test(a) === /[가-힣]/.test(b)) return false;
  const [x, y] = [bones(a), bones(b)];
  return Math.min(x.length, y.length) >= 3 && x.replace(/s$/, '') === y.replace(/s$/, '');
}

/** 같은 사고인가: 이름처럼 보이는 낱말이 하나라도 겹치면 같은 이야기로 본다(파리부/파리부가/Paribu) */
export const sameStory = (a, b) => a.some((x) => x.length >= 3 && b.some((y) => y.length >= 3 && near(x, y)));

/** 제목에 적힌 달러 금액. 여러 개면 큰 것, 없으면 null. "35억 GALA"처럼 달러가 아닌 수량은 세지 않는다. */
export function dollars(title) {
  const unit = { 만: 1e4, 억: 1e8, 조: 1e12, k: 1e3, m: 1e6, b: 1e9, thousand: 1e3, million: 1e6, billion: 1e9 };
  const out = [];
  for (const m of title.matchAll(/(\$)?\s?(\d[\d,]*(?:\.\d+)?)\s?(만|억|조|thousand|million|billion|[kmb](?![a-z]))?\s?(달러|USDT|USDC|USD)?/gi))
    if (m[1] || m[4]) out.push(Number(m[2].replace(/,/g, '')) * (unit[m[3]?.toLowerCase()] ?? 1));
  return out.length ? Math.max(...out) : null;
}

// 금액이 없어도 한 곳 보도로 충분한 말. 2026-12-30 TAO는 14:30에 첫 보도가 나왔는데 두 번째 매체를 기다리다 놓쳤다
const STRONG = /해킹설|디페깅 ?(?:심화|발생|확산)|무단 ?발행|무한 ?발행|(?:해커|해킹) ?(?:추정|의심).*(?:투매|덤핑)|블록 생성 중단|hacker is dumping|(?:been|was) exploited|infinite mint/i;

const EXCHANGES = '업비트|빗썸|코인원|코빗|고팍스|바이낸스|비트겟|바이비트|OKX|코인베이스|크라켄|쿠코인|게이트|HTX';
/** "업비트·빗썸, XCN 입출금 일시 중단" → { ex: [업비트, 빗썸], coin: XCN } 또는 null */
export function haltOf(title) {
  const m = new RegExp(`^((?:${EXCHANGES})(?:[·,] ?(?:${EXCHANGES}))*),? (.+?) (?:입출금|입금|출금) ?(?:일시 ?)?(?:중단|중지)$`).exec(title.trim());
  if (!m || /전체|^디지털 자산$|서비스|예정/.test(m[2])) return null;
  return { ex: m[1].split(/[·,] ?/), coin: m[2].split(' ')[0].replace(/,$/, '') };
}

/** 같은 코인을 거래소 두 곳이 막거나, 한 곳이 막았는데 사고 보도도 있으면 알린다. 한 곳뿐이면 정기 점검이 대부분이라 넘긴다. */
export function haltItems({ now, halts, cand }) {
  const items = [];
  for (const h of halts) {
    const same = halts.filter((x) => now - x.t < 3 * HOUR && near(x.coin.toLowerCase(), h.coin.toLowerCase()));
    if (!same.length || same.some((x) => x.told)) continue;
    const ex = [...new Set(same.flatMap((x) => x.ex))];
    const news = cand.find((c) => c.p.some((k) => k.endsWith('|코인 사고')) && new RegExp(`(?<![A-Za-z])w?${h.coin.replace(/[^\p{L}\p{N}]/gu, '')}(?![A-Za-z])`, 'i').test(c.t));
    if (ex.length < 2 && !news) continue;
    for (const x of same) x.told = now;
    items.push({ key: `halt|${h.coin}|${now}`, icon: '⛔', title: `${ex.join('·')}, ${h.coin} 입출금 중단`, lines: [news ? `함께 나온 사고 보도: ${news.t}` : '거래소 두 곳 이상이 같은 코인을 막았습니다. 점검일 수도, 사고일 수도 있습니다.', '옮기기 전에 거래소 공지에서 상태를 확인하세요.'], url: h.u, source: h.o, at: h.t, tag: '코인' });
  }
  return items;
}

/** 사고 묶음에 필요한 매체 수. 큰 금액, 출금 중단, 거래소 사고는 한 곳, 금액을 모르면 두 곳, 작은 금액뿐이면 알리지 않는다. */
export function storyNeed(titles, minUsd) {
  const usd = titles.map(dollars).filter((x) => x !== null);
  if (usd.some((x) => x >= minUsd) || titles.some((t) => /출금 ?(중단|정지)|withdrawals/i.test(t))) return 1;
  if (usd.length) return Infinity;
  if (titles.some((t) => STRONG.test(t))) return 1;
  return titles.some((t) => /거래소|exchange/i.test(t)) ? 1 : 2;
}

export function pick({ now, cand, told, rules, room, coinRoom = room, stories = [], minUsd = 5e6 }) {
  const events = new Map(rules.events.map((e) => [e.name, e]));
  const groupOf = new Map(rules.targets.map((g) => [g.name, g.group]));
  const groups = new Map();
  const add = (k, c) => groups.set(k, [...(groups.get(k) ?? []), c]);
  const clusters = [];
  for (const c of [...cand].sort((a, b) => a.at - b.at))
    for (const k of c.p) {
      if (!events.get(k.split('|')[1])?.story) {
        add(k, c);
        continue;
      }
      const w = tokens(c.t);
      let hit = clusters.find((x) => x.k0 === k && sameStory(x.w, w));
      if (hit) hit.w = [...new Set([...hit.w, ...w])];
      else clusters.push((hit = { k0: k, k: `${k}|${c.id}`, w }));
      add(hit.k, c);
    }
  const words = new Map(clusters.map((x) => [x.k, x.w]));
  // 이름 낱말이 없는 제목도 되풀이하지 않게, 알린 기사 자체에 표시를 남긴다
  const done = (k) => (words.has(k) ? groups.get(k).some((c) => c.sent) || stories.some((s) => now - s.t < STORY && sameStory(s.w, words.get(k))) : now - (told[k] ?? 0) < COOL);
  const mark = (k) => {
    if (!words.has(k)) told[k] = now;
    else {
      for (const c of groups.get(k)) c.sent = true;
      stories.push({ t: now, w: words.get(k) });
    }
  };
  const ready = [];
  for (const [k, list] of groups) {
    if (done(k) || list.every((x) => x.old)) continue; // 새로 넣은 매체의 지난 기사만으로는 울리지 않는다
    const outlets = new Set(list.map((x) => x.o));
    const n = words.has(k) ? storyNeed(list.map((x) => x.t), minUsd) : events.get(k.split('|')[1])?.need ?? 99;
    const flash = n <= 2 && list.some((x) => /[[(]속보[\])]/.test(x.t));
    if (outlets.size >= n || flash) ready.push({ k, list, outlets: outlets.size });
  }
  ready.sort((a, b) => b.outlets - a.outlets);
  const items = [];
  let used = 0;
  let coinUsed = 0;
  for (const r of ready) {
    if (done(r.k)) continue; // 앞의 묶음에서 같은 기사들로 이미 알림
    mark(r.k);
    // 같은 기사들이 다른 사건 이름으로도 걸리면 한 번만 알린다
    const ids = new Set(r.list.map((x) => x.id));
    for (const [k, list] of groups) if (k !== r.k && !done(k) && list.filter((x) => ids.has(x.id)).length * 2 >= list.length) mark(k);
    const [target, event] = r.k.split('|');
    const coin = rules.coinGroups.has(groupOf.get(target));
    const urgent = events.get(event)?.story; // 사고 소식은 하루 상한에 막히지 않는다
    if (!urgent && (coin ? coinUsed >= coinRoom : used >= room)) continue;
    if (!urgent) coin ? coinUsed++ : used++;
    const h = headline(r.list);
    items.push({
      key: `${target}|${event}|${now}|${h.id}`,
      icon: urgent ? '🚨' : coin ? '🪙' : '🗞',
      title: h.t,
      lines: [`${urgent ? event : `${target} · ${event}`} · ${r.outlets === 1 ? '한 곳 보도(아직 확인 전일 수 있음)' : `매체 ${r.outlets}곳 보도`}`],
      url: h.u,
      source: h.o,
      at: h.at,
      tr: true,
      ...(coin ? { tag: '코인' } : {}),
      coin: coin && !urgent,
      general: !coin,
    });
  }
  return items;
}

// 기업 속보의 사건 이름 → news.json의 사건 이름. 같은 일을 두 규칙이 알리지 않게 맞춘다
const SAME = { '해킹·유출': '해킹', '리콜·결함': '리콜·생산중단', '생산·서비스 중단': '리콜·생산중단', '수사·제재·소송': '수사·제재', '실적 전망 변경': '실적', '신용등급·부도': '신용등급' };

/** 머리말이 정해진 채널(스톡허브): 그 머리말 글은 정책·기업에, "[연합뉴스]"처럼 다른 매체를 옮긴 글은 기업에만 쓴다 */
export function relayed(x, f) {
  if (!f.head) return x;
  if (x.title.startsWith(f.head)) return { ...x, title: x.title.slice(f.head.length).trim() };
  return { ...x, title: x.title.replace(/^\[(?!속보|긴급|단독)[^\]]{1,30}\]\s*/, '').replace(/ +(?=,|(?:도|는|은|를|을|의|와|과) )/g, '').trim(), use: '기업' };
}

/** 낱말 목록 없이 찾는 것들: 테마·급등주, 해외 특징주, 여러 매체가 함께 쓰는 일 */
function extras({ now, cfg, sst, first, sent }) {
  sst.all = sst.all.filter((x) => now - x.at <= KEEP);
  sst.themeTold = (sst.themeTold ?? []).filter((x) => now - x.t < 72 * HOUR);
  sst.buzz = (sst.buzz ?? []).filter((x) => now - x.t < 24 * HOUR);
  const start = !sst.wide; // 이 기능을 처음 켠 실행에서는 지난 제목을 기준선으로만 삼는다
  sst.wide = true;
  const fresh = sst.all.filter((x) => x.isNew);
  const out = [];
  const take = (name, items) => {
    if (first || start) return;
    sst.day[name] = (sst.day[name] ?? 0) + items.filter((x) => !x.free).length;
    out.push(...items);
  };
  const room = (name, max) => Math.max(0, max - (sst.day[name] ?? 0));
  for (const x of sent) sst.buzz.push({ t: now, w: wordsOf(x.title) });
  const usable = fresh.filter((x) => (!x.old || start) && x.use !== '정책' && x.use !== '기업'); // 정책 전용 채널은 남의 속보를 옮긴 것이라 다른 규칙에서 한 매체로 세지 않는다
  take('theme', themeItems({ now, titles: usable.filter((x) => x.use !== '해외'), told: sst.themeTold, room: room('theme', cfg.themeMax) }));
  take('foreign', foreignItems({ now, titles: usable.filter((x) => x.use !== '테마'), told: sst.themeTold, room: room('foreign', cfg.foreignMax) }));
  take('policy', policyItems({ now, titles: sst.all.filter((x) => x.use === '뉴스' || x.use === '정책'), stories: sst.buzz, room: room('policy', cfg.policyMax) }));
  // 기업 사고 속보. 처음 켠 실행에서는 지난 제목을 기준선으로만 삼는다
  const firms = firmList(cfg.news.targets);
  const coinish = (x) => /코인|가상자산|거래소|crypto|exchange|bitcoin|ether/i.test(x.title) || cfg.news.targets.some((g) => g.group === '거래소' && g.name === x.e?.firm);
  const known = (x) => now - (sst.told[`${x.e.firm}|${SAME[x.e.event] ?? x.e.event}`] ?? 0) < COOL || (coinish(x) && sst.stories.some((s) => sameStory(s.w, tokens(x.title))));
  const firm = firmItems({ now, titles: sst.all.filter((x) => x.use !== '테마' && x.use !== '해외'), stories: sst.buzz, firms, room: room('firm', cfg.firmMax), known });
  for (const x of firm) {
    if (x.firm) sst.told[`${x.firm}|${SAME[x.event] ?? x.event}`] = now;
    if (x.event === '해킹·유출' && coinish({ title: x.from, e: x })) sst.stories.push({ t: now, w: tokens(x.from) });
  }
  if (sst.firmOn) take('firm', firm);
  sst.firmOn = true;
  // 군사 속보는 빠른 채널 한 곳만으로 먼저 보내고, 나중에 여러 매체가 같은 단계를 쓰면 되풀이하지 않는다
  sst.flash = (sst.flash ?? []).filter((x) => now - x.t < 24 * HOUR);
  const wire = sst.all.filter((x) => x.use === '뉴스' || x.use === '정책');
  take('flash', flashItems({ now, titles: wire, told: sst.flash, room: room('flash', cfg.flashMax) }));
  const kinds = (g) => g.map((y) => ({ f: flashOf(y.title), t: y.title })).filter((y) => y.f);
  const flash = {
    known: (g) => { const k = kinds(g); return k.length > 0 && k.every((y) => flashKnown(sst.flash, y.f, y.t, now)); },
    add: (g) => { for (const y of kinds(g)) if (!flashKnown(sst.flash, y.f, y.t, now)) sst.flash.push({ t: now, ...y.f }); },
  };
  const dup = (t) => { const e = firmEvent(t, firms, { loose: true }); return Boolean(e?.k) && sst.buzz.some((s) => s.k === e.k && now - s.t < COOL); };
  take('buzz', buzzItems({ now, titles: sst.all.filter((x) => x.use === '뉴스').map((x) => (start ? { ...x, old: false } : x)), stories: sst.buzz, room: room('buzz', cfg.buzzMax), dup, flash }));
  // 상한에 닿으면 조용히 버리지 않고 하루에 한 번 알린다
  for (const [name, max, ko] of [['flash', cfg.flashMax, '군사 속보'], ['policy', cfg.policyMax, '정책'], ['firm', cfg.firmMax, '기업'], ['theme', cfg.themeMax, '테마·급등주'], ['foreign', cfg.foreignMax, '해외 특징주'], ['buzz', cfg.buzzMax, '화제']])
    if (max > 0 && !first && !start && (sst.day[name] ?? 0) >= max && !sst.day[`${name}Full`]) {
      sst.day[`${name}Full`] = true;
      out.push({ key: `full|${name}|${sst.day.ymd}`, icon: 'ℹ️', title: `오늘 ${ko} 알림이 하루 상한 ${max}건에 닿았습니다`, lines: [name === 'buzz' ? '큰 사건은 계속 보내고, 나머지 화제는 자정 뒤에 다시 보냅니다.' : '자정 뒤에 다시 보냅니다.'], url: null, source: '속보 봇', at: now, tag: '봇점검' });
    }
  // 가격 급변 알림에 이유로 붙일 최근의 큰 소식
  sst.big = [...(sst.big ?? []), ...out.filter((x) => x.tag === '긴급' || (x.tag === '화제' && x.free)).map((x) => ({ t: now, title: x.title }))].filter((x) => now - x.t < 3 * HOUR);
  for (const x of sst.all) delete x.isNew;
  return out;
}

export const due = ({ now, sst }) => now - (sst.at ?? 0) >= 5 * MIN - 20_000;

export async function check({ now, cfg, sst, http }) {
  const rules = cfg.news;
  sst.memo ??= {};
  sst.cand ??= [];
  sst.told ??= {};
  sst.stories ??= [];
  sst.feedAt ??= {};
  // 이 기록이 없던 때부터 읽던 매체는 이미 아는 매체로 본다
  sst.known ??= sst.ready ? Object.keys(sst.memo) : [];
  const errors = [];
  let read = 0;
  const turn = rules.feeds.filter((f) => now - (sst.feedAt[f.url] ?? 0) >= f.every * MIN - 20_000);
  const lists = await Promise.all(
    turn.map(async (f) => {
      sst.feedAt[f.url] = now;
      try {
        const body = await http.changed(f.url, (sst.memo[f.url] ??= {}), { timeout: 12_000, tries: 1 });
        const list = body === null ? [] : isChannel(f.url) ? splitPosts(parseChannel(body)).map((x) => relayed(x, f)).map((x) => ({ ...x, title: unbracket(x.title) })) : parseFeed(body, { utc: f.utc }).items;
        read++;
        const old = !sst.known.includes(f.url);
        if (old) sst.known.push(f.url);
        return list.map((x) => ({ title: x.title, url: x.url, at: x.at, o: f.outlet, coin: f.coin, use: x.use ?? f.use ?? '뉴스', old }));
      } catch (e) {
        delete sst.memo[f.url];
        errors.push(`${f.outlet}: ${e.message}`);
        return [];
      }
    }),
  );
  if (turn.length && !read) throw new Error('언론사 RSS를 하나도 못 읽음');
  const have = new Set(sst.cand.map((c) => c.id));
  sst.all ??= [];
  sst.coin = (sst.coin ?? []).filter((x) => now - x.at < KEEP);
  sst.halts = (sst.halts ?? []).filter((h) => now - h.t < 6 * HOUR);
  const seen = new Set(sst.all.map((x) => x.id));
  const coinNew = [];
  for (const x of lists.flat()) {
    if (!x.title || !x.at || now - x.at > KEEP || x.at - now > 10 * MIN) continue;
    const all = createHash('sha1').update(`${x.o}|${x.title}`).digest('hex').slice(0, 12);
    if (!x.coin && !seen.has(all)) {
      seen.add(all);
      sst.all.push({ id: all, o: x.o, title: x.title.slice(0, 200), url: x.url, at: x.at, use: x.use, isNew: true, ...(x.old ? { old: true } : {}) });
    }
    if (x.coin && !sst.coin.some((c) => c.title === x.title.slice(0, 200))) {
      sst.coin.push({ title: x.title.slice(0, 200), at: x.at }); // 가격 급변의 이유를 찾을 때 쓴다
      if (!x.old) coinNew.push({ o: x.o, title: x.title.slice(0, 200), url: x.url, at: x.at });
    }
    const halt = x.coin && !x.old ? haltOf(x.title) : null;
    if (halt && !sst.halts.some((h) => h.t === x.at && h.coin === halt.coin)) sst.halts.push({ ...halt, t: x.at, o: x.o, u: x.url });
    if (x.use !== '뉴스' && x.use !== '사고') continue;
    const p = match(x.title, rules, x.coin).map((m) => m.key).filter((k) => x.use !== '사고' || k.endsWith('|코인 사고')); // 온체인 추적 채널은 사고 소식만 쓴다
    const cid = createHash('sha1').update(`${x.o}|${x.title}`).digest('hex').slice(0, 12);
    if (!p.length || have.has(cid)) continue;
    have.add(cid);
    sst.cand.push({ id: cid, o: x.o, t: x.title, u: x.url, at: x.at, p, ...(x.old ? { old: true } : {}) });
  }
  sst.cand = sst.cand.filter((c) => now - c.at <= KEEP);
  for (const [k, t] of Object.entries(sst.told)) if (now - t > COOL) delete sst.told[k];
  sst.stories = sst.stories.filter((x) => now - x.t < STORY);
  for (const m of [sst.memo, sst.feedAt]) for (const k of Object.keys(m)) if (!rules.feeds.some((f) => f.url === k)) delete m[k];

  const day = kst(now).ymd;
  if (sst.day?.ymd !== day) sst.day = { ymd: day, n: 0 };
  const first = !sst.ready;
  const left = (max, n) => (first ? 0 : Math.max(0, max - (n ?? 0)));
  const found = pick({ now, cand: sst.cand, told: sst.told, stories: sst.stories, rules, minUsd: cfg.hackMin, room: left(cfg.newsMax, sst.day.n), coinRoom: left(cfg.coinNewsMax, sst.day.c) });
  const items = first ? [] : found.map(({ coin, general, ...x }) => {
    if (general) sst.day.n++;
    if (coin) sst.day.c = (sst.day.c ?? 0) + 1;
    return x;
  });
  const halted = haltItems({ now, halts: sst.halts, cand: sst.cand });
  if (!first) items.push(...halted);
  // 이용자가 할 일이 있는 보안 경고. 이미 사고로 알린 일이면 또 알리지 않는다
  sst.warned = (sst.warned ?? []).filter((x) => now - x.t < 24 * HOUR);
  const doneNow = items.map((x) => x.title);
  const warned = warningItems({ now, posts: first ? [] : coinNew.filter((x) => !doneNow.includes(x.title)), told: sst.warned, room: 10 - sst.warned.length });
  for (const x of warned) sst.stories.push({ t: now, w: tokens(x.title) });
  items.push(...warned);
  items.push(...extras({ now, cfg, sst, first, sent: items }));
  sst.at = now;
  sst.ready = true;
  return { items, note: `매체 ${read}/${turn.length}개 읽음, 후보 ${sst.cand.length}건${errors.length ? ` / ${errors.join('; ')}` : ''}`, errors };
}
