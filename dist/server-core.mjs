var __require = /* @__PURE__ */ ((x) => typeof require !== "undefined" ? require : typeof Proxy !== "undefined" ? new Proxy(x, {
  get: (a, b) => (typeof require !== "undefined" ? require : a)[b]
}) : x)(function(x) {
  if (typeof require !== "undefined") return require.apply(this, arguments);
  throw Error('Dynamic require of "' + x + '" is not supported');
});

// src/server-core.mjs
import { existsSync as existsSync7, readFileSync as readFileSync7, statSync as statSync4 } from "node:fs";
import { join as join8 } from "node:path";

// lib/analytics.mjs
import { existsSync as existsSync2, readdirSync, readFileSync, statSync as statSync2 } from "node:fs";
import { homedir } from "node:os";
import { join as join2, resolve, sep } from "node:path";

// lib/atomic-fs.mjs
import { chmodSync, mkdirSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { randomUUID } from "node:crypto";
var RETRYABLE_RENAME_CODES = /* @__PURE__ */ new Set(["EPERM", "EBUSY", "EACCES"]);
var SLEEP_BUFFER = new Int32Array(new SharedArrayBuffer(4));
function syncWaitMs(ms) {
  if (!(ms > 0)) return;
  try {
    Atomics.wait(SLEEP_BUFFER, 0, 0, ms);
  } catch {
    const deadline = Date.now() + ms;
    while (Date.now() < deadline) {
    }
  }
}
function atomicWriteFile(filePath, content, { encoding = "utf8", mode, dirMode } = {}) {
  const dir = dirname(filePath);
  mkdirSync(dir, dirMode != null ? { recursive: true, mode: dirMode } : { recursive: true });
  const temp = `${filePath}.${process.pid}.${randomUUID()}.tmp`;
  let renamed = false;
  try {
    const isBinary = Buffer.isBuffer(content) || ArrayBuffer.isView(content);
    const writeOpts = {
      flag: "wx",
      ...isBinary ? {} : { encoding },
      ...mode != null ? { mode } : {}
    };
    writeFileSync(temp, content, writeOpts);
    if (process.platform !== "win32" && mode != null) {
      try {
        chmodSync(temp, mode);
      } catch {
      }
    }
    const retryUntil = performance.now() + 1500;
    for (let attempt = 0; ; attempt++) {
      try {
        renameSync(temp, filePath);
        renamed = true;
        break;
      } catch (err) {
        const remaining = retryUntil - performance.now();
        if (process.platform !== "win32" || !RETRYABLE_RENAME_CODES.has(err?.code) || remaining <= 0) throw err;
        syncWaitMs(Math.min(remaining, 10 * (attempt + 1) + Math.random() * 15, 120));
      }
    }
    if (process.platform !== "win32" && mode != null) {
      try {
        chmodSync(filePath, mode);
      } catch {
      }
    }
  } finally {
    if (!renamed) {
      try {
        unlinkSync(temp);
      } catch {
      }
    }
  }
}
function atomicWriteJson(filePath, data, opts = {}) {
  const { pretty = true, ...writeOpts } = opts || {};
  const serialized = (pretty === false ? JSON.stringify(data) : JSON.stringify(data, null, 2)) + "\n";
  return atomicWriteFile(filePath, serialized, { encoding: "utf8", ...writeOpts });
}

// lib/database.mjs
import { createRequire } from "node:module";
import { existsSync, statSync } from "node:fs";
import { join } from "node:path";

// lib/protobuf.mjs
function fields(bytes) {
  const data = Buffer.from(bytes || []);
  const result = /* @__PURE__ */ new Map();
  let offset = 0;
  const varint = () => {
    let value = 0n;
    for (let shift = 0n; shift < 70n && offset < data.length; shift += 7n) {
      const byte = data[offset++];
      value |= BigInt(byte & 127) << shift;
      if (!(byte & 128)) return value;
    }
    throw new Error("Invalid protobuf varint");
  };
  while (offset < data.length) {
    const key = Number(varint());
    const number = key >>> 3;
    const wire = key & 7;
    if (!number) throw new Error("Invalid protobuf field");
    let value;
    if (wire === 0) value = Number(BigInt.asIntN(64, varint()));
    else if ([1, 2, 5].includes(wire)) {
      const length = wire === 2 ? Number(varint()) : wire === 1 ? 8 : 4;
      if (length < 0 || offset + length > data.length) throw new Error("Truncated protobuf");
      value = data.subarray(offset, offset + length);
      offset += length;
    } else throw new Error("Unsupported protobuf wire type");
    if (!result.has(number)) result.set(number, []);
    result.get(number).push(value);
  }
  return result;
}
var first = (map, number, fallback = null) => map.get(number)?.[0] ?? fallback;
var nested = (map, number) => fields(first(map, number));
var string = (map, number) => Buffer.from(first(map, number, [])).toString("utf8");
function milliseconds(bytes) {
  if (!bytes) return null;
  const map = fields(bytes);
  return first(map, 1, 0) * 1e3 + first(map, 2, 0) / 1e6;
}

// lib/database.mjs
var DatabaseSync;
try {
  ({ DatabaseSync } = process.getBuiltinModule?.("node:sqlite") || (typeof import.meta?.url === "string" && import.meta.url.startsWith("file:") ? createRequire(import.meta.url)("node:sqlite") : typeof __require === "function" ? __require("node:sqlite") : {}));
} catch {
}
var cache = /* @__PURE__ */ new Map();
var KNOWN_MODEL_ENUMS = /* @__PURE__ */ new Map([
  [342, "GPT-OSS 120B (Medium)"],
  [1016, "Gemini 3.1 Pro (High)"],
  [1026, "Claude Opus 4.6 (Thinking)"],
  [1035, "Claude Sonnet 4.6 (Thinking)"],
  [1071, "Gemini 3.6 Flash (High)"],
  [1132, "Gemini 3.5 Flash (High)"],
  [1298, "Gemini 3.7 Flash"],
  [1318, "Gemini 3.8 Flash (High)"],
  [1319, "Gemini 3.8 Flash (Medium)"],
  [1320, "Gemini 3.8 Flash"],
  [1401, "Claude Opus 5.5 (Medium)"],
  [1402, "Claude Opus 5.5 (High)"],
  [1417, "Gemini Argon (High)"],
  [1418, "Gemini Argon (Medium)"],
  [1419, "Gemini Argon (Low)"],
  [1427, "Gemini Carbon (High)"],
  [1437, "Gemini Carbon (Medium)"],
  [1525, "Gemini Hydrogen (High)"],
  [1526, "Gemini Hydrogen (Medium)"],
  [1527, "Gemini Hydrogen (Low)"],
  [1528, "Gemini Hydrogen (XHigh)"],
  [1530, "Gemini Hydrogen (High)"],
  [1531, "Gemini Hydrogen (XHigh)"],
  [1532, "Gemini Neon (High)"],
  [1533, "Gemini Neon (Medium)"],
  [1535, "Gemini Neon (XHigh)"],
  [1537, "Orchestrator (Neon)"],
  [1667, "Orchestrator (Carbon)"],
  [1668, "Orchestrator (Argon)"],
  [1669, "Gemini Hydrogen (Orchestrator)"]
]);
function decodeGeneration(bytes) {
  const generation = fields(bytes);
  const chat = nested(generation, 1);
  const plannerConfig = nested(generation, 3);
  const planExecute = nested(plannerConfig, 60);
  const usage = nested(chat, 4);
  const start = nested(chat, 9);
  const context = nested(start, 10);
  const breakdown = nested(context, 3);
  const modelEnum = first(chat, 3, 0) || null;
  const executionModelEnum = first(planExecute, 1, 0) || null;
  return {
    executionId: string(generation, 4),
    error: string(generation, 5),
    stepIndices: (generation.get(2) || []).flatMap((value) => {
      if (typeof value === "number") return [value];
      const indices = [];
      let index = 0, shift = 0;
      for (const byte of value) {
        index |= (byte & 127) << shift;
        if (byte & 128) shift += 7;
        else {
          indices.push(index);
          index = 0;
          shift = 0;
        }
      }
      return indices;
    }),
    modelName: string(chat, 21) || string(chat, 19),
    modelEnum,
    executionModelEnum,
    role: executionModelEnum ? modelEnum === executionModelEnum ? "execution" : "planner" : "",
    providerInputTokens: usage.has(2) || usage.has(5) ? first(usage, 2, 0) + first(usage, 5, 0) : null,
    inputTokens: first(usage, 2, 0),
    cacheReadTokens: first(usage, 5, 0),
    outputTokens: first(usage, 3, 0),
    thinkingTokens: first(usage, 9, 0),
    responseTokens: first(usage, 10, 0),
    requestId: (() => {
      for (const entryBytes of chat.get(20) || []) {
        const entry = fields(entryBytes);
        if (string(entry, 1) === "request_id") return string(entry, 2);
      }
      return "";
    })(),
    retries: first(chat, 14, 0),
    retryErrors: (chat.get(17) || []).map((entryBytes) => string(fields(entryBytes), 3)).filter(Boolean),
    ttftMs: milliseconds(first(chat, 11)),
    streamingMs: milliseconds(first(chat, 12)),
    context: first(context, 4, 0) > 0 ? {
      usedTokens: first(context, 1, 0),
      maxTokens: first(context, 4),
      categories: (breakdown.get(1) || []).map((groupBytes, index) => {
        const group = fields(groupBytes);
        const children = (group.get(5) || []).map((childBytes) => {
          const child = fields(childBytes);
          return { label: string(child, 1), tokens: first(child, 3, 0) };
        });
        return { key: `group-${index}`, label: string(group, 1), tokens: first(group, 4, 0), children, tone: "active" };
      })
    } : null
  };
}
function estimateTextTokens(text = "") {
  if (!text) return 0;
  let cjk = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code >= 19968 && code <= 40959 || code >= 13312 && code <= 19903 || code >= 12288 && code <= 12351 || code >= 65280 && code <= 65519) cjk++;
  }
  const other = text.length - cjk;
  return Math.ceil(cjk * 1.15 + other / 3.8);
}
function decodeCheckpointTokens(stepPayload) {
  if (!stepPayload || !stepPayload.length) return 0;
  try {
    const payload = fields(stepPayload);
    const cp = nested(payload, 30);
    if (!cp || !cp.size) return 0;
    const summary = string(cp, 5);
    let tokens = estimateTextTokens(summary);
    for (const reqBuf of cp.get(30) || []) {
      if (typeof reqBuf === "number") continue;
      const reqText = string(fields(reqBuf), 1);
      tokens += estimateTextTokens(reqText);
    }
    const artifactCount = (cp.get(14) || []).length;
    tokens += Math.min(artifactCount, 200) * 35;
    return tokens > 0 ? Math.max(500, tokens) : 0;
  } catch {
    return 0;
  }
}
function classifyCheckpoint(stepPayload, { status = null, hasStatus = false, hasPayload = true } = {}) {
  if (!hasPayload) {
    return { isCompaction: !hasStatus || status === 3 || status === 5, summaryTokens: 0 };
  }
  if (stepPayload && stepPayload.length) {
    try {
      const payload = fields(stepPayload);
      const cp = nested(payload, 30);
      if (cp && cp.size) {
        if (string(cp, 5)) {
          return { isCompaction: true, summaryTokens: decodeCheckpointTokens(stepPayload) };
        }
        return { isCompaction: false, summaryTokens: 0 };
      }
      if (hasStatus && status === 5) {
        return { isCompaction: true, summaryTokens: 0 };
      }
      return { isCompaction: false, summaryTokens: 0 };
    } catch {
      return { isCompaction: false, summaryTokens: 0 };
    }
  }
  if (hasStatus && status === 5) {
    return { isCompaction: true, summaryTokens: 0 };
  }
  return { isCompaction: false, summaryTokens: 0 };
}
function fieldString(map, number) {
  const val = first(map, number);
  return val && typeof val !== "number" ? Buffer.from(val).toString("utf8") : "";
}
function parseWorkspaceUri(uri = "") {
  const raw = String(uri || "").trim();
  if (!raw) return null;
  let path = raw;
  if (/^file:\/\//i.test(path)) {
    path = path.replace(/^file:\/\//i, "");
    if (/^localhost\//i.test(path)) path = path.slice("localhost".length);
  } else if (/^vscode-remote:\/\//i.test(path)) {
    path = path.replace(/^vscode-remote:\/\/[^/]*/i, "");
  }
  try {
    path = decodeURIComponent(path);
  } catch {
  }
  path = path.replace(/\\/g, "/");
  if (/^\/[a-zA-Z]:(?:\/|$)/.test(path)) path = path.slice(1);
  if (path.length > 1) path = path.replace(/\/+$/, "");
  if (!path) return null;
  const segments = path.split("/").filter(Boolean);
  const name = segments.at(-1) || path;
  return { name, path };
}
function decodeWorkspaceMetadata(bytes) {
  if (!bytes || !bytes.length) return null;
  try {
    const root = fields(bytes);
    for (const buf of root.get(1) || []) {
      if (!buf || typeof buf === "number" || !buf.length) continue;
      try {
        const w = fields(buf);
        const parsed = parseWorkspaceUri(fieldString(w, 1) || fieldString(w, 2));
        if (parsed) return parsed;
      } catch {
      }
    }
  } catch {
  }
  return null;
}
function readDatabase(appDataDir, conversationId, { force = false } = {}) {
  const dbPath = join(appDataDir, "conversations", `${conversationId}.db`);
  if (!DatabaseSync || !existsSync(dbPath)) return null;
  const stamp = [dbPath, `${dbPath}-wal`].map((p) => {
    try {
      const s = statSync(p);
      return `${s.mtimeMs}:${s.size}`;
    } catch {
      return "";
    }
  }).join("|");
  const cached = cache.get(dbPath);
  if (!force && cached?.stamp === stamp) return cached.value;
  let db;
  try {
    db = new DatabaseSync(dbPath, { readOnly: true });
    db.exec("PRAGMA query_only=ON; PRAGMA busy_timeout=1000;");
    const generations = [];
    const coveredSteps = /* @__PURE__ */ new Set();
    const coveredRequestIds = /* @__PURE__ */ new Set();
    for (const row of db.prepare("SELECT idx, data FROM gen_metadata ORDER BY idx").all()) {
      try {
        const g = { index: row.idx, ...decodeGeneration(row.data) };
        generations.push(g);
        for (const si of g.stepIndices || []) coveredSteps.add(si);
        if (g.requestId) coveredRequestIds.add(g.requestId);
      } catch {
      }
    }
    const genModelsByStep = [];
    for (const g of generations) {
      const resolved = g.modelName || KNOWN_MODEL_ENUMS.get(g.modelEnum);
      if (!resolved) continue;
      const maxStep = Array.isArray(g.stepIndices) && g.stepIndices.length ? Math.max(...g.stepIndices) : -1;
      genModelsByStep.push({ step: maxStep, genIndex: g.index, modelEnum: g.modelEnum || null, modelName: resolved });
    }
    const resolvePrecedingModel = (stepIdx, modelEnum) => {
      let best = null, matchingEnum = null;
      const later = (a, b) => !b || a.step > b.step || a.step === b.step && a.genIndex > b.genIndex;
      for (const item of genModelsByStep) {
        if (item.step < 0 || item.step >= stepIdx) continue;
        if (later(item, best)) best = item;
        if (modelEnum && item.modelEnum === modelEnum && later(item, matchingEnum)) matchingEnum = item;
      }
      return matchingEnum?.modelName || KNOWN_MODEL_ENUMS.get(modelEnum) || best?.modelName || "";
    };
    const times = /* @__PURE__ */ new Map();
    const checkpointSteps = [];
    const checkpointRequests = [];
    const checkpointRows = [];
    const cols = db.prepare("PRAGMA table_info(steps)").all().map((col) => col.name);
    const hasStepType = cols.includes("step_type");
    const hasStatus = cols.includes("status");
    const hasPayload = cols.includes("step_payload");
    const stepQuery = hasStepType ? `SELECT idx, step_type${hasStatus ? ", status" : ""}, metadata FROM steps ORDER BY idx` : "SELECT idx, metadata FROM steps ORDER BY idx";
    for (const row of db.prepare(stepQuery).all()) {
      try {
        const f = fields(row.metadata);
        const createdMs = milliseconds(first(f, 1));
        const viewableMs = milliseconds(first(f, 6));
        const finishedMs = milliseconds(first(f, 7));
        const completedMs = milliseconds(first(f, 8));
        const startedMs = milliseconds(first(f, 32));
        times.set(row.idx, { createdMs, viewableMs, finishedMs, completedMs, startedMs });
        if (hasStepType && row.step_type === 23) {
          checkpointRows.push({
            idx: row.idx,
            status: hasStatus ? row.status : null,
            metaFields: f,
            createdMs,
            finishedMs,
            completedMs,
            startedMs
          });
        }
      } catch {
        if (hasStepType && row.step_type === 23) {
          checkpointRows.push({
            idx: row.idx,
            status: hasStatus ? row.status : null,
            metaFields: null,
            createdMs: null,
            finishedMs: null,
            completedMs: null,
            startedMs: null
          });
        }
      }
    }
    let latestCheckpoint = null;
    const payloadStmt = hasPayload && checkpointRows.length ? db.prepare("SELECT step_payload FROM steps WHERE idx = ?") : null;
    for (const row of checkpointRows) {
      let stepPayload = null;
      if (payloadStmt) {
        try {
          stepPayload = payloadStmt.get(row.idx)?.step_payload ?? null;
        } catch {
        }
      }
      const { isCompaction, summaryTokens } = classifyCheckpoint(stepPayload, {
        status: row.status,
        hasStatus,
        hasPayload
      });
      if (isCompaction) {
        checkpointSteps.push(row.idx);
        if (!hasStatus || row.status === 3) {
          latestCheckpoint = { stepIndex: row.idx, summaryTokens };
        }
      }
      const f = row.metaFields;
      if (f && !coveredSteps.has(row.idx)) {
        const usage9 = f.has(9) ? nested(f, 9) : null;
        const hasUsage9 = Boolean(
          usage9 && usage9.size && (first(usage9, 2, 0) > 0 || first(usage9, 3, 0) > 0 || first(usage9, 5, 0) > 0)
        );
        const usage = hasUsage9 ? usage9 : nested(nested(f, 28), 2);
        if (usage && usage.size) {
          const modelEnum = first(usage, 1, 0) || null;
          const inputTokens = first(usage, 2, 0);
          const outputTokens = first(usage, 3, 0);
          const cacheReadTokens = first(usage, 5, 0);
          const thinkingTokens = first(usage, 9, 0);
          const responseTokens = first(usage, 10, 0);
          const requestId = string(usage, 7) || string(usage, 11) || string(f, 35) || "";
          if ((inputTokens > 0 || outputTokens > 0 || cacheReadTokens > 0) && (!requestId || !coveredRequestIds.has(requestId))) {
            const endMs = row.completedMs ?? row.finishedMs;
            const startAnchorMs = Number.isFinite(row.createdMs) ? row.createdMs : row.startedMs;
            const durationMs = Number.isFinite(startAnchorMs) && Number.isFinite(endMs) && endMs >= startAnchorMs ? endMs - startAnchorMs : null;
            const modelName = resolvePrecedingModel(row.idx, modelEnum);
            if (requestId) coveredRequestIds.add(requestId);
            checkpointRequests.push({
              stepIndex: row.idx,
              modelEnum,
              modelName,
              requestId,
              timestampMs: Number.isFinite(startAnchorMs) ? startAnchorMs : Number.isFinite(endMs) ? endMs : null,
              durationMs,
              inputTokens,
              cacheReadTokens,
              outputTokens,
              thinkingTokens,
              responseTokens,
              isCompaction
            });
          }
        }
      }
    }
    let workspace = null;
    try {
      const metaRow = db.prepare("SELECT data FROM trajectory_metadata_blob WHERE id = 'main'").get();
      if (metaRow?.data) workspace = decodeWorkspaceMetadata(metaRow.data);
    } catch {
    }
    const value = { generations, times, checkpointSteps, latestCheckpoint, checkpointRequests, workspace };
    cache.set(dbPath, { stamp, value });
    if (cache.size > 64) cache.delete(cache.keys().next().value);
    return value;
  } catch {
    return null;
  } finally {
    try {
      db?.close();
    } catch {
    }
  }
}

// lib/dashboard.mjs
var DAY_DURATION_MS = 864e5;
var DEFAULT_RANGE = "today";
var RANGE_PRESETS = Object.freeze(["7d", "weeklyQuota", "today", "24h", "yesterday", "week", "month", "30d", "all", "custom"]);
function modelIdentity(label = "") {
  const raw = String(label || "").trim();
  const effort = raw.match(/\((low|medium|high|xhigh|extra\s+high|max|minimal|thinking)\)|[-_\s](low|medium|high|xhigh|extra\s+high|max|minimal)$/i);
  const depth = (effort?.[1] || effort?.[2] || "").toLowerCase().replace(/^extra\s+high$/, "xhigh");
  const orch = raw.match(/^orchestrator(?:\s*\(([^)]+)\)|\s+(.+))?$/i);
  if (orch) {
    const tail = (orch[1] || orch[2] || "").replace(/\([^)]*\)/g, "").replace(/\s+(low|medium|high|xhigh|extra\s+high|max|minimal|thinking)$/i, "").trim().toLowerCase();
    if (/claude/i.test(tail)) {
      const norm = tail.replace(/\s+/g, "-").replace(/(claude-(?:opus|sonnet|haiku)-\d+)\.(\d+)/, "$1-$2");
      return { id: `orchestrator-${norm}`, effort: depth };
    }
    const g4 = tail.match(/(?:gemini[\s-]*4[\s-]*)?(neon|carbon|argon|hydrogen|helium)$/);
    const variant = g4 ? g4[1] : tail.replace(/\s+/g, "-");
    const id2 = !variant || variant === "carbon" ? "gemini-pro-orchestrator" : `gemini-pro-orchestrator-${variant}`;
    return { id: id2, effort: depth };
  }
  let id = raw.toLowerCase().replace(/\([^)]*\)/g, "").trim().replace(/\s+/g, "-").replace(/-(low|medium|high|xhigh|extra-high|max|minimal)$/, "");
  id = id.replace(/(claude-(?:opus|sonnet|haiku)-\d+)\.(\d+)/, "$1-$2");
  id = id.replace(/^gemini-4-(?=[a-z])/, "gemini-");
  return { id, effort: depth };
}
function formatYmd(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function dateRange(preset = DEFAULT_RANGE, now = Date.now(), custom = {}) {
  const end = new Date(now);
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  let resolvedPreset = RANGE_PRESETS.includes(preset) ? preset : DEFAULT_RANGE;
  let startMs;
  let endMs = now;
  if (resolvedPreset === "weeklyQuota") {
    startMs = Number.isFinite(custom.quotaStart) ? custom.quotaStart : null;
  } else if (resolvedPreset === "today") {
    startMs = +start;
  } else if (resolvedPreset === "24h") {
    startMs = now - DAY_DURATION_MS;
  } else if (resolvedPreset === "yesterday") {
    endMs = +start;
    start.setDate(start.getDate() - 1);
    startMs = +start;
  } else if (resolvedPreset === "week") {
    start.setDate(start.getDate() - (start.getDay() + 6) % 7);
    startMs = +start;
  } else if (resolvedPreset === "month") {
    start.setDate(1);
    startMs = +start;
  } else if (resolvedPreset === "30d") {
    start.setDate(start.getDate() - 29);
    startMs = +start;
  } else if (resolvedPreset === "custom") {
    const a = Date.parse(`${custom?.start || ""}T00:00:00`);
    const bDate = /* @__PURE__ */ new Date(`${custom?.end || ""}T00:00:00`);
    if (!Number.isFinite(a) || !Number.isFinite(+bDate)) {
      resolvedPreset = "7d";
      startMs = now - 7 * DAY_DURATION_MS;
    } else {
      bDate.setDate(bDate.getDate() + 1);
      if (a < +bDate) {
        startMs = a;
        endMs = +bDate;
      } else {
        const until = new Date(a);
        until.setDate(until.getDate() + 1);
        startMs = +/* @__PURE__ */ new Date(`${custom.end}T00:00:00`);
        endMs = +until;
      }
    }
  } else if (resolvedPreset === "all") {
    startMs = Number.isFinite(custom?.oldestTimestamp) ? custom.oldestTimestamp : 0;
  } else {
    startMs = now - 7 * DAY_DURATION_MS;
  }
  return {
    preset: resolvedPreset,
    start: startMs,
    end: endMs,
    startDate: startMs == null ? null : formatYmd(startMs),
    endDate: formatYmd(resolvedPreset === "custom" || resolvedPreset === "yesterday" ? Math.max(startMs, endMs - 1) : endMs),
    oldestTimestamp: Number.isFinite(custom?.oldestTimestamp) ? custom.oldestTimestamp : null
  };
}
function isBufferedTailFlush(outputTokens, streamingMs, durationMs) {
  return Boolean(
    durationMs > 0 && streamingMs != null && streamingMs < 1500 && streamingMs / durationMs < 0.06 && outputTokens >= 500
  );
}
function resolveRequestSpeed({ outputTokens, ttftMs, streamingMs, durationMs } = {}) {
  const outTok = Number.isFinite(outputTokens) ? outputTokens : 0;
  const resolvedDurationMs = durationMs != null ? durationMs : ttftMs != null && streamingMs != null ? ttftMs + streamingMs : null;
  const bufferedTail = isBufferedTailFlush(outTok, streamingMs, resolvedDurationMs);
  const isStreamed = Boolean(
    streamingMs != null && streamingMs >= 500 && outTok >= 20 && !bufferedTail
  );
  const tpsDurationMs = isStreamed ? streamingMs : resolvedDurationMs;
  const tps = tpsDurationMs != null && tpsDurationMs > 0 ? Number((outTok * 1e3 / tpsDurationMs).toFixed(1)) : null;
  const wholeTps = resolvedDurationMs != null && resolvedDurationMs > 0 ? Number((outTok * 1e3 / resolvedDurationMs).toFixed(1)) : null;
  const tpsMode = tps == null ? null : isStreamed ? "stream" : "whole";
  return { durationMs: resolvedDurationMs, tpsDurationMs, tps, wholeTps, tpsMode, isStreamed };
}
function isAuxiliaryRequest(r) {
  return Boolean(r && (r.kind === "compaction" || r.role === "compaction" || r.kind === "checkpoint" || r.role === "checkpoint"));
}
function robustPeakTps(rows, { minStreamMs = 3e3, minOutputTokens = 100, iqrFactor = 1.5, minSamplesForFence = 5 } = {}) {
  if (!Array.isArray(rows) || !rows.length) return null;
  const valid = [];
  for (const r of rows) {
    if (!r || isAuxiliaryRequest(r)) continue;
    const outTok = Number(r.outputTokens);
    if (!(outTok > 0)) continue;
    const fullDur = Number.isFinite(r.durationMs) && r.durationMs > 0 ? r.durationMs : r.ttftMs != null && r.streamingMs != null && r.ttftMs + r.streamingMs > 0 ? r.ttftMs + r.streamingMs : null;
    const bufferedTail = (r.tpsMode === "stream" || r.tpsMode == null && r.tpsDurationMs != null && r.streamingMs != null && r.tpsDurationMs === r.streamingMs) && isBufferedTailFlush(outTok, r.streamingMs, fullDur);
    const tpsMode = bufferedTail ? "whole" : r.tpsMode;
    const speedDur = bufferedTail ? fullDur : r.tpsDurationMs > 0 ? r.tpsDurationMs : fullDur;
    if (!(speedDur > 0)) continue;
    const wholeTps = Number.isFinite(r.wholeTps) && r.wholeTps > 0 ? r.wholeTps : fullDur > 0 ? Number((outTok * 1e3 / fullDur).toFixed(1)) : null;
    const tps = bufferedTail ? wholeTps : Number.isFinite(r.tps) ? r.tps : outTok * 1e3 / speedDur;
    if (!(tps > 0) || !Number.isFinite(tps)) continue;
    valid.push({ outputTokens: outTok, streamingMs: r.streamingMs, tpsMode, tps, wholeTps });
  }
  if (!valid.length) return null;
  const sustained = valid.filter(
    (r) => r.streamingMs != null && r.streamingMs >= minStreamMs && r.outputTokens >= minOutputTokens && r.tpsMode !== "whole"
  );
  const pool = sustained.length ? sustained : valid;
  const maxOf = (list) => {
    let peak = -Infinity;
    for (const item of list) if (item.tps > peak) peak = item.tps;
    return Number.isFinite(peak) ? peak : null;
  };
  if (pool.length < minSamplesForFence) return maxOf(pool);
  const sorted = pool.map((r) => r.tps).sort((a, b) => a - b);
  const quantile = (p) => {
    const pos = (sorted.length - 1) * p;
    const lo = Math.floor(pos);
    const hi = Math.ceil(pos);
    return lo === hi ? sorted[lo] : sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
  };
  const q1 = quantile(0.25);
  const q3 = quantile(0.75);
  const fence = Math.max(q3 + iqrFactor * (q3 - q1), q3 * 1.25);
  const accepted = pool.filter((r) => r.tps <= fence || r.wholeTps != null && r.wholeTps >= r.tps * 0.5);
  return accepted.length ? maxOf(accepted) : sorted.at(-1);
}
function summarizeRequests(requests, range, catalog = []) {
  const selected = requests.filter(
    (r) => Number.isFinite(r.timestampMs) && r.timestampMs >= range.start && r.timestampMs < range.end
  );
  const models = /* @__PURE__ */ new Map();
  const modelRows = /* @__PURE__ */ new Map();
  const emptyModel = (id) => ({
    id,
    requests: 0,
    success: 0,
    errors: 0,
    tokens: 0,
    inputTokens: 0,
    cacheReadTokens: 0,
    outputTokens: 0,
    cost: 0,
    priced: 0,
    output: 0,
    duration: 0,
    peakTps: null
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
    if (r.status === "success") {
      success++;
      m.success++;
    }
    if (r.status === "error") {
      errors++;
      m.errors++;
    }
    if (r.costUsd != null) {
      cost += r.costUsd;
      priced++;
      m.cost += r.costUsd;
      m.priced++;
    }
    if (!isAuxiliaryRequest(r)) {
      const fullDur = r.durationMs > 0 ? r.durationMs : r.ttftMs != null && r.streamingMs != null && r.ttftMs + r.streamingMs > 0 ? r.ttftMs + r.streamingMs : null;
      const bufferedTail = (r.tpsMode === "stream" || r.tpsMode == null && r.tpsDurationMs != null && r.streamingMs != null && r.tpsDurationMs === r.streamingMs) && isBufferedTailFlush(outTok, r.streamingMs, fullDur);
      const speedDur = bufferedTail ? fullDur : r.tpsDurationMs > 0 ? r.tpsDurationMs : fullDur;
      if (speedDur > 0 && outTok > 0) {
        m.output += outTok;
        m.duration += speedDur;
      }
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
    models: [...models.values()].map((m) => {
      const mIn = m.inputTokens + m.cacheReadTokens;
      const rows = modelRows.get(m.id);
      return {
        ...m,
        peakTps: rows ? robustPeakTps(rows) : null,
        cacheHitPercent: mIn > 0 ? Number((m.cacheReadTokens / mIn * 100).toFixed(1)) : null,
        cost: m.priced ? m.cost : null,
        avgTps: m.duration ? Number((m.output * 1e3 / m.duration).toFixed(1)) : null
      };
    }).sort((a, b) => b.tokens - a.tokens || a.id.localeCompare(b.id))
  };
}
function distributionModels(models, limit = 5) {
  const active = models.filter((model) => model.tokens > 0 || Number.isFinite(model.cost) && model.cost > 0);
  const entries = active.slice(0, limit).map((model) => ({
    id: model.id,
    tokens: model.tokens,
    cost: Number.isFinite(model.cost) ? model.cost : null
  }));
  const rest = active.slice(limit);
  const priced = rest.filter((model) => Number.isFinite(model.cost));
  if (rest.length) {
    entries.push({
      id: "__other__",
      tokens: rest.reduce((sum, model) => sum + model.tokens, 0),
      cost: priced.length ? priced.reduce((sum, model) => sum + model.cost, 0) : null
    });
  }
  return entries;
}
function projectIdentity(request) {
  const trimmedPath = String(request?.projectPath || "").trim().replace(/\\/g, "/");
  const rawPath = trimmedPath.length > 1 ? trimmedPath.replace(/\/+$/, "") : trimmedPath;
  const rawName = String(request?.projectName || "").trim();
  if (!rawPath && !rawName) {
    return { id: "__unassigned__", name: "", path: "", unassigned: true };
  }
  const name = rawName || rawPath.split("/").filter(Boolean).pop() || rawPath;
  const id = rawPath ? /^[a-zA-Z]:(?:\/|$)/.test(rawPath) ? rawPath.toLowerCase() : rawPath : name;
  return { id, name, path: rawPath, unassigned: false };
}
function summarizeProjects(requests = []) {
  const byProject = /* @__PURE__ */ new Map();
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
        _convIds: /* @__PURE__ */ new Set(),
        _activeDays: /* @__PURE__ */ new Set(),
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
    const convId = String(r.conversationId || "").trim();
    if (convId) entry._convIds.add(convId);
    if (Number.isFinite(r.timestampMs)) {
      if (entry.lastActiveMs == null || r.timestampMs > entry.lastActiveMs) entry.lastActiveMs = r.timestampMs;
      entry._activeDays.add(formatYmd(r.timestampMs));
    }
  }
  const list = [...byProject.values()];
  const nameCounts = /* @__PURE__ */ new Map();
  for (const entry of list) {
    if (entry.unassigned || !entry.name) continue;
    nameCounts.set(entry.name, (nameCounts.get(entry.name) || 0) + 1);
  }
  return list.map((entry) => {
    const totalIn = entry.inputTokens + entry.cacheReadTokens;
    let displayName = entry.name;
    if (!entry.unassigned && (nameCounts.get(entry.name) || 0) > 1 && entry.path) {
      const segs = entry.path.split("/").filter(Boolean);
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

// lib/analytics.mjs
var DASHBOARD_CACHE_TTL_MS = 0;
var DB_FILE_NAME_RE = /^[\w-]+\.db$/;
var DB_CACHE_VERSION = 3;
var DB_CACHE_FLUSH_INTERVAL_MS = 3e5;
var ARCHIVE_MEM_TTL_MS = 3e5;
var ARCHIVE_RETENTION_MS = 90 * 864e5;
var ARCHIVE_MAX_REQUESTS = 2e4;
function getDefaultAppDataDir() {
  return process.env.ANTIGRAVITY_APP_DATA_DIR || join2(homedir(), ".gemini", "antigravity");
}
function requestEvents(database, conversationId) {
  const projectName = database?.workspace?.name || "";
  const projectPath = database?.workspace?.path || "";
  const generations = (database?.generations || []).filter((g) => g.modelName || g.error || g.outputTokens);
  const knownExecutionEnum = generations.find((g) => g.executionModelEnum)?.executionModelEnum || null;
  const genEvents = generations.map((g) => {
    const times = g.stepIndices.map((index) => database.times.get(index)).filter(Boolean);
    const created = times.map((t) => t.createdMs).filter(Number.isFinite);
    const timestampMs = created.length ? Math.min(...created) : null;
    const role = g.role || (knownExecutionEnum && g.modelEnum ? g.modelEnum === knownExecutionEnum ? "execution" : "planner" : "");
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
      cacheHitPercent: g.inputTokens + g.cacheReadTokens > 0 ? Number((g.cacheReadTokens / (g.inputTokens + g.cacheReadTokens) * 100).toFixed(1)) : null,
      thinkingTokens: g.thinkingTokens,
      responseTokens: g.responseTokens,
      ttftMs: g.ttftMs,
      streamingMs: g.streamingMs,
      durationMs,
      tpsDurationMs,
      tps,
      wholeTps,
      tpsMode,
      error: g.error || "",
      status: g.error ? "error" : g.outputTokens > 0 ? "success" : "recorded",
      retries: g.retries,
      retryErrors: g.retryErrors || []
    };
  });
  const checkpointEvents = (database?.checkpointRequests || []).map((cp) => {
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
      role: isCompaction ? "compaction" : "checkpoint",
      kind: isCompaction ? "compaction" : "checkpoint",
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
      error: "",
      status: outputTokens > 0 ? "success" : "recorded",
      retries: 0,
      retryErrors: []
    };
  });
  if (!checkpointEvents.length) return genEvents;
  return genEvents.concat(checkpointEvents).sort((a, b) => (a.timestampMs || 0) - (b.timestampMs || 0) || (a.stepIndex ?? 0) - (b.stepIndex ?? 0));
}
var cache2 = null;
var fileEventsCache = /* @__PURE__ */ new Map();
var fileCacheKey = "";
var loadedDiskDirs = /* @__PURE__ */ new Set();
var diskDirtyDirs = /* @__PURE__ */ new Set();
var diskFlushAt = /* @__PURE__ */ new Map();
var archiveMemCache = /* @__PURE__ */ new Map();
function fileStamp(filePath) {
  try {
    const s = statSync2(filePath);
    return `${s.mtimeMs}:${s.size}`;
  } catch {
    return "";
  }
}
function dbStamp(dbPath) {
  return [dbPath, `${dbPath}-wal`].map(fileStamp).join("|");
}
function normalizeArchivedEvent(record) {
  if (!record) return record;
  const isStreamTimed = record.tpsMode === "stream" || record.tpsMode == null && record.tpsDurationMs != null && record.streamingMs != null && record.tpsDurationMs === record.streamingMs;
  if (!isStreamTimed) return record;
  const durationMs = record.durationMs != null ? record.durationMs : record.ttftMs != null && record.streamingMs != null ? record.ttftMs + record.streamingMs : null;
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
  const cachePath = join2(cacheDir, "db-events-cache.json");
  try {
    const parsed = JSON.parse(readFileSync(cachePath, "utf8"));
    if (parsed?.version !== DB_CACHE_VERSION || !parsed.files || typeof parsed.files !== "object") return;
    for (const [name, entry] of Object.entries(parsed.files)) {
      if (!DB_FILE_NAME_RE.test(name)) continue;
      if (typeof entry?.stamp !== "string" || !Array.isArray(entry?.events)) continue;
      let valid = true;
      const events = [];
      for (const r of entry.events) {
        if (!r || typeof r !== "object" || typeof r.id !== "string" || typeof r.conversationId !== "string" || !Array.isArray(r.retryErrors)) {
          valid = false;
          break;
        }
        events.push(normalizeArchivedEvent(r));
      }
      if (!valid) continue;
      fileEventsCache.set(join2(convDir, name), { stamp: entry.stamp, events });
    }
  } catch {
  }
}
function saveDbEventsCache(cacheDir, convDir, activeFileNames) {
  if (!cacheDir) return;
  const cachePath = join2(cacheDir, "db-events-cache.json");
  const files = {};
  for (const name of activeFileNames) {
    const entry = fileEventsCache.get(join2(convDir, name));
    if (entry) files[name] = entry;
  }
  try {
    atomicWriteFile(cachePath, JSON.stringify({ version: DB_CACHE_VERSION, files }), {
      encoding: "utf8",
      mode: 384,
      dirMode: 448
    });
    diskDirtyDirs.delete(cacheDir);
    diskFlushAt.set(cacheDir, Date.now());
  } catch {
  }
}
function mergeUsageArchive(cacheDir, parsedIds, liveEvents, now) {
  if (!cacheDir) return [];
  const path = join2(cacheDir, "usage-history-cache.json");
  let previous = "", archived = [];
  try {
    previous = readFileSync(path, "utf8");
    const records2 = JSON.parse(previous);
    if (Array.isArray(records2)) {
      archived = records2.filter((r) => r && typeof r.id === "string" && typeof r.conversationId === "string" && Array.isArray(r.retryErrors)).map(normalizeArchivedEvent);
    }
  } catch {
  }
  const cutoff = now - ARCHIVE_RETENTION_MS;
  const retained = archived.filter((r) => r.timestampMs >= cutoff && !parsedIds.has(r.conversationId));
  const records = liveEvents.filter((r) => r.timestampMs >= cutoff).concat(retained).sort((a, b) => (b.timestampMs || 0) - (a.timestampMs || 0)).slice(0, ARCHIVE_MAX_REQUESTS);
  const serialized = JSON.stringify(records);
  if ((previous || records.length) && previous !== serialized) {
    try {
      atomicWriteFile(path, serialized, {
        encoding: "utf8",
        mode: 384,
        dirMode: 448
      });
    } catch {
    }
  }
  return records.filter((r) => !parsedIds.has(r.conversationId));
}
function usageDashboard(appDataDir = getDefaultAppDataDir(), options = {}) {
  const resolvedAppDir = resolve(appDataDir || getDefaultAppDataDir());
  const cacheDir = options?.cacheDir ? resolve(options.cacheDir) : join2(resolvedAppDir, "plugin_data", "agy-usage-stats");
  const force = options?.force === true;
  const ttlMs = Number.isFinite(options?.maxAgeMs) && options.maxAgeMs >= 0 ? options.maxAgeMs : DASHBOARD_CACHE_TTL_MS;
  const cacheKey = `${resolvedAppDir}\0${cacheDir}`;
  if (!force && ttlMs > 0 && cache2?.key === cacheKey && Date.now() - cache2.at < ttlMs) {
    return cache2.value;
  }
  if (fileCacheKey !== cacheKey) {
    fileEventsCache.clear();
    loadedDiskDirs.clear();
    diskDirtyDirs.clear();
    diskFlushAt.clear();
    archiveMemCache.clear();
    fileCacheKey = cacheKey;
  }
  const convDir = join2(resolvedAppDir, "conversations");
  loadDbEventsCache(cacheDir, convDir);
  let files = [];
  try {
    files = readdirSync(convDir).filter((name) => DB_FILE_NAME_RE.test(name));
  } catch {
  }
  const dirActiveFiles = /* @__PURE__ */ new Set();
  let dirChanged = false;
  let dirParsedCount = 0;
  for (const file of files) {
    const databasePath = join2(convDir, file);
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
  const archivePath = join2(cacheDir, "usage-history-cache.json");
  const archiveStamp = fileStamp(archivePath);
  const memArchive = archiveMemCache.get(cacheDir);
  const archiveFresh = !force && !dirChanged && memArchive && memArchive.stamp === archiveStamp && nowMs - memArchive.at < ARCHIVE_MEM_TTL_MS;
  const dbCachePath = join2(cacheDir, "db-events-cache.json");
  if (diskDirtyDirs.has(cacheDir) && (files.length > 0 || existsSync2(dbCachePath)) && (dirChanged && force || dirParsedCount >= 10 || files.length === 0 || nowMs - (diskFlushAt.get(cacheDir) || 0) >= DB_CACHE_FLUSH_INTERVAL_MS)) {
    saveDbEventsCache(cacheDir, convDir, files);
  }
  if (archiveFresh && cache2?.key === cacheKey && cache2.value) {
    const value2 = { ...cache2.value, updatedAtMs: nowMs };
    cache2 = { key: cacheKey, at: nowMs, value: value2 };
    return value2;
  }
  const parsedIds = /* @__PURE__ */ new Set();
  const liveEvents = [];
  const unique = /* @__PURE__ */ new Map();
  for (const file of files) {
    const databasePath = join2(convDir, file);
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
  cache2 = { key: cacheKey, at: Date.now(), value };
  return value;
}

// lib/desktop-quota.mjs
import { spawn } from "node:child_process";
import { randomUUID as randomUUID2 } from "node:crypto";
import { closeSync, fstatSync, mkdtempSync, openSync, readFileSync as readFileSync2, readSync, rmSync, statSync as statSync3 } from "node:fs";
import http from "node:http";
import { homedir as homedir2, tmpdir } from "node:os";
import { isAbsolute, join as join3 } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

// lib/weekly-quota.mjs
var WEEK_MS = 7 * DAY_DURATION_MS;
function resetTimestamp(value) {
  if (typeof value === "string") return Date.parse(value);
  if (!value || value.seconds == null) return NaN;
  const seconds = Number(value.seconds);
  const nanos = Number(value.nanos ?? 0);
  if (!Number.isInteger(seconds) || !Number.isInteger(nanos) || nanos < 0 || nanos >= 1e9) return NaN;
  return seconds * 1e3 + Math.trunc(nanos / 1e6);
}
function parseGeminiWeeklyQuota(payload) {
  const groups = payload?.groups;
  if (!Array.isArray(groups)) return null;
  const resets = /* @__PURE__ */ new Set();
  let separateArgon = false;
  for (const group of groups) {
    if (!Array.isArray(group?.buckets)) continue;
    for (const bucket of group.buckets) {
      if (bucket?.window !== "weekly" || bucket.disabled === true) continue;
      if (bucket.bucketId === "gemini-weekly") resets.add(resetTimestamp(bucket.resetTime));
      if (bucket.bucketId === "argon-weekly") separateArgon = true;
    }
  }
  const [resetMs] = resets;
  return resets.size === 1 && Number.isFinite(resetMs) ? { resetMs, separateArgon } : null;
}
function isCurrentWeek(resetMs, now) {
  return Number.isFinite(resetMs) && resetMs > now && resetMs - WEEK_MS <= now;
}
function weeklyQuotaRange(snapshot, now, requests = []) {
  const resetMs = snapshot?.schedule?.resetMs;
  const weekStartMs = resetMs - WEEK_MS;
  const checkedAtMs = snapshot?.checkedAtMs ?? null;
  if (!isCurrentWeek(resetMs, now)) {
    return { quota: { status: snapshot ? "unavailable" : "loading", checkedAtMs }, requests: [], start: null };
  }
  let announcement;
  for (const event of snapshot.announcements ?? []) {
    if (event.announcedAtMs > (announcement?.announcedAtMs ?? weekStartMs) && event.announcedAtMs <= now) {
      announcement = event;
    }
  }
  const startMs = announcement?.announcedAtMs ?? weekStartMs;
  const selected = requests.filter((request) => {
    const time = request.timestampMs;
    if (!Number.isFinite(time) || time < startMs || time >= now) return false;
    const id = modelIdentity(request.model).id;
    return /^gemini(?:-|$)/.test(id) && !/^gemini-pro-orchestrator-gpt(?:-|$)/.test(id) && !(snapshot.schedule.separateArgon && /(?:^|-)argon(?:-|$)/.test(id));
  });
  const quota = { status: "ready", checkedAtMs, startMs, resetMs };
  if (announcement) quota.announcement = announcement;
  if (snapshot.announcements === null) quota.announcementUnavailable = true;
  return { quota, requests: selected, start: startMs };
}
function createQuotaReader(load, now = Date.now) {
  let snapshot;
  let pending;
  function get({ refresh = false, force = false } = {}) {
    if (pending) return pending;
    const time = now();
    const age = time - (snapshot?.checkedAtMs ?? -Infinity);
    const resetMs = snapshot?.schedule?.resetMs;
    const crossedReset = resetMs > snapshot?.checkedAtMs && resetMs <= time;
    const maxAge = refresh ? 3e3 : snapshot?.schedule ? 12e4 : 3e4;
    if (!force && !crossedReset && age >= 0 && age < maxAge) return Promise.resolve(snapshot);
    pending = Promise.resolve().then(load).catch(() => null).then((schedule) => {
      snapshot = { checkedAtMs: now(), schedule };
      return snapshot;
    }).finally(() => {
      pending = null;
    });
    return pending;
  }
  return {
    get,
    preview() {
      void get();
      return {
        snapshot: pending && !isCurrentWeek(snapshot?.schedule?.resetMs, now()) ? void 0 : snapshot,
        refreshing: Boolean(pending)
      };
    }
  };
}

// lib/desktop-quota.mjs
var QUOTA_PATH = "/exa.language_server_pb.LanguageServerService/RetrieveUserQuotaSummary";
var QUOTA_RESPONSE_LIMIT = 1024 * 1024;
function readAsarVersion(path) {
  const fd = openSync(path, "r");
  try {
    const prefix = Buffer.alloc(16);
    if (readSync(fd, prefix, 0, prefix.length, 0) !== prefix.length) return null;
    const size = fstatSync(fd).size;
    const dataStart = 8 + prefix.readUInt32LE(4);
    const indexSize = prefix.readUInt32LE(12);
    if (prefix.readUInt32LE(0) !== 4 || dataStart > size || indexSize < 2 || indexSize > 4 * 1024 * 1024 || prefix.length + indexSize > dataStart) return null;
    const index = Buffer.alloc(indexSize);
    if (readSync(fd, index, 0, index.length, prefix.length) !== index.length) return null;
    const entry = JSON.parse(index.toString())?.files?.["package.json"];
    if (!entry || entry.unpacked || !Number.isInteger(entry.size) || entry.size < 2 || entry.size > 64 * 1024 || typeof entry.offset !== "string" || !/^\d+$/.test(entry.offset)) return null;
    const offset = Number(entry.offset);
    if (!Number.isSafeInteger(offset) || offset > size - dataStart - entry.size) return null;
    const manifest = Buffer.alloc(entry.size);
    if (readSync(fd, manifest, 0, manifest.length, dataStart + offset) !== manifest.length) return null;
    const { name, version } = JSON.parse(manifest.toString());
    return name === "antigravity" && typeof version === "string" && /^\d+\.\d+\.\d+(?:\.\d+)?$/.test(version) ? version : null;
  } finally {
    closeSync(fd);
  }
}
function findWindowsDesktop(env, home) {
  const localRoot = env.LOCALAPPDATA || join3(home, "AppData", "Local");
  const roots = [[localRoot, "Programs"], [env.ProgramW6432], [env.ProgramFiles], [env["ProgramFiles(x86)"]]];
  for (const [root, subdir] of roots) {
    if (!root || !isAbsolute(root) || process.platform === "win32" && !/^[a-z]:[\\/]/i.test(root)) continue;
    const install = join3(root, subdir || "", "Antigravity");
    const resources = join3(install, "resources");
    const binary = join3(resources, "bin", "language_server.exe");
    try {
      if (!statSync3(binary).isFile() || !statSync3(join3(install, "Antigravity.exe")).isFile()) continue;
      const version = readAsarVersion(join3(resources, "app.asar"));
      if (version) return { binary, version };
    } catch {
    }
  }
  return null;
}
function findDesktop(platform, env, home) {
  if (platform === "win32") return findWindowsDesktop(env, home);
  if (platform !== "darwin") return null;
  for (const root of ["/Applications", join3(home, "Applications")]) {
    const contents = join3(root, "Antigravity.app", "Contents");
    const binary = join3(contents, "Resources", "bin", "language_server");
    try {
      if (!statSync3(binary).isFile()) continue;
      const plist = readFileSync2(join3(contents, "Info.plist"), "utf8");
      const version = /<key>CFBundleShortVersionString<\/key>\s*<string>(\d+\.\d+\.\d+(?:\.\d+)?)<\/string>/.exec(plist)?.[1];
      if (version) return { binary, version };
    } catch {
    }
  }
  return null;
}
function queryQuota(port, csrf, signal) {
  return new Promise((resolve4, reject) => {
    const agent = new http.Agent();
    const req = http.request({
      hostname: "127.0.0.1",
      port,
      path: QUOTA_PATH,
      method: "POST",
      agent,
      signal,
      headers: { "Content-Type": "application/json", "Connect-Protocol-Version": "1", "X-Codeium-Csrf-Token": csrf }
    }, (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        resolve4(null);
        return;
      }
      let size = 0;
      const chunks = [];
      res.on("data", (chunk) => {
        size += chunk.length;
        if (size > QUOTA_RESPONSE_LIMIT) req.destroy(new Error("Quota response too large"));
        else chunks.push(chunk);
      });
      res.once("error", reject);
      res.once("end", () => {
        try {
          resolve4(JSON.parse(Buffer.concat(chunks)));
        } catch (error) {
          reject(error);
        }
      });
    });
    req.once("close", () => agent.destroy());
    req.once("error", reject);
    req.end("{}");
  });
}
async function fetchDesktopQuota({ platform = process.platform, env = process.env, home = homedir2(), spawnProcess = spawn } = {}) {
  const desktop = findDesktop(platform, env, home);
  if (!desktop) return null;
  const windows = platform === "win32";
  const scratch = mkdtempSync(join3(tmpdir(), "agy-usage-quota-"));
  const csrf = randomUUID2();
  const lifetime = new AbortController();
  const timeout = setTimeout(() => lifetime.abort(), windows ? 12e3 : 8e3);
  let child;
  let closed;
  function stop(signal = "SIGKILL") {
    if (child?.pid) {
      try {
        if (!windows) process.kill(-child.pid, signal);
        else if (child.exitCode === null && child.signalCode === null) child.kill(signal);
      } catch {
      }
    }
  }
  function cleanScratch() {
    try {
      rmSync(scratch, { recursive: true, force: true, maxRetries: windows ? 3 : 0, retryDelay: 100 });
    } catch {
    }
  }
  function stopOnExit() {
    stop();
    cleanScratch();
  }
  const onTerm = () => stopOnSignal("SIGTERM");
  const onInt = () => stopOnSignal("SIGINT");
  function removeListeners() {
    process.removeListener("exit", stopOnExit);
    process.removeListener("SIGTERM", onTerm);
    process.removeListener("SIGINT", onInt);
  }
  function stopOnSignal(signal) {
    stopOnExit();
    removeListeners();
    process.kill(process.pid, signal);
  }
  process.once("exit", stopOnExit);
  process.once("SIGTERM", onTerm);
  process.once("SIGINT", onInt);
  try {
    child = spawnProcess(desktop.binary, [
      "--standalone",
      "--override_ide_name",
      "antigravity",
      "--subclient_type",
      "hub",
      "--override_ide_version",
      desktop.version,
      "--override_user_agent_name",
      "antigravity",
      "--https_server_port",
      "0",
      "--http_server_port",
      "0",
      "--csrf_token",
      csrf,
      "--app_data_dir",
      "antigravity",
      "--gemini_dir",
      scratch,
      "--api_server_url",
      "https://generativelanguage.googleapis.com",
      "--cloud_code_endpoint",
      "https://daily-cloudcode-pa.googleapis.com"
    ], {
      cwd: scratch,
      stdio: ["ignore", "pipe", "pipe"],
      detached: !windows,
      windowsHide: windows,
      env: { ...env, ANTIGRAVITY_GEMINI_DIR: scratch, ANTIGRAVITY_VSCODE_HOST: "1" }
    });
    child.once("error", () => lifetime.abort());
    closed = new Promise((resolve4) => child.once("close", () => {
      lifetime.abort();
      resolve4();
    }));
    let port;
    for (const stream of [child.stdout, child.stderr]) {
      let tail = "";
      stream.on("data", (chunk) => {
        const text = tail + chunk.toString();
        port ||= Number(/listening on \w+ port at (\d+) for HTTP(?=\s)/i.exec(text)?.[1]);
        if (/ANTIGRAVITY_OPEN_URL:/.test(text)) lifetime.abort();
        tail = text.slice(-128);
      });
    }
    while (!port && !lifetime.signal.aborted) await delay(100, void 0, { signal: lifetime.signal });
    if (!Number.isInteger(port) || port < 1 || port > 65535 || lifetime.signal.aborted) return null;
    const payload = await queryQuota(port, csrf, lifetime.signal);
    return parseGeminiWeeklyQuota(payload?.response ?? payload);
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
    lifetime.abort();
    stop("SIGTERM");
    if (closed) await Promise.race([closed, delay(400, void 0, { ref: false })]);
    stop();
    removeListeners();
    cleanScratch();
  }
}

// lib/pricing.mjs
import { existsSync as existsSync3, readFileSync as readFileSync3 } from "node:fs";
import { join as join4 } from "node:path";
var SOURCE = "https://aistudio.google.com/docs/pricing";
var PARTNER_SOURCE = "https://cloud.google.com/model-garden/partner-models/pricing";
var VERIFIED_AT = "2026-11-19";
var BASELINE = [
  { model: "gemini-carbon", input: 2, cache: 0.1, output: 10, until: "2026-12-01", next: { input: 4, cache: 0.2, output: 20 } },
  { model: "gemini-argon", input: 2, cache: 0.1, output: 10, until: "2026-12-01", next: { input: 4, cache: 0.2, output: 20 } },
  { model: "gemini-neon", input: 3, cache: 0.15, output: 15 },
  { model: "gemini-hydrogen", input: 1.5, cache: 0.075, output: 7.5 },
  { model: "gemini-helium", input: 1.5, cache: 0.075, output: 7.5, verifiedAt: "2026-12-19" }
].map((r) => ({ source: SOURCE, verifiedAt: VERIFIED_AT, ...r }));
var PARTNER_BASELINE = [
  { model: "claude-opus-5-5", input: 4, output: 20, cache: 0.2, cacheWrite: 5, cacheWriteTtl: "5m" },
  { model: "claude-sonnet-5-5", input: 2, output: 10, cache: 0.1, cacheWrite: 2.5, cacheWriteTtl: "5m" }
].map((r) => ({ ...r, source: PARTNER_SOURCE, verifiedAt: VERIFIED_AT }));
function modelKey(label) {
  return String(label || "").toLowerCase().replace(/\([^)]*\)/g, "").trim().replace(/\s+/g, "-").replace(/(claude-(?:opus|sonnet|haiku)-\d+)\.(\d+)/, "$1-$2");
}
function pricingKey(request) {
  const raw = String(request?.model || "").trim();
  if (/orchestrator/i.test(raw)) {
    if (request?.role === "execution" && /^orchestrator\b/i.test(raw)) return "gemini-hydrogen";
    const claude = raw.match(/claude[\s-]*(opus|sonnet|haiku)[\s-]*(\d+)[.-](\d+)/i);
    if (claude) return `claude-${claude[1].toLowerCase()}-${claude[2]}-${claude[3]}`;
    const gFlash = raw.match(/gemini[\s-]*(\d+(?:\.\d+)?)[\s-]*flash/i);
    if (gFlash) return `gemini-${gFlash[1]}-flash`;
    if (/helium/i.test(raw)) return "gemini-helium";
    if (/hydrogen/i.test(raw)) return "gemini-hydrogen";
    if (/neon/i.test(raw)) return "gemini-neon";
    if (/argon/i.test(raw)) return "gemini-argon";
    if (/carbon/i.test(raw)) return "gemini-carbon";
    if (request?.role === "execution") return "gemini-hydrogen";
    return "gemini-carbon";
  }
  return modelKey(raw);
}
function canonicalRateModel(model) {
  return String(model || "").replace(/^gemini-4-(?=[a-z])/, "gemini-");
}
function findRateByKey(key, rates) {
  let rate = rates.find((candidate) => key === candidate.model);
  if (!rate) {
    for (const candidate of rates) {
      if (key.startsWith(`${candidate.model}-`) && (!rate || candidate.model.length > rate.model.length)) {
        rate = candidate;
      }
    }
  }
  return rate || null;
}
function resolveRate(rate, { pricingMode = "standard", date } = {}) {
  if (!rate) return null;
  const day = date || (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
  const hasScheduled = Boolean(rate.until && rate.next);
  const standard = hasScheduled ? rate.next : rate;
  const promoActive = Boolean(hasScheduled && day < rate.until);
  const active = pricingMode === "standard" ? standard : hasScheduled && day >= rate.until ? rate.next : rate;
  return { active, standard, promo: hasScheduled ? rate : null, hasScheduled, promoActive, until: rate.until || null };
}
function estimateCost(request, rates, options = {}) {
  if (!request || !Array.isArray(rates) || !rates.length) return null;
  const key = pricingKey(request);
  let rate = findRateByKey(key, rates);
  if (!rate) {
    if (/^gemini-4-[a-z]/.test(key)) {
      rate = findRateByKey(`gemini-${key.slice("gemini-4-".length)}`, rates);
    } else if (/^gemini-(?!\d)[a-z]/.test(key)) {
      rate = findRateByKey(`gemini-4-${key.slice("gemini-".length)}`, rates);
    }
  }
  if (!rate) return null;
  const date = request.timestampMs ? new Date(request.timestampMs).toISOString().slice(0, 10) : options?.date;
  const pricingMode = options?.pricingMode === "standard" ? "standard" : "promo";
  const active = resolveRate(rate, { pricingMode, date })?.active;
  if (!active) return null;
  const finiteTokens = (value) => Number.isFinite(value) ? value : 0;
  const cost = (finiteTokens(request.inputTokens) * active.input + finiteTokens(request.cacheReadTokens) * active.cache + finiteTokens(request.outputTokens) * active.output) / 1e6;
  return Number.isFinite(cost) ? cost : null;
}
function stripStoragePrices(text) {
  return String(text || "").replace(/\$[\d.]+\s*\/\s*[\d,]+\s*tokens\s+per\s+hour\s*\(storage price\)(?:\s+(?:through|starting)\s+[A-Z][a-z]+\s+\d{1,2},\s+\d{4}\.?)?/gi, " ");
}
function cleanPricingCell(html) {
  return String(html || "").replace(/<\/?[a-z][^>]*>/gi, " ").replace(/&lt;/gi, "<").replace(/&gt;/gi, ">").replace(/&amp;/gi, "&").replace(/\s+/g, " ").trim();
}
function parseDollars(text) {
  return stripStoragePrices(text).match(/\$([\d.]+)/g)?.map((s) => Number(s.slice(1))) || [];
}
function parseOfficialPricing(markdown, date = (/* @__PURE__ */ new Date()).toISOString().slice(0, 10)) {
  const rates = [];
  for (const section of String(markdown || "").split(/^## /m).slice(1)) {
    const idMatch = section.match(/id="(gemini-[^"]+)"/i) || section.match(/^[^\n]*\{#(gemini-[^}\s]+)\}/i);
    const id = idMatch?.[1];
    if (!id || /image|live|tts|embedding|robotics|transcribe|omni|nano-banana|decision/.test(id)) continue;
    let inputChunk = "", outputChunk = "", cacheChunk = "", futureSource = "";
    const legacyStandard = section.split(/tab title="Standard"/)[1]?.split(/\{% \/tab %\}/)[0];
    if (legacyStandard) {
      const chunk = (label) => legacyStandard.split(new RegExp(`\\* ${label}[^\\n]*\\n`, "i"))[1]?.split(/\n\s*---/)[0] || "";
      inputChunk = chunk("Input price");
      outputChunk = chunk("Output price");
      cacheChunk = chunk("Context caching price");
      futureSource = inputChunk || legacyStandard;
    } else {
      const stdStart = section.search(/^Standard\s*$/m);
      if (stdStart < 0) continue;
      const standardBlock = section.slice(stdStart).split(/^(?:Batch|Flex|Priority)\s*$/m)[0];
      const table = standardBlock.match(/<table[\s\S]*?<\/table>/i)?.[0];
      if (!table) continue;
      const rows = [...table.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)].map(
        (m) => [...m[1].matchAll(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/gi)].map((c) => cleanPricingCell(c[1]))
      );
      const pick = (re) => rows.find((row) => row.length >= 2 && re.test(row[0]))?.at(-1) || "";
      inputChunk = pick(/^Input price/i);
      outputChunk = pick(/^Output price/i);
      cacheChunk = pick(/^Context caching price/i);
      futureSource = stripStoragePrices(inputChunk);
    }
    const input = parseDollars(inputChunk);
    const output = parseDollars(outputChunk);
    const cache3 = parseDollars(cacheChunk);
    if (!input.length || !output.length || !cache3.length) continue;
    const r = { model: id, input: input[0], output: output[0], cache: cache3[0], source: SOURCE, verifiedAt: date };
    const future = futureSource.match(/starting ([A-Z][a-z]+ \d{1,2}, \d{4})/i);
    if (future && input[1] != null && output[1] != null && cache3[1] != null) {
      const parsedUntil = /* @__PURE__ */ new Date(`${future[1]} 00:00:00 UTC`);
      if (Number.isFinite(parsedUntil.getTime())) {
        r.until = parsedUntil.toISOString().slice(0, 10);
        r.next = { input: input[1], output: output[1], cache: cache3[1] };
      }
    }
    if ([input, output, cache3].some((values) => values.length > (r.until ? 2 : 1))) continue;
    rates.push(r);
  }
  return rates;
}
function parsePartnerPricing(html, date = (/* @__PURE__ */ new Date()).toISOString().slice(0, 10)) {
  if (typeof html !== "string" || !html) return [];
  const matches = [];
  const re = />\s*(?:Claude\s+)?(Opus|Sonnet|Haiku)\s+(\d+(?:\.\d+)?)\s*</gi;
  let m;
  while ((m = re.exec(html)) !== null) {
    matches.push({ family: m[1].toLowerCase(), version: m[2].replace(/\./g, "-"), index: m.index });
  }
  const seen = /* @__PURE__ */ new Set();
  const rates = [];
  for (let i = 0; i < matches.length; i++) {
    const cur = matches[i];
    const id = `claude-${cur.family}-${cur.version}`;
    if (seen.has(id)) continue;
    const end = Math.min(i + 1 < matches.length ? matches[i + 1].index : html.length, cur.index + 6500);
    const text = html.slice(cur.index, end).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
    const input = Number(text.match(/\bInput\s*\$([\d.]+)/i)?.[1]);
    const output = Number(text.match(/\bOutput\s*\$([\d.]+)/i)?.[1]);
    const cache3 = Number(text.match(/\bCache\s+(?:Hit|Read)\s*\$([\d.]+)/i)?.[1]);
    const cacheWrite = Number(text.match(/\b5m\s+Cache\s+Write\s*\$([\d.]+)/i)?.[1]);
    if ([input, output, cache3].every(Number.isFinite)) {
      seen.add(id);
      rates.push({
        model: id,
        input,
        output,
        cache: cache3,
        ...Number.isFinite(cacheWrite) ? { cacheWrite, cacheWriteTtl: "5m" } : {},
        source: PARTNER_SOURCE,
        verifiedAt: date
      });
    }
  }
  return rates;
}
function createPricingStore(directory, { fetcher = globalThis.fetch, ttlMs = 24 * 60 * 60 * 1e3 } = {}) {
  const path = join4(directory, "pricing.json");
  const defaults = [...BASELINE, ...PARTNER_BASELINE];
  let inFlight = null;
  const get = () => {
    try {
      const data = JSON.parse(readFileSync3(path, "utf8"));
      if (Array.isArray(data.rates)) {
        return {
          ...data,
          rates: [...data.rates, ...defaults.filter((r) => !data.rates.some((p) => canonicalRateModel(p.model) === canonicalRateModel(r.model)))]
        };
      }
    } catch {
    }
    return { rates: defaults, checkedAt: VERIFIED_AT, source: SOURCE, status: "snapshot" };
  };
  const isFresh = (entry) => {
    if (!entry || entry.status !== "live") return false;
    const checkedMs = Date.parse(entry.checkedAt);
    return Number.isFinite(checkedMs) && Date.now() - checkedMs < ttlMs;
  };
  const isStale = () => !isFresh(get());
  const refresh = ({ force = false } = {}) => {
    const cached = get();
    if (!force && isFresh(cached)) return Promise.resolve(cached);
    if (inFlight) return inFlight;
    const run = (async () => {
      const [mainRes, partnerRes] = await Promise.allSettled([
        fetcher(SOURCE, { headers: { Accept: "text/markdown" }, signal: AbortSignal.timeout(1e4) }),
        fetcher(PARTNER_SOURCE, { signal: AbortSignal.timeout(8e3) })
      ]);
      if (mainRes.status !== "fulfilled" || !mainRes.value.ok) {
        throw new Error(`\u4EF7\u683C\u67E5\u8BE2\u5931\u8D25 (${mainRes.status === "fulfilled" ? mainRes.value.status : "network"})`);
      }
      const rates = parseOfficialPricing(await mainRes.value.text());
      if (!rates.length) throw new Error("\u5B98\u65B9\u4EF7\u683C\u9875\u9762\u683C\u5F0F\u5DF2\u53D8\u5316");
      let partnerRates = [];
      try {
        if (partnerRes.status === "fulfilled" && partnerRes.value.ok) {
          partnerRates = parsePartnerPricing(await partnerRes.value.text());
        }
      } catch {
      }
      const merged = [...rates, ...partnerRates.length ? partnerRates : get().rates.filter((r) => r.model.startsWith("claude-"))];
      const data = {
        rates: [...merged, ...defaults.filter((r) => !merged.some((p) => canonicalRateModel(p.model) === canonicalRateModel(r.model)))],
        checkedAt: (/* @__PURE__ */ new Date()).toISOString(),
        source: SOURCE,
        status: "live"
      };
      try {
        atomicWriteJson(path, data);
      } catch {
      }
      return data;
    })().finally(() => {
      if (inFlight === run) inFlight = null;
    });
    inFlight = run;
    return run;
  };
  const refreshSafe = (opts) => refresh(opts).catch(() => get());
  return { get, isStale, refresh, refreshSafe };
}
var DEFAULT_CNY_RATE = 6.7;
var FX_SOURCES = Object.freeze([
  "https://open.er-api.com/v6/latest/USD",
  "https://api.frankfurter.app/latest?from=USD&to=CNY"
]);
var FX_TIMEOUT_MS = 5e3;
var isValidFxRate = (val) => typeof val === "number" && Number.isFinite(val) && val >= 3 && val <= 15;
function parseExchangeRate(json) {
  if (!json || typeof json !== "object" || Array.isArray(json)) return null;
  if (json.result != null && json.result !== "success") return null;
  const val = json.rates?.CNY;
  return isValidFxRate(val) ? val : null;
}
function createExchangeRateStore(directory, { fetcher = globalThis.fetch, ttlMs = 24 * 60 * 60 * 1e3 } = {}) {
  const path = join4(directory, "fx-rate.json");
  let inFlight = null;
  let memoryFallback = null;
  const fallbackResult = () => ({ rate: DEFAULT_CNY_RATE, source: "fallback", updatedAt: null });
  const get = () => {
    if (existsSync3(path)) {
      try {
        const data = JSON.parse(readFileSync3(path, "utf8"));
        if (data && typeof data === "object" && isValidFxRate(data.usdToCny)) {
          const updatedAt = typeof data.updatedAt === "number" && Number.isFinite(data.updatedAt) && data.updatedAt > 0 ? data.updatedAt : null;
          const source = typeof data.source === "string" && data.source ? data.source : "cache";
          return { rate: data.usdToCny, source, updatedAt };
        }
      } catch {
      }
      return fallbackResult();
    }
    if (memoryFallback && isValidFxRate(memoryFallback.rate)) return { ...memoryFallback };
    return fallbackResult();
  };
  const isFresh = (entry) => typeof entry?.updatedAt === "number" && Number.isFinite(entry.updatedAt) && Date.now() - entry.updatedAt < ttlMs;
  const isStale = () => !isFresh(get());
  const save = (record) => {
    try {
      atomicWriteJson(path, record);
      memoryFallback = null;
    } catch {
      memoryFallback = { rate: record.usdToCny, source: record.source, updatedAt: record.updatedAt };
    }
  };
  const refresh = ({ force = false } = {}) => {
    const cached = get();
    if (!force && isFresh(cached)) return Promise.resolve(cached);
    if (inFlight) return inFlight;
    const run = (async () => {
      for (const url of FX_SOURCES) {
        try {
          const res = await fetcher(url, {
            headers: { Accept: "application/json" },
            signal: AbortSignal.timeout(FX_TIMEOUT_MS)
          });
          if (!res?.ok) continue;
          const json = typeof res.text === "function" ? JSON.parse(await res.text()) : typeof res.json === "function" ? await res.json() : null;
          const rate = parseExchangeRate(json);
          if (rate == null) continue;
          const updatedAt = Date.now();
          save({ usdToCny: rate, updatedAt, source: url });
          return { rate, source: url, updatedAt };
        } catch {
        }
      }
      return get();
    })().finally(() => {
      if (inFlight === run) inFlight = null;
    });
    inFlight = run;
    return run;
  };
  return { get, refresh, isStale };
}

// lib/preferences.mjs
import { existsSync as existsSync4, readFileSync as readFileSync4 } from "node:fs";
import { join as join5 } from "node:path";
var CURRENCIES = Object.freeze(["USD", "CNY"]);
var TOKEN_UNITS = Object.freeze(["compact", "zh"]);
var PRICING_MODES = Object.freeze(["standard", "promo"]);
var DEFAULT_PREFERENCES = Object.freeze({
  range: DEFAULT_RANGE,
  currency: "USD",
  tokenUnit: "compact",
  pricingMode: "standard"
});
var isValid = (key, value) => {
  if (key === "range") return RANGE_PRESETS.includes(value);
  if (key === "currency") return CURRENCIES.includes(value);
  if (key === "tokenUnit") return TOKEN_UNITS.includes(value);
  if (key === "pricingMode") return PRICING_MODES.includes(value);
  return false;
};
function normalizePreferences(raw = {}) {
  const input = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  return {
    range: isValid("range", input.range) ? input.range : DEFAULT_PREFERENCES.range,
    currency: isValid("currency", input.currency) ? input.currency : DEFAULT_PREFERENCES.currency,
    tokenUnit: isValid("tokenUnit", input.tokenUnit) ? input.tokenUnit : DEFAULT_PREFERENCES.tokenUnit,
    pricingMode: isValid("pricingMode", input.pricingMode) ? input.pricingMode : DEFAULT_PREFERENCES.pricingMode
  };
}
function createPreferencesStore(directory) {
  const filePath = join5(directory, "preferences.json");
  return {
    get() {
      try {
        if (!existsSync4(filePath)) return normalizePreferences();
        return normalizePreferences(JSON.parse(readFileSync4(filePath, "utf8")));
      } catch {
        return normalizePreferences();
      }
    },
    set(patch = {}) {
      if (!patch || typeof patch !== "object" || Array.isArray(patch)) {
        return this.get();
      }
      const next = { ...this.get() };
      let changed = false;
      for (const [key, value] of Object.entries(patch)) {
        if (isValid(key, value) && next[key] !== value) {
          next[key] = value;
          changed = true;
        }
      }
      if (changed || !existsSync4(filePath)) {
        atomicWriteJson(filePath, next);
      }
      return next;
    }
  };
}

// lib/overview.mjs
var HEATMAP_TOTAL_CELLS = 371;
var HEALTH_BUCKETS = 32;
var PROJECT_BUCKETS = 28;
var pad2 = (v) => String(v).padStart(2, "0");
var fmtDateShort = (d) => `${pad2(d.getMonth() + 1)}/${pad2(d.getDate())}`;
var fmtTimeShort = (d) => `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
var dayKey = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
function buildHeatmap(requests, range) {
  const rangeEnd = Number.isFinite(range.end) ? range.end : Date.now();
  const rangeStart = Number.isFinite(range.start) && range.start < rangeEnd ? range.start : rangeEnd - DAY_DURATION_MS;
  const spanMs = Math.max(6e4, rangeEnd - rangeStart);
  const spanDays = spanMs / DAY_DURATION_MS;
  const tokens = Array(HEATMAP_TOTAL_CELLS).fill(0);
  const reqCounts = Array(HEATMAP_TOTAL_CELLS).fill(0);
  const cost = Array(HEATMAP_TOTAL_CELLS).fill(0);
  const labels = Array(HEATMAP_TOTAL_CELLS).fill("");
  let ticks = [];
  let mode = "bucketed";
  if (spanDays >= 365) {
    mode = "daily";
    const dayTokens = /* @__PURE__ */ new Map();
    const dayReqs = /* @__PURE__ */ new Map();
    const dayCost = /* @__PURE__ */ new Map();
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
    ticks = [0, 91, 182, 273, 370].map((i) => {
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
      labels[i] = stepMs >= DAY_DURATION_MS ? dayKey(s) : showTime ? `${fmtDateShort(s)} ${fmtTimeShort(s)} - ${fmtTimeShort(e)}` : `${fmtDateShort(s)} ${fmtTimeShort(s)} - ${fmtDateShort(e)} ${fmtTimeShort(e)}`;
      cost[i] = Number(cost[i].toFixed(6));
    }
    ticks = [0, 92, 185, 278, 370].map((i) => {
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
  const entries = summary.models.filter((m) => m.requests > 0).slice(0, 8);
  const span = Math.max(1, range.end - range.start);
  const byModel = /* @__PURE__ */ new Map();
  for (const model of entries) {
    byModel.set(model.id, Array.from({ length: HEALTH_BUCKETS }, () => ({ good: 0, errors: 0, total: 0 })));
  }
  for (const r of summary.requests) {
    const id = modelIdentity(r.model).id;
    const buckets = byModel.get(id);
    if (!buckets) continue;
    const idx = Math.min(HEALTH_BUCKETS - 1, Math.max(0, Math.floor((r.timestampMs - range.start) / span * HEALTH_BUCKETS)));
    buckets[idx].total++;
    if (r.status === "success") buckets[idx].good++;
    if (r.status === "error") buckets[idx].errors++;
  }
  const overallTotal = summary.success + summary.errors;
  return {
    overallSuccessRate: overallTotal ? Math.round(summary.success / overallTotal * 100) : null,
    models: entries.map((model) => {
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
  const spanMs = Math.max(6e4, rangeEnd - rangeStart);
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
  const heatByProject = /* @__PURE__ */ new Map();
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
    items: projectStats.map((p) => {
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
          cost: heat.cost.map((v) => Number(v.toFixed(6)))
        }
      };
    })
  };
}
function buildOverviewPayload({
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
  const isQuota = effectivePrefs.range === "weeklyQuota";
  const quotaWindow = isQuota ? weeklyQuotaRange(quotaSnapshot, now) : null;
  const dashboard = quotaWindow && quotaWindow.quota.status !== "ready" ? null : usageDashboard(appDataDir, {
    cacheDir: dataDir,
    force: query.force === true,
    maxAgeMs: query.force === true ? 0 : void 0
  });
  const pricingState = pricingStore.get();
  const fxState = fxStore.get();
  const weekly = isQuota && dashboard ? weeklyQuotaRange(quotaSnapshot, now, dashboard.requests) : quotaWindow;
  const pricedRequests = (weekly?.requests ?? dashboard?.requests ?? []).map((r) => ({
    ...r,
    costUsd: estimateCost(r, pricingState.rates, { pricingMode: effectivePrefs.pricingMode })
  }));
  const validTimestamps = pricedRequests.map((r) => r.timestampMs).filter(Number.isFinite);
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
    ...weekly && { quota: weekly.quota },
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
    models: summary.models.filter((m) => m.requests > 0)
  };
}
var RANGE_LABELS = {
  "7d": "\u6700\u8FD1 7 \u5929",
  weeklyQuota: "\u672C\u8F6E\u989D\u5EA6\u5185",
  today: "\u4ECA\u5929",
  "24h": "\u6700\u8FD1 24 \u5C0F\u65F6",
  yesterday: "\u6628\u5929",
  week: "\u672C\u5468",
  month: "\u672C\u6708",
  "30d": "\u6700\u8FD1 30 \u5929",
  all: "\u5168\u90E8\u65F6\u95F4",
  custom: "\u81EA\u5B9A\u4E49\u65E5\u671F"
};
function formatTokenCount(value, unit) {
  if (value == null || !Number.isFinite(Number(value))) return "-";
  const v = Number(value);
  if (unit === "zh") {
    const strip = (s) => s.replace(/\.0+$|(\.\d*[1-9])0+$/, "$1");
    if (Math.abs(v) >= 1e8) return `${strip((v / 1e8).toFixed(2))}\u4EBF`;
    if (Math.abs(v) >= 1e4) return `${strip((v / 1e4).toFixed(Math.abs(v) >= 1e6 ? 1 : 2))}\u4E07`;
    return String(Math.round(v));
  }
  return new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 2 }).format(v);
}
function formatMoney(value, currency, fxRate) {
  if (value == null || !Number.isFinite(Number(value))) return "-";
  const isCny = currency === "CNY";
  const amt = isCny ? Number(value) * fxRate : Number(value);
  const abs = Math.abs(amt);
  return `${amt < 0 ? "-" : ""}${isCny ? "\xA5" : "$"}${abs.toFixed(abs !== 0 && abs < 0.01 ? 4 : 2)}`;
}
function formatOverviewTextSummary(payload) {
  const { prefs, fx, range, summary, models, quota } = payload;
  const label = RANGE_LABELS[range.preset] || range.preset;
  const title = `## \u7528\u91CF\u7EDF\u8BA1\u6982\u89C8\uFF08${label}\uFF09`;
  if (!summary) return `${title}
${quota?.status === "loading" ? "\u6B63\u5728\u83B7\u53D6 Gemini \u5468\u989D\u5EA6\u5468\u671F\u2026" : "\u6682\u65E0\u6CD5\u83B7\u53D6 Gemini \u5468\u989D\u5EA6\u5468\u671F\u3002"}`;
  const fmt = (ms) => new Date(ms).toLocaleString("zh-CN", { hour12: false });
  const rangeLines = quota ? [
    "- \u7EDF\u8BA1\u53E3\u5F84\uFF1A\u6309 Gemini \u5468\u989D\u5EA6\uFF0C\u53EA\u7EDF\u8BA1\u672C\u673A Gemini \u7528\u91CF\u3002",
    `- Gemini\uFF1A${fmt(quota.startMs)} \u8D77\uFF0C\u4E0B\u6B21\u5468\u91CD\u7F6E ${fmt(quota.resetMs)}`,
    quota.announcement ? `- \u8D77\u70B9\u6309[\u5B98\u65B9\u8865\u989D\u516C\u544A](${quota.announcement.sourceUrl})\u7684\u53D1\u5E03\u65F6\u95F4\u4F30\u7B97\uFF0C\u4E0D\u4EE3\u8868\u8D26\u53F7\u5B9E\u9645\u5230\u8D26\u65F6\u95F4\u3002` : quota.announcementUnavailable ? "- \u6682\u65E0\u6CD5\u67E5\u8BE2\u8865\u989D\u516C\u544A\uFF0C\u8D77\u70B9\u6309\u5E38\u89C4\u5468\u5468\u671F\u63A8\u7B97\u3002" : "- \u8D77\u70B9\u6309\u4E0B\u6B21\u5468\u91CD\u7F6E\u65F6\u95F4\u63A8\u7B97\u3002"
  ] : [`- \u7EDF\u8BA1\u8303\u56F4\uFF1A${range.startDate} \u81F3 ${range.endDate}`];
  const lines = [
    title,
    ...rangeLines,
    `- \u8BF7\u6C42\u6B21\u6570\uFF1A${summary.totalRequests}\uFF08\u6210\u529F ${summary.success}\uFF0C\u9519\u8BEF ${summary.errors}\uFF09`,
    `- \u7D2F\u8BA1 Token\uFF1A${formatTokenCount(summary.tokens, prefs.tokenUnit)}\uFF08\u8F93\u5165 ${formatTokenCount(summary.inputTokens + summary.cacheReadTokens, prefs.tokenUnit)} / \u8F93\u51FA ${formatTokenCount(summary.outputTokens, prefs.tokenUnit)}\uFF09`,
    `- \u7F13\u5B58\u547D\u4E2D\u7387\uFF1A${summary.cacheHitPercent == null ? "-" : `${summary.cacheHitPercent.toFixed(1)}%`}`,
    `- \u53C2\u8003\u8D39\u7528\uFF08${prefs.pricingMode === "promo" ? "\u9996\u53D1\u4F18\u60E0" : "\u6807\u51C6\u4EF7"} / ${prefs.currency}\uFF09\uFF1A${formatMoney(summary.cost, prefs.currency, fx.rate)}`
  ];
  if (models.length) {
    lines.push("- \u4E3B\u8981\u6A21\u578B\uFF1A");
    for (const m of models.slice(0, 3)) {
      lines.push(`  - ${m.id}\uFF1A${m.requests} \u6B21\uFF0C${formatTokenCount(m.tokens, prefs.tokenUnit)} Token\uFF0C${formatMoney(m.cost, prefs.currency, fx.rate)}`);
    }
  } else {
    lines.push("- \u6B64\u65F6\u95F4\u8303\u56F4\u5185\u6682\u65E0\u672C\u5730\u8BF7\u6C42\u8BB0\u5F55\u3002");
  }
  return lines.join("\n");
}

// lib/quota-announcements.mjs
var TIMELINE_URL = "https://antigravityreset.online/api/timeline.json";
var MAX_BYTES = 1024 * 1024;
function parseAnnouncements(payload) {
  if (payload?.schema_version !== "1.0" || !Array.isArray(payload.events)) return null;
  return payload.events.flatMap((event) => {
    if (event?.verification_status !== "verified" || !Array.isArray(event.audience) || !event.audience.includes("everyone") || !Array.isArray(event.models) || !event.models.some((model) => model === "Gemini" || model === "All models")) {
      return [];
    }
    const sourceUrl = event.source_url;
    const source = typeof sourceUrl === "string" && /^https:\/\/x\.com\/(antigravity|_mohansolo|_anshulr)\/status\/\d+$/i.exec(sourceUrl);
    const announcedAtMs = typeof event.announced_at === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(event.announced_at) ? Date.parse(event.announced_at) : NaN;
    if (!source || typeof event.author_handle !== "string" || event.author_handle.toLowerCase() !== `@${source[1].toLowerCase()}` || !Number.isFinite(announcedAtMs)) return [];
    return [{ announcedAtMs, sourceUrl }];
  });
}
async function fetchAnnouncements(fetcher) {
  const response = await fetcher(TIMELINE_URL, {
    headers: { Accept: "application/json" },
    credentials: "omit",
    redirect: "error",
    signal: AbortSignal.timeout(3e3)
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
  return parseAnnouncements(JSON.parse(Buffer.concat(chunks).toString("utf8")));
}
function createQuotaAnnouncementReader({ fetcher = globalThis.fetch, now = Date.now } = {}) {
  let events;
  let checkedAt = -Infinity;
  let pending;
  function get({ force = false } = {}) {
    if (pending) return pending;
    const age = now() - checkedAt;
    const maxAge = events === null ? 3e4 : 3e5;
    if (!force && age >= 0 && age < maxAge) return Promise.resolve(events);
    pending = fetchAnnouncements(fetcher).catch(() => null).then((value) => {
      checkedAt = now();
      events = value;
      return events;
    }).finally(() => {
      pending = null;
    });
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

// lib/updater.mjs
import { execFile, execFileSync } from "node:child_process";
import { createHash as createHash2 } from "node:crypto";
import { existsSync as existsSync6, mkdirSync as mkdirSync3, mkdtempSync as mkdtempSync2, readFileSync as readFileSync6, rmSync as rmSync3, writeFileSync as writeFileSync2 } from "node:fs";
import { tmpdir as tmpdir2 } from "node:os";
import { dirname as dirname2, isAbsolute as isAbsolute2, join as join7, posix, relative, resolve as resolve3, sep as sep2 } from "node:path";
import { pathToFileURL } from "node:url";
import { inflateRawSync } from "node:zlib";

// lib/installer.mjs
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { existsSync as existsSync5, mkdirSync as mkdirSync2, readFileSync as readFileSync5, rmSync as rmSync2 } from "node:fs";
import { homedir as homedir3 } from "node:os";
import { join as join6, resolve as resolve2 } from "node:path";
var PLUGIN_NAME = "agy-usage-stats";
var INSTALL_MANIFEST_FILE = ".agy-usage-stats-install.json";
var MIN_NODE_VERSION = [22, 13];
var RUNTIME_FILES = Object.freeze([
  "plugin.json",
  "mcp_config.json",
  "hooks.json",
  "README.md",
  "LICENSE",
  "assets/logo.svg",
  "rules/AGENTS.md",
  "dist/server.mjs",
  "dist/server-core.mjs",
  "dist/turn-duration-hook.mjs",
  "dist/usage-app.html",
  "lib/atomic-fs.mjs",
  "lib/installer.mjs",
  "scripts/uninstall.mjs"
]);
var CACHE_DATA_FILES = Object.freeze([
  "db-events-cache.json",
  "usage-history-cache.json",
  "fx-rate.json",
  "pricing.json",
  "update-check.json"
]);
var sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
var hasNonAscii = (value) => typeof value === "string" && /[^\x00-\x7f]/.test(value);
var isAsciiNodePath = (value) => typeof value === "string" && value.length > 0 && !/[^\x20-\x7e]/.test(value) && /(?:^|[\\/])node\.exe$/i.test(value);
function getEnvValue(env, name) {
  if (!env || typeof env !== "object") return "";
  if (typeof env[name] === "string") return env[name];
  const lower = name.toLowerCase();
  for (const [key, value] of Object.entries(env)) {
    if (key.toLowerCase() === lower && typeof value === "string") return value;
  }
  return "";
}
function parseNodeVersion(value) {
  const match = String(value || "").match(/v?(\d+)\.(\d+)(?:\.(\d+))?/i);
  return match ? [Number(match[1]), Number(match[2])] : null;
}
function isSupportedNodeVersion(value) {
  const version = parseNodeVersion(value);
  return Boolean(version && (version[0] > MIN_NODE_VERSION[0] || version[0] === MIN_NODE_VERSION[0] && version[1] >= MIN_NODE_VERSION[1]));
}
function defaultProbeNode(command) {
  if (typeof command !== "string" || !command.trim() || /[\r\n]/.test(command)) {
    return { exit: 1, version: "" };
  }
  let result;
  if (/\.(?:cmd|bat)$/i.test(command)) {
    if (command.includes('"')) return { exit: 1, version: "" };
    result = spawnSync(process.env.ComSpec || "cmd.exe", ["/d", "/s", "/c", `""${command}" --version"`], {
      encoding: "utf8",
      windowsHide: true,
      windowsVerbatimArguments: true,
      timeout: 5e3
    });
  } else {
    result = spawnSync(command, ["--version"], {
      encoding: "utf8",
      windowsHide: true,
      timeout: 5e3
    });
  }
  if (result.error) return { exit: 1, version: "" };
  return { exit: result.status ?? 1, version: `${result.stdout || ""}${result.stderr || ""}` };
}
function defaultFindNodeInPath(env) {
  const result = spawnSync("where.exe", ["node"], {
    encoding: "utf8",
    windowsHide: true,
    timeout: 5e3,
    ...env ? { env } : {}
  });
  if (result.error || result.status !== 0) return [];
  return String(result.stdout || "").split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
}
function probeSucceeded(result) {
  if (typeof result === "boolean") return result;
  if (typeof result === "number") return result === 0;
  if (result && typeof result === "object") {
    if ("ok" in result) return Boolean(result.ok);
    return Number(result.exit ?? result.status ?? result.exitCode) === 0;
  }
  return false;
}
function probeVersion(result) {
  if (typeof result === "string") return result;
  return String(result?.version ?? result?.stdout ?? "");
}
function resolveInstallPaths({ home = homedir3(), targetDir } = {}) {
  const resolvedHome = resolve2(home);
  const pluginDir = targetDir ? resolve2(targetDir) : join6(resolvedHome, ".gemini", "config", "plugins", PLUGIN_NAME);
  const dataDir = join6(resolvedHome, ".gemini", "antigravity", "plugin_data", PLUGIN_NAME);
  return { home: resolvedHome, pluginDir, dataDir };
}
function resolveWindowsNodeCommand({
  platform = process.platform,
  env = process.env,
  home = homedir3(),
  execPath = process.execPath,
  probeNode = defaultProbeNode,
  findNodeInPath = defaultFindNodeInPath
} = {}) {
  if (platform !== "win32") {
    return { patched: false, command: "node", reason: "non-windows" };
  }
  const appData = getEnvValue(env, "APPDATA");
  const userProfile = getEnvValue(env, "USERPROFILE");
  const sidecarPath = appData ? join6(appData, "Antigravity", "bin", "agy-node.cmd") : null;
  const nonAsciiTrigger = [home, userProfile, appData].some(hasNonAscii);
  let brokenAgyNodeTrigger = false;
  if (!nonAsciiTrigger && sidecarPath && existsSync5(sidecarPath)) {
    try {
      const res = probeNode(sidecarPath);
      const versionText = probeVersion(res).trim();
      brokenAgyNodeTrigger = !probeSucceeded(res) || versionText.length > 0 && !parseNodeVersion(versionText);
    } catch {
      brokenAgyNodeTrigger = true;
    }
  }
  if (!nonAsciiTrigger && !brokenAgyNodeTrigger) {
    return { patched: false, command: "node", reason: "not-needed" };
  }
  const trigger = nonAsciiTrigger ? "non-ascii-path" : "broken-agy-node";
  const candidates = [];
  const trimmedExec = typeof execPath === "string" ? execPath.trim() : "";
  if (isAsciiNodePath(trimmedExec)) candidates.push(trimmedExec);
  try {
    for (const raw of findNodeInPath(env) || []) {
      const candidate = typeof raw === "string" ? raw.trim() : "";
      if (isAsciiNodePath(candidate)) candidates.push(candidate);
    }
  } catch {
  }
  const seen = /* @__PURE__ */ new Set();
  for (const candidate of candidates) {
    const key = candidate.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    try {
      const res = probeNode(candidate);
      if (probeSucceeded(res) && isSupportedNodeVersion(probeVersion(res))) {
        return { patched: true, command: candidate, reason: "ascii-node", trigger };
      }
    } catch {
    }
  }
  return {
    patched: false,
    command: "node",
    reason: "node-not-found",
    trigger,
    warning: "\u68C0\u6D4B\u5230 Windows \u7528\u6237\u76EE\u5F55\u5305\u542B\u975E ASCII \u5B57\u7B26\u6216 Antigravity \u81EA\u5E26 agy-node.cmd \u65E0\u6CD5\u6B63\u5E38\u6267\u884C\uFF0C\u4F46\u672A\u627E\u5230\u53EF\u7528\u7684\u7EAF ASCII \u8DEF\u5F84 Node.js\uFF08>= 22.13\uFF09\u3002\u8BF7\u5C06 Node.js 22.13+ \u5B89\u88C5\u5230\u7EAF ASCII \u8DEF\u5F84\uFF08\u4F8B\u5982 C:\\Program Files\\nodejs\\\uFF09\u540E\u91CD\u65B0\u5B89\u88C5\u3002"
  };
}
function readJson(path) {
  return JSON.parse(readFileSync5(path, "utf8"));
}
function assertOwnedInstallDir(pluginDir) {
  if (!existsSync5(pluginDir)) return;
  const manifestPath = join6(pluginDir, "plugin.json");
  if (existsSync5(manifestPath)) {
    const manifest = readJson(manifestPath);
    if (manifest?.name !== PLUGIN_NAME) {
      throw new Error(`\u76EE\u6807\u76EE\u5F55\u5DF2\u5305\u542B\u5176\u4ED6\u63D2\u4EF6\uFF08${manifest?.name || "unknown"}\uFF09\uFF1A${pluginDir}`);
    }
    return;
  }
  const installMetaPath = join6(pluginDir, INSTALL_MANIFEST_FILE);
  if (existsSync5(installMetaPath)) {
    const meta = readJson(installMetaPath);
    if (meta?.name !== PLUGIN_NAME) {
      throw new Error(`\u76EE\u6807\u76EE\u5F55\u5DF2\u5305\u542B\u5176\u4ED6\u9879\u76EE\uFF1A${pluginDir}`);
    }
  }
}
function patchHooksConfigJson(rawText, nodeCommand) {
  if (!nodeCommand || nodeCommand === "node") {
    return typeof rawText === "string" ? rawText : Buffer.from(rawText).toString("utf8");
  }
  const text = typeof rawText === "string" ? rawText : Buffer.from(rawText).toString("utf8");
  const hooksConfig = JSON.parse(text);
  const patchHandler = (handler) => {
    if (handler && typeof handler.command === "string" && handler.command.startsWith("node ")) {
      handler.command = `"${nodeCommand}" ${handler.command.slice(5)}`;
    }
  };
  for (const spec of Object.values(hooksConfig || {})) {
    if (!spec || typeof spec !== "object") continue;
    for (const key of ["SessionStart", "PreInvocation", "PostInvocation", "Stop"]) {
      if (Array.isArray(spec[key])) spec[key].forEach(patchHandler);
    }
    for (const key of ["PreToolUse", "PostToolUse"]) {
      if (!Array.isArray(spec[key])) continue;
      for (const group of spec[key]) {
        if (Array.isArray(group?.hooks)) group.hooks.forEach(patchHandler);
      }
    }
  }
  return JSON.stringify(hooksConfig, null, 2) + "\n";
}
function installPlugin({
  source,
  home = homedir3(),
  targetDir,
  platform = process.platform,
  env = process.env,
  execPath = process.execPath,
  probeNode,
  findNodeInPath
} = {}) {
  const sourceDir = resolve2(source);
  const srcManifestPath = join6(sourceDir, "plugin.json");
  if (!existsSync5(srcManifestPath)) {
    throw new Error(`\u6E90\u76EE\u5F55\u7F3A\u5C11 plugin.json\uFF1A${sourceDir}`);
  }
  const srcManifest = readJson(srcManifestPath);
  if (srcManifest?.name !== PLUGIN_NAME) {
    throw new Error(`\u6E90\u76EE\u5F55\u63D2\u4EF6\u540D\u79F0\u4E0D\u5339\u914D\uFF1A${srcManifest?.name || "unknown"}`);
  }
  const version = String(srcManifest.version || "1.0.0");
  for (const rel of RUNTIME_FILES) {
    if (!existsSync5(join6(sourceDir, rel))) {
      throw new Error(`\u7F3A\u5C11\u8FD0\u884C\u6587\u4EF6\uFF1A${rel}\uFF08\u8BF7\u5148\u8FD0\u884C npm run build \u6216\u4F7F\u7528\u5B8C\u6574 Release \u5305\uFF09`);
    }
  }
  const { home: resolvedHome, pluginDir, dataDir } = resolveInstallPaths({ home, targetDir });
  assertOwnedInstallDir(pluginDir);
  const nodeRes = resolveWindowsNodeCommand({
    platform,
    env,
    home: resolvedHome,
    execPath,
    ...probeNode ? { probeNode } : {},
    ...findNodeInPath ? { findNodeInPath } : {}
  });
  const plannedWrites = RUNTIME_FILES.map((rel) => {
    const src = join6(sourceDir, rel);
    const dst = join6(pluginDir, rel);
    let nextBytes = readFileSync5(src);
    if (rel === "mcp_config.json" && nodeRes.patched) {
      const mcpConfig = JSON.parse(nextBytes.toString("utf8"));
      if (mcpConfig?.mcpServers?.["usage-stats"]) {
        mcpConfig.mcpServers["usage-stats"].command = nodeRes.command;
        nextBytes = Buffer.from(JSON.stringify(mcpConfig, null, 2) + "\n", "utf8");
      }
    } else if (rel === "hooks.json" && nodeRes.patched) {
      nextBytes = Buffer.from(patchHooksConfigJson(nextBytes, nodeRes.command), "utf8");
    }
    return { rel, dst, nextBytes };
  });
  const files = plannedWrites.map(({ rel, nextBytes }) => ({
    path: rel,
    sha256: sha256(nextBytes)
  }));
  const installManifest = {
    name: PLUGIN_NAME,
    version,
    installedAt: (/* @__PURE__ */ new Date()).toISOString(),
    nodeCommand: nodeRes.command,
    files
  };
  mkdirSync2(pluginDir, { recursive: true });
  const backups = [];
  const manifestDst = join6(pluginDir, INSTALL_MANIFEST_FILE);
  try {
    for (const item of plannedWrites) {
      const existed = existsSync5(item.dst);
      const prevBytes = existed ? readFileSync5(item.dst) : null;
      backups.push({ dst: item.dst, existed, prevBytes });
      atomicWriteFile(item.dst, item.nextBytes);
    }
    const manifestExisted = existsSync5(manifestDst);
    const manifestPrevBytes = manifestExisted ? readFileSync5(manifestDst) : null;
    backups.push({ dst: manifestDst, existed: manifestExisted, prevBytes: manifestPrevBytes });
    atomicWriteJson(manifestDst, installManifest);
    for (const file of files) {
      const actual = sha256(readFileSync5(join6(pluginDir, file.path)));
      if (actual !== file.sha256) {
        throw new Error(`\u5B89\u88C5\u540E\u6821\u9A8C\u5931\u8D25\uFF1A${file.path}`);
      }
    }
  } catch (err) {
    for (let i = backups.length - 1; i >= 0; i--) {
      const backup = backups[i];
      try {
        if (backup.existed && backup.prevBytes != null) {
          atomicWriteFile(backup.dst, backup.prevBytes);
        } else {
          rmSync2(backup.dst, { force: true });
        }
      } catch {
      }
    }
    throw err;
  }
  return {
    name: PLUGIN_NAME,
    version,
    destination: pluginDir,
    dataDir,
    nodeCommand: nodeRes.command,
    nodeReason: nodeRes.reason,
    ...nodeRes.warning ? { nodeWarning: nodeRes.warning } : {}
  };
}

// lib/updater.mjs
var DEFAULT_REPO = "melo7up/agy-usage-reply";
var DEFAULT_RELEASE_API_URL = `https://api.github.com/repos/${DEFAULT_REPO}/releases/latest`;
var UPDATE_CACHE_FILE = "update-check.json";
var DEFAULT_CHECK_TTL_MS = 6 * 60 * 60 * 1e3;
var ALLOWED_GITHUB_HOSTS = /* @__PURE__ */ new Set([
  "github.com",
  "api.github.com",
  "objects.githubusercontent.com",
  "release-assets.githubusercontent.com",
  "raw.githubusercontent.com",
  "codeload.github.com"
]);
var CHECK_TIMEOUT_MS = 15e3;
var DOWNLOAD_TIMEOUT_MS = 6e4;
var RETRY_DELAY_MS = 600;
var MAX_RELEASE_NOTES_CHARS = 4e3;
var MAX_API_BYTES = 2 * 1024 * 1024;
var MAX_ZIP_ENTRIES = 200;
var MAX_ZIP_TOTAL_BYTES = 32 * 1024 * 1024;
var MAX_DOWNLOAD_BYTES = 20 * 1024 * 1024;
var MAX_SHA_FILE_BYTES = 64 * 1024;
var CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) {
      c = c & 1 ? 3988292384 ^ c >>> 1 : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();
function crc32(bytes) {
  let crc = 4294967295;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 255] ^ crc >>> 8;
  }
  return (crc ^ 4294967295) >>> 0;
}
function sha256Hex(bytes) {
  return createHash2("sha256").update(bytes).digest("hex");
}
function truncateText(value, maxChars = MAX_RELEASE_NOTES_CHARS) {
  const text = typeof value === "string" ? value.trim() : "";
  if (text.length <= maxChars) return text;
  return `${text.slice(0, maxChars - 1)}\u2026`;
}
function parseSemver(raw) {
  if (typeof raw !== "string") return null;
  const cleaned = raw.trim().replace(/^[vV]/, "").split("+")[0];
  const match = cleaned.match(/^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/);
  if (!match) return null;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);
  if (![major, minor, patch].every(Number.isSafeInteger)) return null;
  const prerelease = match[4] ? match[4].split(".").map((part) => /^\d+$/.test(part) ? Number(part) : part) : [];
  return { major, minor, patch, prerelease, normalized: `${major}.${minor}.${patch}${match[4] ? `-${match[4]}` : ""}` };
}
function compareSemver(a, b) {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) return 0;
  if (pa.major !== pb.major) return pa.major > pb.major ? 1 : -1;
  if (pa.minor !== pb.minor) return pa.minor > pb.minor ? 1 : -1;
  if (pa.patch !== pb.patch) return pa.patch > pb.patch ? 1 : -1;
  const aPre = pa.prerelease;
  const bPre = pb.prerelease;
  if (aPre.length === 0 && bPre.length === 0) return 0;
  if (aPre.length === 0) return 1;
  if (bPre.length === 0) return -1;
  const len = Math.max(aPre.length, bPre.length);
  for (let i = 0; i < len; i++) {
    if (i >= aPre.length) return -1;
    if (i >= bPre.length) return 1;
    const ai = aPre[i];
    const bi = bPre[i];
    if (ai === bi) continue;
    const aNum = typeof ai === "number";
    const bNum = typeof bi === "number";
    if (aNum && bNum) return ai > bi ? 1 : -1;
    if (aNum) return -1;
    if (bNum) return 1;
    return String(ai) > String(bi) ? 1 : -1;
  }
  return 0;
}
function isNewerVersion(remote, current) {
  const pr = parseSemver(remote);
  const pc = parseSemver(current);
  if (!pr || !pc) return false;
  return compareSemver(pr.normalized, pc.normalized) > 0;
}
function parseSha256Text(text) {
  if (typeof text !== "string") return null;
  const trimmed = text.trim();
  if (!trimmed) return null;
  const prefixed = trimmed.match(/^sha256:([0-9a-fA-F]{64})$/);
  if (prefixed) return prefixed[1].toLowerCase();
  const line = trimmed.split(/\r?\n/)[0].trim();
  const match = line.match(/^([0-9a-fA-F]{64})(?:\s+\*?.+)?$/);
  return match ? match[1].toLowerCase() : null;
}
function getAllowedOrigin(releaseApiUrl) {
  if (!releaseApiUrl || releaseApiUrl === DEFAULT_RELEASE_API_URL) return null;
  try {
    return new URL(releaseApiUrl).origin;
  } catch {
    return null;
  }
}
function isAllowedDownloadUrl(rawUrl, { releaseApiUrl = DEFAULT_RELEASE_API_URL } = {}) {
  if (typeof rawUrl !== "string" || !rawUrl.trim()) return false;
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  const customOrigin = getAllowedOrigin(releaseApiUrl);
  if (customOrigin && parsed.origin === customOrigin && (parsed.protocol === "https:" || parsed.protocol === "http:")) {
    return true;
  }
  return parsed.protocol === "https:" && ALLOWED_GITHUB_HOSTS.has(parsed.hostname.toLowerCase());
}
function normalizeZipEntryName(rawName) {
  if (typeof rawName !== "string" || !rawName || rawName.includes("\0")) {
    throw new Error("\u538B\u7F29\u5305\u5305\u542B\u975E\u6CD5\u6587\u4EF6\u8DEF\u5F84");
  }
  const unixPath = rawName.replaceAll("\\", "/");
  if (unixPath.startsWith("/") || /^[A-Za-z]:/.test(unixPath)) {
    throw new Error(`\u538B\u7F29\u5305\u5305\u542B\u7EDD\u5BF9\u8DEF\u5F84\uFF1A${rawName}`);
  }
  const isDir = unixPath.endsWith("/");
  const normalized = posix.normalize(unixPath);
  if (normalized === ".." || normalized.startsWith("../") || normalized.includes("/../")) {
    throw new Error(`\u538B\u7F29\u5305\u5305\u542B\u8D8A\u754C\u8DEF\u5F84\uFF1A${rawName}`);
  }
  return { relPath: isDir ? normalized.replace(/\/+$/, "") : normalized, isDir };
}
function ensureInsideDir(baseDir, relPath) {
  const resolvedBase = resolve3(baseDir);
  const resolvedTarget = resolve3(resolvedBase, relPath);
  const rel = relative(resolvedBase, resolvedTarget);
  if (rel.startsWith("..") || isAbsolute2(rel)) {
    throw new Error(`\u538B\u7F29\u5305\u8DEF\u5F84\u8D8A\u754C\uFF1A${relPath}`);
  }
  if (resolvedTarget !== resolvedBase && !resolvedTarget.startsWith(resolvedBase + sep2)) {
    throw new Error(`\u538B\u7F29\u5305\u8DEF\u5F84\u8D8A\u754C\uFF1A${relPath}`);
  }
  return resolvedTarget;
}
function findEocdOffset(buf) {
  const minOffset = Math.max(0, buf.length - 65557);
  for (let i = buf.length - 22; i >= minOffset; i--) {
    if (buf.readUInt32LE(i) === 101010256) {
      return i;
    }
  }
  return -1;
}
function extractZipBuffer(zipBuffer, destDir) {
  const buf = Buffer.isBuffer(zipBuffer) ? zipBuffer : Buffer.from(zipBuffer);
  if (buf.length < 22) {
    throw new Error("\u66F4\u65B0\u5305\u4E0D\u662F\u6709\u6548\u7684 ZIP \u6587\u4EF6");
  }
  const eocdOffset = findEocdOffset(buf);
  if (eocdOffset < 0) {
    throw new Error("\u66F4\u65B0\u5305\u7F3A\u5C11 ZIP \u7ED3\u675F\u76EE\u5F55\u8BB0\u5F55");
  }
  const entryCount = buf.readUInt16LE(eocdOffset + 10);
  const cdSize = buf.readUInt32LE(eocdOffset + 12);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);
  if (entryCount === 0 || entryCount > MAX_ZIP_ENTRIES) {
    throw new Error(`\u66F4\u65B0\u5305\u6761\u76EE\u6570\u91CF\u5F02\u5E38\uFF08${entryCount}\uFF09`);
  }
  if (cdOffset + cdSize > buf.length) {
    throw new Error("\u66F4\u65B0\u5305\u4E2D\u592E\u76EE\u5F55\u5DF2\u635F\u574F");
  }
  const resolvedDest = resolve3(destDir);
  mkdirSync3(resolvedDest, { recursive: true });
  let cursor = cdOffset;
  let totalBytes = 0;
  const topDirs = /* @__PURE__ */ new Set();
  let hasRootPluginJson = false;
  for (let i = 0; i < entryCount; i++) {
    if (cursor + 46 > buf.length || buf.readUInt32LE(cursor) !== 33639248) {
      throw new Error("\u66F4\u65B0\u5305\u4E2D\u592E\u76EE\u5F55\u6761\u76EE\u5DF2\u635F\u574F");
    }
    const method = buf.readUInt16LE(cursor + 10);
    const expectedCrc = buf.readUInt32LE(cursor + 16);
    const compSize = buf.readUInt32LE(cursor + 20);
    const uncompSize = buf.readUInt32LE(cursor + 24);
    const nameLen = buf.readUInt16LE(cursor + 28);
    const extraLen = buf.readUInt16LE(cursor + 30);
    const commentLen = buf.readUInt16LE(cursor + 32);
    const localHeaderOffset = buf.readUInt32LE(cursor + 42);
    const nameEnd = cursor + 46 + nameLen;
    if (nameEnd > buf.length) {
      throw new Error("\u66F4\u65B0\u5305\u6587\u4EF6\u540D\u5B57\u6BB5\u8D8A\u754C");
    }
    const rawName = buf.subarray(cursor + 46, nameEnd).toString("utf8");
    cursor = nameEnd + extraLen + commentLen;
    const { relPath, isDir } = normalizeZipEntryName(rawName);
    if (!relPath || relPath === ".") continue;
    const segments = relPath.split("/").filter(Boolean);
    if (segments.length === 1 && relPath === "plugin.json" && !isDir) {
      hasRootPluginJson = true;
    } else if (segments.length > 0) {
      topDirs.add(segments[0]);
    }
    const outPath = ensureInsideDir(resolvedDest, relPath);
    if (isDir) {
      mkdirSync3(outPath, { recursive: true });
      continue;
    }
    if (localHeaderOffset + 30 > buf.length || buf.readUInt32LE(localHeaderOffset) !== 67324752) {
      throw new Error(`\u66F4\u65B0\u5305\u672C\u5730\u6587\u4EF6\u5934\u635F\u574F\uFF1A${rawName}`);
    }
    const localNameLen = buf.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = buf.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compSize;
    if (dataEnd > buf.length) {
      throw new Error(`\u66F4\u65B0\u5305\u6570\u636E\u6BB5\u8D8A\u754C\uFF1A${rawName}`);
    }
    if (totalBytes + uncompSize > MAX_ZIP_TOTAL_BYTES) {
      throw new Error("\u66F4\u65B0\u5305\u89E3\u538B\u4F53\u79EF\u8D85\u8FC7\u5B89\u5168\u4E0A\u9650");
    }
    const compBytes = buf.subarray(dataStart, dataEnd);
    let fileBytes;
    if (method === 0) {
      fileBytes = compBytes;
    } else if (method === 8) {
      fileBytes = inflateRawSync(compBytes, { maxOutputLength: MAX_ZIP_TOTAL_BYTES - totalBytes + 1 });
    } else {
      throw new Error(`\u4E0D\u652F\u6301\u7684 ZIP \u538B\u7F29\u65B9\u5F0F\uFF08${method}\uFF09\uFF1A${rawName}`);
    }
    if (fileBytes.length !== uncompSize) {
      throw new Error(`\u66F4\u65B0\u5305\u6587\u4EF6\u5927\u5C0F\u6821\u9A8C\u5931\u8D25\uFF1A${rawName}`);
    }
    const actualCrc = crc32(fileBytes);
    if (actualCrc !== expectedCrc) {
      throw new Error(`\u66F4\u65B0\u5305 CRC32 \u6821\u9A8C\u5931\u8D25\uFF1A${rawName}`);
    }
    totalBytes += fileBytes.length;
    mkdirSync3(dirname2(outPath), { recursive: true });
    writeFileSync2(outPath, fileBytes);
  }
  if (hasRootPluginJson) {
    return resolvedDest;
  }
  if (topDirs.size === 1) {
    const candidate = join7(resolvedDest, [...topDirs][0]);
    if (existsSync6(join7(candidate, "plugin.json"))) {
      return candidate;
    }
  }
  throw new Error("\u66F4\u65B0\u5305\u4E2D\u672A\u627E\u5230\u6709\u6548\u7684 plugin.json");
}
function inspectInstallTarget(pluginDir) {
  if (!pluginDir) {
    return { canSelfUpdate: false, reason: "unmanaged-dir" };
  }
  const resolved = resolve3(pluginDir);
  if (existsSync6(join7(resolved, ".git"))) {
    return { canSelfUpdate: false, reason: "dev-repo" };
  }
  try {
    const manifestPath = join7(resolved, "plugin.json");
    const installMetaPath = join7(resolved, INSTALL_MANIFEST_FILE);
    if (!existsSync6(manifestPath) || !existsSync6(installMetaPath)) {
      return { canSelfUpdate: false, reason: "unmanaged-dir" };
    }
    const manifest = JSON.parse(readFileSync6(manifestPath, "utf8"));
    const installMeta = JSON.parse(readFileSync6(installMetaPath, "utf8"));
    if (manifest?.name !== PLUGIN_NAME || installMeta?.name !== PLUGIN_NAME) {
      return { canSelfUpdate: false, reason: "unmanaged-dir" };
    }
    return { canSelfUpdate: true, reason: null };
  } catch {
    return { canSelfUpdate: false, reason: "unmanaged-dir" };
  }
}
function selectReleaseAssets(assets) {
  if (!Array.isArray(assets) || assets.length === 0) {
    return { assetName: null, assetUrl: null, assetSize: null, sha256AssetUrl: null, assetDigest: null };
  }
  const zipAssets = assets.filter((a) => typeof a?.name === "string" && /\.zip$/i.test(a.name) && typeof a?.browser_download_url === "string");
  const preferredZip = zipAssets.find((a) => /^agy-usage-stats-v.*\.zip$/i.test(a.name)) || (zipAssets.length === 1 ? zipAssets[0] : null);
  if (!preferredZip) {
    return { assetName: null, assetUrl: null, assetSize: null, sha256AssetUrl: null, assetDigest: null };
  }
  const shaName = `${preferredZip.name}.sha256`;
  const shaAsset = assets.find((a) => typeof a?.name === "string" && a.name === shaName && typeof a?.browser_download_url === "string");
  const assetDigest = parseSha256Text(preferredZip.digest);
  const size = Number(preferredZip.size);
  return {
    assetName: preferredZip.name,
    assetUrl: preferredZip.browser_download_url,
    assetSize: Number.isFinite(size) && size >= 0 ? size : null,
    sha256AssetUrl: shaAsset?.browser_download_url || null,
    assetDigest
  };
}
async function readResponseBufferWithLimit(res, maxBytes) {
  const contentLength = Number(res.headers?.get?.("content-length"));
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    throw new Error("\u4E0B\u8F7D\u6587\u4EF6\u4F53\u79EF\u8D85\u8FC7\u5B89\u5168\u4E0A\u9650");
  }
  if (typeof res.arrayBuffer === "function") {
    const ab = await res.arrayBuffer();
    const buf2 = Buffer.from(ab);
    if (buf2.length > maxBytes) {
      throw new Error("\u4E0B\u8F7D\u6587\u4EF6\u4F53\u79EF\u8D85\u8FC7\u5B89\u5168\u4E0A\u9650");
    }
    return buf2;
  }
  const text = await res.text();
  const buf = Buffer.from(text, "utf8");
  if (buf.length > maxBytes) {
    throw new Error("\u4E0B\u8F7D\u6587\u4EF6\u4F53\u79EF\u8D85\u8FC7\u5B89\u5168\u4E0A\u9650");
  }
  return buf;
}
function extractErrorCode(err) {
  let cur = err;
  for (let i = 0; i < 4 && cur; i++) {
    if (typeof cur.code === "string" && cur.code.trim()) return cur.code.trim();
    cur = cur.cause;
  }
  return "";
}
function isTimeoutError(err) {
  let cur = err;
  for (let i = 0; i < 4 && cur; i++) {
    const name = String(cur?.name || "");
    const msg = String(cur?.message || "");
    const code = String(cur?.code || "");
    if (name === "TimeoutError" || name === "AbortError" || code === "UND_ERR_CONNECT_TIMEOUT" || code === "UND_ERR_HEADERS_TIMEOUT" || code === "ETIMEDOUT" || /timeout|timed?\s*out|aborted/i.test(msg)) {
      return true;
    }
    cur = cur.cause;
  }
  return false;
}
function formatNetworkError(err, fallback = "\u7F51\u7EDC\u8BF7\u6C42\u5931\u8D25\uFF0C\u8BF7\u68C0\u67E5\u7F51\u7EDC\u8FDE\u63A5\u540E\u91CD\u8BD5") {
  if (isTimeoutError(err)) {
    return `${fallback}\uFF08\u8BF7\u6C42\u8D85\u65F6\uFF0C\u8BF7\u68C0\u67E5\u7F51\u7EDC\u6216\u4EE3\u7406\u8BBE\u7F6E\u540E\u91CD\u8BD5\uFF0C\u4E5F\u53EF\u70B9\u51FB\u300C\u67E5\u770B Release\u300D\u624B\u52A8\u4E0B\u8F7D\uFF09`;
  }
  const code = extractErrorCode(err);
  const msg = String(err?.message || "").trim();
  if (code) {
    return `${fallback}\uFF08\u7F51\u7EDC\u8FDE\u63A5\u5931\u8D25\uFF1A${code}\uFF09`;
  }
  if (/^fetch failed$/i.test(msg)) {
    return `${fallback}\uFF08\u7F51\u7EDC\u8FDE\u63A5\u5931\u8D25\uFF0C\u8BF7\u68C0\u67E5\u7F51\u7EDC\u6216\u4EE3\u7406\u8BBE\u7F6E\uFF09`;
  }
  return msg || fallback;
}
function normalizeProxyUrl(raw, defaultScheme = "http") {
  const s = String(raw || "").trim();
  if (!s) return null;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) return s;
  return `${defaultScheme}://${s}`;
}
function parseMacScutilProxy(output = "") {
  const text = String(output || "");
  if (!text) return null;
  const field = (name) => {
    const m = text.match(new RegExp(`^\\s*${name}\\s*:\\s*(.+?)\\s*$`, "m"));
    return m ? m[1].trim() : "";
  };
  if (field("HTTPSEnable") === "1") {
    const host = field("HTTPSProxy");
    const port = field("HTTPSPort");
    if (host && port) return normalizeProxyUrl(`${host}:${port}`, "http");
  }
  if (field("HTTPEnable") === "1") {
    const host = field("HTTPProxy");
    const port = field("HTTPPort");
    if (host && port) return normalizeProxyUrl(`${host}:${port}`, "http");
  }
  if (field("SOCKSEnable") === "1") {
    const host = field("SOCKSProxy");
    const port = field("SOCKSPort");
    if (host && port) return normalizeProxyUrl(`${host}:${port}`, "socks5h");
  }
  return null;
}
function parseWindowsRegProxy(output = "") {
  const text = String(output || "");
  if (!text) return null;
  const enableMatch = text.match(/ProxyEnable\s+REG_DWORD\s+0x([0-9a-fA-F]+)/i);
  if (!enableMatch || parseInt(enableMatch[1], 16) !== 1) return null;
  const serverMatch = text.match(/ProxyServer\s+REG_SZ\s+(.+)/i);
  const rawServer = serverMatch ? serverMatch[1].trim() : "";
  if (!rawServer) return null;
  if (!rawServer.includes("=")) {
    return normalizeProxyUrl(rawServer, "http");
  }
  const map = /* @__PURE__ */ new Map();
  for (const part of rawServer.split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim().toLowerCase();
    const val = part.slice(idx + 1).trim();
    if (val) map.set(key, val);
  }
  if (map.has("https")) return normalizeProxyUrl(map.get("https"), "http");
  if (map.has("http")) return normalizeProxyUrl(map.get("http"), "http");
  if (map.has("socks")) return normalizeProxyUrl(map.get("socks"), "socks5h");
  return null;
}
function detectSystemProxy({ platform = process.platform, env = process.env } = {}) {
  for (const key of ["HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy", "ALL_PROXY", "all_proxy"]) {
    const val = typeof env?.[key] === "string" ? env[key].trim() : "";
    if (val) return val;
  }
  try {
    if (platform === "darwin") {
      const out = execFileSync("scutil", ["--proxy"], { encoding: "utf8", timeout: 2e3 });
      return parseMacScutilProxy(out);
    }
    if (platform === "win32") {
      const out = execFileSync(
        "reg.exe",
        ["query", "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings"],
        { encoding: "utf8", timeout: 2e3, windowsHide: true }
      );
      return parseWindowsRegProxy(out);
    }
  } catch {
  }
  return null;
}
function execFileAsync(command, args, options = {}) {
  return new Promise((resolvePromise, rejectPromise) => {
    execFile(command, args, options, (err, stdout, stderr) => {
      if (err) {
        if (stderr && !err.stderr) err.stderr = stderr;
        rejectPromise(err);
      } else {
        resolvePromise({ stdout: String(stdout || ""), stderr: String(stderr || "") });
      }
    });
  });
}
async function defaultNativeDownloader({
  url,
  headers = {},
  timeoutMs = DOWNLOAD_TIMEOUT_MS,
  maxBytes = MAX_DOWNLOAD_BYTES,
  allowHttp = false,
  platform = process.platform,
  env = process.env
} = {}) {
  const tempRoot = mkdtempSync2(join7(tmpdir2(), "agy-usage-dl-"));
  const outFile = join7(tempRoot, "payload.bin");
  const timeoutSec = Math.max(5, Math.ceil(timeoutMs / 1e3));
  const proxy = detectSystemProxy({ platform, env });
  const userAgent = headers["User-Agent"] || headers["user-agent"] || PLUGIN_NAME;
  const protoList = allowHttp ? "=http,https" : "=https";
  const curlBin = platform === "win32" ? "curl.exe" : "curl";
  const curlArgs = [
    "-fLsS",
    "--http1.1",
    "--proto",
    protoList,
    "--proto-redir",
    protoList,
    "--max-redirs",
    "5",
    "--connect-timeout",
    "15",
    "--max-time",
    String(timeoutSec),
    "--max-filesize",
    String(maxBytes),
    "-A",
    userAgent
  ];
  for (const [key, value] of Object.entries(headers || {})) {
    if (/^(?:user-agent|if-none-match)$/i.test(key) || value == null || value === "") continue;
    curlArgs.push("-H", `${key}: ${value}`);
  }
  if (proxy) {
    curlArgs.push("--proxy", proxy);
  }
  curlArgs.push("-w", "\n%{url_effective}", "-o", outFile, url);
  let lastErr = null;
  try {
    try {
      const { stdout } = await execFileAsync(curlBin, curlArgs, {
        encoding: "utf8",
        timeout: timeoutMs + 5e3,
        windowsHide: true
      });
      const buffer = readFileSync6(outFile);
      if (buffer.length > maxBytes) {
        throw new Error("\u4E0B\u8F7D\u6587\u4EF6\u4F53\u79EF\u8D85\u8FC7\u5B89\u5168\u4E0A\u9650");
      }
      const lines = stdout.trim().split(/\r?\n/).filter(Boolean);
      const effectiveUrl = lines.length ? lines[lines.length - 1].trim() : url;
      return {
        ok: true,
        status: 200,
        url: effectiveUrl || url,
        headers: { get: () => null },
        arrayBuffer: async () => buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength),
        text: async () => buffer.toString("utf8")
      };
    } catch (err) {
      lastErr = err;
    }
    if (platform === "win32") {
      try {
        const psScript = [
          "$ErrorActionPreference = 'Stop'",
          "[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12",
          "$headers = @{}",
          "if ($env:AGY_DL_UA) { $headers['User-Agent'] = $env:AGY_DL_UA }",
          "if ($env:AGY_DL_ACCEPT) { $headers['Accept'] = $env:AGY_DL_ACCEPT }",
          "Invoke-WebRequest -UseBasicParsing -Uri $env:AGY_DL_URL -OutFile $env:AGY_DL_OUT -Headers $headers -TimeoutSec ([int]$env:AGY_DL_TIMEOUT_SEC)"
        ].join("; ");
        await execFileAsync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", psScript], {
          encoding: "utf8",
          timeout: timeoutMs + 5e3,
          windowsHide: true,
          env: {
            ...env,
            AGY_DL_URL: url,
            AGY_DL_OUT: outFile,
            AGY_DL_UA: userAgent,
            AGY_DL_ACCEPT: headers.Accept || headers.accept || "",
            AGY_DL_TIMEOUT_SEC: String(timeoutSec)
          }
        });
        const buffer = readFileSync6(outFile);
        if (buffer.length > maxBytes) {
          throw new Error("\u4E0B\u8F7D\u6587\u4EF6\u4F53\u79EF\u8D85\u8FC7\u5B89\u5168\u4E0A\u9650");
        }
        return {
          ok: true,
          status: 200,
          url,
          headers: { get: () => null },
          arrayBuffer: async () => buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength),
          text: async () => buffer.toString("utf8")
        };
      } catch (psErr) {
        lastErr = psErr || lastErr;
      }
    }
    throw lastErr || new Error("\u539F\u751F\u4E0B\u8F7D\u901A\u9053\u4E0D\u53EF\u7528");
  } finally {
    try {
      rmSync3(tempRoot, { recursive: true, force: true });
    } catch {
    }
  }
}
var sleep = (ms) => new Promise((resolve4) => {
  const timer = setTimeout(resolve4, ms);
  timer.unref?.();
});
async function fetchWithRetry(fetcher, url, init = {}, { attempts = 2, timeoutMs = CHECK_TIMEOUT_MS, retryDelayMs = RETRY_DELAY_MS } = {}) {
  let lastErr = null;
  for (let i = 0; i < attempts; i++) {
    try {
      const headers = i > 0 ? { ...init.headers || {}, Connection: "close" } : init.headers;
      const res = await fetcher(url, {
        ...init,
        ...headers ? { headers } : {},
        signal: AbortSignal.timeout(timeoutMs)
      });
      if (res && typeof res.status === "number" && res.status >= 500 && i < attempts - 1) {
        if (retryDelayMs > 0) await sleep(retryDelayMs);
        continue;
      }
      return res;
    } catch (err) {
      lastErr = err;
      if (i < attempts - 1) {
        if (retryDelayMs > 0) await sleep(retryDelayMs);
        continue;
      }
    }
  }
  throw lastErr;
}
function createUpdateStore({
  dataDir,
  pluginDir,
  currentVersion = "1.0.0",
  offline = false,
  releaseApiUrl = DEFAULT_RELEASE_API_URL,
  fetcher = globalThis.fetch,
  nativeDownloader,
  ttlMs = DEFAULT_CHECK_TTL_MS,
  checkTimeoutMs = CHECK_TIMEOUT_MS,
  downloadTimeoutMs = DOWNLOAD_TIMEOUT_MS,
  retryDelayMs = RETRY_DELAY_MS,
  platform = process.platform,
  env = process.env,
  home,
  execPath
} = {}) {
  const activeNativeDownloader = nativeDownloader === void 0 ? fetcher === globalThis.fetch ? defaultNativeDownloader : null : nativeDownloader;
  const allowHttpForCustom = Boolean(releaseApiUrl && releaseApiUrl !== DEFAULT_RELEASE_API_URL);
  const requestWithFallback = async (url, init = {}, { attempts = 2, timeoutMs = CHECK_TIMEOUT_MS, maxBytes = MAX_DOWNLOAD_BYTES } = {}) => {
    try {
      return await fetchWithRetry(fetcher, url, init, { attempts, timeoutMs, retryDelayMs });
    } catch (fetchErr) {
      if (typeof activeNativeDownloader === "function") {
        try {
          return await activeNativeDownloader({
            url,
            headers: init.headers || {},
            timeoutMs,
            maxBytes,
            allowHttp: allowHttpForCustom,
            platform,
            env
          });
        } catch {
          throw fetchErr;
        }
      }
      throw fetchErr;
    }
  };
  const cachePath = join7(dataDir, UPDATE_CACHE_FILE);
  let inFlightCheck = null;
  let inFlightApply = null;
  let isChecking = false;
  let isUpdating = false;
  let appliedVersion = null;
  let lastError = null;
  let lastStatus = offline ? "offline" : "idle";
  const readCache = () => {
    try {
      if (!existsSync6(cachePath)) return {};
      const parsed = JSON.parse(readFileSync6(cachePath, "utf8"));
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  };
  const writeCache = (record) => {
    try {
      atomicWriteJson(cachePath, record);
    } catch {
    }
  };
  const hasValidAsset = (cache3) => {
    if (!cache3?.assetUrl || !isAllowedDownloadUrl(cache3.assetUrl, { releaseApiUrl })) return false;
    const hasShaAsset = Boolean(cache3.sha256AssetUrl && isAllowedDownloadUrl(cache3.sha256AssetUrl, { releaseApiUrl }));
    const hasDigest = Boolean(parseSha256Text(cache3.assetDigest));
    return hasShaAsset || hasDigest;
  };
  const getState = () => {
    const cache3 = readCache();
    const latestVersion = parseSemver(cache3.latestVersion)?.normalized || null;
    const normCurrent = parseSemver(currentVersion)?.normalized || String(currentVersion || "1.0.0");
    const hasUpdate = Boolean(latestVersion && isNewerVersion(latestVersion, normCurrent) && latestVersion !== appliedVersion);
    const dismissedVersion = typeof cache3.dismissedVersion === "string" && cache3.dismissedVersion ? cache3.dismissedVersion : null;
    const isDismissed = Boolean(hasUpdate && dismissedVersion && latestVersion === dismissedVersion);
    const targetInfo = inspectInstallTarget(pluginDir);
    const hasAsset = hasValidAsset(cache3);
    let cannotUpdateReason = null;
    if (offline) cannotUpdateReason = "offline";
    else if (!targetInfo.canSelfUpdate) cannotUpdateReason = targetInfo.reason;
    else if (hasUpdate && !hasAsset) cannotUpdateReason = "missing-asset";
    let status = lastStatus;
    if (appliedVersion) status = "applied";
    else if (isUpdating) status = "updating";
    else if (isChecking) status = "checking";
    else if (offline) status = "offline";
    else if (lastError) status = "error";
    else if (hasUpdate) status = "available";
    else if (cache3.checkedAt) status = "up-to-date";
    return {
      currentVersion: normCurrent,
      latestVersion,
      hasUpdate,
      dismissedVersion,
      isDismissed,
      releaseName: typeof cache3.releaseName === "string" && cache3.releaseName ? cache3.releaseName : null,
      releaseNotes: truncateText(cache3.releaseNotes),
      releaseUrl: typeof cache3.releaseUrl === "string" && cache3.releaseUrl ? cache3.releaseUrl : null,
      publishedAt: typeof cache3.publishedAt === "string" && cache3.publishedAt ? cache3.publishedAt : null,
      assetName: typeof cache3.assetName === "string" && cache3.assetName ? cache3.assetName : null,
      assetSize: Number.isFinite(Number(cache3.assetSize)) ? Number(cache3.assetSize) : null,
      hasAsset,
      canSelfUpdate: targetInfo.canSelfUpdate,
      cannotUpdateReason,
      checkedAt: typeof cache3.checkedAt === "string" && cache3.checkedAt ? cache3.checkedAt : null,
      status,
      appliedVersion,
      requiresRestart: Boolean(appliedVersion),
      error: lastError
    };
  };
  const isStale = (maxAgeMs = ttlMs) => {
    const cache3 = readCache();
    const checkedMs = Date.parse(cache3.checkedAt || "");
    const effectiveTtl = Number.isFinite(maxAgeMs) && maxAgeMs >= 0 ? maxAgeMs : ttlMs;
    return !Number.isFinite(checkedMs) || Date.now() - checkedMs >= effectiveTtl;
  };
  const dismissVersion = (version) => {
    const cache3 = readCache();
    const normalized = typeof version === "string" && version.trim() ? parseSemver(version)?.normalized || version.trim() : null;
    writeCache({ ...cache3, dismissedVersion: normalized });
    return getState();
  };
  const check = async ({ force = false, maxAgeMs } = {}) => {
    if (offline) {
      lastStatus = "offline";
      lastError = null;
      return getState();
    }
    if (!force && !isStale(maxAgeMs)) {
      return getState();
    }
    if (inFlightCheck) return inFlightCheck;
    const run = (async () => {
      isChecking = true;
      lastError = null;
      const prev = readCache();
      try {
        const headers = {
          Accept: "application/vnd.github+json",
          "User-Agent": `${PLUGIN_NAME}/${currentVersion}`,
          "X-GitHub-Api-Version": "2022-11-28"
        };
        if (prev.etag && prev.latestVersion) {
          headers["If-None-Match"] = prev.etag;
        }
        const res = await requestWithFallback(releaseApiUrl, { headers }, {
          attempts: 2,
          timeoutMs: checkTimeoutMs,
          maxBytes: MAX_API_BYTES
        });
        const checkedAt = (/* @__PURE__ */ new Date()).toISOString();
        if (res.status === 304) {
          writeCache({ ...prev, checkedAt });
          lastStatus = isNewerVersion(prev.latestVersion, currentVersion) ? "available" : "up-to-date";
          isChecking = false;
          return getState();
        }
        if (res.status === 404) {
          writeCache({
            ...prev,
            latestVersion: parseSemver(currentVersion)?.normalized || String(currentVersion),
            releaseName: null,
            releaseNotes: "",
            releaseUrl: null,
            publishedAt: null,
            assetName: null,
            assetUrl: null,
            assetSize: null,
            sha256AssetUrl: null,
            assetDigest: null,
            etag: null,
            checkedAt
          });
          lastStatus = "up-to-date";
          isChecking = false;
          return getState();
        }
        if (res.status === 403 || res.status === 429) {
          lastError = "GitHub API \u8BF7\u6C42\u9891\u7387\u53D7\u9650\uFF0C\u8BF7\u7A0D\u540E\u518D\u8BD5";
          lastStatus = "error";
          throw new Error(lastError);
        }
        if (!res.ok) {
          lastError = `\u68C0\u67E5\u66F4\u65B0\u5931\u8D25\uFF08HTTP ${res.status}\uFF09`;
          lastStatus = "error";
          throw new Error(lastError);
        }
        const data = typeof res.text === "function" ? JSON.parse(await res.text()) : await res.json();
        if (data?.draft || data?.prerelease) {
          writeCache({
            ...prev,
            checkedAt,
            etag: res.headers?.get?.("etag") || prev.etag || null
          });
          lastStatus = isNewerVersion(prev.latestVersion, currentVersion) ? "available" : "up-to-date";
          isChecking = false;
          return getState();
        }
        const parsedTag = parseSemver(data?.tag_name || "");
        if (!parsedTag) {
          lastError = "\u8FDC\u7AEF Release \u7248\u672C\u53F7\u683C\u5F0F\u65E0\u6548";
          lastStatus = "error";
          throw new Error(lastError);
        }
        const assets = selectReleaseAssets(data?.assets);
        const etag = res.headers?.get?.("etag") || null;
        writeCache({
          ...prev,
          latestVersion: parsedTag.normalized,
          releaseName: typeof data?.name === "string" && data.name.trim() ? data.name.trim() : `v${parsedTag.normalized}`,
          releaseNotes: truncateText(data?.body || ""),
          releaseUrl: typeof data?.html_url === "string" ? data.html_url : null,
          publishedAt: typeof data?.published_at === "string" ? data.published_at : null,
          assetName: assets.assetName,
          assetUrl: assets.assetUrl,
          assetSize: assets.assetSize,
          sha256AssetUrl: assets.sha256AssetUrl,
          assetDigest: assets.assetDigest,
          etag,
          checkedAt
        });
        lastStatus = isNewerVersion(parsedTag.normalized, currentVersion) ? "available" : "up-to-date";
        isChecking = false;
        return getState();
      } catch (err) {
        if (!lastError) {
          lastError = formatNetworkError(err, "\u68C0\u67E5\u66F4\u65B0\u5931\u8D25\uFF0C\u8BF7\u68C0\u67E5\u7F51\u7EDC\u8FDE\u63A5");
        }
        lastStatus = "error";
        throw new Error(lastError);
      } finally {
        isChecking = false;
        if (inFlightCheck === run) inFlightCheck = null;
      }
    })();
    inFlightCheck = run;
    return run;
  };
  const checkSafe = (opts) => check(opts).catch(() => getState());
  const applyUpdate = async ({ expectedVersion, onBeforeWrite } = {}) => {
    if (inFlightApply) return inFlightApply;
    const normExpected = expectedVersion ? parseSemver(expectedVersion)?.normalized || expectedVersion : null;
    if (appliedVersion && (!normExpected || normExpected === appliedVersion)) {
      return getState();
    }
    const run = (async () => {
      isUpdating = true;
      lastError = null;
      let tempRoot = null;
      try {
        if (offline) {
          throw new Error("\u5F53\u524D\u5904\u4E8E\u79BB\u7EBF\u6A21\u5F0F\uFF0C\u65E0\u6CD5\u4E0B\u8F7D\u66F4\u65B0");
        }
        const targetInfo = inspectInstallTarget(pluginDir);
        if (!targetInfo.canSelfUpdate) {
          throw new Error(targetInfo.reason === "dev-repo" ? "\u5F53\u524D\u8FD0\u884C\u4E8E\u6E90\u7801\u5F00\u53D1\u76EE\u5F55\uFF0C\u8BF7\u4F7F\u7528 git pull \u66F4\u65B0" : "\u5F53\u524D\u63D2\u4EF6\u76EE\u5F55\u7F3A\u5C11\u5B89\u88C5\u6E05\u5355\uFF0C\u8BF7\u624B\u52A8\u4E0B\u8F7D Release \u5305\u66F4\u65B0");
        }
        const cache3 = readCache();
        const state = getState();
        if (!state.hasUpdate || !state.latestVersion) {
          throw new Error("\u5F53\u524D\u6CA1\u6709\u53EF\u5B89\u88C5\u7684\u65B0\u7248\u672C");
        }
        if (normExpected && state.latestVersion !== normExpected) {
          throw new Error(`\u76EE\u6807\u7248\u672C\u5DF2\u53D8\u5316\uFF08\u671F\u671B v${normExpected}\uFF0C\u5F53\u524D\u6700\u65B0 v${state.latestVersion}\uFF09`);
        }
        if (!state.hasAsset || !cache3.assetUrl) {
          throw new Error("\u8BE5 Release \u7F3A\u5C11\u5B89\u88C5\u5305\u6216 SHA-256 \u6821\u9A8C\u4FE1\u606F");
        }
        if (!isAllowedDownloadUrl(cache3.assetUrl, { releaseApiUrl })) {
          throw new Error("\u66F4\u65B0\u5305\u4E0B\u8F7D\u5730\u5740\u4E0D\u5728\u53D7\u4FE1\u4EFB\u7684\u57DF\u540D\u767D\u540D\u5355\u5185");
        }
        let zipRes;
        try {
          zipRes = await requestWithFallback(cache3.assetUrl, {
            headers: { "User-Agent": `${PLUGIN_NAME}/${currentVersion}` }
          }, {
            attempts: 2,
            timeoutMs: downloadTimeoutMs,
            maxBytes: MAX_DOWNLOAD_BYTES
          });
        } catch (err) {
          throw new Error(formatNetworkError(err, "\u4E0B\u8F7D\u66F4\u65B0\u5305\u5931\u8D25"));
        }
        if (!zipRes.ok) {
          throw new Error(`\u4E0B\u8F7D\u66F4\u65B0\u5305\u5931\u8D25\uFF08HTTP ${zipRes.status}\uFF09`);
        }
        if (zipRes.url && !isAllowedDownloadUrl(zipRes.url, { releaseApiUrl })) {
          throw new Error("\u66F4\u65B0\u5305\u91CD\u5B9A\u5411\u76EE\u6807\u4E0D\u5728\u53D7\u4FE1\u4EFB\u7684\u57DF\u540D\u767D\u540D\u5355\u5185");
        }
        const zipBuffer = await readResponseBufferWithLimit(zipRes, MAX_DOWNLOAD_BYTES);
        const shaFromDigest = parseSha256Text(cache3.assetDigest);
        let shaFromAsset = null;
        if (cache3.sha256AssetUrl) {
          if (!isAllowedDownloadUrl(cache3.sha256AssetUrl, { releaseApiUrl })) {
            throw new Error("\u6821\u9A8C\u6587\u4EF6\u4E0B\u8F7D\u5730\u5740\u4E0D\u5728\u53D7\u4FE1\u4EFB\u7684\u57DF\u540D\u767D\u540D\u5355\u5185");
          }
          try {
            const shaRes = await requestWithFallback(cache3.sha256AssetUrl, {
              headers: { "User-Agent": `${PLUGIN_NAME}/${currentVersion}` }
            }, {
              attempts: 2,
              timeoutMs: checkTimeoutMs,
              maxBytes: MAX_SHA_FILE_BYTES
            });
            if (!shaRes.ok) {
              if (!shaFromDigest) {
                throw new Error(`\u4E0B\u8F7D\u6821\u9A8C\u6587\u4EF6\u5931\u8D25\uFF08HTTP ${shaRes.status}\uFF09`);
              }
            } else {
              if (shaRes.url && !isAllowedDownloadUrl(shaRes.url, { releaseApiUrl })) {
                throw new Error("\u6821\u9A8C\u6587\u4EF6\u91CD\u5B9A\u5411\u76EE\u6807\u4E0D\u5728\u53D7\u4FE1\u4EFB\u7684\u57DF\u540D\u767D\u540D\u5355\u5185");
              }
              const shaBuf = await readResponseBufferWithLimit(shaRes, MAX_SHA_FILE_BYTES);
              shaFromAsset = parseSha256Text(shaBuf.toString("utf8"));
              if (!shaFromAsset && !shaFromDigest) {
                throw new Error("\u6821\u9A8C\u6587\u4EF6\u5185\u5BB9\u683C\u5F0F\u65E0\u6548");
              }
            }
          } catch (err) {
            if (!shaFromDigest) {
              throw new Error(formatNetworkError(err, "\u4E0B\u8F7D\u6821\u9A8C\u6587\u4EF6\u5931\u8D25"));
            }
          }
        }
        if (shaFromAsset && shaFromDigest && shaFromAsset !== shaFromDigest) {
          throw new Error("Release \u6821\u9A8C\u6587\u4EF6\u4E0E GitHub \u6458\u8981\u4E0D\u4E00\u81F4\uFF0C\u5DF2\u4E2D\u6B62\u66F4\u65B0");
        }
        const expectedSha = shaFromAsset || shaFromDigest;
        if (!expectedSha) {
          throw new Error("\u7F3A\u5C11\u6709\u6548\u7684 SHA-256 \u6821\u9A8C\u6458\u8981\uFF0C\u5DF2\u4E2D\u6B62\u66F4\u65B0");
        }
        const actualSha = sha256Hex(zipBuffer);
        if (actualSha !== expectedSha) {
          throw new Error("\u66F4\u65B0\u5305 SHA-256 \u6821\u9A8C\u4E0D\u5339\u914D\uFF0C\u5DF2\u4E2D\u6B62\u66F4\u65B0");
        }
        tempRoot = mkdtempSync2(join7(tmpdir2(), "agy-usage-update-"));
        const extractedRoot = extractZipBuffer(zipBuffer, tempRoot);
        const extractedManifest = JSON.parse(readFileSync6(join7(extractedRoot, "plugin.json"), "utf8"));
        if (extractedManifest?.name !== PLUGIN_NAME) {
          throw new Error("\u66F4\u65B0\u5305\u63D2\u4EF6\u540D\u79F0\u4E0D\u5339\u914D");
        }
        const extractedVersion = parseSemver(extractedManifest?.version || "")?.normalized;
        if (!extractedVersion || extractedVersion !== state.latestVersion) {
          throw new Error(`\u66F4\u65B0\u5305\u7248\u672C\u4E0D\u5339\u914D\uFF08\u671F\u671B v${state.latestVersion}\uFF0C\u5B9E\u9645 ${extractedManifest?.version || "unknown"}\uFF09`);
        }
        if (typeof onBeforeWrite === "function") {
          onBeforeWrite();
        }
        let activeInstallPlugin = installPlugin;
        const extractedInstallerPath = join7(extractedRoot, "lib", "installer.mjs");
        if (existsSync6(extractedInstallerPath)) {
          try {
            const mod = await import(`${pathToFileURL(extractedInstallerPath).href}?t=${Date.now()}`);
            if (typeof mod?.installPlugin === "function") {
              activeInstallPlugin = mod.installPlugin;
            }
          } catch {
          }
        }
        activeInstallPlugin({
          source: extractedRoot,
          targetDir: pluginDir,
          ...home ? { home } : {},
          platform,
          env,
          ...execPath ? { execPath } : {}
        });
        appliedVersion = state.latestVersion;
        lastStatus = "applied";
        lastError = null;
        isUpdating = false;
        return getState();
      } catch (err) {
        lastError = err?.message || "\u66F4\u65B0\u5931\u8D25";
        lastStatus = "error";
        throw err;
      } finally {
        isUpdating = false;
        if (tempRoot) {
          try {
            rmSync3(tempRoot, { recursive: true, force: true });
          } catch {
          }
        }
        if (inFlightApply === run) inFlightApply = null;
      }
    })();
    inFlightApply = run;
    return run;
  };
  return {
    getState,
    isStale,
    dismissVersion,
    check,
    checkSafe,
    applyUpdate
  };
}

// src/server-core.mjs
var HOST_LOCALE_FILE = "host-locale.json";
var FALLBACK_VERSION = true ? "1.4.1" : "1.0.0";
function normalizeLocale(value) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return /^zh(?:[-_]|$)/i.test(trimmed) ? "zh" : "en";
}
function titleForLanguage(lang) {
  return lang === "zh" ? "\u7528\u91CF\u7EDF\u8BA1" : "Usage";
}
function detectSystemLanguage(env = process.env) {
  for (const key of ["LC_ALL", "LC_MESSAGES", "LANG"]) {
    const raw = typeof env?.[key] === "string" ? env[key].trim() : "";
    if (!raw || /^(?:C|POSIX)(?:\.|$)/i.test(raw)) continue;
    const detected = normalizeLocale(raw);
    if (detected) return detected;
  }
  const fallback = Intl.DateTimeFormat().resolvedOptions().locale || "en";
  return normalizeLocale(fallback) || "en";
}
function createHostLocaleStore(directory) {
  const filePath = join8(directory, HOST_LOCALE_FILE);
  return {
    get() {
      try {
        if (!existsSync7(filePath)) return null;
        const parsed = JSON.parse(readFileSync7(filePath, "utf8"));
        return normalizeLocale(parsed?.lang);
      } catch {
        return null;
      }
    },
    set(lang) {
      const normalized = normalizeLocale(lang) || "en";
      if (this.get() === normalized && existsSync7(filePath)) return normalized;
      atomicWriteJson(filePath, { lang: normalized });
      return normalized;
    }
  };
}
function readPluginVersion(dir) {
  try {
    const manifestPath = join8(dir, "plugin.json");
    if (!existsSync7(manifestPath)) return FALLBACK_VERSION;
    const parsed = JSON.parse(readFileSync7(manifestPath, "utf8"));
    const ver = typeof parsed?.version === "string" ? parsed.version.trim() : "";
    return ver || FALLBACK_VERSION;
  } catch {
    return FALLBACK_VERSION;
  }
}
function serializeInlineJson(value) {
  return JSON.stringify(value).replaceAll("<", "\\u003c").replaceAll(">", "\\u003e").replaceAll("&", "\\u0026").replaceAll("\u2028", "\\u2028").replaceAll("\u2029", "\\u2029");
}
var delay2 = (ms) => new Promise((res) => {
  const timer = setTimeout(res, ms);
  timer.unref?.();
});
function createServerCore({
  appDataDir,
  dataDir,
  pluginDir,
  htmlPath,
  releaseApiUrl = "",
  offline = false,
  skipBootNetwork = false,
  loadDesktopQuota = fetchDesktopQuota
} = {}) {
  const version = readPluginVersion(pluginDir);
  const prefsStore = createPreferencesStore(dataDir);
  const pricingStore = createPricingStore(dataDir);
  const fxStore = createExchangeRateStore(dataDir);
  const quotaReader = createQuotaReader(offline ? () => null : loadDesktopQuota);
  const announcementReader = createQuotaAnnouncementReader();
  const localeStore = createHostLocaleStore(dataDir);
  const updateStore = createUpdateStore({
    dataDir,
    pluginDir,
    currentVersion: version,
    offline,
    ...releaseApiUrl ? { releaseApiUrl } : {}
  });
  let currentLang = localeStore.get() || detectSystemLanguage();
  let cachedHtmlTemplate = null;
  let htmlTemplatePinned = false;
  let bootPricingPromise = null;
  if (!offline && !skipBootNetwork) {
    bootPricingPromise = pricingStore.refreshSafe({ force: true });
    bootPricingPromise.finally(() => {
      bootPricingPromise = null;
    });
    void updateStore.checkSafe({ force: false });
  }
  function pinHtmlTemplate() {
    try {
      readHtmlTemplate();
    } catch {
    }
    htmlTemplatePinned = true;
  }
  function readHtmlTemplate() {
    if (htmlTemplatePinned && cachedHtmlTemplate) {
      return cachedHtmlTemplate.text;
    }
    let stamp = "";
    try {
      const st = statSync4(htmlPath);
      stamp = `${st.mtimeMs}:${st.size}`;
    } catch {
    }
    if (cachedHtmlTemplate && cachedHtmlTemplate.path === htmlPath && cachedHtmlTemplate.stamp === stamp) {
      return cachedHtmlTemplate.text;
    }
    const text = readFileSync7(htmlPath, "utf8");
    cachedHtmlTemplate = { path: htmlPath, stamp, text };
    return text;
  }
  function renderAppHtml() {
    const title = titleForLanguage(currentLang);
    let html = readHtmlTemplate().replace("<title>Usage</title>", () => `<title>${title}</title>`).replace('<h1 id="us-title">Usage</h1>', () => `<h1 id="us-title">${title}</h1>`);
    if (html.includes("/*__INITIAL_BOOTSTRAP__*/null")) {
      let bootstrapJson = "null";
      try {
        const payload = buildOverviewPayload({
          appDataDir,
          dataDir,
          pricingStore,
          fxStore,
          prefsStore,
          query: {}
        });
        payload.update = updateStore.getState();
        bootstrapJson = serializeInlineJson(payload);
      } catch {
      }
      html = html.replace("/*__INITIAL_BOOTSTRAP__*/null", () => bootstrapJson);
    }
    return html;
  }
  async function handleOverviewQuery(args = {}, { isApp = false } = {}) {
    const input = args && typeof args === "object" ? args : {};
    if (isApp && input.persist) {
      prefsStore.set({
        range: input.range,
        currency: input.currency,
        tokenUnit: input.tokenUnit,
        pricingMode: input.pricingMode
      });
    }
    if (!offline) {
      if (input.force === true) {
        await Promise.race([pricingStore.refreshSafe({ force: true }), delay2(4e3)]);
      } else if (!bootPricingPromise && pricingStore.isStale()) {
        void pricingStore.refreshSafe({ force: false });
      }
    }
    const effectiveCurrency = input.currency || prefsStore.get().currency;
    if (!offline && (effectiveCurrency === "CNY" || input.refreshFx)) {
      if (input.refreshFx === true) {
        await fxStore.refresh({ force: true }).catch(() => {
        });
      } else if (fxStore.isStale()) {
        void fxStore.refresh({ force: false }).catch(() => {
        });
      }
    }
    if (!offline && updateStore.isStale()) {
      void updateStore.checkSafe({ force: false });
    }
    const isQuota = (input.range ?? prefsStore.get().range) === "weeklyQuota";
    let quotaSnapshot;
    let quotaRefreshing = false;
    if (isQuota) {
      if (!isApp || offline || input.force || input.refreshQuota || input.waitForQuota) {
        const [desktop, announcements] = await Promise.all([
          quotaReader.get({ refresh: !isApp || input.refreshQuota, force: input.force === true }),
          offline ? [] : announcementReader.get({ force: input.force === true })
        ]);
        quotaSnapshot = { ...desktop, announcements };
      } else {
        const desktop = quotaReader.preview();
        const announcements = announcementReader.preview();
        quotaSnapshot = desktop.snapshot && { ...desktop.snapshot, announcements: announcements.events };
        quotaRefreshing = desktop.refreshing || announcements.refreshing;
      }
    }
    const payload = buildOverviewPayload({
      appDataDir,
      dataDir,
      pricingStore,
      fxStore,
      prefsStore,
      quotaSnapshot,
      query: isQuota ? { ...input, range: "weeklyQuota" } : input
    });
    if (quotaRefreshing) payload.quotaRefreshing = true;
    payload.update = updateStore.getState();
    return {
      content: [{ type: "text", text: formatOverviewTextSummary(payload) }],
      structuredContent: payload
    };
  }
  function syncLocale(locale) {
    const nextLang = normalizeLocale(locale) || "en";
    try {
      localeStore.set(nextLang);
    } catch {
    }
    const updated = nextLang !== currentLang;
    if (updated) currentLang = nextLang;
    const title = titleForLanguage(currentLang);
    return { lang: currentLang, title, updated };
  }
  async function checkUpdate(args = {}) {
    const input = args && typeof args === "object" ? args : {};
    const state = input.dismissVersion !== void 0 ? updateStore.dismissVersion(input.dismissVersion) : await updateStore.checkSafe({
      force: input.force === true,
      ...Number.isFinite(input.maxAgeMs) && input.maxAgeMs >= 0 ? { maxAgeMs: input.maxAgeMs } : {}
    });
    const summary = state.requiresRestart ? `\u5DF2\u66F4\u65B0\u81F3 v${state.appliedVersion}\uFF0C\u8BF7\u91CD\u8F7D\u63D2\u4EF6\u6216\u91CD\u542F Antigravity \u751F\u6548` : state.hasUpdate ? `\u53D1\u73B0\u65B0\u7248\u672C v${state.latestVersion}` : state.status === "offline" ? "\u79BB\u7EBF\u6A21\u5F0F\uFF0C\u672A\u68C0\u67E5\u66F4\u65B0" : state.error || `\u5F53\u524D\u5DF2\u662F\u6700\u65B0\u7248\u672C v${state.currentVersion}`;
    return {
      content: [{ type: "text", text: summary }],
      structuredContent: state
    };
  }
  async function applyUpdate(args = {}, { onBeforeWrite } = {}) {
    return updateStore.applyUpdate({
      expectedVersion: args?.version,
      onBeforeWrite: typeof onBeforeWrite === "function" ? onBeforeWrite : pinHtmlTemplate
    });
  }
  function warmup() {
    try {
      usageDashboard(appDataDir, { cacheDir: dataDir });
    } catch {
    }
  }
  return {
    version,
    getLanguage: () => currentLang,
    getTitle: () => titleForLanguage(currentLang),
    getUpdateState: () => updateStore.getState(),
    handleOverviewQuery,
    syncLocale,
    checkUpdate,
    applyUpdate,
    renderAppHtml,
    pinHtmlTemplate,
    warmup
  };
}
export {
  createServerCore
};
