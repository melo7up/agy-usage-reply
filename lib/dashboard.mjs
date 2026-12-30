export const DAY_DURATION_MS = 86400000;
export const DEFAULT_RANGE = 'today';
export const RANGE_PRESETS = Object.freeze(['7d', 'weeklyQuota', 'today', '24h', 'yesterday', 'week', 'month', '30d', 'all', 'custom']);

export function modelIdentity(label = '') {
  const raw = String(label || '').trim();
  const effort = raw.match(/\((low|medium|high|xhigh|extra\s+high|max|minimal|thinking)\)|[-_\s](low|medium|high|xhigh|extra\s+high|max|minimal)$/i);
  const depth = (effort?.[1] || effort?.[2] || '').toLowerCase().replace(/^extra\s+high$/, 'xhigh');
  const orch = raw.match(/^orchestrator(?:\s*\(([^)]+)\)|\s+(.+))?$/i);
  if (orch) {
    const tail = (orch[1] || orch[2] || '').replace(/\([^)]*\)/g, '').replace(/\s+(low|medium|high|xhigh|extra\s+high|max|minimal|thinking)$/i, '').trim().toLowerCase();
    if (/claude/i.test(tail)) {
      const norm = tail.replace(/\s+/g, '-').replace(/(claude-(?:opus|sonnet|haiku)-\d+)\.(\d+)/, '$1-$2');
      return { id: `orchestrator-${norm}`, effort: depth };
    }
    const g4 = tail.match(/(?:gemini[\s-]*4[\s-]*)?(neon|carbon|argon|hydrogen|helium)$/);
    const variant = g4 ? g4[1] : tail.replace(/\s+/g, '-');
    const id = !variant || variant === 'carbon' ? 'gemini-pro-orchestrator' : `gemini-pro-orchestrator-${variant}`;
    return { id, effort: depth };
  }
  let id = raw.toLowerCase().replace(/\([^)]*\)/g, '').trim().replace(/\s+/g, '-').replace(/-(low|medium|high|xhigh|extra-high|max|minimal)$/, '');
  id = id.replace(/(claude-(?:opus|sonnet|haiku)-\d+)\.(\d+)/, '$1-$2');
  // Official names are "Gemini Neon" etc.; fold legacy "Gemini 4 Neon" into the same id.
  id = id.replace(/^gemini-4-(?=[a-z])/, 'gemini-');
  return { id, effort: depth };
}

function formatYmd(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function dateRange(preset = DEFAULT_RANGE, now = Date.now(), custom = {}) {
  const end = new Date(now);
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);

  let resolvedPreset = RANGE_PRESETS.includes(preset) ? preset : DEFAULT_RANGE;
  let startMs;
  let endMs = now;

  if (resolvedPreset === 'weeklyQuota') {
    startMs = Number.isFinite(custom.quotaStart) ? custom.quotaStart : null;
  } else if (resolvedPreset === 'today') {
    startMs = +start;
  } else if (resolvedPreset === '24h') {
    startMs = now - DAY_DURATION_MS;
  } else if (resolvedPreset === 'yesterday') {
    endMs = +start;
    start.setDate(start.getDate() - 1);
    startMs = +start;
  } else if (resolvedPreset === 'week') {
    start.setDate(start.getDate() - (start.getDay() + 6) % 7);
    startMs = +start;
  } else if (resolvedPreset === 'month') {
    start.setDate(1);
    startMs = +start;
  } else if (resolvedPreset === '30d') {
    start.setDate(start.getDate() - 29);
    startMs = +start;
  } else if (resolvedPreset === 'custom') {
    const a = Date.parse(`${custom?.start || ''}T00:00:00`);
    const bDate = new Date(`${custom?.end || ''}T00:00:00`);
    if (!Number.isFinite(a) || !Number.isFinite(+bDate)) {
      resolvedPreset = '7d';
      startMs = now - 7 * DAY_DURATION_MS;
    } else {
      bDate.setDate(bDate.getDate() + 1);
      if (a < +bDate) {
        startMs = a;
        endMs = +bDate;
      } else {
        const until = new Date(a);
        until.setDate(until.getDate() + 1);
        startMs = +new Date(`${custom.end}T00:00:00`);
        endMs = +until;
      }
    }
  } else if (resolvedPreset === 'all') {
    startMs = Number.isFinite(custom?.oldestTimestamp) ? custom.oldestTimestamp : 0;
  } else {
    // '7d'
    startMs = now - 7 * DAY_DURATION_MS;
  }

  return {
    preset: resolvedPreset,
    start: startMs,
    end: endMs,
    startDate: startMs == null ? null : formatYmd(startMs),
    endDate: formatYmd(resolvedPreset === 'custom' || resolvedPreset === 'yesterday' ? Math.max(startMs, endMs - 1) : endMs),
    oldestTimestamp: Number.isFinite(custom?.oldestTimestamp) ? custom.oldestTimestamp : null
  };
}

export function isBufferedTailFlush(outputTokens, streamingMs, durationMs) {
  return Boolean(
    durationMs > 0 &&
    streamingMs != null &&
    streamingMs < 1500 &&
    (streamingMs / durationMs) < 0.06 &&
    outputTokens >= 500
  );
}

export function resolveRequestSpeed({ outputTokens, ttftMs, streamingMs, durationMs } = {}) {
  const outTok = Number.isFinite(outputTokens) ? outputTokens : 0;
  const resolvedDurationMs = durationMs != null
    ? durationMs
    : (ttftMs != null && streamingMs != null ? ttftMs + streamingMs : null);
  const bufferedTail = isBufferedTailFlush(outTok, streamingMs, resolvedDurationMs);
  const isStreamed = Boolean(
    streamingMs != null &&
    streamingMs >= 500 &&
    outTok >= 20 &&
    !bufferedTail
  );
  const tpsDurationMs = isStreamed ? streamingMs : resolvedDurationMs;
  const tps = tpsDurationMs != null && tpsDurationMs > 0 ? Number((outTok * 1000 / tpsDurationMs).toFixed(1)) : null;
  const wholeTps = resolvedDurationMs != null && resolvedDurationMs > 0 ? Number((outTok * 1000 / resolvedDurationMs).toFixed(1)) : null;
  const tpsMode = tps == null ? null : (isStreamed ? 'stream' : 'whole');
  return { durationMs: resolvedDurationMs, tpsDurationMs, tps, wholeTps, tpsMode, isStreamed };
}

function isAuxiliaryRequest(r) {
  return Boolean(r && (r.kind === 'compaction' || r.role === 'compaction' || r.kind === 'checkpoint' || r.role === 'checkpoint'));
}

export function robustPeakTps(rows, { minStreamMs = 3000, minOutputTokens = 100, iqrFactor = 1.5, minSamplesForFence = 5 } = {}) {
  if (!Array.isArray(rows) || !rows.length) return null;
  const valid = [];
  for (const r of rows) {
    if (!r || isAuxiliaryRequest(r)) continue;
    const outTok = Number(r.outputTokens);
    if (!(outTok > 0)) continue;
    const fullDur = Number.isFinite(r.durationMs) && r.durationMs > 0
      ? r.durationMs
      : (r.ttftMs != null && r.streamingMs != null && (r.ttftMs + r.streamingMs) > 0 ? r.ttftMs + r.streamingMs : null);
    const bufferedTail = (r.tpsMode === 'stream' || (r.tpsMode == null && r.tpsDurationMs != null && r.streamingMs != null && r.tpsDurationMs === r.streamingMs))
      && isBufferedTailFlush(outTok, r.streamingMs, fullDur);
    const tpsMode = bufferedTail ? 'whole' : r.tpsMode;
    const speedDur = bufferedTail ? fullDur : (r.tpsDurationMs > 0 ? r.tpsDurationMs : fullDur);
    if (!(speedDur > 0)) continue;
    const wholeTps = Number.isFinite(r.wholeTps) && r.wholeTps > 0
      ? r.wholeTps
      : (fullDur > 0 ? Number((outTok * 1000 / fullDur).toFixed(1)) : null);
    const tps = bufferedTail
      ? wholeTps
      : (Number.isFinite(r.tps) ? r.tps : outTok * 1000 / speedDur);
    if (!(tps > 0) || !Number.isFinite(tps)) continue;
    valid.push({ outputTokens: outTok, streamingMs: r.streamingMs, tpsMode, tps, wholeTps });
  }
  if (!valid.length) return null;
  const sustained = valid.filter(r =>
    r.streamingMs != null &&
    r.streamingMs >= minStreamMs &&
    r.outputTokens >= minOutputTokens &&
    r.tpsMode !== 'whole'
  );
  const pool = sustained.length ? sustained : valid;
  const maxOf = list => {
    let peak = -Infinity;
    for (const item of list) if (item.tps > peak) peak = item.tps;
    return Number.isFinite(peak) ? peak : null;
  };
  if (pool.length < minSamplesForFence) return maxOf(pool);
  const sorted = pool.map(r => r.tps).sort((a, b) => a - b);
  const quantile = p => {
    const pos = (sorted.length - 1) * p;
    const lo = Math.floor(pos);
    const hi = Math.ceil(pos);
    return lo === hi ? sorted[lo] : sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
  };
  const q1 = quantile(0.25);
  const q3 = quantile(0.75);
  const fence = Math.max(q3 + iqrFactor * (q3 - q1), q3 * 1.25);
  const accepted = pool.filter(r => r.tps <= fence || (r.wholeTps != null && r.wholeTps >= r.tps * 0.5));
  return accepted.length ? maxOf(accepted) : sorted.at(-1);
}

export function summarizeRequests(requests, range, catalog = []) {
  const selected = requests.filter(r =>
    Number.isFinite(r.timestampMs) &&
    r.timestampMs >= range.start &&
    r.timestampMs < range.end
  );
  const models = new Map();
  const modelRows = new Map();
  const emptyModel = id => ({
    id, requests: 0, success: 0, errors: 0,
    tokens: 0, inputTokens: 0, cacheReadTokens: 0, outputTokens: 0,
    cost: 0, priced: 0, output: 0, duration: 0, peakTps: null
  });
  for (const model of catalog) {
    const { id } = modelIdentity(model.modelId || model.label);
    if (!models.has(id)) models.set(id, emptyModel(id));
  }

  let tokens = 0, inputTokens = 0, cacheReadTokens = 0, outputTokens = 0;
  let cost = 0, priced = 0, success = 0, errors = 0;
  const points = Array.from({ length: 32 }, () => ({ tokens: 0, requests: 0, cost: 0 }));
  const width = Math.max(1, range.end - range.start);

  for (const r of selected) {
    const { id } = modelIdentity(r.model);
    if (!models.has(id)) models.set(id, emptyModel(id));
    const m = models.get(id);
    const inTok = r.inputTokens || 0;
    const cacheTok = r.cacheReadTokens || 0;
    const outTok = r.outputTokens || 0;
    const count = inTok + cacheTok + outTok;

    m.requests++;
    m.tokens += count;
    m.inputTokens += inTok;
    m.cacheReadTokens += cacheTok;
    m.outputTokens += outTok;
    tokens += count;
    inputTokens += inTok;
    cacheReadTokens += cacheTok;
    outputTokens += outTok;

    if (r.status === 'success') { success++; m.success++; }
    if (r.status === 'error') { errors++; m.errors++; }
    if (r.costUsd != null) { cost += r.costUsd; priced++; m.cost += r.costUsd; m.priced++; }

    if (!isAuxiliaryRequest(r)) {
      const fullDur = r.durationMs > 0
        ? r.durationMs
        : (r.ttftMs != null && r.streamingMs != null && r.ttftMs + r.streamingMs > 0 ? r.ttftMs + r.streamingMs : null);
      const bufferedTail = (r.tpsMode === 'stream' || (r.tpsMode == null && r.tpsDurationMs != null && r.streamingMs != null && r.tpsDurationMs === r.streamingMs))
        && isBufferedTailFlush(outTok, r.streamingMs, fullDur);
      const speedDur = bufferedTail ? fullDur : (r.tpsDurationMs > 0 ? r.tpsDurationMs : fullDur);
      if (speedDur > 0 && outTok > 0) { m.output += outTok; m.duration += speedDur; }
      if (!modelRows.has(id)) modelRows.set(id, []);
      modelRows.get(id).push(r);
    }

    const idx = Math.min(31, Math.max(0, Math.floor((r.timestampMs - range.start) / width * 32)));
    points[idx].tokens += count;
    points[idx].requests++;
    points[idx].cost += r.costUsd || 0;
  }

  const totalIn = inputTokens + cacheReadTokens;
  const cacheHitPercent = totalIn > 0 ? Number((cacheReadTokens / totalIn * 100).toFixed(1)) : null;

  return {
    requests: selected,
    tokens,
    inputTokens,
    cacheReadTokens,
    outputTokens,
    cacheHitPercent,
    cost: priced ? cost : selected.length ? null : 0,
    priced,
    success,
    errors,
    points,
    models: [...models.values()].map(m => {
      const mIn = m.inputTokens + m.cacheReadTokens;
      const rows = modelRows.get(m.id);
      return {
        ...m,
        peakTps: rows ? robustPeakTps(rows) : null,
        cacheHitPercent: mIn > 0 ? Number((m.cacheReadTokens / mIn * 100).toFixed(1)) : null,
        cost: m.priced ? m.cost : null,
        avgTps: m.duration ? Number((m.output * 1000 / m.duration).toFixed(1)) : null
      };
    }).sort((a, b) => b.tokens - a.tokens || a.id.localeCompare(b.id))
  };
}

export function distributionModels(models, limit = 5) {
  const active = models.filter(model => model.tokens > 0 || (Number.isFinite(model.cost) && model.cost > 0));
  const entries = active.slice(0, limit).map(model => ({
    id: model.id,
    tokens: model.tokens,
    cost: Number.isFinite(model.cost) ? model.cost : null
  }));
  const rest = active.slice(limit);
  const priced = rest.filter(model => Number.isFinite(model.cost));
  if (rest.length) {
    entries.push({
      id: '__other__',
      tokens: rest.reduce((sum, model) => sum + model.tokens, 0),
      cost: priced.length ? priced.reduce((sum, model) => sum + model.cost, 0) : null
    });
  }
  return entries;
}

export function projectIdentity(request) {
  const trimmedPath = String(request?.projectPath || '').trim().replace(/\\/g, '/');
  const rawPath = trimmedPath.length > 1 ? trimmedPath.replace(/\/+$/, '') : trimmedPath;
  const rawName = String(request?.projectName || '').trim();
  if (!rawPath && !rawName) {
    return { id: '__unassigned__', name: '', path: '', unassigned: true };
  }
  const name = rawName || rawPath.split('/').filter(Boolean).pop() || rawPath;
  const id = rawPath ? (/^[a-zA-Z]:(?:\/|$)/.test(rawPath) ? rawPath.toLowerCase() : rawPath) : name;
  return { id, name, path: rawPath, unassigned: false };
}

export function summarizeProjects(requests = []) {
  const byProject = new Map();
  for (const r of Array.isArray(requests) ? requests : []) {
    if (!r) continue;
    const ident = projectIdentity(r);
    let entry = byProject.get(ident.id);
    if (!entry) {
      entry = {
        id: ident.id,
        name: ident.name,
        displayName: ident.name,
        path: ident.path,
        unassigned: ident.unassigned,
        requests: 0,
        conversations: 0,
        _convIds: new Set(),
        _activeDays: new Set(),
        tokens: 0,
        inputTokens: 0,
        cacheReadTokens: 0,
        outputTokens: 0,
        cost: 0,
        priced: 0,
        lastActiveMs: null
      };
      byProject.set(ident.id, entry);
    }
    const inTok = r.inputTokens || 0;
    const cacheTok = r.cacheReadTokens || 0;
    const outTok = r.outputTokens || 0;
    entry.requests += 1;
    entry.inputTokens += inTok;
    entry.cacheReadTokens += cacheTok;
    entry.outputTokens += outTok;
    entry.tokens += inTok + cacheTok + outTok;
    if (Number.isFinite(r.costUsd)) {
      entry.cost += r.costUsd;
      entry.priced += 1;
    }
    const convId = String(r.conversationId || '').trim();
    if (convId) entry._convIds.add(convId);
    if (Number.isFinite(r.timestampMs)) {
      if (entry.lastActiveMs == null || r.timestampMs > entry.lastActiveMs) entry.lastActiveMs = r.timestampMs;
      entry._activeDays.add(formatYmd(r.timestampMs));
    }
  }
  const list = [...byProject.values()];
  const nameCounts = new Map();
  for (const entry of list) {
    if (entry.unassigned || !entry.name) continue;
    nameCounts.set(entry.name, (nameCounts.get(entry.name) || 0) + 1);
  }
  return list.map(entry => {
    const totalIn = entry.inputTokens + entry.cacheReadTokens;
    let displayName = entry.name;
    if (!entry.unassigned && (nameCounts.get(entry.name) || 0) > 1 && entry.path) {
      const segs = entry.path.split('/').filter(Boolean);
      if (segs.length >= 2) displayName = `${segs[segs.length - 2]}/${entry.name}`;
    }
    return {
      id: entry.id,
      name: entry.name,
      displayName,
      path: entry.path,
      unassigned: entry.unassigned,
      requests: entry.requests,
      conversations: entry._convIds.size,
      activeDays: entry._activeDays.size,
      tokens: entry.tokens,
      inputTokens: entry.inputTokens,
      cacheReadTokens: entry.cacheReadTokens,
      outputTokens: entry.outputTokens,
      cost: entry.priced ? entry.cost : null,
      priced: entry.priced,
      cacheHitPercent: totalIn > 0 ? Number((entry.cacheReadTokens / totalIn * 100).toFixed(1)) : null,
      lastActiveMs: entry.lastActiveMs
    };
  }).sort((a, b) => b.tokens - a.tokens || b.requests - a.requests || (b.cost || 0) - (a.cost || 0) || a.displayName.localeCompare(b.displayName));
}

export function distributionProjects(projectStats = [], options = 5) {
  const opts = typeof options === 'number' ? { limit: options } : (options || {});
  const metric = opts.metric === 'cost' || opts.metric === 'requests' ? opts.metric : 'tokens';
  const limit = Number.isInteger(opts.limit) && opts.limit > 0 ? opts.limit : 5;
  const metricVal = p => metric === 'cost' ? (Number.isFinite(p?.cost) ? p.cost : 0) : metric === 'requests' ? (p?.requests || 0) : (p?.tokens || 0);
  const active = (Array.isArray(projectStats) ? projectStats : [])
    .filter(p => p && (p.tokens > 0 || (Number.isFinite(p.cost) && p.cost > 0) || p.requests > 0))
    .slice()
    .sort((a, b) => metricVal(b) - metricVal(a) || (b.tokens || 0) - (a.tokens || 0) || (b.requests || 0) - (a.requests || 0) || String(a.displayName || a.name || '').localeCompare(String(b.displayName || b.name || '')));
  const entries = active.slice(0, limit).map(p => ({
    id: p.id,
    name: p.name,
    displayName: p.displayName || p.name,
    path: p.path || '',
    unassigned: Boolean(p.unassigned),
    isOther: false,
    requests: p.requests || 0,
    conversations: p.conversations || 0,
    tokens: p.tokens || 0,
    cost: Number.isFinite(p.cost) ? p.cost : null,
    value: metricVal(p)
  }));
  const rest = active.slice(limit);
  if (rest.length) {
    const priced = rest.filter(p => Number.isFinite(p.cost));
    entries.push({
      id: '__other__',
      name: '',
      displayName: '',
      path: '',
      unassigned: false,
      isOther: true,
      requests: rest.reduce((sum, p) => sum + (p.requests || 0), 0),
      conversations: rest.reduce((sum, p) => sum + (p.conversations || 0), 0),
      tokens: rest.reduce((sum, p) => sum + (p.tokens || 0), 0),
      cost: priced.length ? priced.reduce((sum, p) => sum + p.cost, 0) : null,
      value: rest.reduce((sum, p) => sum + metricVal(p), 0)
    });
  }
  return entries;
}
