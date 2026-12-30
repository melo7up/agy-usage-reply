import { usageDashboard } from './analytics.mjs';
import {
  DAY_DURATION_MS,
  dateRange,
  distributionModels,
  modelIdentity,
  projectIdentity,
  summarizeProjects,
  summarizeRequests
} from './dashboard.mjs';
import { estimateCost } from './pricing.mjs';
import { normalizePreferences } from './preferences.mjs';
import { weeklyQuotaRange } from './weekly-quota.mjs';

const HEATMAP_TOTAL_CELLS = 371; // 53 x 7
const HEALTH_BUCKETS = 32;
const PROJECT_BUCKETS = 28;

const pad2 = v => String(v).padStart(2, '0');
const fmtDateShort = d => `${pad2(d.getMonth() + 1)}/${pad2(d.getDate())}`;
const fmtTimeShort = d => `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
const dayKey = d => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;

function buildHeatmap(requests, range) {
  const rangeEnd = Number.isFinite(range.end) ? range.end : Date.now();
  const rangeStart = Number.isFinite(range.start) && range.start < rangeEnd ? range.start : rangeEnd - DAY_DURATION_MS;
  const spanMs = Math.max(60000, rangeEnd - rangeStart);
  const spanDays = spanMs / DAY_DURATION_MS;

  const tokens = Array(HEATMAP_TOTAL_CELLS).fill(0);
  const reqCounts = Array(HEATMAP_TOTAL_CELLS).fill(0);
  const cost = Array(HEATMAP_TOTAL_CELLS).fill(0);
  const labels = Array(HEATMAP_TOTAL_CELLS).fill('');
  let ticks = [];
  let mode = 'bucketed';

  if (spanDays >= 365) {
    mode = 'daily';
    const dayTokens = new Map();
    const dayReqs = new Map();
    const dayCost = new Map();
    for (const r of requests) {
      if (!Number.isFinite(r.timestampMs)) continue;
      const k = dayKey(new Date(r.timestampMs));
      const t = (r.inputTokens || 0) + (r.cacheReadTokens || 0) + (r.outputTokens || 0);
      dayTokens.set(k, (dayTokens.get(k) || 0) + t);
      dayReqs.set(k, (dayReqs.get(k) || 0) + 1);
      dayCost.set(k, (dayCost.get(k) || 0) + (Number.isFinite(r.costUsd) ? r.costUsd : 0));
    }
    const start = new Date(rangeEnd);
    start.setHours(12, 0, 0, 0);
    start.setDate(start.getDate() - 364 - start.getDay());
    for (let i = 0; i < HEATMAP_TOTAL_CELLS; i++) {
      const d = new Date(start);
      d.setDate(start.getDate() + i);
      const k = dayKey(d);
      labels[i] = k;
      tokens[i] = dayTokens.get(k) || 0;
      reqCounts[i] = dayReqs.get(k) || 0;
      cost[i] = Number((dayCost.get(k) || 0).toFixed(6));
    }
    ticks = [0, 91, 182, 273, 370].map(i => {
      const d = new Date(start);
      d.setDate(start.getDate() + i);
      return fmtDateShort(d);
    });
  } else {
    const stepMs = spanMs / HEATMAP_TOTAL_CELLS;
    const showTime = spanDays <= 2;
    for (const r of requests) {
      if (!Number.isFinite(r.timestampMs)) continue;
      const idx = Math.min(HEATMAP_TOTAL_CELLS - 1, Math.max(0, Math.floor((r.timestampMs - rangeStart) / stepMs)));
      tokens[idx] += (r.inputTokens || 0) + (r.cacheReadTokens || 0) + (r.outputTokens || 0);
      reqCounts[idx] += 1;
      cost[idx] += Number.isFinite(r.costUsd) ? r.costUsd : 0;
    }
    for (let i = 0; i < HEATMAP_TOTAL_CELLS; i++) {
      const s = new Date(rangeStart + i * stepMs);
      const e = new Date(rangeStart + (i + 1) * stepMs);
      labels[i] = stepMs >= DAY_DURATION_MS
        ? dayKey(s)
        : showTime
          ? `${fmtDateShort(s)} ${fmtTimeShort(s)} - ${fmtTimeShort(e)}`
          : `${fmtDateShort(s)} ${fmtTimeShort(s)} - ${fmtDateShort(e)} ${fmtTimeShort(e)}`;
      cost[i] = Number(cost[i].toFixed(6));
    }
    ticks = [0, 92, 185, 278, 370].map(i => {
      const d = new Date(rangeStart + i * stepMs);
      return showTime ? fmtTimeShort(d) : fmtDateShort(d);
    });
  }

  return {
    totalCells: HEATMAP_TOTAL_CELLS,
    mode,
    labels,
    ticks,
    series: { tokens, requests: reqCounts, cost }
  };
}

function buildHealth(summary, range) {
  const entries = summary.models.filter(m => m.requests > 0).slice(0, 8);
  const span = Math.max(1, range.end - range.start);
  const byModel = new Map();
  for (const model of entries) {
    byModel.set(model.id, Array.from({ length: HEALTH_BUCKETS }, () => ({ good: 0, errors: 0, total: 0 })));
  }
  for (const r of summary.requests) {
    const id = modelIdentity(r.model).id;
    const buckets = byModel.get(id);
    if (!buckets) continue;
    const idx = Math.min(HEALTH_BUCKETS - 1, Math.max(0, Math.floor((r.timestampMs - range.start) / span * HEALTH_BUCKETS)));
    buckets[idx].total++;
    if (r.status === 'success') buckets[idx].good++;
    if (r.status === 'error') buckets[idx].errors++;
  }
  const overallTotal = summary.success + summary.errors;
  return {
    overallSuccessRate: overallTotal ? Math.round(summary.success / overallTotal * 100) : null,
    models: entries.map(model => {
      const denom = model.success + model.errors;
      return {
        id: model.id,
        successRate: denom ? Math.round(model.success / denom * 100) : null,
        buckets: byModel.get(model.id)
      };
    })
  };
}

function buildProjects(requests, range) {
  const projectStats = summarizeProjects(requests);
  const rangeEnd = Number.isFinite(range.end) ? range.end : Date.now();
  const rangeStart = Number.isFinite(range.start) && range.start < rangeEnd ? range.start : rangeEnd - DAY_DURATION_MS;
  const spanMs = Math.max(60000, rangeEnd - rangeStart);
  const stepMs = spanMs / PROJECT_BUCKETS;
  const showTime = spanMs / DAY_DURATION_MS <= 2;

  const bucketLabels = Array.from({ length: PROJECT_BUCKETS }, (_, i) => {
    const s = new Date(rangeStart + i * stepMs);
    const e = new Date(rangeStart + (i + 1) * stepMs);
    return showTime ? `${fmtDateShort(s)} ${fmtTimeShort(s)} - ${fmtTimeShort(e)}` : `${fmtDateShort(s)} - ${fmtDateShort(e)}`;
  });
  const axisTicks = [
    showTime ? fmtTimeShort(new Date(rangeStart)) : fmtDateShort(new Date(rangeStart)),
    showTime ? fmtTimeShort(new Date(rangeStart + spanMs / 2)) : fmtDateShort(new Date(rangeStart + spanMs / 2)),
    showTime ? fmtTimeShort(new Date(rangeEnd)) : fmtDateShort(new Date(rangeEnd))
  ];

  const heatByProject = new Map();
  for (const p of projectStats) {
    heatByProject.set(p.id, {
      tokens: Array(PROJECT_BUCKETS).fill(0),
      requests: Array(PROJECT_BUCKETS).fill(0),
      cost: Array(PROJECT_BUCKETS).fill(0)
    });
  }
  for (const r of requests) {
    if (!Number.isFinite(r.timestampMs)) continue;
    const pid = projectIdentity(r).id;
    const heat = heatByProject.get(pid);
    if (!heat) continue;
    const idx = Math.min(PROJECT_BUCKETS - 1, Math.max(0, Math.floor((r.timestampMs - rangeStart) / stepMs)));
    heat.tokens[idx] += (r.inputTokens || 0) + (r.cacheReadTokens || 0) + (r.outputTokens || 0);
    heat.requests[idx] += 1;
    heat.cost[idx] += Number.isFinite(r.costUsd) ? r.costUsd : 0;
  }

  return {
    totalProjects: projectStats.length,
    bucketLabels,
    axisTicks,
    items: projectStats.map(p => {
      const heat = heatByProject.get(p.id);
      return {
        id: p.id,
        name: p.name,
        displayName: p.displayName,
        path: p.path,
        unassigned: p.unassigned,
        requests: p.requests,
        conversations: p.conversations,
        activeDays: p.activeDays,
        tokens: p.tokens,
        cost: p.cost,
        cacheHitPercent: p.cacheHitPercent,
        heat: {
          tokens: heat.tokens,
          requests: heat.requests,
          cost: heat.cost.map(v => Number(v.toFixed(6)))
        }
      };
    })
  };
}

export function buildOverviewPayload({
  appDataDir,
  dataDir,
  pricingStore,
  fxStore,
  prefsStore,
  quotaSnapshot,
  query = {},
  now = Date.now()
} = {}) {
  const savedPrefs = prefsStore ? prefsStore.get() : normalizePreferences();
  const effectivePrefs = normalizePreferences({
    range: query.range ?? savedPrefs.range,
    currency: query.currency ?? savedPrefs.currency,
    tokenUnit: query.tokenUnit ?? savedPrefs.tokenUnit,
    pricingMode: query.pricingMode ?? savedPrefs.pricingMode
  });

  const isQuota = effectivePrefs.range === 'weeklyQuota';
  const quotaWindow = isQuota ? weeklyQuotaRange(quotaSnapshot, now) : null;
  const dashboard = quotaWindow && quotaWindow.quota.status !== 'ready' ? null : usageDashboard(appDataDir, {
    cacheDir: dataDir,
    force: query.force === true,
    maxAgeMs: query.force === true ? 0 : undefined
  });

  const pricingState = pricingStore.get();
  const fxState = fxStore.get();
  const weekly = isQuota && dashboard ? weeklyQuotaRange(quotaSnapshot, now, dashboard.requests) : quotaWindow;
  const pricedRequests = (weekly?.requests ?? dashboard?.requests ?? []).map(r => ({
    ...r,
    costUsd: estimateCost(r, pricingState.rates, { pricingMode: effectivePrefs.pricingMode })
  }));

  const validTimestamps = pricedRequests.map(r => r.timestampMs).filter(Number.isFinite);
  const oldestTimestamp = validTimestamps.length ? Math.min(...validTimestamps) : null;

  const range = dateRange(effectivePrefs.range, now, {
    start: query.start,
    end: query.end,
    quotaStart: weekly?.start,
    oldestTimestamp: oldestTimestamp ?? now
  });

  const base = {
    prefs: effectivePrefs,
    fx: fxState,
    pricing: {
      mode: effectivePrefs.pricingMode,
      checkedAt: pricingState.checkedAt,
      status: pricingState.status,
      rateCount: pricingState.rates.length
    },
    range,
    ...(weekly && { quota: weekly.quota }),
    updatedAtMs: dashboard?.updatedAtMs || now
  };
  if (!dashboard) return { ...base, summary: null };

  const summary = summarizeRequests(pricedRequests, range);
  const avgCost = summary.priced > 0 && summary.cost != null ? summary.cost / summary.priced : null;
  return {
    ...base,
    summary: {
      totalRequests: summary.requests.length,
      success: summary.success,
      errors: summary.errors,
      tokens: summary.tokens,
      inputTokens: summary.inputTokens,
      cacheReadTokens: summary.cacheReadTokens,
      outputTokens: summary.outputTokens,
      cacheHitPercent: summary.cacheHitPercent,
      cost: summary.cost,
      priced: summary.priced,
      avgCost,
      points: summary.points
    },
    heatmap: buildHeatmap(summary.requests, range),
    health: buildHealth(summary, range),
    distribution: {
      models: distributionModels(summary.models, 5)
    },
    projects: buildProjects(summary.requests, range),
    models: summary.models.filter(m => m.requests > 0)
  };
}

const RANGE_LABELS = {
  '7d': '最近 7 天',
  weeklyQuota: '本轮额度内',
  today: '今天',
  '24h': '最近 24 小时',
  yesterday: '昨天',
  week: '本周',
  month: '本月',
  '30d': '最近 30 天',
  all: '全部时间',
  custom: '自定义日期'
};

function formatTokenCount(value, unit) {
  if (value == null || !Number.isFinite(Number(value))) return '-';
  const v = Number(value);
  if (unit === 'zh') {
    const strip = s => s.replace(/\.0+$|(\.\d*[1-9])0+$/, '$1');
    if (Math.abs(v) >= 1e8) return `${strip((v / 1e8).toFixed(2))}亿`;
    if (Math.abs(v) >= 1e4) return `${strip((v / 1e4).toFixed(Math.abs(v) >= 1e6 ? 1 : 2))}万`;
    return String(Math.round(v));
  }
  return new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 2 }).format(v);
}

function formatMoney(value, currency, fxRate) {
  if (value == null || !Number.isFinite(Number(value))) return '-';
  const isCny = currency === 'CNY';
  const amt = isCny ? Number(value) * fxRate : Number(value);
  const abs = Math.abs(amt);
  return `${amt < 0 ? '-' : ''}${isCny ? '¥' : '$'}${abs.toFixed(abs !== 0 && abs < 0.01 ? 4 : 2)}`;
}

export function formatOverviewTextSummary(payload) {
  const { prefs, fx, range, summary, models, quota } = payload;
  const label = RANGE_LABELS[range.preset] || range.preset;
  const title = `## 用量统计概览（${label}）`;
  if (!summary) return `${title}\n${quota?.status === 'loading' ? '正在获取 Gemini 周额度周期…' : '暂无法获取 Gemini 周额度周期。'}`;
  const fmt = ms => new Date(ms).toLocaleString('zh-CN', { hour12: false });
  const rangeLines = quota
    ? ['- 统计口径：按 Gemini 周额度，只统计本机 Gemini 用量。',
       `- Gemini：${fmt(quota.startMs)} 起，下次周重置 ${fmt(quota.resetMs)}`,
       quota.announcement
         ? `- 起点按[官方补额公告](${quota.announcement.sourceUrl})的发布时间估算，不代表账号实际到账时间。`
         : quota.announcementUnavailable
           ? '- 暂无法查询补额公告，起点按常规周周期推算。'
           : '- 起点按下次周重置时间推算。']
    : [`- 统计范围：${range.startDate} 至 ${range.endDate}`];
  const lines = [
    title,
    ...rangeLines,
    `- 请求次数：${summary.totalRequests}（成功 ${summary.success}，错误 ${summary.errors}）`,
    `- 累计 Token：${formatTokenCount(summary.tokens, prefs.tokenUnit)}（输入 ${formatTokenCount(summary.inputTokens + summary.cacheReadTokens, prefs.tokenUnit)} / 输出 ${formatTokenCount(summary.outputTokens, prefs.tokenUnit)}）`,
    `- 缓存命中率：${summary.cacheHitPercent == null ? '-' : `${summary.cacheHitPercent.toFixed(1)}%`}`,
    `- 参考费用（${prefs.pricingMode === 'promo' ? '首发优惠' : '标准价'} / ${prefs.currency}）：${formatMoney(summary.cost, prefs.currency, fx.rate)}`
  ];
  if (models.length) {
    lines.push('- 主要模型：');
    for (const m of models.slice(0, 3)) {
      lines.push(`  - ${m.id}：${m.requests} 次，${formatTokenCount(m.tokens, prefs.tokenUnit)} Token，${formatMoney(m.cost, prefs.currency, fx.rate)}`);
    }
  } else {
    lines.push('- 此时间范围内暂无本地请求记录。');
  }
  return lines.join('\n');
}
