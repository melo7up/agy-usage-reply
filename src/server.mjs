import { existsSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { registerAppResource, registerAppTool, RESOURCE_MIME_TYPE } from '@modelcontextprotocol/ext-apps/server';
import { z } from 'zod';
import { getDefaultAppDataDir, usageDashboard } from '../lib/analytics.mjs';
import { atomicWriteJson } from '../lib/atomic-fs.mjs';
import { reconcileHookRuntimeFiles } from '../lib/installer.mjs';
import { RANGE_PRESETS } from '../lib/dashboard.mjs';
import { buildOverviewPayload, formatOverviewTextSummary } from '../lib/overview.mjs';
import { CURRENCIES, PRICING_MODES, TOKEN_UNITS, createPreferencesStore } from '../lib/preferences.mjs';
import { createExchangeRateStore, createPricingStore } from '../lib/pricing.mjs';
import { createUpdateStore } from '../lib/updater.mjs';

const APP_URI = 'ui://agy-usage-stats/overview.html';
const SERVER_NAME = 'agy-usage-stats';
const FALLBACK_VERSION = typeof __AGY_PLUGIN_VERSION__ !== 'undefined' ? __AGY_PLUGIN_VERSION__ : '1.0.0';
const HOST_LOCALE_FILE = 'host-locale.json';

function normalizeLocale(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return /^zh(?:[-_]|$)/i.test(trimmed) ? 'zh' : 'en';
}

function titleForLanguage(lang) {
  return lang === 'zh' ? '用量统计' : 'Usage';
}

function detectSystemLanguage(env = process.env) {
  for (const key of ['LC_ALL', 'LC_MESSAGES', 'LANG']) {
    const raw = typeof env?.[key] === 'string' ? env[key].trim() : '';
    if (!raw || /^(?:C|POSIX)(?:\.|$)/i.test(raw)) continue;
    const detected = normalizeLocale(raw);
    if (detected) return detected;
  }
  const fallback = Intl.DateTimeFormat().resolvedOptions().locale || 'en';
  return normalizeLocale(fallback) || 'en';
}

function createHostLocaleStore(directory) {
  const filePath = join(directory, HOST_LOCALE_FILE);
  return {
    get() {
      try {
        if (!existsSync(filePath)) return null;
        const parsed = JSON.parse(readFileSync(filePath, 'utf8'));
        return normalizeLocale(parsed?.lang);
      } catch {
        return null;
      }
    },
    set(lang) {
      const normalized = normalizeLocale(lang) || 'en';
      if (this.get() === normalized && existsSync(filePath)) return normalized;
      atomicWriteJson(filePath, { lang: normalized });
      return normalized;
    }
  };
}

function buildOpenToolMeta(title) {
  return {
    ui: { resourceUri: APP_URI },
    'ui/resourceUri': APP_URI,
    'com.google.antigravity/ui': {
      entrypoints: [
        { type: 'global', title },
        { type: 'aux_pane', title }
      ]
    }
  };
}

function cleanPathArg(value) {
  const trimmed = typeof value === 'string' ? value.trim() : '';
  return trimmed && !trimmed.includes('${') ? trimmed : '';
}

function parseArgs(argv) {
  const opts = { offline: false };
  for (const arg of argv) {
    if (arg === '--offline') opts.offline = true;
    else if (arg.startsWith('--data-dir=')) opts.dataDir = arg.slice('--data-dir='.length).trim();
    else if (arg.startsWith('--app-data-dir=')) opts.appDataDir = arg.slice('--app-data-dir='.length).trim();
    else if (arg.startsWith('--html-path=')) opts.htmlPath = arg.slice('--html-path='.length).trim();
    else if (arg.startsWith('--plugin-dir=')) opts.pluginDir = arg.slice('--plugin-dir='.length).trim();
    else if (arg.startsWith('--release-api-url=')) opts.releaseApiUrl = arg.slice('--release-api-url='.length).trim();
  }
  return opts;
}

function readPluginVersion(dir) {
  try {
    const manifestPath = join(dir, 'plugin.json');
    if (!existsSync(manifestPath)) return FALLBACK_VERSION;
    const parsed = JSON.parse(readFileSync(manifestPath, 'utf8'));
    const ver = typeof parsed?.version === 'string' ? parsed.version.trim() : '';
    return ver || FALLBACK_VERSION;
  } catch {
    return FALLBACK_VERSION;
  }
}

const cli = parseArgs(process.argv.slice(2));
const offline = cli.offline || process.env.USAGE_STATS_OFFLINE === '1';
const dataDir = resolve(
  cleanPathArg(cli.dataDir) ||
  cleanPathArg(process.env.PLUGIN_DATA) ||
  join(homedir(), '.gemini', 'antigravity', 'plugin_data', 'agy-usage-stats')
);
const appDataDir = resolve(cleanPathArg(cli.appDataDir) || getDefaultAppDataDir());
const scriptDir = dirname(fileURLToPath(import.meta.url));
const pluginDir = resolve(cleanPathArg(cli.pluginDir) || join(scriptDir, '..'));
const releaseApiUrl = cleanPathArg(cli.releaseApiUrl) || cleanPathArg(process.env.USAGE_STATS_RELEASE_API_URL);
const runningVersion = readPluginVersion(pluginDir);

// Backfill hook files if a previous self-updater (e.g. v1.0.0) only overwrote legacy RUNTIME_FILES.
try {
  if (typeof __AGY_HOOKS_JSON__ === 'string' && typeof __AGY_HOOK_BUNDLE__ === 'string') {
    reconcileHookRuntimeFiles({
      pluginDir,
      hooksJsonText: __AGY_HOOKS_JSON__,
      hookScriptText: __AGY_HOOK_BUNDLE__
    });
  }
} catch {}
const htmlPath = resolve(
  cleanPathArg(cli.htmlPath) ||
  cleanPathArg(process.env.USAGE_STATS_APP_HTML) ||
  join(scriptDir, 'usage-app.html')
);

const prefsStore = createPreferencesStore(dataDir);
const pricingStore = createPricingStore(dataDir);
const fxStore = createExchangeRateStore(dataDir);
const localeStore = createHostLocaleStore(dataDir);
const updateStore = createUpdateStore({
  dataDir,
  pluginDir,
  currentVersion: runningVersion,
  offline,
  ...(releaseApiUrl ? { releaseApiUrl } : {})
});
let currentLang = localeStore.get() || detectSystemLanguage();
const initialTitle = titleForLanguage(currentLang);

const delay = ms => new Promise(res => {
  const timer = setTimeout(res, ms);
  timer.unref?.();
});

// Sync latest official model pricing and check plugin updates on startup without blocking MCP handshake.
let bootPricingPromise = null;
if (!offline) {
  bootPricingPromise = pricingStore.refreshSafe({ force: true });
  bootPricingPromise.finally(() => { bootPricingPromise = null; });
  void updateStore.checkSafe({ force: false });
}

const rangeSchema = z.enum(RANGE_PRESETS).optional();
const currencySchema = z.enum(CURRENCIES).optional();
const tokenUnitSchema = z.enum(TOKEN_UNITS).optional();
const pricingModeSchema = z.enum(PRICING_MODES).optional();

const overviewInputSchema = {
  range: rangeSchema.describe('时间范围：7d / today / 24h / yesterday / week / month / 30d / all / custom'),
  start: z.string().optional().describe('自定义开始日期（YYYY-MM-DD）'),
  end: z.string().optional().describe('自定义结束日期（YYYY-MM-DD）'),
  currency: currencySchema.describe('显示币种：USD 或 CNY'),
  tokenUnit: tokenUnitSchema.describe('Token 单位：compact (K/M/B) 或 zh (万/亿)'),
  pricingMode: pricingModeSchema.describe('价格口径：standard (标准价) 或 promo (首发优惠)'),
  force: z.boolean().optional().describe('是否强制重新扫描本地 SQLite 缓存')
};

const appQueryInputSchema = {
  ...overviewInputSchema,
  persist: z.boolean().optional().describe('是否保存当前偏好设置'),
  refreshFx: z.boolean().optional().describe('是否强制刷新美元兑人民币汇率')
};

async function handleOverviewQuery(args = {}, { isApp = false } = {}) {
  const input = args && typeof args === 'object' ? args : {};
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
      await Promise.race([pricingStore.refreshSafe({ force: true }), delay(4000)]);
    } else if (!bootPricingPromise && pricingStore.isStale()) {
      void pricingStore.refreshSafe({ force: false });
    }
  }
  const effectiveCurrency = input.currency || prefsStore.get().currency;
  if (!offline && (effectiveCurrency === 'CNY' || input.refreshFx)) {
    if (input.refreshFx === true) {
      await fxStore.refresh({ force: true }).catch(() => {});
    } else if (fxStore.isStale()) {
      void fxStore.refresh({ force: false }).catch(() => {});
    }
  }
  if (!offline && updateStore.isStale()) {
    void updateStore.checkSafe({ force: false });
  }
  const payload = buildOverviewPayload({
    appDataDir,
    dataDir,
    pricingStore,
    fxStore,
    prefsStore,
    query: input
  });
  payload.update = updateStore.getState();
  return {
    content: [{ type: 'text', text: formatOverviewTextSummary(payload) }],
    structuredContent: payload
  };
}

const server = new McpServer({
  name: SERVER_NAME,
  version: runningVersion
});

const openTool = registerAppTool(
  server,
  'open_usage_overview',
  {
    title: initialTitle,
    description: '打开 Antigravity 本地用量统计概览页面，汇总请求次数、Token、缓存命中率、参考费用、热力图、模型健康时间线与项目用量分布。',
    inputSchema: overviewInputSchema,
    _meta: buildOpenToolMeta(initialTitle)
  },
  async args => handleOverviewQuery(args, { isApp: false })
);

registerAppTool(
  server,
  'sync_usage_locale',
  {
    title: '同步界面语言',
    description: '仅供用量统计页面内部调用，用于根据宿主语言动态更新入口标题（中文：用量统计，英文及其他：Usage）。',
    inputSchema: {
      locale: z.string().min(1).describe('宿主语言标识（例如 zh-CN、en-US）')
    },
    _meta: {
      ui: { visibility: ['app'] }
    }
  },
  async args => {
    const nextLang = normalizeLocale(args?.locale) || 'en';
    try { localeStore.set(nextLang); } catch {}
    const updated = nextLang !== currentLang;
    if (updated) {
      currentLang = nextLang;
      const nextTitle = titleForLanguage(currentLang);
      openTool.update({ title: nextTitle, _meta: buildOpenToolMeta(nextTitle) });
    }
    const title = titleForLanguage(currentLang);
    return {
      content: [{ type: 'text', text: title }],
      structuredContent: { lang: currentLang, title, updated }
    };
  }
);

registerAppTool(
  server,
  'query_usage_overview',
  {
    title: '查询用量统计数据',
    description: '仅供用量统计页面内部调用，用于切换时间范围、币种、单位、价格口径并持久化偏好设置。',
    inputSchema: appQueryInputSchema,
    _meta: {
      ui: { visibility: ['app'] }
    }
  },
  async args => handleOverviewQuery(args, { isApp: true })
);

registerAppTool(
  server,
  'check_plugin_update',
  {
    title: '检查插件更新',
    description: '仅供用量统计页面内部调用，用于检查 GitHub Releases 是否有新版本或忽略指定版本提示。',
    inputSchema: {
      force: z.boolean().optional().describe('是否忽略缓存强制向 GitHub 检查更新'),
      dismissVersion: z.string().nullable().optional().describe('忽略指定版本号的提示（传 null 清除忽略）')
    },
    _meta: {
      ui: { visibility: ['app'] }
    }
  },
  async args => {
    const input = args && typeof args === 'object' ? args : {};
    const state = input.dismissVersion !== undefined
      ? updateStore.dismissVersion(input.dismissVersion)
      : await updateStore.checkSafe({ force: input.force === true });
    const summary = state.requiresRestart
      ? `已更新至 v${state.appliedVersion}，请刷新 MCP 或重启 Antigravity 生效`
      : state.hasUpdate
        ? `发现新版本 v${state.latestVersion}`
        : state.status === 'offline'
          ? '离线模式，未检查更新'
          : state.error || `当前已是最新版本 v${state.currentVersion}`;
    return {
      content: [{ type: 'text', text: summary }],
      structuredContent: state
    };
  }
);

registerAppTool(
  server,
  'apply_plugin_update',
  {
    title: '应用插件更新',
    description: '仅供用量统计页面内部调用，用于下载、校验 SHA-256 并原子覆盖安装最新插件版本。',
    inputSchema: {
      version: z.string().optional().describe('期望安装的目标版本号')
    },
    _meta: {
      ui: { visibility: ['app'] }
    }
  },
  async args => {
    try {
      const state = await updateStore.applyUpdate({
        expectedVersion: args?.version,
        onBeforeWrite: pinHtmlTemplate
      });
      return {
        content: [{ type: 'text', text: `已更新至 v${state.appliedVersion}，请在 MCP Servers 设置中刷新 agy-usage-stats_usage-stats 或重启 Antigravity 以生效。` }],
        structuredContent: state
      };
    } catch (err) {
      return {
        isError: true,
        content: [{ type: 'text', text: err?.message || '更新失败' }],
        structuredContent: updateStore.getState()
      };
    }
  }
);

let cachedHtmlTemplate = null;
let htmlTemplatePinned = false;

function pinHtmlTemplate() {
  try {
    readHtmlTemplate();
  } catch {}
  htmlTemplatePinned = true;
}

function readHtmlTemplate() {
  if (htmlTemplatePinned && cachedHtmlTemplate) {
    return cachedHtmlTemplate.text;
  }
  let stamp = '';
  try {
    const st = statSync(htmlPath);
    stamp = `${st.mtimeMs}:${st.size}`;
  } catch {}
  if (cachedHtmlTemplate && cachedHtmlTemplate.path === htmlPath && cachedHtmlTemplate.stamp === stamp) {
    return cachedHtmlTemplate.text;
  }
  const text = readFileSync(htmlPath, 'utf8');
  cachedHtmlTemplate = { path: htmlPath, stamp, text };
  return text;
}

function serializeInlineJson(value) {
  return JSON.stringify(value)
    .replaceAll('<', '\\u003c')
    .replaceAll('>', '\\u003e')
    .replaceAll('&', '\\u0026')
    .replaceAll('\u2028', '\\u2028')
    .replaceAll('\u2029', '\\u2029');
}

function renderAppHtml() {
  const title = titleForLanguage(currentLang);
  let html = readHtmlTemplate()
    .replace('<title>Usage</title>', () => `<title>${title}</title>`)
    .replace('<h1 id="us-title">Usage</h1>', () => `<h1 id="us-title">${title}</h1>`);
  if (html.includes('/*__INITIAL_BOOTSTRAP__*/null')) {
    let bootstrapJson = 'null';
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
    } catch {}
    html = html.replace('/*__INITIAL_BOOTSTRAP__*/null', () => bootstrapJson);
  }
  return html;
}

registerAppResource(
  server,
  '用量统计概览界面',
  APP_URI,
  {
    mimeType: RESOURCE_MIME_TYPE,
    _meta: {
      ui: { prefersBorder: false }
    }
  },
  async () => {
    const html = renderAppHtml();
    return {
      contents: [
        {
          uri: APP_URI,
          mimeType: RESOURCE_MIME_TYPE,
          text: html,
          _meta: {
            ui: { prefersBorder: false }
          }
        }
      ]
    };
  }
);

const transport = new StdioServerTransport();
await server.connect(transport);

const warmupTimer = setTimeout(() => {
  try {
    usageDashboard(appDataDir, { cacheDir: dataDir });
  } catch {}
}, 0);
warmupTimer.unref?.();
