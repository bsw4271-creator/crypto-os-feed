# crypto-os-feed

Crypto OS의 **공개 브리핑 피드**입니다. 그록봇 등 AI가 링크 하나로 시장 상태를 읽을 수 있게, 매시간 자동으로 갱신됩니다.

- 피드(JSON): https://raw.githubusercontent.com/bsw4271-creator/crypto-os-feed/main/feed/feed.json
- 피드(표): https://raw.githubusercontent.com/bsw4271-creator/crypto-os-feed/main/feed/feed.md
- 거래소 공지(JSON): https://raw.githubusercontent.com/bsw4271-creator/crypto-os-feed/main/feed/announcements.json
- 매매 규칙서: https://raw.githubusercontent.com/bsw4271-creator/crypto-os-feed/main/rules.md
- LP 헷지 규칙서(2026-12-15 종료, 기록용): https://raw.githubusercontent.com/bsw4271-creator/crypto-os-feed/main/lp_hedge_rules.md
- BTC 추세 신호(JSON, 4시간봉): https://raw.githubusercontent.com/bsw4271-creator/crypto-os-feed/main/signals/btc_trend.json
- BTC 추세 방어 규칙서: https://raw.githubusercontent.com/bsw4271-creator/crypto-os-feed/main/btc_trend_rules.md
- 그림자 신호(주문 없음, 그록봇은 읽지 않음): `signals/eth_trend.json`, `signals/hype_trend.json` — trading-hq 이슈 #7, BTC와 같은 규칙
- 그림자 자동 모의(주문 없음): `signals/eth_paper.json`, `signals/hype_paper.json` — 상태를 정한 4시간봉 종가 체결, S 0.10%·P 0.065%+펀딩, 2026-12-21 시작

## 담는 것 / 담지 않는 것
- 담는 것: 바이낸스 현물 공개 시세로 계산한 1시간 봉 지표(RSI·MACD·볼린저·EMA/SMA), 24시간·7일 등락, 모의매매 4가지 전략의 현재 신호, 단순 시장 국면, **데이터 품질 표시**
- 자금 흐름(`flows`): 스테이블코인(USDT·USDC 등) 공급량과 1일·7일·30일 변화(DefiLlama), Hyperliquid 선물 미결제약정(OI)의 직전 실행 대비 변화와 직전 펀딩비. 참고 신호이며 큰 자금 이동이 곧 매수·매도를 뜻하지는 않습니다.
- 큰 지갑 이동(`flows.whales`): 이더리움 메인넷에서 지켜보는 공개 지갑(`config/wallets.json`)의 100만 달러 이상 ETH·USDT·USDC·WETH·WBTC 이동. 상대가 알려진 거래소 지갑이면 "거래소로/거래소에서"로 표시합니다. 이름표는 Etherscan 공개 라벨로 확인한 것만 넣습니다. 무료 Etherscan 키(저장소 비밀값 `ETHERSCAN_API_KEY`)를 쓰며 키는 피드에 기록되지 않습니다.
- 고래 이동은 OS 위험 검사 대상 아님 · OS Smart Money는 이 피드에 미포함
- 담지 않는 것: 소유자 보유 내역·지갑 주소, API 키, 주문 기능. 이 저장소는 공개라 누구나 볼 수 있습니다.

## 종목
- 고정 5개: BTC, ETH, SOL, HYPE, ZRO
- 자동 10개: Hyperliquid 선물 24시간 거래대금 상위 10개(고정 종목 제외), 매시간 다시 고름. 바이낸스 현물에 같은 이름이 있으면 바이낸스 1시간 봉, 없으면 Hyperliquid 선물 1시간 봉(`venue: Hyperliquid`)으로 지표를 계산합니다. 2026-10-22부터이며, 이전 규칙(바이낸스 상장 1년 이상)은 비공개 모의매매 저장소에만 남아 있습니다.
- 전체 선물 목록(`hyperliquid.perps_all`): Hyperliquid에서 지금 거래할 수 있는 모든 선물의 가격·펀딩비·미결제약정·거래대금·최대 레버리지

## 거래소 공지 (`feed/announcements.json`)
- 바이낸스 신규 상장·상장 폐지 공지, 빗썸 공지(API), 코인베이스 새 상품(상품 목록을 직전 실행과 비교)을 매시간 모아 7일치를 둡니다.
- `is_new=true`는 이번 실행에서 처음 본 항목, `tickers`는 제목에서 뽑은 추정값입니다. feed.json의 `announcements`에는 새 항목 제목 10개만 요약합니다.
- 업비트·Bybit·바이낸스 선물은 GitHub 서버에서 막혀서 넣지 않습니다(2026-11-14 점검). 업비트는 Grok Bot이 직접 확인합니다.

## 데이터 품질 (`quality`)
| 값 | 뜻 |
|---|---|
| ok | 바이낸스 데이터, 마지막 봉이 150분 이내 |
| fallback | 바이낸스 실패로 Gate.io 사용. 가격이 조금 다를 수 있음 |
| stale | 마지막 봉이 150분보다 오래됨. 판단에 쓰지 말 것 |
| error | 데이터 없음 |

## 주의
분석 참고용 데이터입니다. 매매 신호나 투자 권유가 아니며, 데이터가 늦거나 틀릴 수 있습니다.

## 구조
- `feed.mjs` — 피드 생성 (GitHub Actions가 매시간 17분에 실행)
- `lib/` — 지표·백테스트 엔진 (crypto-backtester와 같은 코드), `lib/brief.mjs` — 피드 항목 계산
- `strategies/` — 모의매매와 같은 전략 4개
- `signal.mjs`, `lib/trend.mjs` — BTC 추세 신호 (GitHub Actions `signal`이 매시 7분에 실행, 새 4시간봉이 닫혔을 때만 파일이 바뀜). 하이퍼리퀴드 공개 캔들·펀딩만 읽고, 허용 목록 밖 요청은 거절한다. 봉마다 한 줄 기록: `signals/btc_trend_log.jsonl`
- `alert.mjs`, `lib/alert.mjs` — 텔레그램 알림. 피드 실행 때마다 신호 파일과 그록봇 감시 파일을 보고, **신호(HYPE·BTC·ETH)가 바뀌었거나, 신호 파일이 고장 났거나(8시간 넘게 새 봉 없음 포함), 그록봇 감시에 이상이 있을 때만** 소유자에게 한 번 보낸다. 소유자가 정한 HYPE 현물 예정 매수일(`lib/alert.mjs`의 `BUY_DAYS`)에도 09:00 KST 뒤 첫 실행이 한 번 알린다(공개 저장소라 금액은 적지 않음). 신호를 계산하거나 주문하지 않는다. 비밀값 `TELEGRAM_BOT_TOKEN`·`TELEGRAM_CHAT_ID`가 없으면 아무것도 하지 않는다. 마지막으로 알린 상태는 `signals/telegram_state.json`에 두고(전송에 성공했을 때만 바뀜), 전송이 실패하면 다음 실행이 다시 보내고 그 실행은 실패로 표시된다. 보낼 글 미리보기: `node alert.mjs --dry`
- `market-alerts/` — 시장 속보(국채 입찰·미국 지표·공시·가격 급변·거래소 공지·코인 소식·테마주·해외 급등주·뉴스)를 같은 텔레그램 방에 보낸다(밤낮 소리 남). 신호 계산과 따로 돌고 그록봇은 읽지 않는다. 설명은 [market-alerts/README.md](market-alerts/README.md)
- `book.mjs`, `lib/book.mjs` — 하이퍼리퀴드 공개 호가로 지금 시장가 주문을 내면 드는 비용(BTC·ETH·HYPE 현물·선물, 100·1,000·10,000달러). 피드 실행 때마다 `costs/book_YYYY-MM.jsonl`에 한 줄씩, 최근 30일 요약은 `costs/book_summary.json`. 허용 요청은 spotMeta·l2Book뿐.
- `tests/` — `node --test`
