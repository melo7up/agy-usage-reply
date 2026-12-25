import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { atomicWriteFile } from './atomic-fs.mjs';
import { readDatabase, resetDatabaseCache } from './database.mjs';
import { isBufferedTailFlush, resolveRequestSpeed } from './dashboard.mjs';

const DASHBOARD_CACHE_TTL_MS = 0;
const DB_FILE_NAME_RE = /^[\w-]+\.db$/;
const DB_CACHE_VERSION = 3;
const DB_CACHE_FLUSH_INTERVAL_MS = 300000;
const ARCHIVE_MEM_TTL_MS = 300000;
const ARCHIVE_RETENTION_MS = 90 * 86400000;
const ARCHIVE_MAX_REQUESTS = 20000;

export function getDefaultAppDataDir() {
  return process.env.ANTIGRAVITY_APP_DATA_DIR || join(homedir(), '.gemini', 'antigravity');
}

export function requestEvents(database, conversationId) {
  const projectName = database?.workspace?.name || '';
  const projectPath = database?.workspace?.path || '';
  const generations = (database?.generations || []).filter(g => g.modelName || g.error || g.outputTokens);
  const knownExecutionEnum = generations.find(g => g.executionModelEnum)?.executionModelEnum || null;
  const genEvents = generations.map(g => {
    const times = g.stepIndices.map(index => database.times.get(index)).filter(Boolean);
    const created = times.map(t => t.createdMs).filter(Number.isFinite);
    const timestampMs = created.length ? Math.min(...created) : null;
    const role = g.role || (knownExecutionEnum && g.modelEnum ? (g.modelEnum === knownExecutionEnum ? 'execution' : 'planner') : '');
    const { durationMs, tpsDurationMs, tps, wholeTps, tpsMode } = resolveRequestSpeed({
      outputTokens: g.outputTokens,
      ttftMs: g.ttftMs,
      streamingMs: g.streamingMs
    });
    const stepIndex = g.stepIndices.reduce((firstIdx, idx) => Number.isInteger(idx) && (firstIdx == null || idx < firstIdx) ? idx : firstIdx, null);
    return {
      stepIndex,
      id: g.requestId || `${g.executionId}:${g.index}:${timestampMs}:${g.modelName}`,
      conversationId,
      projectName,
      projectPath,
      timestampMs,
      model: g.modelName,
      role,
      inputTokens: g.inputTokens,
      cacheReadTokens: g.cacheReadTokens,
      outputTokens: g.outputTokens,
      cacheHitPercent: g.inputTokens + g.cacheReadTokens > 0
        ? Number((g.cacheReadTokens / (g.inputTokens + g.cacheReadTokens) * 100).toFixed(1))
        : null,
      thinkingTokens: g.thinkingTokens,
      responseTokens: g.responseTokens,
      ttftMs: g.ttftMs,
      streamingMs: g.streamingMs,
      durationMs,
      tpsDurationMs,
      tps,
      wholeTps,
      tpsMode,
      error: g.error || '',
      status: g.error ? 'error' : g.outputTokens > 0 ? 'success' : 'recorded',
      retries: g.retries,
      retryErrors: g.retryErrors || []
    };
  });

  const checkpointEvents = (database?.checkpointRequests || []).map(cp => {
    const isCompaction = cp.isCompaction !== false;
    const { durationMs, tpsDurationMs, tps, wholeTps, tpsMode } = resolveRequestSpeed({
      outputTokens: cp.outputTokens,
      ttftMs: null,
      streamingMs: null,
      durationMs: cp.durationMs
    });
    const inputTokens = cp.inputTokens || 0;
    const cacheReadTokens = cp.cacheReadTokens || 0;
    const outputTokens = cp.outputTokens || 0;
    const totalIn = inputTokens + cacheReadTokens;
    return {
      stepIndex: cp.stepIndex,
      id: cp.requestId || `checkpoint:${conversationId}:${cp.stepIndex}:${cp.timestampMs || 0}`,
      conversationId,
      projectName,
      projectPath,
      timestampMs: cp.timestampMs ?? null,
      model: cp.modelName,
      role: isCompaction ? 'compaction' : 'checkpoint',
      kind: isCompaction ? 'compaction' : 'checkpoint',
      inputTokens,
      cacheReadTokens,
      outputTokens,
      cacheHitPercent: totalIn > 0 ? Number((cacheReadTokens / totalIn * 100).toFixed(1)) : null,
      thinkingTokens: cp.thinkingTokens || 0,
      responseTokens: cp.responseTokens || 0,
      ttftMs: null,
      streamingMs: null,
      durationMs,
      tpsDurationMs,
      tps,
      wholeTps,
      tpsMode,
      error: '',
      status: outputTokens > 0 ? 'success' : 'recorded',
      retries: 0,
      retryErrors: []
    };
  });

  if (!checkpointEvents.length) return genEvents;
  return genEvents.concat(checkpointEvents).sort((a, b) => (a.timestampMs || 0) - (b.timestampMs || 0) || (a.stepIndex ?? 0) - (b.stepIndex ?? 0));
}

let cache = null;
const fileEventsCache = new Map();
let fileCacheKey = '';
const loadedDiskDirs = new Set();
const diskDirtyDirs = new Set();
const diskFlushAt = new Map();
const archiveMemCache = new Map();

export function resetAnalyticsCache() {
  cache = null;
  fileEventsCache.clear();
  fileCacheKey = '';
  loadedDiskDirs.clear();
  diskDirtyDirs.clear();
  diskFlushAt.clear();
  archiveMemCache.clear();
  resetDatabaseCache();
}

function fileStamp(filePath) {
  try {
    const s = statSync(filePath);
    return `${s.mtimeMs}:${s.size}`;
  } catch {
    return '';
  }
}

function dbStamp(dbPath) {
  return [dbPath, `${dbPath}-wal`].map(fileStamp).join('|');
}

function normalizeArchivedEvent(record) {
  if (!record) return record;
  const isStreamTimed = record.tpsMode === 'stream' || (
    record.tpsMode == null &&
    record.tpsDurationMs != null &&
    record.streamingMs != null &&
    record.tpsDurationMs === record.streamingMs
  );
  if (!isStreamTimed) return record;
  const durationMs = record.durationMs != null
    ? record.durationMs
    : (record.ttftMs != null && record.streamingMs != null ? record.ttftMs + record.streamingMs : null);
  if (!isBufferedTailFlush(record.outputTokens, record.streamingMs, durationMs)) return record;
  const speed = resolveRequestSpeed({
    outputTokens: record.outputTokens,
    ttftMs: record.ttftMs,
    streamingMs: record.streamingMs,
    durationMs
  });
  return {
    ...record,
    durationMs: speed.durationMs,
    tpsDurationMs: speed.tpsDurationMs,
    tps: speed.tps,
    wholeTps: record.wholeTps ?? speed.wholeTps,
    tpsMode: speed.tpsMode
  };
}

function loadDbEventsCache(cacheDir, convDir) {
  if (!cacheDir || loadedDiskDirs.has(cacheDir)) return;
  loadedDiskDirs.add(cacheDir);
  const cachePath = join(cacheDir, 'db-events-cache.json');
  try {
    const parsed = JSON.parse(readFileSync(cachePath, 'utf8'));
    if (parsed?.version !== DB_CACHE_VERSION || !parsed.files || typeof parsed.files !== 'object') return;
    for (const [name, entry] of Object.entries(parsed.files)) {
      if (!DB_FILE_NAME_RE.test(name)) continue;
      if (typeof entry?.stamp !== 'string' || !Array.isArray(entry?.events)) continue;
      let valid = true;
      const events = [];
      for (const r of entry.events) {
        if (!r || typeof r !== 'object' || typeof r.id !== 'string' || typeof r.conversationId !== 'string' || !Array.isArray(r.retryErrors)) {
          valid = false;
          break;
        }
        events.push(normalizeArchivedEvent(r));
      }
      if (!valid) continue;
      fileEventsCache.set(join(convDir, name), { stamp: entry.stamp, events });
    }
  } catch { /* Missing or invalid cache falls back to cold scan. */ }
}

function saveDbEventsCache(cacheDir, convDir, activeFileNames) {
  if (!cacheDir) return;
  const cachePath = join(cacheDir, 'db-events-cache.json');
  const files = {};
  for (const name of activeFileNames) {
    const entry = fileEventsCache.get(join(convDir, name));
    if (entry) files[name] = entry;
  }
  try {
    atomicWriteFile(cachePath, JSON.stringify({ version: DB_CACHE_VERSION, files }), {
      encoding: 'utf8',
      mode: 0o600,
      dirMode: 0o700
    });
    diskDirtyDirs.delete(cacheDir);
    diskFlushAt.set(cacheDir, Date.now());
  } catch { /* Read-only environments continue using in-memory cache. */ }
}

function mergeUsageArchive(cacheDir, parsedIds, liveEvents, now) {
  if (!cacheDir) return [];
  const path = join(cacheDir, 'usage-history-cache.json');
  let previous = '', archived = [];
  try {
    previous = readFileSync(path, 'utf8');
    const records = JSON.parse(previous);
    if (Array.isArray(records)) {
      archived = records
        .filter(r => r && typeof r.id === 'string' && typeof r.conversationId === 'string' && Array.isArray(r.retryErrors))
        .map(normalizeArchivedEvent);
    }
  } catch { /* Rebuild from live files if missing/invalid. */ }
  const cutoff = now - ARCHIVE_RETENTION_MS;
  const retained = archived.filter(r => r.timestampMs >= cutoff && !parsedIds.has(r.conversationId));
  const records = liveEvents.filter(r => r.timestampMs >= cutoff).concat(retained)
    .sort((a, b) => (b.timestampMs || 0) - (a.timestampMs || 0))
    .slice(0, ARCHIVE_MAX_REQUESTS);
  const serialized = JSON.stringify(records);
  if ((previous || records.length) && previous !== serialized) {
    try {
      atomicWriteFile(path, serialized, {
        encoding: 'utf8',
        mode: 0o600,
        dirMode: 0o700
      });
    } catch {}
  }
  return records.filter(r => !parsedIds.has(r.conversationId));
}

export function usageDashboard(appDataDir = getDefaultAppDataDir(), options = {}) {
  const resolvedAppDir = resolve(appDataDir || getDefaultAppDataDir());
  const cacheDir = options?.cacheDir ? resolve(options.cacheDir) : join(resolvedAppDir, 'plugin_data', 'agy-usage-stats');
  const force = options?.force === true;
  const ttlMs = Number.isFinite(options?.maxAgeMs) && options.maxAgeMs >= 0 ? options.maxAgeMs : DASHBOARD_CACHE_TTL_MS;
  const cacheKey = `${resolvedAppDir}\0${cacheDir}`;

  if (!force && ttlMs > 0 && cache?.key === cacheKey && Date.now() - cache.at < ttlMs) {
    return cache.value;
  }
  if (fileCacheKey !== cacheKey) {
    fileEventsCache.clear();
    loadedDiskDirs.clear();
    diskDirtyDirs.clear();
    diskFlushAt.clear();
    archiveMemCache.clear();
    fileCacheKey = cacheKey;
  }

  const convDir = join(resolvedAppDir, 'conversations');
  loadDbEventsCache(cacheDir, convDir);

  let files = [];
  try { files = readdirSync(convDir).filter(name => DB_FILE_NAME_RE.test(name)); } catch {}

  const dirActiveFiles = new Set();
  let dirChanged = false;
  let dirParsedCount = 0;

  for (const file of files) {
    const databasePath = join(convDir, file);
    dirActiveFiles.add(databasePath);
    const id = file.slice(0, -3);
    const stamp = dbStamp(databasePath);
    let cached = fileEventsCache.get(databasePath);
    if (force || !cached || cached.stamp !== stamp) {
      const db = readDatabase(resolvedAppDir, id, { force });
      if (!db) continue;
      cached = { stamp, events: requestEvents(db, id) };
      fileEventsCache.set(databasePath, cached);
      dirChanged = true;
      dirParsedCount++;
    }
  }

  const dirPrefix = convDir.endsWith(sep) ? convDir : convDir + sep;
  for (const cachedPath of fileEventsCache.keys()) {
    if (cachedPath.startsWith(dirPrefix) && !dirActiveFiles.has(cachedPath)) {
      fileEventsCache.delete(cachedPath);
      dirChanged = true;
    }
  }
  if (dirChanged) diskDirtyDirs.add(cacheDir);

  const nowMs = Date.now();
  const archivePath = join(cacheDir, 'usage-history-cache.json');
  const archiveStamp = fileStamp(archivePath);
  const memArchive = archiveMemCache.get(cacheDir);
  const archiveFresh = !force && !dirChanged && memArchive && memArchive.stamp === archiveStamp && nowMs - memArchive.at < ARCHIVE_MEM_TTL_MS;

  const dbCachePath = join(cacheDir, 'db-events-cache.json');
  if (diskDirtyDirs.has(cacheDir) && (files.length > 0 || existsSync(dbCachePath)) &&
    ((dirChanged && force) || dirParsedCount >= 10 || files.length === 0 || nowMs - (diskFlushAt.get(cacheDir) || 0) >= DB_CACHE_FLUSH_INTERVAL_MS)) {
    saveDbEventsCache(cacheDir, convDir, files);
  }

  if (archiveFresh && cache?.key === cacheKey && cache.value) {
    const value = { ...cache.value, updatedAtMs: nowMs };
    cache = { key: cacheKey, at: nowMs, value };
    return value;
  }

  const parsedIds = new Set();
  const liveEvents = [];
  const unique = new Map();
  for (const file of files) {
    const databasePath = join(convDir, file);
    const cached = fileEventsCache.get(databasePath);
    if (!cached) continue;
    const id = file.slice(0, -3);
    parsedIds.add(id);
    for (const event of cached.events) {
      liveEvents.push(event);
      if (!unique.has(event.id)) unique.set(event.id, event);
    }
  }

  let archivedEvents;
  if (archiveFresh) {
    archivedEvents = memArchive.events;
  } else {
    archivedEvents = mergeUsageArchive(cacheDir, parsedIds, liveEvents, nowMs);
    archiveMemCache.set(cacheDir, { at: nowMs, stamp: fileStamp(archivePath), events: archivedEvents });
  }

  for (const event of archivedEvents) {
    if (!parsedIds.has(event.conversationId) && !unique.has(event.id)) unique.set(event.id, event);
  }

  const requests = [...unique.values()].sort((a, b) => (b.timestampMs || 0) - (a.timestampMs || 0));
  const value = { requests, totalRequests: requests.length, updatedAtMs: Date.now() };
  cache = { key: cacheKey, at: Date.now(), value };
  return value;
}
