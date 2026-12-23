// 거래소 공지 가운데 상장·상장폐지·거래유의만. 출처: 바이낸스 공지, 빗썸 공지 API, 코인베이스 상품 목록(모두 키 없음).
// 업비트는 깃허브 서버의 접속을 막아, 공식 텔레그램 채널(@upbit_news)의 공개 미리보기로 읽는다. 바이비트는 넣지 못했다.
import { DAY, MIN } from '../lib/time.mjs';
import { parseChannel } from '../lib/channel.mjs';

export const id = 'listings';
export const label = '거래소 공지';
const BINANCE = (cat) => `https://www.binance.com/bapi/composite/v1/public/cms/article/list/query?type=1&catalogId=${cat}&pageNo=1&pageSize=15`;
const BITHUMB = 'https://api.bithumb.com/v1/notices?count=20';
const UPBIT = 'https://t.me/s/upbit_news';
const COINBASE = 'https://api.exchange.coinbase.com/products';

const names = (t) => [...t.matchAll(/([^\s,()]+)\(([A-Z0-9]{1,15})\)/g)].map((m) => `${m[1]}(${m[2]})`);

/** 바이낸스 제목 → { title, icon } 또는 null. 담보·마진·이벤트·주식 토큰 공지는 뺀다. */
export function binanceTitle(t) {
  let m = /^Binance Will (?:Resume Listing of|List) (.+?)(?:\s+with\s.+|\s*-?\s*\(?\d{4}-\d{2}-\d{2}\)?.*)?$/i.exec(t);
  if (m) return { icon: '🆕', title: `바이낸스 현물 상장: ${m[1].trim()}` };
  m = /^Binance Will Delist (.+?) on (\d{4})-(\d{2})-(\d{2})/i.exec(t);
  if (m) return { icon: '⛔', title: `바이낸스 상장폐지 예정: ${m[1].trim()} (${Number(m[3])}/${Number(m[4])})` };
  return null;
}

/** 빗썸 공지 → { title, icon } 또는 null. 분류(categories)와 제목을 함께 본다. */
export function bithumbTitle(t, category) {
  const who = names(t).join(', ');
  if (!who) return null;
  if (/마켓 추가/.test(category) && /원화 마켓 추가/.test(t)) return { icon: '🆕', title: `빗썸 원화 상장: ${who}` };
  if (/거래지원종료/.test(category)) return { icon: '⛔', title: `빗썸 거래지원 종료: ${who}` };
  if (/거래유의/.test(category) && /지정(?! 해제)/.test(t)) return { icon: '⚠️', title: `빗썸 거래유의 지정: ${who}` };
  return null;
}

/** 업비트 공지 첫 줄 → { title, icon } 또는 null. 연장·해제·시각 변경 같은 후속 공지는 뺀다. */
export function upbitTitle(t) {
  if (!/^\[거래\]/.test(t) || /변경|연장|해제|완료|이벤트/.test(t)) return null;
  const who = names(t).join(', ');
  if (!who) return null;
  if (/KRW.*마켓 디지털 자산 추가/.test(t)) return { icon: '🆕', title: `업비트 원화마켓 추가: ${who}` };
  if (/신규 거래지원/.test(t)) return { icon: '🆕', title: `업비트 신규 상장: ${who}` };
  if (/거래지원 종료/.test(t)) return { icon: '⛔', title: `업비트 거래지원 종료: ${who}` };
  if (/유의 ?종목 지정/.test(t)) return { icon: '⚠️', title: `업비트 거래유의 지정: ${who}` };
  return null;
}

export const due = ({ now, sst }) => now - (sst.at ?? 0) >= 5 * MIN - 20_000;

export async function check({ now, sst, http }) {
  sst.seen ??= {};
  const errors = [];
  const found = [];
  const part = async (name, fn) => {
    try {
      const first = !sst[`ok_${name}`];
      for (const x of await fn(first)) if (!sst.seen[x.key]) found.push({ ...x, first });
      sst[`ok_${name}`] = true;
    } catch (e) {
      errors.push(`${name}: ${e.message}`);
    }
  };
  await Promise.all([
    ...[48, 161].map((cat) =>
      part(`바이낸스${cat}`, async () => {
        const j = await http.json(BINANCE(cat));
        const list = j?.data?.catalogs?.[0]?.articles ?? j?.data?.articles;
        if (!Array.isArray(list)) throw new Error('형식이 바뀜');
        return list.map((a) => ({ key: `bn|${a.code ?? a.title}`, at: Number(a.releaseDate) || null, url: a.code ? `https://www.binance.com/en/support/announcement/${a.code}` : null, source: '바이낸스', hit: binanceTitle(String(a.title ?? '')) }));
      }),
    ),
    part('빗썸', async () => {
      const j = await http.json(BITHUMB);
      const list = Array.isArray(j) ? j : j?.data ?? j?.notices;
      if (!Array.isArray(list)) throw new Error('형식이 바뀜');
      return list.map((n) => {
        const url = n.pc_url ?? n.url ?? null;
        const when = n.published_at ?? n.created_at;
        const at = when ? Date.parse(`${String(when).replace(' ', 'T')}${/[zZ]|[+-]\d\d:?\d\d$/.test(String(when)) ? '' : '+09:00'}`) : NaN;
        return { key: `bt|${url ?? n.title}`, at: Number.isFinite(at) ? at : null, url, source: '빗썸', hit: bithumbTitle(String(n.title ?? ''), [].concat(n.categories ?? n.category ?? []).join(',')) };
      });
    }),
    part('업비트', async () => parseChannel(await http.text(UPBIT)).map((p) => ({ key: `up|${p.id}`, at: p.at, url: p.url, source: '업비트', hit: upbitTitle(p.title) }))),
    part('코인베이스', async (first) => {
      const list = await http.json(COINBASE);
      if (!Array.isArray(list)) throw new Error('형식이 바뀜');
      // 새 코인의 달러 시장만 본다(통화만 다른 시장 추가는 뺀다)
      const bases = [...new Set(list.filter((p) => /^(USD|USDC)$/.test(p.quote_currency)).map((p) => p.base_currency))].filter(Boolean).sort();
      if (!bases.length) throw new Error('목록이 비어 있음');
      const known = new Set(sst.coinbase ?? []);
      sst.coinbase = [...new Set([...known, ...bases])].sort();
      return first ? [] : bases.filter((b) => !known.has(b)).map((b) => ({ key: `cb|${b}`, at: now, url: `https://exchange.coinbase.com/trade/${b}-USD`, source: '코인베이스', hit: { icon: '🆕', title: `코인베이스 새 달러 시장: ${b}` } }));
    }),
  ]);
  if (errors.length === 5) throw new Error(errors[0]);
  const items = [];
  const titles = new Set();
  for (const x of found) {
    sst.seen[x.key] = now;
    if (x.first || !x.hit || titles.has(x.hit.title) || (x.at && now - x.at > DAY)) continue;
    titles.add(x.hit.title);
    items.push({ key: x.key, icon: x.hit.icon, title: x.hit.title, lines: [], url: x.url, source: x.source, at: x.at ?? now });
  }
  // 목록에 오래 남는 공지가 다시 새것으로 보이지 않게 넉넉히 둔다
  for (const [k, t] of Object.entries(sst.seen)) if (now - t > 60 * DAY) delete sst.seen[k];
  sst.at = now;
  sst.ready = true;
  return { items, note: `${5 - errors.length}/5곳 읽음${errors.length ? ` / ${errors.join('; ')}` : ''}`, errors };
}
