// 군사 속보. 빠른 속보 채널 한 곳만 써도 바로 보낸다.
// 2027-01-02 07:15 "트럼프, 이란 추가 공습 승인 전망"과 07:29 "마슈하드에서 폭발음 3차례"를, 봇은 받아 놓고도
// 매체가 더 모이기를 기다리느라 보내지 않았다.
//
// 매일 공격이 오가는 전선(우크라이나, 예멘, 레바논, 가자)은 넣지 않는다. 넣으면 하루 수십 건이 된다.
// 그쪽의 큰 일은 여러 매체가 함께 쓸 때 buzzItems가 알린다.
import { HOUR, MIN } from './time.mjs';
import { RELAY, WIN } from './themes.mjs';

const PLACES = [
  ['이란', /이란(?!성)|테헤란|마슈하드|마샤드|이스파한|반다르 ?아바스|케슘|나탄즈|포르도|부셰르|하르그/, /\b(?:iran(?:'s|’s|ian)?|tehran|mashhad|isfahan|bandar abbas|qeshm|natanz|fordow|bushehr|kharg)\b/i],
  ['쿠바', /쿠바|하바나/, /\b(?:cuba(?:'s|’s|n)?|havana)\b/i],
  ['북한', /북한|평양|\[?北\]?(?=[,\s])|한반도|휴전선|연평도|백령도/, /\b(?:north korea(?:'s|’s|n)?|pyongyang|korean peninsula)\b/i],
  ['대만', /대만|타이완|타이베이/, /\b(?:taiwan(?:'s|’s|ese)?|taipei)\b/i],
  ['이스라엘', /이스라엘|텔아비브|예루살렘/, /\b(?:israel(?:'s|’s|i)?|tel aviv|jerusalem)\b/i],
  ['베네수엘라', /베네수엘라|카라카스/, /\b(?:venezuela(?:'s|’s|n)?|caracas)\b/i],
];
const HIT_KO = '(?:공습|폭격|(?:정밀 ?|군사 ?|대규모 ?|추가 ?)?타격|군사 ?(?:작전|공격|행동)|(?:대규모|추가|미사일|선제) ?공격)';
const HIT_EN = "(?:air ?strikes?|strikes?|military (?:action|operation|attack|campaign)|attacks?|bombing)";
const KINDS = [
  // 부인·보류: 앞서 알린 일이 있을 때만 쓴다
  ['deny', new RegExp(`${HIT_KO}.{0,30}(?:부인|사실 ?무근|보류|취소|중단 ?(?:지시|명령)|결정(?:을)? ?(?:내리지|하지) ?않)|폭발.{0,25}(?:들은 바 없|부인|무관)`), new RegExp(`\\b(?:den(?:y|ies|ied)|no decision|haven['’]t made a decision|calls? off|called off|cancel\\w*|postpones?)\\b.{0,80}\\b${HIT_EN}\\b|\\b${HIT_EN}\\b.{0,40}\\b(?:called off|cancel\\w*|postponed|denied)\\b`, 'i')],
  ['air', /방공(?:망|(?: ?(?:시스템|체계|부대|무기))?)(?:이|가|은|는|을|를)? ?(?:가동|작동|발동|활성화|대응|교전)|공습 ?(?:경보|사이렌)/, /\bair defen[cs]es?(?: systems?)? (?:(?:is|are|were|was|have been|has been) )?(?:activated|active|engag\w+|operat\w+|firing)\b|\bactivat\w+ .{0,20}air defen[cs]e|\b(?:air raid )?sirens? (?:sound\w*|activated|heard|wail\w*)\b/i],
  ['blast', /폭발음|폭음|(?:연쇄|대규모|강력한|수차례|여러|\d ?차례|\d ?건).{0,6} ?폭발(?!물|적)|폭발.{0,10}(?:보고|보도|발생|목격|포착)/, /\b(?:explosions?|blasts?)\b.{0,30}\b(?:heard|reported|rock\w*|in|near)\b|\b(?:hears?|reports? of|several|multiple|\d+|two|three|four) (?:\w+ )?(?:explosions?|blasts?)\b/i],
  ['smoke', /(?:연기|불기둥|섬광).{0,12}(?:관측|목격|포착|치솟)/, /\bsmoke\b.{0,20}\b(?:seen|rising|rises|billow\w*)\b/i],
  ['plan', new RegExp(`${HIT_KO}.{0,16}(?:승인|명령|지시|임박|초읽기|전망|준비|대비|수일 ?내|며칠 ?내|결심)|(?:승인|명령|지시).{0,12}${HIT_KO}|수일 ?내 ?재개`), new RegExp(`\\b(?:expected to|set to|poised to|about to|authori[sz]es?d?|approves?d?|greenlights?|green-lights?|orders?|ordered|imminent|prepar\\w+ (?:for|to)|ready to (?=strike|attack|launch|resume|bomb)|within (?:hours|days)|loom\\w*)\\b.{0,60}\\b${HIT_EN}\\b|\\b${HIT_EN}\\b.{0,40}\\b(?:imminent|loom|within (?:hours|days|the next))\\b`, 'i')],
  ['fire', /(?:미사일|로켓).{0,12}(?:발사|쏴|쐈)(?! ?(?:훈련|시험|준비|능력|대|기지))/, /\b(?:fires|fired|launches|launched)\b.{0,30}\b(?:missiles?|rockets?)\b/i],
  ['hit', new RegExp(`${HIT_KO}(?:을|를|이|가)? ?(?:개시|단행|감행|시작|착수|재개(?! ?(?:여부|가능|검토|방안|저울|우려|할))|실시|성공|발표)|침공 ?(?:개시|시작)|${HIT_KO}했다`), new RegExp(`\\b(?:launch\\w*|beg[iau]n\\w*|start(?:s|ed)?|carr(?:y|ies|ied) out|conduct\\w*|resum(?:es|ed))\\b.{0,40}\\b${HIT_EN}\\b|\\b(?:us|u\\.s\\.|israel|american|iran|china|north korea)(?: military| forces| army)? (?:strikes|struck|attacks|attacked|bombs|bombed|hits|invades)\\b(?! (?:on|against|in|over|was|were|could|have|used))`, 'i')],
];
const MAYBE_KO = /검토|저울질|가능성|우려|경고|촉구|분석|주장했던|이유|배경|때문에|규탄|비판|시나리오|만약|한다면|하면|훈련|연습|시험 ?발사|과거|당시|지난해|작년|생산|개발|수출|주가|관련주|수혜|영화|게임|해킹|사이버|\?/;
const MAYBE_EN = /\b(?:digest|pinned|weigh\w*|consider\w*|mulls?|may|might|could|would|if|fears?|warn\w*|urges?|condemn\w*|drills?|exercises?|last (?:year|month|week)|cyber\w*|why|analysis|anniversary|production|produce|labou?r|union|walkout|balance|deal)\b|\?/i;

// 이미 벌어진 공격을 두고 나온 말(각국 반응, 해설, 시황)은 새 속보가 아니다
const AFTER_KO = /(?:공습|타격|공격|폭격) ?(?:이후|후|뒤|관련|에 대해)|협상|회담|휴전|성명|브리핑/;
const AFTER_EN = /\b(?:after|amid|over|following) (?:the )?(?:us|u\.s\.|israeli?|american)?(?: military)? ?(?:air)?strikes?\b|\b(?:concern\w*|violat\w*|international law|legal|brief\w*|talks?|intelligence|did not|don['’]t|not involved|spokesperson|suspends flights|threat from)\b/i;
const FRONT = /레바논|베이루트|헤즈볼라|가자|하마스|시리아|예멘|후티|서안|\b(?:leban\w+|beirut|hezbollah|gaza|hamas|syria\w*|yemen\w*|houthis?|west bank)\b/i;
const SPOTS = [['테헤란', /테헤란|tehran/i], ['마슈하드', /마슈하드|마샤드|mashhad/i], ['이스파한', /이스파한|isfahan/i], ['반다르아바스', /반다르 ?아바스|케슘|bandar abbas|qeshm/i], ['나탄즈', /나탄즈|포르도|natanz|fordow/i], ['부셰르', /부셰르|bushehr/i], ['하르그', /하르그|kharg/i], ['텔아비브', /텔아비브|tel aviv/i], ['예루살렘', /예루살렘|jerusalem/i], ['하바나', /하바나|havana/i], ['평양', /평양|pyongyang/i], ['타이베이', /타이베이|taipei/i], ['카라카스', /카라카스|caracas/i]];

/** 제목 → { place, kind, spot } 또는 null */
export function flashOf(title) {
  const ko = /[가-힣]/.test(title);
  const t = title.replace(/^(?:\s*\[[^\]]{1,20}\])+\s*/, '').replace(/^JUST IN:?\s*/i, '');
  const kind = KINDS.find(([, k, e]) => (ko ? k : e).test(t))?.[0];
  if (!kind) return null;
  // "수일 내 재개될 가능성"은 막연한 가능성이 아니다
  const soft = /(?:수일|며칠|몇 ?시간) ?(?:내|안)/.test(t) ? t.replace(/가능성/g, '') : t;
  if (kind !== 'deny' && (ko ? MAYBE_KO : MAYBE_EN).test(soft)) return null;
  if (['plan', 'hit'].includes(kind) && (ko ? AFTER_KO : AFTER_EN).test(t)) return null;
  const hits = PLACES.filter(([, k, e]) => (ko ? k : e).test(t)).map(([n]) => n);
  const place = hits.find((x) => x !== '이스라엘') ?? hits[0];
  if (!place || (place === '이스라엘' && FRONT.test(t))) return null;
  return { place, kind, spot: SPOTS.find(([, re]) => re.test(t))?.[0] ?? null };
}

// 같은 곳, 같은 단계의 소식을 다시 알리기까지 두는 시간. 단계가 바뀌면(전망 → 개시 → 보복) 바로 알린다
const REST = { plan: 8, hit: 12, fire: 3, blast: 3, smoke: 3, air: 3, deny: 6 };
const AGAIN = /추가|2차|재개|새로운|second|renewed|new wave|resum/i;

/** 이미 알린 일인가. told: [{ t, place, kind, spot }] */
export function flashKnown(told, f, title, now) {
  const mine = told.filter((s) => s.place === f.place);
  const within = (kinds, h) => mine.some((s) => kinds.includes(s.kind) && now - s.t < h * HOUR);
  if (f.kind === 'deny') return within(['deny'], REST.deny) || !mine.some((s) => s.kind !== 'deny' && now - s.t < 24 * HOUR);
  if (f.kind === 'plan' && within(['hit'], 24) && !AGAIN.test(title)) return true;
  if (f.kind === 'smoke' && within(['blast', 'hit'], 3)) return true;
  // 다른 도시에서 난 폭발은 새 소식이다. 다만 20분은 둔다
  if (['blast', 'air'].includes(f.kind) && f.spot && !mine.some((s) => s.kind === f.kind && (s.spot === f.spot || now - s.t < 20 * MIN))) return false;
  if (f.kind === 'hit' && AGAIN.test(title)) return within(['hit'], 3); // 2차 공습, 공습 재개
  return within([f.kind], REST[f.kind]);
}

const SAY = {
  plan: '공격 전망·준비 단계 보도입니다. 시작됐다는 뜻은 아닙니다.',
  hit: '공격이 시작됐다는 보도입니다.',
  fire: '미사일·로켓을 쐈다는 보도입니다.',
  blast: '폭발 원인은 아직 확인되지 않았습니다.',
  smoke: '연기의 원인은 아직 확인되지 않았습니다.',
  air: '실제 공격인지 오인인지 아직 확인되지 않았습니다.',
  deny: '앞서 알린 소식을 부인하거나 미룬다는 보도입니다.',
};

export function flashItems({ now, titles, told, room }) {
  const list = titles.filter((x) => now - x.at < WIN && !x.old).map((x) => ({ ...x, f: flashOf(x.title) })).filter((x) => x.f);
  const items = [];
  const quick = list.filter((x) => now - x.at < HOUR && (RELAY.has(x.o) || /[[(](?:속보|긴급)[\])]/.test(x.title)));
  // 같은 때 들어온 것 가운데 우리말 제목을, 그다음은 먼저 나온 것을 쓴다
  for (const x of quick.sort((a, b) => (/[가-힣]/.test(b.title) ? 1 : 0) - (/[가-힣]/.test(a.title) ? 1 : 0) || a.at - b.at)) {
    if (flashKnown(told, x.f, x.title, now) || items.length >= room) continue;
    told.push({ t: now, ...x.f });
    const n = new Set(list.filter((y) => y.f.place === x.f.place && y.f.kind === x.f.kind).map((y) => y.o)).size;
    items.push({ key: `flash|${x.title.slice(0, 90)}`, icon: '🚨', title: x.title.replace(/\s*\|\s*FJ$/, '').replace(/^받\)\s*/, ''), lines: [n > 1 ? `군사 속보 · 매체 ${n}곳` : '군사 속보 · 아직 한 곳 보도', SAY[x.f.kind]], url: x.url, source: x.o, at: x.at, tag: '긴급', tr: true, now: true });
  }
  return items;
}
