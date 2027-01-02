// Telegram alert text for signal flips, breakage and the owner's planned HYPE buy days (trading-hq issues #5, #7, #8, #9). Pure logic, no network.
// Reads what signal.mjs and watch.mjs already wrote. It never computes a signal, never orders, never reads an account.
//
// `told` is what the owner was told last (signals/telegram_state.json). A message goes out only when that is no longer
// true, and `told` moves forward only after Telegram accepted the message, so a failed send is retried by the next
// hourly run instead of being lost.
import { BAR_MS, DEFENSE, NORMAL } from './trend.mjs';

export const NO_BAR_H = 8; // same limit as the rulebooks ("bar.close_time within 8 hours")
export const WATCH_STOP_H = 3; // the watch runs every hour
const H = 3600000;
// Paper has no fixed end date (btc_trend_rules.md section 8). Change this line by hand when the owner takes BTC live.
const BTC_STAGE = '모의 단계라 실제 주문은 없습니다.';
// Days the owner buys the next part of the HYPE "keep" half by hand (trading-hq issue #8, decided 2026-12-21).
// Fixed days, not a signal: edit this list by hand when the owner stops or moves the plan. This repository is public: never put an amount here, the message points to the private issue.
export const BUY_DAYS = ['2027-01-04', '2027-01-11', '2027-01-18'];
const BUY_FROM_H = 9; // from 09:00 KST, so the first hourly run after that sends it
const COINS = ['HYPE', 'BTC', 'ETH']; // the one the owner has to act on comes first
const LABEL = { HYPE: '[HYPE 실매매]', BTC: '[BTC 추세]', ETH: '[ETH 그림자]' };
const STATUS_KO = { stale: '새 4시간봉이 늦음', gaps: '빠진 봉이 있음', error: '계산 오류', no_change_in_window: '판단할 자료 부족' };

const two = (n) => String(n).padStart(2, '0');
const kst = (ms) => {
  const d = new Date(ms + 9 * H);
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()} ${two(d.getUTCHours())}:${two(d.getUTCMinutes())}`;
};
/** The same trouble with only its numbers moving on ("4시간째" → "5시간째") is one alert, not one per hour. */
export const keyOf = (s) => s.replace(/[\d.]+시간째/g, 'N시간째').replace(/실효 레버리지 [\d.]+/g, '실효 레버리지 N').replace(/가격 [\d.]+/g, '가격 N');

/** Why this signal must not be traded on now, or '' when it is usable. */
export function signalProblem(sig, nowMs) {
  if (!sig) return '파일을 읽지 못함';
  if (sig.status !== 'ok') return STATUS_KO[sig.status] ?? `상태 ${sig.status}`;
  if (sig.state !== NORMAL && sig.state !== DEFENSE) return '상태 값이 없음';
  const h = (nowMs - Date.parse(sig.bar?.close_time)) / H;
  if (!Number.isFinite(h)) return '봉 시각이 없음';
  return h > NO_BAR_H ? `${Math.floor(h)}시간째 새 봉 없음` : '';
}

/** Trouble in the Grok bot watch file: null, or {kind: 'bot' | 'stopped', text}. */
export function watchProblem(w, nowMs) {
  const h = (nowMs - Date.parse(w?.checked_at)) / H;
  if (!Number.isFinite(h)) return { kind: 'stopped', text: '감시 파일을 읽지 못함' };
  if (h > WATCH_STOP_H) return { kind: 'stopped', text: `${Math.floor(h)}시간째 기록 없음` };
  const alerts = (w.alerts ?? []).filter((s) => !s.startsWith('신호 파일 상태')); // reported once, by the signal part
  return alerts.length ? { kind: 'bot', text: alerts.join(' / ') } : null;
}

function todo(coin, sig, back, nowMs) {
  if (coin === 'ETH') return ['주문은 없습니다. 실제였다면 언제 매매했을지 시각만 메모해 두세요.'];
  if (coin === 'BTC') {
    return [
      `목표: 선물 ${sig.targets?.P} · 현물 ${sig.targets?.S}`,
      BTC_STAGE,
    ];
  }
  if (back) return ['현물 규칙 절반을 그대로 두셨으면 할 일이 없습니다.'];
  const due = (Math.floor(nowMs / BAR_MS) + 1) * BAR_MS; // next 4h bar close
  return [
    sig.state === DEFENSE ? '규칙대로 할 일: 현물 규칙 절반 매도 (그 HYPE 전부 → USDC)' : '규칙대로 할 일: 현물 규칙 절반 매수 (그 USDC 전부 → HYPE)',
    `지정가, 중간가 ±0.5% 안에서. 다음 봉이 닫히는 ${kst(due).split(' ')[1]} 전까지.`,
    '보유 절반은 그대로 두세요. 그록봇 선물은 스스로 맞춥니다.',
  ];
}

function flipText(coin, sig, was, nowMs) {
  const c = sig.last_change;
  const back = was.state === sig.state; // changed and came back between two messages
  const undone = !back && Date.parse(c?.at) <= Date.parse(was.change_at); // the exchange corrected an old bar
  const other = sig.state === DEFENSE ? NORMAL : DEFENSE;
  const head = back ? `${sig.state} → ${other} → ${sig.state} (알림이 끊긴 사이 바뀌었다가 돌아옴)` : `${was.state} → ${sig.state}${undone ? ' (거래소 자료가 고쳐져 앞선 전환이 취소됨)' : ''}`;
  return [
    `🔔 ${LABEL[coin]} ${head}`,
    `${c?.at ? `${kst(Date.parse(c.at))} 봉 종가 ${c.close} · ` : ''}지금 종가 ${sig.bar.close} · 200 EMA ${sig.evidence?.ema200}`,
    ...todo(coin, sig, back, nowMs),
  ].join('\n');
}

/** The buy day to remind about now (09:00 KST until 09:00 KST the next day), or ''. */
export const buyDayDue = (nowMs) => BUY_DAYS.find((d) => {
  const from = Date.parse(`${d}T00:00:00+09:00`) + BUY_FROM_H * H;
  return nowMs >= from && nowMs < from + 24 * H;
}) ?? '';

function buyText(day) {
  const [, m, d] = day.split('-').map(Number);
  return [
    `🛒 [HYPE 현물] ${m}/${d} 보유 절반 예정 매수일입니다`,
    `금액: trading-hq 이슈 #8에서 보유 절반의 ${m}/${d} 회차 금액을 확인하세요. 규칙 절반 금액이 아닙니다.`,
    '이슈 #23에서 상한 상향이 승인되지 않았으면 지금 상한 안에서만 사세요. 이슈 #8의 가장 최근 결정이 멈춤이나 일정 변경이면 사지 마세요.',
    '지정가, 중간가 ±0.5% 안에서. 신호와 관계없는 매수이고 규칙 절반은 건드리지 않습니다.',
    '산 뒤 시각·체결가·금액을 Claude에게 알려 주세요. 이미 사셨으면 넘기셔도 됩니다.',
  ].join('\n');
}

const grokLine = (w) => `신호 ${w?.signal_target === '없음' ? '현금' : w?.signal_target ?? '모름'} / 실제 ${w?.actual === '없음' ? '포지션 없음' : w?.actual ?? '모름'}`;
function grokText(p, w) {
  if (p.kind === 'stopped') return `⚠️ 그록봇 바깥 감시가 멈췄습니다: ${p.text}\n그록봇 고장이 아니라 GitHub 쪽 문제일 수 있습니다. Claude에게 확인해 주세요.`;
  return `🚨 그록봇 HYPE 이상: ${p.text}\n${grokLine(w)} (확인 ${kst(Date.parse(w.checked_at))})\n먼저 그록봇에게 상태를 물어보세요. 답이 없으면 trading-hq의 "비상-그록봇-직접-닫기" 문서대로 하세요.`;
}

/**
 * One step. files = {signals: {BTC, ETH, HYPE}, watch}, each a parsed JSON file or null.
 * Returns {text, told}: `text` is '' when there is nothing new; `told` is the record to keep once the text was delivered.
 */
export function alertStep(told, files, nowMs) {
  const buyDay = buyDayDue(nowMs);
  const next = { signals: {}, grok: '', buy_day: buyDay || (told?.buy_day ?? '') }; // the last buy day told
  const buy = buyDay && buyDay !== told?.buy_day ? [buyText(buyDay)] : [];
  const flips = [];
  const broken = new Map(); // problem -> coins, so one outage is one line and not three
  const fixed = [];
  for (const coin of COINS) {
    const sig = files.signals?.[coin] ?? null;
    const was = told?.signals?.[coin] ?? null;
    const p = signalProblem(sig, nowMs);
    if (p) {
      // keep the last state the owner knows: a flip during the trouble is told after it clears
      next.signals[coin] = { state: was?.state ?? null, change_at: was?.change_at ?? null, problem: keyOf(p) };
      if (keyOf(p) !== (was?.problem ?? '')) broken.set(p, [...(broken.get(p) ?? []), coin]);
      continue;
    }
    const now = { state: sig.state, change_at: sig.last_change?.at ?? null, problem: '' };
    next.signals[coin] = now;
    if (was?.problem) fixed.push(`${coin} ${sig.state}`);
    if (was?.state && (was.state !== now.state || Date.parse(now.change_at) > Date.parse(was.change_at))) flips.push(flipText(coin, sig, was, nowMs));
  }
  const g = watchProblem(files.watch, nowMs);
  next.grok = g ? keyOf(`${g.kind}: ${g.text}`) : '';
  const brokenText = [...broken].map(([p, coins]) => `⚠️ 신호 파일 이상 (${coins.join('·')}): ${p}\n풀릴 때까지 이 신호로 매매하지 말고 Claude에게 확인해 주세요.`);

  if (!told) {
    const line = COINS.map((c) => `${c} ${next.signals[c].problem ? '이상' : next.signals[c].state}`).join(' · ');
    const hello = `✅ 신호 알림이 텔레그램으로 연결됐습니다\n지금: ${line} · 그록봇 ${grokLine(files.watch)}\n앞으로 신호가 바뀌거나 문제가 생길 때, 그리고 예정 매수일에만 보냅니다.`;
    return { text: [hello, ...(g ? [grokText(g, files.watch)] : []), ...brokenText, ...buy].join('\n\n'), told: next };
  }
  const parts = [...flips];
  if (g && next.grok !== (told.grok ?? '')) parts.push(grokText(g, files.watch));
  parts.push(...brokenText);
  if (fixed.length) parts.push(`✅ 신호 파일이 다시 정상입니다 (지금 ${fixed.join(' · ')})`);
  if (!g && told.grok) parts.push(`✅ 그록봇 이상이 풀렸습니다 (${grokLine(files.watch)})`);
  parts.push(...buy);
  return { text: parts.join('\n\n'), told: next };
}
