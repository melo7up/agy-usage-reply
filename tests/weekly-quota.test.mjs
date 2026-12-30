import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { DAY_DURATION_MS } from '../lib/dashboard.mjs';
import { buildOverviewPayload, formatOverviewTextSummary } from '../lib/overview.mjs';
import { createExchangeRateStore, createPricingStore } from '../lib/pricing.mjs';
import { createQuotaAnnouncementReader } from '../lib/quota-announcements.mjs';
import { createQuotaReader, parseGeminiWeeklyQuota, weeklyQuotaRange } from '../lib/weekly-quota.mjs';
import { createServerCore } from '../src/server-core.mjs';
import { createSyntheticAppData } from './helpers/synthetic-db.mjs';

const HOUR = 3600000;
const WEEK = 7 * DAY_DURATION_MS;
const now = Date.parse('2026-12-30T10:00:00Z');
const bucket = (bucketId, resetTime, extra = {}) => ({ bucketId, resetTime, window: 'weekly', ...extra });
const parseBuckets = (...buckets) => parseGeminiWeeklyQuota({ groups: [{ displayName: 'Gemini', buckets }] });

test('only the enabled Gemini weekly bucket supplies the reset timestamp', () => {
  const resetMs = now + 2 * DAY_DURATION_MS + 123;
  const gemini = bucket('gemini-weekly', { seconds: String(Math.floor(resetMs / 1000)), nanos: 123000000 });
  const thirdParty = bucket('3p-weekly', new Date(now + HOUR).toISOString());
  const shortWindow = bucket('gemini-5h', thirdParty.resetTime, { window: '5h' });
  assert.deepEqual(parseBuckets(gemini, gemini, thirdParty, shortWindow), { resetMs, separateArgon: false });
  assert.equal(parseBuckets(thirdParty, shortWindow, { ...gemini, disabled: true }), null);
  assert.equal(parseBuckets(gemini, { ...gemini, resetTime: thirdParty.resetTime }), null);
  assert.equal(parseBuckets({ ...gemini, resetTime: 'invalid' }, thirdParty), null);
});

test('Gemini weekly filtering rejects other models and respects both time boundaries', () => {
  const start = now - 2 * HOUR;
  const iso = new Date(start + WEEK).toISOString();
  const gemini = bucket('gemini-weekly', iso);
  const argon = bucket('argon-weekly', iso);
  const rows = [
    ['Gemini Neon', start - 1],
    ['Gemini 4 Neon (High)', start],
    ['Orchestrator (Gemini 4 Carbon)', start],
    ['Gemini Argon', start],
    ['Claude Opus 5.5', start],
    ['GPT 5.2', start],
    ['Orchestrator (Claude Opus 5.5)', start],
    ['Orchestrator (GPT 5.2)', start],
    ['Unknown model', start],
    ['Gemini Neon', now]
  ].map(([model, timestampMs]) => ({ model, timestampMs }));
  const withoutArgonQuota = weeklyQuotaRange({ schedule: parseBuckets(gemini, { ...argon, disabled: true }) }, now, rows);
  const withArgonQuota = weeklyQuotaRange({ schedule: parseBuckets(gemini, argon) }, now, rows);
  assert.deepEqual(withoutArgonQuota.requests, rows.slice(1, 4));
  assert.deepEqual(withArgonQuota.requests, rows.slice(1, 3));
});

test('weekly overview excludes Claude from every chart without changing the 7d view', t => {
  const root = mkdtempSync(join(tmpdir(), 'agy-weekly-quota-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  createSyntheticAppData(root, now);
  const geminiStart = now - 2 * HOUR; // Both Gemini generations and the Claude request are in this interval.
  const args = {
    appDataDir: root, dataDir: root, now, query: { range: 'weeklyQuota' },
    pricingStore: createPricingStore(root), fxStore: createExchangeRateStore(root),
    quotaSnapshot: { checkedAtMs: now, schedule: parseBuckets(
      bucket('gemini-weekly', new Date(geminiStart + WEEK).toISOString()),
      bucket('3p-weekly', new Date(now + HOUR).toISOString())
    ) }
  };
  const payload = buildOverviewPayload(args);
  assert.equal(payload.range.start, geminiStart);
  assert.deepEqual(payload.quota, { status: 'ready', checkedAtMs: now, startMs: geminiStart, resetMs: geminiStart + WEEK });
  assert.deepEqual(payload.models.map(m => m.id), ['gemini-neon']);
  assert.deepEqual(payload.health.models.map(m => m.id), ['gemini-neon']);
  assert.equal(payload.summary.totalRequests, 2);
  assert.equal(payload.summary.tokens, 7700);
  assert.equal(payload.heatmap.series.requests.reduce((a, b) => a + b, 0), 2);
  assert.equal(payload.projects.items[0].requests, 2);
  const text = formatOverviewTextSummary(payload);
  assert.match(text, /Gemini：.+下次周重置/);
  assert.doesNotMatch(text, /Claude|GPT/i);

  const announcement = { announcedAtMs: now - HOUR / 2, sourceUrl: 'https://x.com/_mohansolo/status/100' };
  const withAnnouncement = buildOverviewPayload({ ...args, quotaSnapshot: { ...args.quotaSnapshot, announcements: [announcement] } });
  assert.equal(withAnnouncement.range.start, announcement.announcedAtMs);
  assert.equal(withAnnouncement.quota.resetMs, payload.quota.resetMs);
  assert.deepEqual(withAnnouncement.quota.announcement, announcement);
  assert.equal(withAnnouncement.summary.totalRequests, 1, 'includes the checkpoint exactly at the announcement time');
  assert.equal(withAnnouncement.summary.tokens, 2200);
  assert.equal(withAnnouncement.heatmap.series.requests.reduce((a, b) => a + b, 0), 1);
  assert.equal(withAnnouncement.projects.items[0].requests, 1);
  assert.match(formatOverviewTextSummary(withAnnouncement), /发布时间估算，不代表账号实际到账时间/);

  const noFeed = buildOverviewPayload({ ...args, quotaSnapshot: { ...args.quotaSnapshot, announcements: null } });
  assert.equal(noFeed.range.start, geminiStart);
  assert.deepEqual(noFeed.summary, payload.summary);
  assert.match(formatOverviewTextSummary(noFeed), /暂无法查询补额公告/);

  const last7d = buildOverviewPayload({ ...args, query: { range: '7d' } });
  assert.equal(last7d.quota, undefined);
  assert.equal(last7d.summary.totalRequests, 3);
  assert.ok(last7d.models.some(m => m.id === 'claude-opus-5-5'));

  const unavailable = buildOverviewPayload({ ...args, quotaSnapshot: { checkedAtMs: now, schedule: null } });
  assert.equal(unavailable.quota.status, 'unavailable');
  assert.equal(unavailable.summary, null);
  assert.equal(unavailable.range.start, null);
  assert.equal(unavailable.prefs.range, 'weeklyQuota');
});

test('use the most recent announcement inside the current week, not future or previous-week events', () => {
  const resetMs = now + HOUR;
  const weekStart = resetMs - WEEK;
  const newest = { announcedAtMs: now - 1 };
  const snapshot = { schedule: { resetMs }, announcements: [
    newest, { announcedAtMs: now + 1 }, { announcedAtMs: now - HOUR }, { announcedAtMs: weekStart - 1 }
  ] };
  const current = weeklyQuotaRange(snapshot, now);
  assert.equal(current.start, newest.announcedAtMs);
  assert.equal(current.quota.resetMs, resetMs);
  const later = weeklyQuotaRange({ ...snapshot, schedule: { resetMs: resetMs + WEEK } }, resetMs + 1);
  assert.equal(later.start, resetMs);
  assert.equal(later.quota.announcement, undefined);
  assert.equal(weeklyQuotaRange({ ...snapshot, schedule: null }, now).quota.status, 'unavailable');
});

test('announcement reader ignores non-global, unverified, unrelated, and unofficial records', async () => {
  const event = {
    verification_status: 'verified', audience: ['everyone'], models: ['Gemini', 'Neon'],
    announced_at: '2026-12-28T21:11:06Z', author_handle: '@_mohansolo', source_url: 'https://x.com/_mohansolo/status/2137657618319728735'
  };
  const fetcher = async (url, options) => {
    assert.equal(url, 'https://antigravityreset.online/api/timeline.json');
    assert.equal(options.credentials, 'omit');
    assert.equal(options.redirect, 'error');
    return Response.json({ schema_version: '1.0', events: [
      event,
      { ...event, verification_status: 'claimed' },
      { ...event, audience: ['paid plans'] },
      { ...event, models: ['Claude', 'GPT'] },
      { ...event, models: ['Neon'] },
      { ...event, source_url: 'https://x.com/malformed/status/42' },
      { ...event, author_handle: '@antigravity' },
      { ...event, announced_at: '2026-12-29T05:11:06' }
    ] });
  };
  const reader = createQuotaAnnouncementReader({ fetcher });
  assert.deepEqual(await reader.get(), [{ announcedAtMs: Date.parse(event.announced_at), sourceUrl: event.source_url }]);
});

test('announcement reader shares in-flight requests and retries fetch or schema failures', async () => {
  let time = now;
  let reads = 0;
  const reader = createQuotaAnnouncementReader({ now: () => time, fetcher: async () => {
    reads++;
    if (reads === 1) throw new Error('network unavailable');
    return Response.json({ schema_version: reads === 2 ? 'unexpected' : '1.0', events: [] });
  } });
  assert.deepEqual(await Promise.all([reader.get(), reader.get()]), [null, null]);
  assert.equal(reads, 1);
  time += 1000;
  assert.equal(await reader.get(), null);
  assert.equal(reads, 1);
  time += 30000;
  assert.equal(await reader.get(), null);
  time += 30000;
  assert.deepEqual(await reader.get(), []);
  time += 60000;
  assert.deepEqual(await reader.get(), []);
  assert.equal(reads, 3);
});

test('refresh adopts confirmed new boundaries, not balance-only changes or expired windows', async () => {
  let time = now;
  let reset = now + 2 * HOUR;
  let balance = 0.8;
  let reads = 0;
  const reader = createQuotaReader(() => {
    reads++;
    return parseBuckets(bucket('gemini-weekly', new Date(reset).toISOString(), { remainingFraction: balance }));
  }, () => time);
  const first = await Promise.all([reader.get({ refresh: true }), reader.get()]);
  assert.equal(reads, 1);
  const startingPoint = weeklyQuotaRange(first[0], time).start;
  time += 4000;
  await reader.get();
  assert.equal(reads, 1, 'routine dashboard polls reuse recent quota');
  balance = 1;
  assert.equal(weeklyQuotaRange(await reader.get({ refresh: true }), time).start, startingPoint);
  time += 4000;
  reset = time + WEEK - HOUR;
  assert.equal(weeklyQuotaRange(await reader.get({ refresh: true }), time).start, time - HOUR);
  assert.equal(reads, 3);
  time = reset;
  assert.equal(weeklyQuotaRange(await reader.get(), time).quota.status, 'unavailable');
  assert.equal(reads, 4, 'a reset crossing expires the cache immediately');
});

test('quota preview never waits, shares background work, and stops showing the previous week at reset', async () => {
  let time = now;
  let reads = 0;
  let complete;
  const reader = createQuotaReader(() => {
    reads++;
    return new Promise(resolve => { complete = resolve; });
  }, () => time);
  const ending = now + HOUR;
  assert.deepEqual(reader.preview(), { snapshot: undefined, refreshing: true });
  const first = reader.get();
  await Promise.resolve();
  complete({ resetMs: ending });
  const saved = await first;

  time += 4000;
  assert.deepEqual(reader.preview(), { snapshot: saved, refreshing: false });
  assert.equal(reads, 1, 'switching back after three seconds does not force another read');
  time += 120000;
  assert.deepEqual(reader.preview(), { snapshot: saved, refreshing: true });
  assert.deepEqual(reader.preview(), { snapshot: saved, refreshing: true });
  await Promise.resolve();
  assert.equal(reads, 2, 'concurrent previews share one refresh');

  time = ending;
  assert.deepEqual(reader.preview(), { snapshot: undefined, refreshing: true });
  assert.equal(weeklyQuotaRange(reader.preview().snapshot, time).quota.status, 'loading');
  const waiting = reader.get();
  complete(null);
  assert.equal(weeklyQuotaRange(await waiting, time).quota.status, 'unavailable');
  assert.equal(reader.preview().refreshing, false, 'failed reads keep the retry cooldown');
});

test('app range changes send loading or cached statistics before live quota and announcements finish', { timeout: 5000 }, async t => {
  const temp = realpathSync(tmpdir());
  const root = realpathSync(mkdtempSync(join(temp, 'agy-quota-switch-test-')));
  assert.equal(dirname(root), temp);
  assert.ok(basename(root).startsWith('agy-quota-switch-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  createSyntheticAppData(root);

  let completeDesktop;
  let completeAnnouncements;
  let desktopReads = 0;
  let announcementReads = 0;
  t.mock.method(globalThis, 'fetch', url => {
    if (url === 'https://antigravityreset.online/api/timeline.json') {
      announcementReads++;
      return new Promise(resolve => { completeAnnouncements = resolve; });
    }
    return Promise.resolve(Response.json({}));
  });
  const core = createServerCore({
    appDataDir: root, dataDir: root, pluginDir: resolve('.'),
    skipBootNetwork: true,
    loadDesktopQuota: () => {
      desktopReads++;
      return new Promise(resolve => { completeDesktop = resolve; });
    }
  });
  const query = async args => (await core.handleOverviewQuery(args, { isApp: true })).structuredContent;
  const weekly = { range: 'weeklyQuota', persist: true };
  const loading = await query(weekly);
  assert.equal(loading.quota.status, 'loading');
  assert.equal(loading.quotaRefreshing, true);
  assert.equal(loading.summary, null);

  const waiting = query({ range: 'weeklyQuota', waitForQuota: true });
  const today = await query({ range: 'today', persist: true });
  assert.equal(today.range.preset, 'today');
  assert.equal(today.quotaRefreshing, undefined);

  const resetMs = Date.now() + DAY_DURATION_MS;
  completeDesktop({ resetMs });
  await new Promise(resolve => setImmediate(resolve));
  // Compare the same response while the announcement fetch is deliberately unresolved.
  const ready = await query(weekly);
  assert.equal(ready.quota.status, 'ready');
  assert.equal(ready.quotaRefreshing, true);
  assert.equal(ready.quota.announcementUnavailable, undefined);
  assert.equal(ready.summary.totalRequests, 2);
  completeAnnouncements(Response.json({ schema_version: '1.0', events: [] }));
  const complete = await waiting;
  assert.equal(complete.quota.resetMs, resetMs);
  assert.equal(complete.quotaRefreshing, undefined);
  assert.equal(complete.summary.totalRequests, 2);
  assert.equal(desktopReads, 1);
  assert.equal(announcementReads, 1);
  assert.equal((await query(weekly)).quotaRefreshing, undefined);
  assert.equal(desktopReads, 1, 'switching back uses the existing cycle');

  let refreshFinished = false;
  const refreshed = query({ range: 'weeklyQuota', force: true }).then(payload => {
    refreshFinished = true;
    return payload;
  });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(desktopReads, 2, 'manual refresh reads despite a fresh snapshot');
  assert.equal(announcementReads, 2);
  assert.equal(refreshFinished, false);
  completeDesktop({ resetMs: resetMs + HOUR });
  completeAnnouncements(Response.json({ schema_version: '1.0', events: [] }));
  assert.equal((await refreshed).quota.resetMs, resetMs + HOUR);
});
