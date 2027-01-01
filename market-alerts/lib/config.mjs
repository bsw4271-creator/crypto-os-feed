// 설정 읽기와 검사. 휴대폰에서 고치다 난 오타 때문에 알림이 통째로 멈추지 않게, 틀린 곳을 짚어 준다.
import { toMins } from './time.mjs';

export class ConfigError extends Error {}

export const SOURCE_IDS = {
  국채입찰: 'auctions',
  미국지표: 'macro',
  한국공시: 'dart',
  가격급변: 'prices',
  거래소공지: 'listings',
  고래입금: 'whales',
  미국관보: 'fedreg',
  대량발행: 'mints',
  지갑추적: 'traders',
  전종목공시: 'filings',
  해외급등주: 'overseas',
  스테이블코인: 'stables',
  뉴스: 'news',
};

export const NAMES = {
  BTC: '비트코인', ETH: '이더리움', SOL: '솔라나', HYPE: 'HYPE', XRP: 'XRP', NEAR: '니어', ZEC: '지캐시', LTC: '라이트코인',
  SP500: 'S&P500', XYZ100: '나스닥100', KR200: '코스피200', EWY: '한국 증시(EWY)', GOLD: '금', SILVER: '은', COPPER: '구리', PLATINUM: '백금', PALLADIUM: '팔라듐', JP225: '닛케이225', JPY: '달러/엔', SMH: '반도체 ETF(SMH)', XBI: '바이오 ETF(XBI)', CL: '국제유가(WTI)', BRENTOIL: '브렌트유', NATGAS: '천연가스',
  SMSN: '삼성전자', SKHX: 'SK하이닉스', HYUNDAI: '현대차',
  NVDA: '엔비디아', MU: '마이크론', AVGO: '브로드컴', AMD: 'AMD', GOOGL: '구글', MSFT: '마이크로소프트', AAPL: '애플', AMZN: '아마존',
  META: '메타', TSLA: '테슬라', MSTR: '스트래티지', COIN: '코인베이스', CRCL: '서클', SPCX: '스페이스X', INTC: '인텔', PLTR: '팔란티어', ORCL: '오라클', HOOD: '로빈후드', SNDK: '샌디스크', TSM: 'TSMC', CRWV: '코어위브', NBIS: '네비우스', ARM: 'ARM', MRVL: '마벨', RKLB: '로켓랩', KIOXIA: '키옥시아', SOFTBANK: '소프트뱅크', USAR: 'USA레어어스', HIMS: '힘스앤허스', BE: '블룸에너지', WDC: '웨스턴디지털', DELL: '델', QCOM: '퀄컴', IREN: '아이렌', NET: '클라우드플레어', CRWD: '크라우드스트라이크', LLY: '일라이릴리', MRNA: '모더나', NFLX: '넷플릭스', BABA: '알리바바', MINIMAX: '미니맥스', ZHIPU: '즈푸AI', UNITREE: '유니트리', LITE: '루멘텀',
};
export const nameOf = (code) => NAMES[code] ?? code;
/** 지수는 달러가 아니라 포인트로 적는다 */
export const unitOf = (code) => (['SP500', 'XYZ100', 'KR200', 'JP225'].includes(code) ? '포인트' : '달러');

function parseJson(text, file) {
  try {
    return JSON.parse(text);
  } catch (e) {
    const pos = Number(/position (\d+)/.exec(e.message)?.[1]);
    const line = Number.isFinite(pos) ? text.slice(0, pos).split('\n').length : null;
    throw new ConfigError(`${file}${line ? ` ${line}번째 줄 근처` : ''}: 쉼표나 따옴표가 빠졌거나 남아요`);
  }
}

const isMap = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

export function parseConfig(text) {
  const j = parseJson(text, 'config.json');
  const need = (cond, msg) => {
    if (!cond) throw new ConfigError(`config.json: ${msg}`);
  };
  need(isMap(j) && isMap(j['켜기']), '"켜기" 묶음이 없어요');
  const on = {};
  for (const [k, id] of Object.entries(SOURCE_IDS)) on[id] = j['켜기'][k] !== false;
  for (const k of Object.keys(j['켜기'])) need(k in SOURCE_IDS, `"켜기"에 모르는 이름이 있어요: ${k}`);

  const sound = j['소리나게'] ?? false;
  need(typeof sound === 'boolean', '"소리나게"는 true나 false여야 해요(따옴표 없이)');
  const quiet = j['소리없는시간'] ?? null;
  need(quiet === null || (Array.isArray(quiet) && quiet.length === 2 && quiet.every((x) => toMins(x) !== null)), '"소리없는시간"은 ["00:00", "07:00"] 꼴이어야 해요');
  const newsMax = j['뉴스하루최대'] ?? 8;
  need(Number.isInteger(newsMax) && newsMax >= 0, '"뉴스하루최대"는 0 이상의 정수여야 해요');
  const hackMin = j['코인사고_최소달러'] ?? 5e6;
  need(typeof hackMin === 'number' && hackMin >= 0, '"코인사고_최소달러"는 0 이상의 숫자여야 해요');
  const mintMin = j['대량발행_최소달러'] ?? 1e6;
  need(typeof mintMin === 'number' && mintMin > 0, '"대량발행_최소달러"는 0보다 큰 숫자여야 해요');
  const whaleMin = j['고래_최소개수'] ?? 3000;
  need(typeof whaleMin === 'number' && whaleMin > 0, '"고래_최소개수"는 0보다 큰 숫자여야 해요');
  const walletMin = j['추적지갑_최소달러'] ?? 1e5;
  need(typeof walletMin === 'number' && walletMin > 0, '"추적지갑_최소달러"는 0보다 큰 숫자여야 해요');
  const walletStep = j['추적지갑_변화율'] ?? 20;
  need(typeof walletStep === 'number' && walletStep >= 5 && walletStep <= 100, '"추적지갑_변화율"은 5에서 100 사이 숫자(%)여야 해요');
  const coinNewsMax = j['코인뉴스하루최대'] ?? 5;
  need(Number.isInteger(coinNewsMax) && coinNewsMax >= 0, '"코인뉴스하루최대"는 0 이상의 정수여야 해요');
  const max = (key, d) => {
    const v = j[key] ?? d;
    need(Number.isInteger(v) && v >= 0, `"${key}"는 0 이상의 정수여야 해요`);
    return v;
  };
  const themeMax = max('테마급등주하루최대', 15);
  const foreignMax = max('해외특징주하루최대', 8);
  const policyMax = max('정책하루최대', 20);
  const firmMax = max('기업하루최대', 30);
  const flashMax = max('군사속보하루최대', 30);
  const buzzMax = max('화제하루최대', 10);
  const stable = j['스테이블코인_기준'] ?? 1;
  need(typeof stable === 'number' && stable >= 0.3 && stable <= 20, '"스테이블코인_기준"은 0.3에서 20 사이 숫자(%)여야 해요');
  const years = j['국채입찰_만기'] ?? [];
  need(Array.isArray(years) && years.every((x) => Number.isInteger(x) && x >= 1 && x <= 30), '"국채입찰_만기"는 [2, 10, 30] 꼴이어야 해요');

  const map = (key) => {
    need(isMap(j[key] ?? {}), `"${key}"는 { } 묶음이어야 해요`);
    return Object.entries(j[key] ?? {});
  };
  const dart = map('한국공시_종목').map(([name, corp]) => {
    need(/^\d{8}$/.test(String(corp)), `"한국공시_종목"의 ${name} 번호는 따옴표 안 8자리여야 해요`);
    return { name, corp: String(corp) };
  });
  const wallets = map('추적지갑').map(([name, address]) => {
    need(/^0x[0-9a-f]{40}$/i.test(String(address)), `"추적지갑"의 ${name} 주소는 0x로 시작하는 42자리여야 해요`);
    return { name, address: String(address).toLowerCase() };
  });
  need(wallets.length <= 10, '"추적지갑"은 10개까지 넣을 수 있어요');
  need(new Set(wallets.map((w) => w.address)).size === wallets.length, '"추적지갑"에 같은 주소가 두 번 있어요');
  const th = (key, xyz) =>
    map(key).map(([code, v]) => {
      need(typeof v === 'number' && v > 0 && v <= 100, `"${key}"의 ${code} 기준은 0보다 큰 숫자(%)여야 해요`);
      return { code, id: xyz ? `xyz:${code}` : code, th: v, xyz };
    });
  const prices = [...th('가격급변_코인', false), ...th('가격급변_주식_지수_원자재', true)];
  return { on, sound, quiet, newsMax, coinNewsMax, stable, hackMin, whaleMin, themeMax, foreignMax, buzzMax, policyMax, firmMax, flashMax, mintMin, walletMin, walletStep, wallets, alts: j['가격급변_다른코인도'] !== false, years: new Set(years), dart, prices };
}

export function parseNews(text) {
  const j = parseJson(text, 'news.json');
  const need = (cond, msg) => {
    if (!cond) throw new ConfigError(`news.json: ${msg}`);
  };
  need(Array.isArray(j['매체']) && j['매체'].length > 0, '"매체" 목록이 비었어요');
  const feeds = j['매체'].map((f) => {
    need(typeof f['이름'] === 'string' && /^https:\/\//.test(f['주소'] ?? ''), `"매체"의 ${f['이름'] ?? '?'} 주소가 https로 시작하지 않아요`);
    const every = f['간격'] ?? 10;
    need(Number.isInteger(every) && every >= 5, `"매체"의 ${f['이름']} 간격은 5 이상의 정수(분)여야 해요`);
    const use = f['쓰임'] ?? '뉴스';
    need(['뉴스', '테마', '해외', '정책', '사고'].includes(use), `"매체"의 ${f['이름']} 쓰임은 뉴스, 테마, 해외, 정책, 사고 가운데 하나여야 해요`);
    return { outlet: f['이름'], url: f['주소'], coin: f['코인'] === true, every, use, utc: f['표준시'] === true, head: f['머리말'] ?? null };
  });
  need(isMap(j['대상']), '"대상" 묶음이 없어요');
  const targets = [];
  for (const [group, list] of Object.entries(j['대상'])) for (const [name, words] of Object.entries(list)) targets.push({ group, name, words });
  need(Array.isArray(j['사건']), '"사건" 목록이 없어요');
  const events = j['사건'].map((e) => {
    need(Array.isArray(e['낱말']) && Array.isArray(e['어디에']) && Number.isInteger(e['매체수']) && e['매체수'] >= 1, `"사건"의 ${e['이름'] ?? '?'} 항목이 이상해요`);
    for (const g of e['어디에']) need(g in j['대상'], `"사건"의 ${e['이름']}: "${g}"라는 대상 묶음이 없어요`);
    return { name: e['이름'], words: e['낱말'], not: e['빼는낱말'] ?? [], groups: new Set(e['어디에']), need: e['매체수'], story: e['사고'] === true };
  });
  for (const k of ['코인매체에서만', '코인소식']) for (const g of j[k] ?? []) need(g in j['대상'], `"${k}"의 "${g}"라는 대상 묶음이 없어요`);
  return { feeds, targets, events, coinOnly: new Set(j['코인매체에서만'] ?? []), coinGroups: new Set(j['코인소식'] ?? []), strip: j['빼기'] ?? [], skip: j['건너뛰기'] ?? [] };
}
