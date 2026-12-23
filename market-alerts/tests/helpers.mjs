// 시험용 자료. "실제"라고 적은 것은 공개 자료에서 그대로 옮긴 값이다.

/** 재무부 TreasuryDirect 응답 한 줄(2026-12-23 실제 응답의 항목 이름). shares는 [간접, 직접, 딜러] 낙찰액 */
export function auction(date, years, y, cover, size, shares, { reopening = false, type = years >= 20 ? 'Bond' : 'Note', closing = '01:00 PM', term = `${years}-Year` } = {}) {
  const s = (v) => (v === null || v === undefined ? '' : String(v));
  return {
    cusip: `C${date.replace(/-/g, '')}${years}`,
    competitiveAuctionCloseDate: `${date}T00:00:00`,
    competitiveAuctionCloseTime: closing,
    securityType: type,
    type,
    securityTerm: term,
    originalSecurityTerm: `${years}-Year`,
    inflationProtected: 'No',
    floatingRate: 'No',
    reopening: reopening ? 'Yes' : 'No',
    highYield: s(y),
    bidToCoverRatio: s(cover),
    offeringAmount: s(size),
    indirectBiddersCompetitiveParAwarded: s(shares?.[0]),
    directBiddersCompetitiveParAwarded: s(shares?.[1]),
    primaryDealersCompetitiveParAwarded: s(shares?.[2]),
  };
}

/** 단기채. 알림 대상은 아니지만 최근 며칠 응답에 늘 섞여 온다. */
export const bill = (date) => ({ ...auction(date, 1, '', '3.02', '76000000000', [1, 1, 1], { type: 'Bill', closing: '11:30 AM' }), originalSecurityTerm: '26-Week', securityTerm: '26-Week' });

/** 20년물 2026년 입찰의 실제 값 (TreasuryDirect, 2026-12-23에 받음) */
export const TWENTY = [
  auction('2026-12-22', 20, '5.440', '2.80', '13000000000', [7957740000, 4159916000, 810391000], { reopening: true, term: '19-Year 11-Month' }),
  auction('2026-11-18', 20, '5.459', '2.63', '16000000000', [9532868700, 4235491700, 2071000000]),
  auction('2026-10-21', 20, '5.469', '2.73', '13000000000', [7502510000, 4075000000, 1323150000], { reopening: true, term: '19-Year 10-Month' }),
  auction('2026-09-15', 20, '5.420', '2.57', '13000000000', [6775838200, 3962584000, 2176481000], { reopening: true, term: '19-Year 11-Month' }),
  auction('2026-08-19', 20, '5.204', '2.53', '16000000000', [9947939100, 3886857900, 1974395000]),
  auction('2026-07-22', 20, '5.163', '2.64', '13000000000', [8903970000, 2088500000, 1889130000], { reopening: true, term: '19-Year 10-Month' }),
  auction('2026-06-16', 20, '4.927', '2.75', '13000000000', [9256257500, 2579248900, 1097000000], { reopening: true, term: '19-Year 11-Month' }),
  auction('2026-05-20', 20, '5.122', '2.55', '16000000000', [10712317000, 3631500000, 1486006000]),
  auction('2026-04-22', 20, '4.883', '2.68', '13000000000', [8723508000, 2961500000, 1259140000], { reopening: true, term: '19-Year 10-Month' }),
];

/** 2026-12-22~23에 실제로 나온 엔비디아 신용등급 기사 제목 */
export const NVIDIA_HEADLINES = [
  ['헤럴드경제', 'S&P, 엔비디아 신용등급 ‘AA-’로 강등…“국가안보 위험 관리 능력 의문”'],
  ['허프포스트코리아', "S&P글로벌레이팅스, 엔비디아 장기 신용등급 'AA-'로 하향"],
  ['비즈니스포스트', 'S&P 엔비디아 신용등급 한 단계 낮춰, 추가 강등 가능성도 시사'],
  ['이데일리', 'S&P, 엔비디아 신용등급 하향…제프 킬버그 “역사적 저평가 구간” -[MUST KNOW5]'],
  ['이데일리', 'S&P, 엔비디아 신용등급 강등…젠슨황 “경영 공백 대비 조직 구성”'],
  ['한국경제', '젠슨 황 리스크’에 엔비디아 신용등급 강등…주가 4.6% 급락'],
  ['투데이코리아', 'S&P, 엔비디아 신용등급 ‘한 단계’ 하향···경영진 감독·내부통제 지적'],
  ['뉴스1', 'S&P, 엔비디아 신용등급 \'AA→AA-\' 강등…"경영·지배구조 위험↑"'],
  ['Investing.com', 'S&P cuts Nvidia credit rating, slaps negative outlook amid governance concerns'],
  ['AFP', "S&P downgrades Nvidia's credit rating, citing governance issues"],
];

export const rss = (title, items) =>
  `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>${title}</title>${items
    .map((x) => `<item><title><![CDATA[${x.title}]]></title><link>${x.url}</link><pubDate>${new Date(x.at).toUTCString()}</pubDate></item>`)
    .join('')}</channel></rss>`;

/** 텔레그램 공개 채널 미리보기 모양. posts는 [번호, 시각, 글 HTML] */
export const channel = (name, posts) =>
  `<main>${(posts.length ? posts : [[1, 0, '옛 글']]).map(([n, at, html]) => `<div class="tgme_widget_message_wrap"><div class="tgme_widget_message" data-post="${name}/${n}"><div class="tgme_widget_message_text js-message_text" dir="auto">${html}</div><a><time datetime="${new Date(at).toISOString().replace('.000Z', '+00:00')}" class="time">x</time></a></div></div>`).join('')}</main>`;

/** 주소 → 응답 본문을 돌려주는 가짜 통신. 표에 없는 주소는 404 */
export function fakeFetch(routes, calls = []) {
  return async (url, init = {}) => {
    calls.push({ url: String(url), init });
    for (const [pattern, body] of routes) {
      if (!(pattern instanceof RegExp ? pattern.test(url) : String(url).startsWith(pattern))) continue;
      const v = typeof body === 'function' ? await body(String(url), init) : body;
      if (v instanceof Error) throw v;
      if (typeof v === 'number') return new Response('', { status: v });
      return new Response(typeof v === 'string' ? v : JSON.stringify(v), { status: 200 });
    }
    return new Response('', { status: 404 });
  };
}

export const noSleep = async () => {};
