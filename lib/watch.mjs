// Outside watcher for the Grok HYPE perp strategy (trading-hq issue #9).
// Reads the bot account's public perp state and compares it with the HYPE signal.
// It never orders; it only writes a small public status file (no address in it).

export const MISMATCH_ALERT_H = 3; // bot runs hourly, signal lands ~:47; 3h is 2-3 missed runs
export const EMERGENCY_FRAC = 0.65; // same line as rulebook 2-4 (entry -35%)
export const MAX_LEV = 1.2;

const num = (x) => (x === null || x === undefined || x === '' ? null : Number(x));
const r = (x, d = 2) => (x === null || !Number.isFinite(x) ? null : Math.round(x * 10 ** d) / 10 ** d);

/** Pull the HYPE position (and the names of any other open perps) out of a clearinghouseState answer. */
export function readAccount(ch) {
  const rows = (ch?.assetPositions ?? []).map((a) => a.position).filter((p) => p && num(p.szi) !== 0);
  const h = rows.find((p) => p.coin === 'HYPE');
  const hype = h
    ? {
        size: num(h.szi),
        entry_px: num(h.entryPx),
        position_value: r(num(h.positionValue)),
        unrealized: r(num(h.unrealizedPnl)),
        margin_used: r(num(h.marginUsed)),
        leverage_type: h.leverage?.type ?? null,
        leverage_set: num(h.leverage?.value),
        liquidation_px: num(h.liquidationPx),
        funding_since_open: r(num(h.cumFunding?.sinceOpen), 4),
      }
    : null;
  if (hype) {
    const eq = (hype.margin_used ?? 0);
    hype.effective_leverage = eq > 0 ? r(hype.position_value / eq, 3) : null;
  }
  return {
    account_value: r(num(ch?.marginSummary?.accountValue)),
    hype,
    other_perps: rows.filter((p) => p.coin !== 'HYPE').map((p) => p.coin),
  };
}

/**
 * One watch step. prev = last watch file (or null). sig = hype_trend.json. acct = readAccount(...). mid = HYPE mid.
 * Returns the new watch file. `alerts` lists what is wrong now; `alert_changed` is true when that list differs
 * from the previous file, so a reader alerts once per change.
 */
export function watchStep(prev, sig, acct, mid, nowMs) {
  const alerts = [];
  const pos = acct.hype;
  const actual = pos ? (pos.size > 0 ? '롱' : '숏') : '없음';
  const target = sig?.status === 'ok' ? (sig.targets?.P === '롱 1배' ? '롱' : sig.targets?.P === '현금' ? '없음' : null) : null;

  let mismatchSince = prev?.mismatch_since ?? null;
  const matches = target === null ? null : target === actual;
  if (matches === false) mismatchSince ??= new Date(nowMs).toISOString();
  else if (matches === true) mismatchSince = null;
  const mismatchH = mismatchSince ? r((nowMs - Date.parse(mismatchSince)) / 3600000, 1) : 0;

  if (sig?.status !== 'ok') alerts.push(`신호 파일 상태 ${sig?.status ?? '읽기 실패'}`);
  if (matches === false && mismatchH >= MISMATCH_ALERT_H) {
    alerts.push(target === '없음' ? `신호는 현금인데 ${mismatchH}시간째 포지션 있음 — 그록봇 청산 확인` : `신호는 롱인데 ${mismatchH}시간째 포지션 없음 — 그록봇 진입 안 됨(정상일 수도 있음: 진입 검사·하루 1회)`);
  }
  if (pos) {
    if (pos.size < 0) alerts.push('HYPE 숏 포지션 — 규칙서 위반');
    if (pos.leverage_type && pos.leverage_type !== 'isolated') alerts.push(`마진 방식 ${pos.leverage_type} — 격리가 아님`);
    if (pos.leverage_set !== null && pos.leverage_set > 1) alerts.push(`레버리지 설정 ${pos.leverage_set}배`);
    if (pos.effective_leverage !== null && pos.effective_leverage > MAX_LEV) alerts.push(`실효 레버리지 ${pos.effective_leverage}배`);
    if (pos.size > 0 && mid && pos.entry_px && mid < pos.entry_px * EMERGENCY_FRAC) alerts.push(`가격 ${mid} < 진입가의 65% — 비상 청산선`);
  }
  const key = (a) => a.map((s) => s.replace(/[\d.]+시간째/, 'N시간째').replace(/실효 레버리지 [\d.]+/, '실효 레버리지')).join('|');
  return {
    schema: 'grok_watch/1',
    note: '그록봇 HYPE 선물(이슈 #9) 외부 감시. 공개 계정 정보만 읽음, 주문 없음.',
    checked_at: new Date(nowMs).toISOString(),
    checked_at_kst: new Date(nowMs + 9 * 3600000).toISOString().replace('T', ' ').slice(0, 16) + ' KST',
    signal_bar_kst: sig?.bar?.close_time_kst ?? null,
    signal_target: target,
    actual,
    matches,
    mismatch_since: mismatchSince,
    mismatch_hours: mismatchH,
    hype_mid: mid,
    hype: pos,
    other_perps: acct.other_perps,
    account_value: acct.account_value,
    ok: alerts.length === 0,
    alerts,
    alert_changed: key(alerts) !== key(prev?.alerts ?? []),
  };
}
