// 읽기 전용 통신. https만 쓰고, 한 번만 다시 시도하고, 너무 큰 응답은 버린다.
// 누구의 봇인지 알 수 있게 깃허브 공개 주소를 이름표(User-Agent)에 적는다.

export class HttpError extends Error {
  constructor(message, status = null) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
  }
}

/** 응답 바이트 → 글자. 일부 한국 언론사 RSS는 EUC-KR로 온다. */
export function decode(buf, contentType = '') {
  const head = Buffer.from(buf).subarray(0, 200).toString('latin1');
  const name = /charset=["']?([\w-]+)/i.exec(contentType)?.[1] ?? /encoding=["']([\w-]+)["']/i.exec(head)?.[1] ?? 'utf-8';
  try {
    return new TextDecoder(name).decode(buf);
  } catch {
    return new TextDecoder('utf-8').decode(buf);
  }
}

export function makeHttp({ fetchImpl = globalThis.fetch, owner = 'market-alerts', sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  const agent = `market-alerts/1.0 (personal alert bot; ${owner}@users.noreply.github.com)`;

  async function request(url, { method = 'GET', body, headers = {}, timeout = 15_000, maxBytes = 8_000_000, tries = 2 } = {}) {
    if (!/^https:\/\//.test(url)) throw new HttpError('https 주소가 아님');
    for (let attempt = 1; ; attempt++) {
      let status = null;
      try {
        const res = await fetchImpl(url, {
          method,
          body,
          redirect: 'follow',
          signal: AbortSignal.timeout(timeout),
          headers: { 'user-agent': agent, accept: 'application/json, application/xml, text/xml, text/html, */*', ...headers },
        });
        status = res.status;
        if (status === 304) return { status, text: '', headers: res.headers };
        if (!res.ok) throw new HttpError(`HTTP ${status}`, status);
        const buf = await res.arrayBuffer();
        if (buf.byteLength > maxBytes) throw new HttpError('응답이 너무 큼', status);
        return { status, text: decode(buf, res.headers?.get?.('content-type') ?? ''), headers: res.headers };
      } catch (e) {
        const again = attempt < tries && (status === null || status === 429 || status >= 500);
        if (!again) throw e instanceof HttpError ? e : new HttpError(e?.name === 'TimeoutError' ? '시간 초과' : '접속 실패');
        await sleep(status === 429 ? 6000 : 2000);
      }
    }
  }

  const json = async (url, opt) => {
    const { text } = await request(url, opt);
    try {
      return JSON.parse(text);
    } catch {
      throw new HttpError('JSON이 아닌 응답');
    }
  };

  return {
    text: async (url, opt) => (await request(url, opt)).text,
    json,
    post: (url, payload, opt = {}) => json(url, { ...opt, method: 'POST', body: JSON.stringify(payload), headers: { 'content-type': 'application/json', ...opt.headers } }),
    /** 바뀐 것이 없으면 null. 언론사 서버에 부담을 덜 준다. */
    async changed(url, memo, opt = {}) {
      const headers = { ...opt.headers };
      if (memo.etag) headers['if-none-match'] = memo.etag;
      if (memo.modified) headers['if-modified-since'] = memo.modified;
      const r = await request(url, { ...opt, headers });
      if (r.status === 304) return null;
      memo.etag = r.headers?.get?.('etag') ?? undefined;
      memo.modified = r.headers?.get?.('last-modified') ?? undefined;
      return r.text;
    },
  };
}
