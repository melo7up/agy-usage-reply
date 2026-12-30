import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { registerAppResource, registerAppTool, RESOURCE_MIME_TYPE } from '@modelcontextprotocol/ext-apps/server';
import { z } from 'zod';
import { getDefaultAppDataDir } from '../lib/analytics.mjs';
import { RANGE_PRESETS } from '../lib/dashboard.mjs';
import { reconcileManagedRuntimeFiles } from '../lib/installer.mjs';
import { CURRENCIES, PRICING_MODES, TOKEN_UNITS } from '../lib/preferences.mjs';

const APP_URI = 'ui://agy-usage-stats/overview.html';
const SERVER_NAME = 'agy-usage-stats';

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

function readOptionalFile(filePath) {
  try {
    return existsSync(filePath) ? readFileSync(filePath, 'utf8') : null;
  } catch {
    return null;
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
const htmlPath = resolve(
  cleanPathArg(cli.htmlPath) ||
  cleanPathArg(process.env.USAGE_STATS_APP_HTML) ||
  join(scriptDir, 'usage-app.html')
);
const coreModulePath = join(scriptDir, 'server-core.mjs');

// Backfill files missing after an older self-updater (e.g. v1.0.0) overwrote only legacy RUNTIME_FILES.
try {
  reconcileManagedRuntimeFiles({
    pluginDir,
    hooksJsonText: typeof __AGY_HOOKS_JSON__ === 'string' ? __AGY_HOOKS_JSON__ : undefined,
    hookScriptText: typeof __AGY_HOOK_BUNDLE__ === 'string' ? __AGY_HOOK_BUNDLE__ : undefined,
    serverCoreText: typeof __AGY_SERVER_CORE_BUNDLE__ === 'string' ? __AGY_SERVER_CORE_BUNDLE__ : undefined
  });
} catch {}

let coreSeq = 0;
async function loadCore({ skipBootNetwork = false } = {}) {
  const url = `${pathToFileURL(coreModulePath).href}?v=${++coreSeq}`;
  const mod = await import(url);
  if (typeof mod?.createServerCore !== 'function') {
    throw new Error('server-core.mjs missing createServerCore export');
  }
  return mod.createServerCore({
    appDataDir,
    dataDir,
    pluginDir,
    htmlPath,
    releaseApiUrl,
    offline,
    skipBootNetwork
  });
}

let activeCore = await loadCore();
const initialTitle = activeCore.getTitle();

const rangeSchema = z.enum(RANGE_PRESETS).optional();
const currencySchema = z.enum(CURRENCIES).optional();
const tokenUnitSchema = z.enum(TOKEN_UNITS).optional();
const pricingModeSchema = z.enum(PRICING_MODES).optional();

const overviewInputSchema = {
  range: rangeSchema.describe('时间范围：7d / weeklyQuota（Gemini 本轮周额度） / today / 24h / yesterday / week / month / 30d / all / custom'),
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
  refreshQuota: z.boolean().optional().describe('请求刷新 Gemini 周额度周期'),
  waitForQuota: z.boolean().optional().describe('等待已启动的周额度和公告查询完成'),
  refreshFx: z.boolean().optional().describe('是否强制刷新美元兑人民币汇率')
};

const server = new McpServer({
  name: SERVER_NAME,
  version: activeCore.version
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
  async args => activeCore.handleOverviewQuery(args, { isApp: false })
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
    const res = activeCore.syncLocale(args?.locale);
    if (res.updated) {
      openTool.update({ title: res.title, _meta: buildOpenToolMeta(res.title) });
    }
    return {
      content: [{ type: 'text', text: res.title }],
      structuredContent: res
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
  async args => activeCore.handleOverviewQuery(args, { isApp: true })
);

registerAppTool(
  server,
  'check_plugin_update',
  {
    title: '检查插件更新',
    description: '仅供用量统计页面内部调用，用于检查 GitHub Releases 是否有新版本或忽略指定版本提示。',
    inputSchema: {
      force: z.boolean().optional().describe('是否忽略缓存强制向 GitHub 检查更新'),
      maxAgeMs: z.number().int().min(0).optional().describe('自动检查的缓存冷却时长（毫秒）'),
      dismissVersion: z.string().nullable().optional().describe('忽略指定版本号的提示（传 null 清除忽略）')
    },
    _meta: {
      ui: { visibility: ['app'] }
    }
  },
  async args => activeCore.checkUpdate(args)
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
    const prevHooks = readOptionalFile(join(pluginDir, 'hooks.json'));
    const prevMcp = readOptionalFile(join(pluginDir, 'mcp_config.json'));
    try {
      const state = await activeCore.applyUpdate(args, {
        onBeforeWrite: () => activeCore.pinHtmlTemplate()
      });
      const nextHooks = readOptionalFile(join(pluginDir, 'hooks.json'));
      const nextMcp = readOptionalFile(join(pluginDir, 'mcp_config.json'));
      const manifestChanged = prevHooks !== nextHooks || prevMcp !== nextMcp;

      try {
        const nextCore = await loadCore({ skipBootNetwork: true });
        activeCore = nextCore;
        const nextTitle = nextCore.getTitle();
        openTool.update({ title: nextTitle, _meta: buildOpenToolMeta(nextTitle) });
        const appliedVersion = state.appliedVersion || nextCore.version;
        const hotState = {
          ...nextCore.getUpdateState(),
          status: 'applied',
          appliedVersion,
          currentVersion: appliedVersion,
          hasUpdate: false,
          hotReloaded: true,
          requiresRestart: manifestChanged
        };
        const msg = manifestChanged
          ? `已更新至 v${appliedVersion}。检测到插件配置有变更，请在左侧「插件」页关闭并重新开启 Usage（或重启 Antigravity）以加载新配置。`
          : `已更新至 v${appliedVersion} 并即时生效，重新打开「用量统计」即可加载最新界面，无需重启 Antigravity。`;
        return {
          content: [{ type: 'text', text: msg }],
          structuredContent: hotState
        };
      } catch {
        const fallbackState = {
          ...state,
          hotReloaded: false,
          requiresRestart: true
        };
        return {
          content: [{ type: 'text', text: `已更新至 v${state.appliedVersion}，请在左侧「插件」页关闭并重新开启 Usage，或重启 Antigravity 以生效。` }],
          structuredContent: fallbackState
        };
      }
    } catch (err) {
      return {
        isError: true,
        content: [{ type: 'text', text: err?.message || '更新失败' }],
        structuredContent: activeCore.getUpdateState()
      };
    }
  }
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
    const html = activeCore.renderAppHtml();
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
  activeCore.warmup();
}, 0);
warmupTimer.unref?.();
