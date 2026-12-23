import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { resetAnalyticsCache } from '../lib/analytics.mjs';
import { dateRange, modelIdentity, summarizeRequests } from '../lib/dashboard.mjs';
import { readDatabase } from '../lib/database.mjs';
import { buildOverviewPayload, formatOverviewTextSummary } from '../lib/overview.mjs';
import { createPreferencesStore } from '../lib/preferences.mjs';
import { createExchangeRateStore, createPricingStore, estimateCost, parseExchangeRate } from '../lib/pricing.mjs';
import { createSyntheticAppData } from './helpers/synthetic-db.mjs';

test('modelIdentity normalizes model names and efforts', () => {
  assert.deepEqual(modelIdentity('Gemini 4 Neon (High)'), { id: 'gemini-neon', effort: 'high' });
  assert.deepEqual(modelIdentity('Gemini Neon (XHigh)'), { id: 'gemini-neon', effort: 'xhigh' });
  assert.deepEqual(modelIdentity('Gemini Helium (Medium)'), { id: 'gemini-helium', effort: 'medium' });
  assert.deepEqual(modelIdentity('Claude Opus 5.5 (Thinking)'), { id: 'claude-opus-5-5', effort: 'thinking' });
  assert.deepEqual(modelIdentity('Orchestrator (Neon)'), { id: 'gemini-pro-orchestrator-neon', effort: '' });
  assert.deepEqual(modelIdentity('Orchestrator (Helium)'), { id: 'gemini-pro-orchestrator-helium', effort: '' });
});

test('pricing supports standard vs promo, legacy/official Gemini aliases, Helium, and FX parsing', () => {
  const rates = createPricingStore(join(tmpdir(), 'agy-pricing-missing-dir')).get().rates;
  const reqCarbon = { model: 'Gemini 4 Carbon (High)', inputTokens: 1_000_000, cacheReadTokens: 0, outputTokens: 0, timestampMs: Date.parse('2026-11-20T00:00:00Z') };
  assert.equal(estimateCost(reqCarbon, rates, { pricingMode: 'standard' }), 4);
  assert.equal(estimateCost(reqCarbon, rates, { pricingMode: 'promo' }), 2);

  assert.equal(estimateCost({ model: 'Gemini Neon (XHigh)', inputTokens: 1_000_000, cacheReadTokens: 0, outputTokens: 0 }, rates, { pricingMode: 'standard' }), 3);
  assert.equal(estimateCost({ model: 'Gemini 4 Neon (High)', inputTokens: 1_000_000, cacheReadTokens: 0, outputTokens: 0 }, rates, { pricingMode: 'standard' }), 3);
  assert.equal(estimateCost({ model: 'Gemini Hydrogen (High)', inputTokens: 1_000_000, cacheReadTokens: 0, outputTokens: 0 }, rates, { pricingMode: 'standard' }), 1.5);
  assert.equal(estimateCost({ model: 'Gemini 4 Hydrogen (Medium)', inputTokens: 1_000_000, cacheReadTokens: 0, outputTokens: 0 }, rates, { pricingMode: 'standard' }), 1.5);
  assert.equal(estimateCost({ model: 'Gemini Helium (Medium)', inputTokens: 1_000_000, cacheReadTokens: 0, outputTokens: 0 }, rates, { pricingMode: 'standard' }), 1.5);
  assert.equal(estimateCost({ model: 'Orchestrator (Helium)', inputTokens: 1_000_000, cacheReadTokens: 0, outputTokens: 0 }, rates, { pricingMode: 'standard' }), 1.5);

  assert.equal(parseExchangeRate({ result: 'success', rates: { CNY: 7.12 } }), 7.12);
  assert.equal(parseExchangeRate({ result: 'error', rates: { CNY: 7.12 } }), null);
});

test('createPricingStore syncs official pricing HTML tables, persists cache, and falls back offline', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-pricing-sync-'));
  try {
    const fakeAiStudio = `
## Gemini Xenon {#gemini-xenon}

Standard

<table>
  <tr><th>Feature</th><th>Paid Tier</th></tr>
  <tr><td>Input price</td><td>$5.00</td></tr>
  <tr><td>Output price</td><td>$25.00</td></tr>
  <tr><td>Context caching price</td><td>$0.25</td></tr>
</table>
`;
    const fakePartner = `
<td>Claude Opus 6.0</td>
<td>Input $6.00 Output $30.00 Cache Read $0.30</td>
`;
    const mockFetch = async url => ({
      ok: true,
      status: 200,
      text: async () => (url.includes('aistudio') ? fakeAiStudio : fakePartner)
    });

    const store = createPricingStore(dir, { fetcher: mockFetch });
    assert.equal(store.isStale(), true);
    const live = await store.refresh({ force: true });
    assert.equal(live.status, 'live');
    assert.equal(store.isStale(), false);
    assert.equal(estimateCost({ model: 'Gemini Xenon (High)', inputTokens: 1_000_000, cacheReadTokens: 0, outputTokens: 0 }, live.rates, { pricingMode: 'standard' }), 5);
    assert.equal(estimateCost({ model: 'Claude Opus 6.0 (High)', inputTokens: 1_000_000, cacheReadTokens: 0, outputTokens: 0 }, live.rates, { pricingMode: 'standard' }), 6);

    const offlineStore = createPricingStore(dir, {
      fetcher: async () => { throw new Error('network down'); }
    });
    const fallback = await offlineStore.refreshSafe({ force: true });
    assert.equal(fallback.status, 'live');
    assert.equal(estimateCost({ model: 'Gemini Xenon (High)', inputTokens: 1_000_000, cacheReadTokens: 0, outputTokens: 0 }, fallback.rates, { pricingMode: 'standard' }), 5);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('synthetic SQLite DB decoding, overview aggregation, and preferences persistence', () => {
  const root = mkdtempSync(join(tmpdir(), 'agy-usage-stats-test-'));
  try {
    const appDataDir = join(root, 'antigravity');
    const dataDir = join(root, 'plugin-data');
    const now = Date.now();
    createSyntheticAppData(appDataDir, now);
    resetAnalyticsCache();

    const parsed = readDatabase(appDataDir, 'conv-alpha');
    assert.ok(parsed);
    assert.equal(parsed.generations.length, 2);
    assert.equal(parsed.checkpointRequests.length, 1);
    assert.equal(parsed.workspace?.name, 'project-alpha');

    const prefsStore = createPreferencesStore(dataDir);
    const pricingStore = createPricingStore(dataDir);
    const fxStore = createExchangeRateStore(dataDir);

    const p7d = buildOverviewPayload({ appDataDir, dataDir, pricingStore, fxStore, prefsStore, query: { range: '7d' }, now });
    assert.equal(p7d.summary.totalRequests, 3);
    assert.equal(p7d.summary.success, 2);
    assert.equal(p7d.summary.errors, 1);
    assert.equal(p7d.heatmap.totalCells, 371);
    assert.equal(p7d.heatmap.series.tokens.length, 371);
    assert.equal(p7d.health.models.length, 2);
    assert.equal(p7d.projects.items.length, 1);
    assert.equal(p7d.projects.items[0].name, 'project-alpha');
    assert.equal(p7d.projects.items[0].heat.tokens.length, 28);
    assert.ok(p7d.summary.cost > 0);

    const text = formatOverviewTextSummary(p7d);
    assert.match(text, /用量统计概览（最近 7 天）/);
    assert.match(text, /请求次数：3/);

    const p30d = buildOverviewPayload({ appDataDir, dataDir, pricingStore, fxStore, prefsStore, query: { range: '30d' }, now });
    assert.equal(p30d.summary.totalRequests, 4);
    assert.equal(p30d.projects.items.length, 2);

    const saved = prefsStore.set({ range: '30d', currency: 'CNY', tokenUnit: 'zh', pricingMode: 'promo' });
    assert.deepEqual(saved, { range: '30d', currency: 'CNY', tokenUnit: 'zh', pricingMode: 'promo' });
    assert.deepEqual(prefsStore.get(), saved);

    const r = dateRange('today', now);
    assert.ok(r.start <= now && r.end === now);
    const s = summarizeRequests([], r);
    assert.equal(s.requests.length, 0);
  } finally {
    rmSync(root, { recursive: true, force: true });
    resetAnalyticsCache();
  }
});
