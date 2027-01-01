// 한 번 실행: 설정과 지난 상태를 읽고 → 출처를 확인하고 → 새 소식만 묶어 텔레그램으로 보내고 → 상태를 저장한다.
// 자료를 읽기만 한다. 주문·지갑·AI 호출 기능이 없다.
//   node market-alerts/run.mjs --state 폴더   평소 실행 (TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID 필요)
//   node market-alerts/run.mjs --dry          보내지 않고 화면에만 (상태도 저장하지 않음)
//   node market-alerts/run.mjs --probe        출처가 이 컴퓨터에서 열리는지만 점검
import { mkdirSync, readFileSync, renameSync, writeFileSync, appendFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ConfigError, parseConfig, parseNews } from './lib/config.mjs';
import { makeHttp } from './lib/http.mjs';
import { UNSURE, compose, pack, render, sendTelegram } from './lib/telegram.mjs';
import { DAY, HOUR, MIN, kst, stampKst, within } from './lib/time.mjs';
import * as auctions from './sources/auctions.mjs';
import * as macro from './sources/macro.mjs';
import * as dart from './sources/dart.mjs';
import * as prices from './sources/prices.mjs';
import * as listings from './sources/listings.mjs';
import * as news from './sources/news.mjs';
import * as whales from './sources/whales.mjs';
import * as stables from './sources/stables.mjs';
import * as filings from './sources/filings.mjs';
import * as overseas from './sources/overseas.mjs';
import * as fedreg from './sources/fedreg.mjs';
import * as mints from './sources/mints.mjs';
import * as traders from './sources/traders.mjs';
import { translateItems } from './lib/translate.mjs';
import { fromPool } from './lib/reasons.mjs';

export const SOURCES = [auctions, macro, stables, traders, prices, fedreg, mints, news, overseas, dart, filings, listings, whales];
const HERE = dirname(fileURLToPath(import.meta.url));

/** 새 상태. 저장 파일이 없거나 깨졌으면 처음부터(지난 소식을 쏟아내지 않고 기준선만 잡는다). */
export const freshState = (now) => ({ schema: 1, startedAt: now, hello: false, src: {}, health: {}, pending: [], sent: [] });

/** 출처를 한 바퀴 확인한다. 한 곳이 실패해도 나머지는 계속한다. */
export async function sweep({ now, cfg, st, http, only = null, force = false, log = () => {} }) {
  const items = [];
  const notes = [];
  let sample = null;
  await Promise.all(
    SOURCES.filter((s) => cfg.on[s.id] && (!only || only.includes(s.id))).map(async (s) => {
      const sst = (st.src[s.id] ??= {});
      const h = (st.health[s.id] ??= { okAt: null, fails: 0, since: null, error: null, told: null });
      if (!force && !s.due({ now, sst, cfg })) return;
      try {
        const r = await s.check({ now, cfg, sst, http, force });
        items.push(...r.items.map((x) => ({ ...x, src: s.id })));
        sample ??= r.sample ?? null;
        Object.assign(h, { okAt: now, fails: 0, since: null, error: null });
        notes.push({ id: s.id, label: s.label, ok: true, note: r.note ?? '' });
      } catch (e) {
        Object.assign(h, { fails: h.fails + 1, since: h.since ?? now, error: String(e?.message ?? e).slice(0, 120) });
        notes.push({ id: s.id, label: s.label, ok: false, note: h.error });
      }
      log(`[${s.label}] ${notes.at(-1).ok ? '정상' : '실패'} ${notes.at(-1).note}`);
    }),
  );
  const order = new Map(SOURCES.map((s, i) => [s.id, i]));
  items.sort((a, b) => order.get(a.src) - order.get(b.src));
  return { items, notes, sample };
}

/** 오래 못 읽는 출처를 하루 한 번만 알린다. 조용한 것이 "소식 없음"인지 "고장"인지 헷갈리지 않게. */
export function healthItems({ now, cfg, st }) {
  const bad = SOURCES.filter((s) => {
    const h = st.health[s.id];
    return cfg.on[s.id] && h?.since && h.fails >= 5 && now - h.since >= 3 * HOUR && now - (h.told ?? 0) >= DAY;
  });
  for (const s of bad) st.health[s.id].told = now;
  return bad.length
    ? [{ key: `health|${now}`, src: 'health', icon: '🔧', title: `${bad.map((s) => s.label).join(', ')} 자료를 못 읽고 있어요`, lines: bad.map((s) => `${s.label}: ${st.health[s.id].error} (${Math.round((now - st.health[s.id].since) / HOUR)}시간째)`).concat('나머지 알림은 그대로 옵니다.'), source: '봇 점검', at: now }]
    : [];
}

/** 월요일 아침 한 줄 점검. 한 주 내내 조용해도 살아 있는지 알 수 있게. */
export function weeklyItem({ now, cfg, st }) {
  const z = kst(now);
  if (z.wd !== 'Mon' || z.mins < 480 || z.mins >= 720 || st.weekly === z.ymd || now - st.startedAt < 3 * DAY) return [];
  st.weekly = z.ymd;
  const week = st.sent.filter((x) => now - x.t <= 7 * DAY);
  const count = SOURCES.filter((s) => cfg.on[s.id]).map((s) => `${s.label} ${week.filter((x) => x.src === s.id).length}`);
  const bad = SOURCES.filter((s) => cfg.on[s.id] && st.health[s.id]?.since).map((s) => s.label);
  return [{ key: `weekly|${z.ymd}`, src: 'weekly', icon: '📋', title: `지난 한 주 알림 ${week.filter((x) => x.src !== 'weekly').length}건`, lines: [count.join(' · '), bad.length ? `지금 못 읽는 출처: ${bad.join(', ')}` : '모든 출처를 정상으로 읽고 있어요'], source: '봇 점검', at: now }];
}

const helloItem = (cfg, now) => ({
  key: 'hello',
  src: 'hello',
  icon: '✅',
  title: '이 방으로 시장 속보도 보냅니다',
  lines: [
    `지켜보는 것: ${SOURCES.filter((s) => cfg.on[s.id]).map((s) => s.label).join(', ')}`,
    '지금부터 나오는 새 소식만 보냅니다.',
    cfg.sound ? (cfg.quiet ? `${cfg.quiet[0]}~${cfg.quiet[1]}에는 소리 없이 쌓입니다.` : '소리가 납니다.') : '속보는 소리 없이 옵니다. 매매 신호(🔔)는 지금처럼 소리가 납니다.',
    '맨 아래 #속보를 누르면 속보만 모아 볼 수 있습니다.',
  ],
  source: '봇',
  at: now,
});

/** 보내기. 실패하면 다음 실행이 다시 보낸다(6시간이 지난 것은 버린다). */
export async function deliver({ now, cfg, st, items, send, log = () => {} }) {
  const all = [...st.pending.filter((x) => now - x.queuedAt <= 6 * HOUR), ...items];
  st.pending = [];
  if (!all.length) return true;
  // 지난번에 답을 못 받은 글이 있으면, 다시 보내는 대신 제목만 한 줄로 덧붙인다
  const doubt = st.unsure && now - st.unsure.at <= 6 * HOUR ? st.unsure : null;
  if (doubt) all.push({ src: 'bot', key: `unsure|${doubt.at}`, icon: 'ℹ️', title: `${stampKst(doubt.at)}에 보낸 글이 빠졌을 수 있습니다`, lines: ['텔레그램이 답하지 않아 도착했는지 모릅니다. 못 받으셨다면 이 소식입니다.', ...doubt.titles.map((t) => `· ${t}`)], source: '속보 봇', tag: '봇점검' });
  delete st.unsure;
  // 같은 방의 매매 신호가 묻히지 않게, `소리나게`가 꺼져 있거나 소리 없는 시간이면 소리 없이 보낸다
  const silent = !cfg.sound || (cfg.quiet !== null && within(kst(now), cfg.quiet[0], cfg.quiet[1]));
  // 한 번에 하나의 글로 묶되, 길면 나눠 보낸다. 앞부분만 나갔으면 뒷부분만 다시 보낸다.
  const groups = pack(all);
  for (let i = 0; i < groups.length; i++) {
    try {
      await send({ text: compose(groups[i]), silent });
    } catch (e) {
      if (e.message === UNSURE) {
        // 도착했을 가능성이 큰 글은 보낸 것으로 적고, 아직 안 보낸 뒷부분만 다음 실행에 넘긴다
        st.unsure = { at: now, titles: groups[i].filter((x) => x.src !== 'bot').map((x) => x.title).slice(0, 12) };
        if (!st.unsure.titles.length) delete st.unsure;
        st.sent.push(...groups[i].map((x) => ({ t: now, src: x.src, key: String(x.key).slice(0, 80) })));
        st.pending = groups.slice(i + 1).flat().map((x) => ({ ...x, queuedAt: x.queuedAt ?? now }));
        log(`[전송] 텔레그램이 답하지 않음. 겹치지 않게 다시 보내지 않고, 남은 ${st.pending.length}건은 다음 실행 때 보냄`);
        return true;
      }
      st.pending = groups.slice(i).flat().map((x) => ({ ...x, queuedAt: x.queuedAt ?? now }));
      st.sendError = { at: now, code: e.message };
      log(`[전송] 실패 ${e.message}, ${st.pending.length}건은 다음 실행 때 다시 보냄`);
      return false;
    }
    st.sent.push(...groups[i].map((x) => ({ t: now, src: x.src, key: String(x.key).slice(0, 80) })));
  }
  st.sent = st.sent.filter((x) => now - x.t <= 14 * DAY).slice(-600);
  delete st.sendError;
  log(`[전송] ${all.length}건을 메시지 ${groups.length}개로 보냄${silent ? ' (소리 없이)' : ''}`);
  return true;
}

export async function tick({ cfg, st, http, send, clock = Date.now, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), log = console.log, extra = [] }) {
  const now = clock();
  const { items, sample } = await sweep({ now, cfg, st, http, log });
  for (const x of items)
    if (x.src === 'prices' && x.names) {
      const why = fromPool({ now, names: x.names, titles: [...(st.src.news?.all ?? []), ...(st.src.news?.coin ?? [])], big: x.alt ? [] : st.src.news?.big ?? [] });
      if (why) x.lines = [...(x.lines ?? []), why];
    }
  // 관보 원본과 속보 채널이 같은 일을 알리면 한 번만 보낸다
  const recent = (list) => (list ?? []).filter((x) => now - x.t < 6 * 3_600_000);
  st.fed = recent(st.fed);
  st.pol = recent(st.pol);
  const has = (title, names) => names.some((a) => title.toLowerCase().includes(a));
  const fresh = items.filter((x) => !(x.src === 'fedreg' && x.who?.length && st.pol.some((p) => has(p.title, x.who))));
  st.fed.push(...fresh.filter((x) => x.src === 'fedreg' && x.aliases?.length).map((x) => ({ t: now, a: x.aliases })));
  const once = fresh.filter((x) => !(x.src === 'news' && x.tag === '정책' && st.fed.some((f) => has(x.title, f.a))));
  st.pol.push(...once.filter((x) => x.src === 'news' && x.tag === '정책').map((x) => ({ t: now, title: x.title })));
  const { ready, wait } = await translateItems([...(st.untranslated ?? []), ...once], http);
  st.untranslated = wait;
  if (wait.length) log(`[번역] ${wait.length}건은 다음 실행에서 다시 옮긴 뒤 보냄`);
  const out = [...extra, ...ready, ...healthItems({ now, cfg, st }), ...weeklyItem({ now, cfg, st })];
  if (!st.hello && !st.pending.some((x) => x.key === 'hello')) out.unshift(helloItem(cfg, now), ...(sample ? [{ ...sample, src: 'hello', title: `(예시) ${sample.title}` }] : []));
  let ok = await deliver({ now, cfg, st, items: out, send, log });
  if (ok) st.hello = true;

  // 국채 입찰 결과가 곧 나올 시각이면 몇 분 붙어서 15초마다 확인한다
  const sst = st.src.auctions;
  const until = cfg.on.auctions && sst?.ready ? auctions.hotUntil({ now: clock(), sst }) : null;
  if (until) log('[국채 입찰] 결과가 나올 시각이라 잠시 붙어서 확인');
  while (until && clock() < until) {
    await sleep(15_000);
    const r = await sweep({ now: clock(), cfg, st, http, only: ['auctions'], force: true });
    if (r.items.length) {
      ok = (await deliver({ now: clock(), cfg, st, items: r.items, send, log })) && ok;
      break;
    }
  }
  st.lastRunAt = clock();
  return ok;
}

/* ---------- 여기부터 파일과 명령줄 ---------- */

const readText = (f) => readFileSync(f, 'utf8').replace(/^\uFEFF/, '');

export function loadConfig(dir, lastGood = null) {
  try {
    const raw = { config: readText(join(dir, 'config.json')), news: readText(join(dir, 'news.json')) };
    return { cfg: { ...parseConfig(raw.config), news: parseNews(raw.news) }, raw, problem: null };
  } catch (e) {
    if (!(e instanceof ConfigError) || !lastGood) throw e;
    return { cfg: { ...parseConfig(lastGood.config), news: parseNews(lastGood.news) }, raw: lastGood, problem: e.message };
  }
}

function loadState(file, now) {
  if (!existsSync(file)) return freshState(now);
  try {
    const st = JSON.parse(readText(file));
    if (st?.schema === 1) return { ...freshState(now), ...st };
  } catch {
    // 깨진 파일이면 처음부터
  }
  return freshState(now);
}

function saveState(file, st) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(`${file}.tmp`, `${JSON.stringify(st)}\n`);
  renameSync(`${file}.tmp`, file);
}

async function probe(cfg, http) {
  const now = Date.now();
  const st = freshState(now);
  const { notes, sample } = await sweep({ now, cfg, st, http, force: true });
  const rows = SOURCES.map((s) => notes.find((n) => n.id === s.id)).filter(Boolean);
  const md = ['| 출처 | 결과 | 내용 |', '|---|---|---|', ...rows.map((n) => `| ${n.label} | ${n.ok ? '✅ 열림' : '❌ 실패'} | ${n.note.replace(/\|/g, '/')} |`)].join('\n');
  console.log(md);
  // 실행 화면 맨 위에도 보이게 알림(notice)으로 남긴다
  const show = (title, text) => {
    console.log(`\n${title}\n${text}`);
    if (process.env.GITHUB_ACTIONS) console.log(`::notice title=${title}::${text.slice(0, 3000).replace(/%/g, '%25').replace(/\r?\n/g, '%0A')}`);
  };
  show('출처 점검', rows.map((n) => `${n.ok ? '열림' : '실패'} ${n.label}: ${n.note}`).join('\n'));
  if (sample) show('최근 입찰 예시', render(sample).replace(/<[^>]+>/g, ''));
  const cand = st.src.news?.cand ?? [];
  if (cand.length) show('지난 3시간 뉴스 후보', cand.map((c) => `${c.o}: ${c.t} [${c.p.join(', ')}]`).join('\n'));
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${md}\n`);
  return rows.every((n) => n.ok);
}

async function main(argv, env) {
  const has = (x) => argv.includes(x);
  const dir = argv.includes('--state') ? argv[argv.indexOf('--state') + 1] : join(HERE, 'state');
  const http = makeHttp({ owner: env.GITHUB_REPOSITORY_OWNER || 'market-alerts' });
  if (has('--probe')) return (await probe(loadConfig(HERE).cfg, http)) ? 0 : 1;

  const now = Date.now();
  const file = join(dir, 'state.json');
  const st = loadState(file, now);
  // 예비 예약 실행은 방금 돌았으면 쉰다
  if (has('--backup') && now - (st.lastRunAt ?? 0) < 12 * MIN) {
    console.log('방금 정상 실행됨 — 예비 실행은 쉼');
    return 0;
  }
  const { cfg, raw, problem } = loadConfig(HERE, st.goodConfig ?? null);
  st.goodConfig = raw;
  const extra = [];
  if (problem && st.configProblem !== problem) extra.push({ key: `config|${now}`, src: 'health', icon: '✏️', title: '설정 파일에 고칠 곳이 있어요', lines: [problem, '고칠 때까지 직전 설정으로 계속 알려 드려요.'], source: '봇 점검', at: now });
  st.configProblem = problem;

  if (has('--dry')) {
    await tick({ cfg, st, http, extra, send: async ({ text, silent }) => console.log(`\n----- 보낼 글${silent ? ' (소리 없이)' : ''} -----\n${text}\n`) });
    return 0;
  }
  if (!env.TELEGRAM_BOT_TOKEN?.trim() || !env.TELEGRAM_CHAT_ID?.trim()) {
    console.log('텔레그램 비밀값(TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID)이 아직 없어서 아무것도 하지 않음');
    return 0;
  }
  let ok = false;
  try {
    ok = await tick({ cfg, st, http, extra, send: (m) => sendTelegram({ token: env.TELEGRAM_BOT_TOKEN, chat: env.TELEGRAM_CHAT_ID, ...m }) });
  } finally {
    saveState(file, st);
  }
  return ok ? 0 : 1;
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  process.exitCode = await main(process.argv.slice(2), process.env).catch((e) => {
    console.log(`실행 실패: ${e.message}`);
    return 1;
  });
}
