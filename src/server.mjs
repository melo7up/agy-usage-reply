import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { registerAppResource, registerAppTool, RESOURCE_MIME_TYPE } from '@modelcontextprotocol/ext-apps/server';
import { z } from 'zod';
import { getDefaultAppDataDir } from '../lib/analytics.mjs';
import { atomicWriteJson } from '../lib/atomic-fs.mjs';
import { RANGE_PRESETS } from '../lib/dashboard.mjs';
import { buildOverviewPayload, formatOverviewTextSummary } from '../lib/overview.mjs';
import { CURRENCIES, PRICING_MODES, TOKEN_UNITS, createPreferencesStore } from '../lib/preferences.mjs';
import { createExchangeRateStore, createPricingStore } from '../lib/pricing.mjs';

const APP_URI = 'ui://agy-usage-stats/overview.html';
const SERVER_NAME = 'agy-usage-stats';
const SERVER_VERSION = '1.0.0';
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
  }
  return opts;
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
const htmlPath = resolve(
  cleanPathArg(cli.htmlPath) ||
  cleanPathArg(process.env.USAGE_STATS_APP_HTML) ||
  join(scriptDir, 'usage-app.html')
);

const prefsStore = createPreferencesStore(dataDir);
const pricingStore = createPricingStore(dataDir);
const fxStore = createExchangeRateStore(dataDir);
const localeStore = createHostLocaleStore(dataDir);
let currentLang = localeStore.get() || detectSystemLanguage();
const initialTitle = titleForLanguage(currentLang);

const delay = ms => new Promise(res => {
  const timer = setTimeout(res, ms);
  timer.unref?.();
});

// Sync latest official model pricing on every fresh server startup without blocking MCP handshake.
let bootPricingPromise = null;
if (!offline) {
  bootPricingPromise = pricingStore.refreshSafe({ force: true });
  bootPricingPromise.finally(() => { bootPricingPromise = null; });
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
    if (bootPricingPromise) {
      await Promise.race([bootPricingPromise, delay(2500)]);
    } else if (input.force === true) {
      await Promise.race([pricingStore.refreshSafe({ force: true }), delay(4000)]);
    } else if (pricingStore.isStale()) {
      void pricingStore.refreshSafe({ force: false });
    }
  }
  const effectiveCurrency = input.currency || prefsStore.get().currency;
  if (!offline && (effectiveCurrency === 'CNY' || input.refreshFx)) {
    if (input.refreshFx || fxStore.isStale()) {
      await fxStore.refresh({ force: Boolean(input.refreshFx) }).catch(() => {});
    }
  }
  const payload = buildOverviewPayload({
    appDataDir,
    dataDir,
    pricingStore,
    fxStore,
    prefsStore,
    query: input
  });
  return {
    content: [{ type: 'text', text: formatOverviewTextSummary(payload) }],
    structuredContent: payload
  };
}

const server = new McpServer({
  name: SERVER_NAME,
  version: SERVER_VERSION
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
    const html = readFileSync(htmlPath, 'utf8');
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
