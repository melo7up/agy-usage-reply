// Timeline data: https://antigravityreset.online/timeline/ (CC BY 4.0).
const TIMELINE_URL = 'https://antigravityreset.online/api/timeline.json';
const MAX_BYTES = 1024 * 1024;

function parseAnnouncements(payload) {
  if (payload?.schema_version !== '1.0' || !Array.isArray(payload.events)) return null;
  return payload.events.flatMap(event => {
    if (event?.verification_status !== 'verified'
      || !Array.isArray(event.audience) || !event.audience.includes('everyone')
      || !Array.isArray(event.models) || !event.models.some(model => model === 'Gemini' || model === 'All models')) {
      return [];
    }
    // Only expose links to known official announcement accounts, not arbitrary feed URLs.
    const sourceUrl = event.source_url;
    const source = typeof sourceUrl === 'string' && /^https:\/\/x\.com\/(antigravity|_mohansolo|_anshulr)\/status\/\d+$/i.exec(sourceUrl);
    const announcedAtMs = typeof event.announced_at === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(event.announced_at)
      ? Date.parse(event.announced_at) : NaN;
    if (!source || typeof event.author_handle !== 'string'
      || event.author_handle.toLowerCase() !== `@${source[1].toLowerCase()}` || !Number.isFinite(announcedAtMs)) return [];
    return [{ announcedAtMs, sourceUrl }];
  });
}

async function fetchAnnouncements(fetcher) {
  const response = await fetcher(TIMELINE_URL, {
    headers: { Accept: 'application/json' },
    credentials: 'omit',
    redirect: 'error',
    signal: AbortSignal.timeout(3000)
  });
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    return null;
  }
  const chunks = [];
  let bytes = 0;
  for await (const chunk of response.body) {
    bytes += chunk.byteLength;
    if (bytes > MAX_BYTES) return null;
    chunks.push(chunk);
  }
  return parseAnnouncements(JSON.parse(Buffer.concat(chunks).toString('utf8')));
}

export function createQuotaAnnouncementReader({ fetcher = globalThis.fetch, now = Date.now } = {}) {
  let events;
  let checkedAt = -Infinity;
  let pending;
  function get({ force = false } = {}) {
    if (pending) return pending;
    const age = now() - checkedAt;
    const maxAge = events === null ? 30000 : 300000;
    if (!force && age >= 0 && age < maxAge) return Promise.resolve(events);
    pending = fetchAnnouncements(fetcher).catch(() => null).then(value => {
      checkedAt = now();
      events = value;
      return events;
    }).finally(() => { pending = null; });
    return pending;
  }
  return {
    get,
    preview() {
      void get();
      return { events, refreshing: Boolean(pending) };
    }
  };
}
