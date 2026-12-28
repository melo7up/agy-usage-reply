// lib/turn-duration.mjs
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
function getDefaultPluginDataDir() {
  return process.env.PLUGIN_DATA || join(homedir(), ".gemini", "antigravity", "plugin_data", "agy-usage-stats");
}
function formatDurationMs(ms) {
  const value = Number(ms);
  if (!Number.isFinite(value) || value < 0) return "0s";
  if (value < 1e3) return "<1s";
  const totalSec = Math.round(value / 1e3);
  if (totalSec < 60) return `${totalSec}s`;
  if (totalSec < 3600) {
    const m2 = Math.floor(totalSec / 60);
    const s2 = totalSec % 60;
    return s2 === 0 ? `${m2}m` : `${m2}m ${s2}s`;
  }
  const h = Math.floor(totalSec / 3600);
  const rem = totalSec % 3600;
  const m = Math.floor(rem / 60);
  const s = rem % 60;
  if (s === 0) return `${h}h ${m}m`;
  return `${h}h ${m}m ${s}s`;
}
function formatTokenCount(value, unit = "compact") {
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
function readTokenUnit(dataDir = getDefaultPluginDataDir()) {
  if (!dataDir) return "compact";
  try {
    const prefsPath = join(dataDir, "preferences.json");
    if (!existsSync(prefsPath)) return "compact";
    const parsed = JSON.parse(readFileSync(prefsPath, "utf8"));
    return (parsed == null ? void 0 : parsed.tokenUnit) === "zh" ? "zh" : "compact";
  } catch {
    return "compact";
  }
}
var TURN_FOOTER_ICON_SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24"><style>.s{stroke:#1f2328}.f{fill:#1f2328}@media(prefers-color-scheme:dark){.s{stroke:#e4e4e7}.f{fill:#e4e4e7}}</style><path class="s" d="M 4.7 19.4 A 9.2 9.2 0 1 1 19.3 19.4 Z" fill="none" stroke-width="2.1" stroke-linejoin="round"/><path class="s" d="M 12 6.3 V 8.3 M 7.2 8.1 L 8.5 9.6 M 16.8 8.1 L 15.5 9.6 M 4.7 12.5 L 6.6 12.9 M 19.3 12.5 L 17.4 12.9" fill="none" stroke-width="1.6"/><path class="f" d="M 9.3 9.5 L 11.2 15.2 L 12.8 14.4 Z"/><circle class="f" cx="12" cy="14.8" r="1.75"/></svg>';
var TURN_FOOTER_ICON_DATA_URI = `data:image/svg+xml;base64,${Buffer.from(TURN_FOOTER_ICON_SVG, "utf8").toString("base64")}`;
function escapeHtml(str) {
  return String(str).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
}
function formatTurnFooterMarkdown({ durationMs, requestCount, totalTokens = 0, tokenUnit = "compact" }) {
  const dur = escapeHtml(formatDurationMs(durationMs));
  const req = escapeHtml(String(requestCount));
  const hasTok = Number.isFinite(totalTokens) && totalTokens > 0;
  const tok = hasTok ? escapeHtml(formatTokenCount(totalTokens, tokenUnit)) : "";
  const val = (text) => `<span style="color:#2563eb;font-weight:600">${text}</span>`;
  const lbl = (text) => `<span style="opacity:0.65">${text}</span>`;
  const sep = '<span style="opacity:0.4"> \xB7 </span>';
  const icon = `<img src="${TURN_FOOTER_ICON_DATA_URI}" width="15" height="15" alt="" style="display:inline-block;width:15px;height:15px;vertical-align:-2px;margin-right:2px" />`;
  const parts = [
    `${lbl("\u672C\u8F6E\u8017\u65F6 ")}${val(dur)}`,
    `${lbl("\u8BF7\u6C42 ")}${val(`${req}\u6B21`)}`
  ];
  if (hasTok) {
    parts.push(`${lbl("Token ")}${val(tok)}`);
  }
  return `${icon} <span style="font-size:12.5px;line-height:1.4">${parts.join(sep)}</span>`;
}
function parseTranscriptLines(rawText) {
  if (typeof rawText !== "string" || !rawText) return [];
  const lines = rawText.split(/\r?\n/);
  const steps = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed === "object") steps.push(parsed);
    } catch {
    }
  }
  return steps;
}
function unquoteArg(val) {
  if (typeof val !== "string") return val;
  const s = val.trim();
  if (s.startsWith('"') && s.endsWith('"') || s.startsWith("[") && s.endsWith("]") || s.startsWith("{") && s.endsWith("}") || s === "true" || s === "false" || s === "null") {
    try {
      return JSON.parse(s);
    } catch {
      return val;
    }
  }
  return val;
}
function isUiOnlySystemMessage(step) {
  return Boolean(
    (step == null ? void 0 : step.type) === "SYSTEM_MESSAGE" && step.source === "SYSTEM_SDK" && !step.error && (step.content === void 0 || step.content === null || step.content === "") && (!Array.isArray(step.media) || step.media.length === 0)
  );
}
function hasPendingAsyncWork(turnSteps) {
  const pendingTasks = /* @__PURE__ */ new Set();
  const pendingSubagents = /* @__PURE__ */ new Set();
  const knownSubagents = /* @__PURE__ */ new Set();
  let lastCalls = [];
  let callCursor = 0;
  for (const step of turnSteps) {
    if (step.type === "PLANNER_RESPONSE") {
      lastCalls = Array.isArray(step.tool_calls) ? step.tool_calls : [];
      callCursor = 0;
    } else if (step.type === "GENERIC") {
      const call = lastCalls[callCursor++] || null;
      const name = (call == null ? void 0 : call.name) || "";
      const args = (call == null ? void 0 : call.args) && typeof call.args === "object" ? call.args : {};
      const txt = typeof step.content === "string" ? step.content : "";
      const canStartTask = step.status === "RUNNING" || name === "run_command" || name === "schedule" || name === "run_workflow";
      const taskMatch = canStartTask ? txt.match(/^(?:Created At:[^\n]*\r?\n)?Tool is running as a background task with task id:\s*([^\s]+)/i) : null;
      if (taskMatch) {
        const isDaemon = unquoteArg(args.IsDaemon) === true;
        if (!isDaemon) pendingTasks.add(taskMatch[1]);
      }
      if (name === "manage_task" && unquoteArg(args.Action) === "kill") {
        const tid = String(unquoteArg(args.TaskId) || "");
        if (tid) {
          for (const existing of [...pendingTasks]) {
            if (existing === tid || existing.endsWith(`/${tid}`)) pendingTasks.delete(existing);
          }
        }
      }
      const subMatch = name === "invoke_subagent" ? txt.match(/^(?:(?:Created|Completed) At:[^\n]*\r?\n)*Created the following subagent:\s*\{[\s\S]*?"conversationId"\s*:\s*"([^"]+)"/i) : null;
      if (subMatch) {
        knownSubagents.add(subMatch[1]);
        pendingSubagents.add(subMatch[1]);
      }
      if (name === "send_message" && (!step.status || step.status === "DONE") && !step.error) {
        const rec = String(unquoteArg(args.Recipient) || "");
        if (rec && knownSubagents.has(rec)) pendingSubagents.add(rec);
      }
      if (name === "manage_subagents") {
        const action = unquoteArg(args.Action);
        if (action === "kill_all") {
          pendingSubagents.clear();
        } else if (action === "kill") {
          const ids = unquoteArg(args.ConversationIds);
          if (Array.isArray(ids)) {
            for (const id of ids) pendingSubagents.delete(String(id));
          }
        }
      }
    } else if (step.type === "SYSTEM_MESSAGE") {
      const txt = typeof step.content === "string" ? step.content : "";
      for (const m of txt.matchAll(/Task id "([^"]+)" (?:finished|failed|cancelled|canceled|terminated|stopped)/gi)) {
        pendingTasks.delete(m[1]);
      }
      const msgMatches = [...txt.matchAll(/\[Message\]\s+timestamp=[^\s]+\s+sender=([^\s]+)/g)];
      for (let i = 0; i < msgMatches.length; i++) {
        const sender = msgMatches[i][1];
        const blockStart = msgMatches[i].index;
        const blockEnd = i + 1 < msgMatches.length ? msgMatches[i + 1].index : txt.length;
        const block = txt.slice(blockStart, blockEnd);
        if (pendingSubagents.has(sender)) {
          pendingSubagents.delete(sender);
        }
        if (pendingTasks.has(sender) && !/is still running after/i.test(block)) {
          pendingTasks.delete(sender);
        }
      }
    }
  }
  return pendingTasks.size > 0 || pendingSubagents.size > 0;
}
function evaluatePostInvocation(hookInput, options = {}) {
  var _a, _b, _c;
  const transcriptPath = hookInput == null ? void 0 : hookInput.transcriptPath;
  if (typeof transcriptPath !== "string" || !transcriptPath.trim()) return {};
  let rawText;
  try {
    if (!existsSync(transcriptPath)) return {};
    rawText = readFileSync(transcriptPath, "utf8");
  } catch {
    return {};
  }
  const steps = parseTranscriptLines(rawText);
  if (!steps.length) return {};
  let lastUserIdx = -1;
  for (let i = steps.length - 1; i >= 0; i--) {
    if (((_a = steps[i]) == null ? void 0 : _a.type) === "USER_INPUT") {
      lastUserIdx = i;
      break;
    }
  }
  if (lastUserIdx < 0) return {};
  const turnSteps = steps.slice(lastUserIdx);
  let newestIdx = -1;
  for (let i = turnSteps.length - 1; i >= 0; i--) {
    if (!isUiOnlySystemMessage(turnSteps[i])) {
      newestIdx = i;
      break;
    }
  }
  if (newestIdx < 0 || newestIdx < turnSteps.length - 1) return {};
  const newest = turnSteps[newestIdx];
  if (newest.type !== "PLANNER_RESPONSE") return {};
  if (Array.isArray(newest.tool_calls) && newest.tool_calls.length > 0) return {};
  if (newest.error) return {};
  if (newest.status === "ERROR" || newest.status === "CANCELED" || newest.status === "CANCELLED") return {};
  if (typeof newest.content !== "string" || !newest.content.trim()) return {};
  if (Number.isInteger(hookInput.initialNumSteps) && Number.isInteger(newest.step_index) && newest.step_index < hookInput.initialNumSteps) {
    return {};
  }
  if (hasPendingAsyncWork(turnSteps)) return {};
  const plannerSteps = turnSteps.filter((step) => step.type === "PLANNER_RESPONSE");
  if (!plannerSteps.length) return {};
  let startMs = Date.parse(((_b = turnSteps[0]) == null ? void 0 : _b.created_at) || "");
  if (!Number.isFinite(startMs)) {
    startMs = Date.parse(((_c = plannerSteps[0]) == null ? void 0 : _c.created_at) || "");
  }
  if (!Number.isFinite(startMs)) return {};
  const nowMs = Number.isFinite(options.nowMs) ? options.nowMs : Date.now();
  const durationMs = Math.max(0, nowMs - startMs);
  const requestCount = plannerSteps.length;
  const totalTokens = plannerSteps.reduce(
    (sum, p) => sum + (Number(p.input_tokens) || 0) + (Number(p.cache_read_tokens) || 0) + (Number(p.output_tokens) || 0),
    0
  );
  const dataDir = options.dataDir !== void 0 ? options.dataDir : getDefaultPluginDataDir();
  const tokenUnit = readTokenUnit(dataDir);
  const markdown = formatTurnFooterMarkdown({ durationMs, requestCount, totalTokens, tokenUnit });
  return {
    injectSteps: [
      {
        systemMessage: {
          systemMessage: "",
          metadata: {
            user_markdown: markdown
          }
        }
      }
    ]
  };
}

// src/turn-duration-hook.mjs
function readStdin() {
  return new Promise((resolve) => {
    const chunks = [];
    process.stdin.on("data", (chunk) => chunks.push(chunk));
    process.stdin.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    process.stdin.on("error", () => resolve(""));
  });
}
void (async () => {
  try {
    const raw = await readStdin();
    const input = raw.trim() ? JSON.parse(raw) : {};
    const result = evaluatePostInvocation(input, { dataDir: getDefaultPluginDataDir() });
    process.stdout.write(`${JSON.stringify(result)}
`);
  } catch {
    process.stdout.write("{}\n");
  }
})();
