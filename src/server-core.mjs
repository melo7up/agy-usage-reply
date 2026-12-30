import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { usageDashboard } from '../lib/analytics.mjs';
import { atomicWriteJson } from '../lib/atomic-fs.mjs';
import { fetchDesktopQuota } from '../lib/desktop-quota.mjs';
import { buildOverviewPayload, formatOverviewTextSummary } from '../lib/overview.mjs';
import { createPreferencesStore } from '../lib/preferences.mjs';
import { createExchangeRateStore, createPricingStore } from '../lib/pricing.mjs';
import { createQuotaAnnouncementReader } from '../lib/quota-announcements.mjs';
import { createUpdateStore } from '../lib/updater.mjs';
import { createQuotaReader } from '../lib/weekly-quota.mjs';

const HOST_LOCALE_FILE = 'host-locale.json';
const FALLBACK_VERSION = typeof __AGY_PLUGIN_VERSION__ !== 'undefined' ? __AGY_PLUGIN_VERSION__ : '1.0.0';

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

function serializeInlineJson(value) {
  return JSON.stringify(value)
    .replaceAll('<', '\\u003c')
    .replaceAll('>', '\\u003e')
    .replaceAll('&', '\\u0026')
    .replaceAll('\u2028', '\\u2028')
    .replaceAll('\u2029', '\\u2029');
}

const delay = ms => new Promise(res => {
  const timer = setTimeout(res, ms);
  timer.unref?.();
});

export function createServerCore({
  appDataDir,
  dataDir,
  pluginDir,
  htmlPath,
  releaseApiUrl = '',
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
    ...(releaseApiUrl ? { releaseApiUrl } : {})
  });
  let currentLang = localeStore.get() || detectSystemLanguage();
  let cachedHtmlTemplate = null;
  let htmlTemplatePinned = false;

  // Sync latest official model pricing and check plugin updates on boot without blocking handshake.
  let bootPricingPromise = null;
  if (!offline && !skipBootNetwork) {
    bootPricingPromise = pricingStore.refreshSafe({ force: true });
    bootPricingPromise.finally(() => { bootPricingPromise = null; });
    void updateStore.checkSafe({ force: false });
  }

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
    const isQuota = (input.range ?? prefsStore.get().range) === 'weeklyQuota';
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
        // The range response should not wait for network or the desktop engine.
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
      query: isQuota ? { ...input, range: 'weeklyQuota' } : input
    });
    if (quotaRefreshing) payload.quotaRefreshing = true;
    payload.update = updateStore.getState();
    return {
      content: [{ type: 'text', text: formatOverviewTextSummary(payload) }],
      structuredContent: payload
    };
  }

  function syncLocale(locale) {
    const nextLang = normalizeLocale(locale) || 'en';
    try { localeStore.set(nextLang); } catch {}
    const updated = nextLang !== currentLang;
    if (updated) currentLang = nextLang;
    const title = titleForLanguage(currentLang);
    return { lang: currentLang, title, updated };
  }

  async function checkUpdate(args = {}) {
    const input = args && typeof args === 'object' ? args : {};
    const state = input.dismissVersion !== undefined
      ? updateStore.dismissVersion(input.dismissVersion)
      : await updateStore.checkSafe({
          force: input.force === true,
          ...(Number.isFinite(input.maxAgeMs) && input.maxAgeMs >= 0 ? { maxAgeMs: input.maxAgeMs } : {})
        });
    const summary = state.requiresRestart
      ? `已更新至 v${state.appliedVersion}，请重载插件或重启 Antigravity 生效`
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

  async function applyUpdate(args = {}, { onBeforeWrite } = {}) {
    return updateStore.applyUpdate({
      expectedVersion: args?.version,
      onBeforeWrite: typeof onBeforeWrite === 'function' ? onBeforeWrite : pinHtmlTemplate
    });
  }

  function warmup() {
    try {
      usageDashboard(appDataDir, { cacheDir: dataDir });
    } catch {}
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
