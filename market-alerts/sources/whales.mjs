// 비트코인 대량 거래소 입금. 출처: 크립토퀀트 공식 알림 채널(@cq_alert_kr)의 공개 미리보기.
// 팔 준비일 수 있는 "거래소로 들어오는" 이동만 알린다. 밖으로 나가는 이동은 지갑 이사가 많아 뺀다.
import { HOUR, MIN } from '../lib/time.mjs';
import { parseChannel } from '../lib/channel.mjs';

export const id = 'whales';
export const label = '고래 입금';
const URL_ = 'https://t.me/s/cq_alert_kr';
const COOL = 3 * HOUR;

/** 글 → { btc, won, where } 또는 null */
export function parseInflow(text) {
  const all = text.join('\n');
  if (!/입금 감지|거래소로 입금/.test(all)) return null;
  const m = /([\d,]+(?:\.\d+)?)\s*#?BTC(?:\s*\(([^)]+)\))?/.exec(all);
  if (!m) return null;
  return { btc: Number(m[1].replace(/,/g, '')), won: m[2] ?? null, where: /여러 현물 거래소/.test(all) ? '여러 현물 거래소(1시간 합계)' : /#(\w+)\s*로 입금/.exec(all)?.[1] ?? '거래소' };
}

export const due = ({ now, sst }) => now - (sst.at ?? 0) >= 10 * MIN - 20_000;

export async function check({ now, cfg, sst, http }) {
  const posts = parseChannel(await http.text(URL_));
  const last = sst.last ?? null;
  const num = (p) => Number(p.id.split('/')[1]);
  const items = [];
  for (const p of posts.sort((a, b) => num(a) - num(b))) {
    if (last === null || num(p) <= last || now - p.at > 3 * HOUR) continue;
    const x = parseInflow(p.text);
    // 연달아 오는 입금은 3시간에 한 번. 앞의 두 배가 넘으면 다시 알린다
    if (!x || x.btc < cfg.whaleMin || (sst.told && p.at - sst.told.t < COOL && x.btc < 2 * sst.told.btc)) continue;
    sst.told = { t: p.at, btc: x.btc };
    items.push({ key: p.id, icon: '🐋', title: `비트코인 ${Math.round(x.btc).toLocaleString('en-US')}개 거래소 입금${x.won ? ` (${x.won})` : ''}`, lines: [`들어간 곳: ${x.where}`, x.btc >= 30_000 ? '이만한 크기는 거래소가 자기 지갑을 정리하는 이동인 경우가 많습니다.' : '매도 준비일 수도, 보관 지갑의 이동일 수도 있습니다.'], url: p.url, source: '크립토퀀트', at: p.at });
  }
  sst.last = Math.max(last ?? 0, ...posts.map(num));
  sst.at = now;
  return { items, note: `최근 글 ${posts.length}개` };
}
