import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { INSTALL_MANIFEST_FILE, RUNTIME_FILES, installPlugin } from '../lib/installer.mjs';
import { createSyntheticAppData, encodeGenerationBlob, encodeStepMetadata } from './helpers/synthetic-db.mjs';

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const serverPath = join(projectRoot, 'dist', 'server.mjs');

function createRpcClient(child) {
  let buffer = '';
  let nextId = 1;
  const pending = new Map();
  const notifications = [];
  const waiters = [];

  child.stdout.setEncoding('utf8');
  child.stdout.on('data', chunk => {
    buffer += chunk;
    const lines = buffer.split('\n');
    buffer = lines.pop() || '';
    for (const line of lines) {
      if (!line.trim()) continue;
      const msg = JSON.parse(line);
      if (msg.id != null && pending.has(msg.id)) {
        const { resolve: res, reject: rej } = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) rej(new Error(msg.error.message || JSON.stringify(msg.error)));
        else res(msg.result);
      } else if (msg.id == null && msg.method) {
        notifications.push(msg);
        for (let i = waiters.length - 1; i >= 0; i--) {
          if (waiters[i].check()) waiters.splice(i, 1);
        }
      }
    }
  });

  return {
    notifications,
    waitForNotification(method, fromIndex = 0, timeoutMs = 4000) {
      const existing = notifications.slice(fromIndex).find(n => n.method === method);
      if (existing) return Promise.resolve(existing);
      return new Promise((res, rej) => {
        const timer = setTimeout(() => {
          const idx = waiters.indexOf(entry);
          if (idx >= 0) waiters.splice(idx, 1);
          rej(new Error(`Notification timeout for ${method}`));
        }, timeoutMs);
        const entry = {
          check() {
            const match = notifications.slice(fromIndex).find(n => n.method === method);
            if (!match) return false;
            clearTimeout(timer);
            res(match);
            return true;
          }
        };
        waiters.push(entry);
      });
    },
    request(method, params = {}) {
      const id = nextId++;
      return new Promise((res, rej) => {
        const timer = setTimeout(() => {
          pending.delete(id);
          rej(new Error(`RPC timeout for ${method}`));
        }, 8000);
        pending.set(id, {
          resolve: val => { clearTimeout(timer); res(val); },
          reject: err => { clearTimeout(timer); rej(err); }
        });
        child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
      });
    },
    notify(method, params = {}) {
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method, params })}\n`);
    }
  };
}

test('built MCP server exposes entrypoints, self-contained HTML resource, and app-only query tool', async () => {
  assert.ok(existsSync(serverPath), 'dist/server.mjs must exist (run npm run build first)');
  const root = mkdtempSync(join(tmpdir(), 'agy-usage-mcp-test-'));
  const appDataDir = join(root, 'antigravity');
  const dataDir = join(root, 'plugin-data');
  const fixtureNow = Date.now();
  createSyntheticAppData(appDataDir, fixtureNow);
  const countToday = range => [120, 60, 30].filter(minutes => fixtureNow - minutes * 60000 >= range.start).length;

  const child = spawn(process.execPath, [serverPath, '--offline', `--data-dir=${dataDir}`, `--app-data-dir=${appDataDir}`], {
    stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env, LC_ALL: 'en_US.UTF-8', LC_MESSAGES: 'en_US.UTF-8', LANG: 'en_US.UTF-8' }
  });

  let stderr = '';
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', chunk => { stderr += chunk; });

  try {
    const rpc = createRpcClient(child);
    const init = await rpc.request('initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'test-client', version: '1.0.0' }
    });
    assert.equal(init.serverInfo.name, 'agy-usage-stats');
    rpc.notify('notifications/initialized', {});

    // 1. Verify tools/list metadata including Antigravity entrypoints
    const toolsRes = await rpc.request('tools/list', {});
    const openTool = toolsRes.tools.find(t => t.name === 'open_usage_overview');
    const queryTool = toolsRes.tools.find(t => t.name === 'query_usage_overview');
    const localeTool = toolsRes.tools.find(t => t.name === 'sync_usage_locale');
    const checkUpdateTool = toolsRes.tools.find(t => t.name === 'check_plugin_update');
    const applyUpdateTool = toolsRes.tools.find(t => t.name === 'apply_plugin_update');
    assert.ok(openTool, 'open_usage_overview should be registered');
    assert.ok(queryTool, 'query_usage_overview should be registered');
    assert.ok(localeTool, 'sync_usage_locale should be registered');
    assert.ok(checkUpdateTool, 'check_plugin_update should be registered');
    assert.ok(applyUpdateTool, 'apply_plugin_update should be registered');
    assert.equal(openTool.title, 'Usage');
    assert.equal(openTool._meta?.ui?.resourceUri, 'ui://agy-usage-stats/overview.html');
    assert.deepEqual(openTool._meta?.['com.google.antigravity/ui']?.entrypoints, [
      { type: 'global', title: 'Usage' },
      { type: 'aux_pane', title: 'Usage' }
    ]);
    assert.deepEqual(queryTool._meta?.ui?.visibility, ['app']);
    assert.deepEqual(localeTool._meta?.ui?.visibility, ['app']);
    assert.deepEqual(checkUpdateTool._meta?.ui?.visibility, ['app']);
    assert.deepEqual(applyUpdateTool._meta?.ui?.visibility, ['app']);

    // 2. Verify resources/list and resources/read
    const resourcesRes = await rpc.request('resources/list', {});
    const uiRes = resourcesRes.resources.find(r => r.uri === 'ui://agy-usage-stats/overview.html');
    assert.ok(uiRes, 'UI resource should be listed');
    assert.equal(uiRes.mimeType, 'text/html;profile=mcp-app');

    const readRes = await rpc.request('resources/read', { uri: 'ui://agy-usage-stats/overview.html' });
    const html = readRes.contents?.[0]?.text || '';
    assert.ok(html.includes('<!doctype html>'), 'HTML should be valid');
    assert.ok(Buffer.byteLength(html, 'utf8') < 1024 * 1024, 'HTML should be under 1 MiB');
    assert.doesNotMatch(html, /<script[^>]+src=/i);
    assert.doesNotMatch(html, /<link[^>]+rel=["']stylesheet["']/i);
    assert.ok(html.includes('<title>Usage</title>'), 'HTML should contain Usage title');
    assert.ok(html.includes('id="us-updated-at"'), 'HTML should include stats updated timestamp element');
    assert.ok(html.includes('us-skel'), 'HTML should include built-in static skeleton markup');
    assert.ok(html.includes('visibilitychange'), 'HTML should include visibilitychange auto-refresh listener');
    assert.ok(html.includes('IntersectionObserver'), 'HTML should include IntersectionObserver visibility detection');
    assert.ok(html.includes('ResizeObserver'), 'HTML should include ResizeObserver viewport detection');
    assert.ok(html.includes('<span id="us-range-label">今天</span>'), 'initial range label should be 今天');
    assert.deepEqual([...html.matchAll(/\{value:"([\w]+)",label:/g)].map(([, value]) => value), [
      'today', 'weeklyQuota', '24h', 'yesterday', 'week', '7d', 'month', '30d', 'all', 'custom'
    ], 'bundled menu should show ranges in the requested order');
    const bootstrapMatch = html.match(/window\.__US_BOOTSTRAP__=(\{[\s\S]*?\});<\/script>/);
    assert.ok(bootstrapMatch, 'HTML should inline initial bootstrap JSON');
    const bootstrap = JSON.parse(bootstrapMatch[1]);
    assert.equal(bootstrap.prefs.range, 'today');
    assert.equal(bootstrap.range.preset, 'today');
    assert.equal(bootstrap.range.start, new Date(bootstrap.range.end).setHours(0, 0, 0, 0));
    assert.equal(bootstrap.summary.totalRequests, countToday(bootstrap.range));
    assert.ok(Number.isFinite(bootstrap?.updatedAtMs) && bootstrap.updatedAtMs > 0);

    // 3. Call open_usage_overview with empty args (entrypoint launch contract)
    const openCall = await rpc.request('tools/call', { name: 'open_usage_overview', arguments: {} });
    assert.ok(openCall.content?.[0]?.text?.includes('用量统计概览'));
    const opened = openCall.structuredContent;
    assert.equal(opened.range.preset, 'today');
    assert.equal(opened.summary.totalRequests, countToday(opened.range));
    assert.equal(openCall.structuredContent?.heatmap?.totalCells, 371);
    if (opened.summary.totalRequests > 0) assert.equal(opened.projects.items[0]?.name, 'project-alpha');
    assert.ok((openCall.structuredContent?.pricing?.rateCount || 0) > 0, 'pricing.rateCount should be populated');

    // 3b. Append a new request to conv-alpha.db and verify non-force query_usage_overview sees it immediately
    const liveDb = new DatabaseSync(join(appDataDir, 'conversations', 'conv-alpha.db'));
    liveDb.prepare('INSERT INTO steps (idx, step_type, status, metadata, step_payload) VALUES (?, ?, ?, ?, ?)')
      .run(3, 1, 3, encodeStepMetadata(Date.now() - 60 * 1000), null);
    liveDb.prepare('INSERT INTO gen_metadata (idx, data) VALUES (?, ?)')
      .run(2, encodeGenerationBlob({
        requestId: 'req-live-increment',
        modelName: 'Gemini 4 Neon (High)',
        inputTokens: 600,
        cacheReadTokens: 1200,
        outputTokens: 250,
        ttftMs: 300,
        streamingMs: 800,
        stepIndices: [3]
      }));
    liveDb.close();

    const incrementalCall = await rpc.request('tools/call', {
      name: 'query_usage_overview',
      arguments: { range: '7d' }
    });
    assert.equal(incrementalCall.structuredContent?.summary?.totalRequests, 4);

    // 4. Call app-only query_usage_overview with persist=true
    const queryCall = await rpc.request('tools/call', {
      name: 'query_usage_overview',
      arguments: { range: '30d', currency: 'CNY', tokenUnit: 'zh', pricingMode: 'promo', persist: true }
    });
    assert.equal(queryCall.structuredContent?.summary?.totalRequests, 5);
    assert.deepEqual(queryCall.structuredContent?.prefs, {
      range: '30d',
      currency: 'CNY',
      tokenUnit: 'zh',
      pricingMode: 'promo'
    });
    const prefsFile = join(dataDir, 'preferences.json');
    assert.ok(existsSync(prefsFile), 'preferences.json should be persisted');
    assert.deepEqual(JSON.parse(readFileSync(prefsFile, 'utf8')), {
      range: '30d',
      currency: 'CNY',
      tokenUnit: 'zh',
      pricingMode: 'promo'
    });

    // An unavailable quota must not change the selected range or show zero usage.
    const quotaCall = await rpc.request('tools/call', {
      name: 'query_usage_overview',
      arguments: { range: 'weeklyQuota', refreshQuota: true, persist: true }
    });
    assert.equal(quotaCall.structuredContent?.prefs?.range, 'weeklyQuota');
    assert.equal(quotaCall.structuredContent?.quota?.status, 'unavailable');
    assert.equal(quotaCall.structuredContent?.summary, null);
    assert.match(quotaCall.content[0].text, /暂无法获取 Gemini 周额度周期/);
    const quotaHtml = (await rpc.request('resources/read', { uri: uiRes.uri })).contents[0].text;
    const quotaBoot = JSON.parse(quotaHtml.match(/window\.__US_BOOTSTRAP__=(\{[\s\S]*?\});<\/script>/)[1]);
    assert.equal(quotaBoot.prefs.range, 'weeklyQuota');
    assert.equal(quotaBoot.quota.status, 'loading');
    assert.equal(quotaBoot.summary, null);

    assert.equal(stderr.trim(), '', `unexpected stderr: ${stderr}`);
  } finally {
    child.kill('SIGTERM');
    rmSync(root, { recursive: true, force: true });
  }
});

test('MCP server ignores unexpanded template placeholder in --data-dir', async () => {
  const root = mkdtempSync(join(tmpdir(), 'agy-usage-placeholder-test-'));
  const child = spawn(process.execPath, [serverPath, '--offline', '--data-dir=${PLUGIN_DATA}', `--app-data-dir=${root}`], {
    cwd: root,
    stdio: ['pipe', 'pipe', 'pipe']
  });
  try {
    const rpc = createRpcClient(child);
    const init = await rpc.request('initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'test-client', version: '1.0.0' }
    });
    assert.equal(init.serverInfo.name, 'agy-usage-stats');
    rpc.notify('notifications/initialized', {});
    await rpc.request('tools/call', { name: 'open_usage_overview', arguments: {} });
    assert.ok(!existsSync(join(root, '${PLUGIN_DATA}')), 'must not create literal ${PLUGIN_DATA} directory');
  } finally {
    child.kill('SIGTERM');
    rmSync(root, { recursive: true, force: true });
  }
});

test('MCP server switches and persists entrypoint title between Usage and 用量统计', async () => {
  assert.ok(existsSync(serverPath), 'dist/server.mjs must exist (run npm run build first)');
  const root = mkdtempSync(join(tmpdir(), 'agy-usage-locale-test-'));
  const appDataDir = join(root, 'antigravity');
  const zhDataDir = join(root, 'plugin-data-zh');
  const dataDir = join(root, 'plugin-data');
  createSyntheticAppData(appDataDir);

  const startServer = (targetDataDir, lcEnv) => spawn(
    process.execPath,
    [serverPath, '--offline', `--data-dir=${targetDataDir}`, `--app-data-dir=${appDataDir}`],
    {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, LC_ALL: lcEnv, LC_MESSAGES: lcEnv, LANG: lcEnv }
    }
  );

  const initClient = async child => {
    const rpc = createRpcClient(child);
    await rpc.request('initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'test-client', version: '1.0.0' }
    });
    rpc.notify('notifications/initialized', {});
    return rpc;
  };

  try {
    // 1. Empty dataDir with zh_CN.UTF-8 starts with 用量统计
    const zhChild = startServer(zhDataDir, 'zh_CN.UTF-8');
    try {
      const rpc = await initClient(zhChild);
      const toolsRes = await rpc.request('tools/list', {});
      const openTool = toolsRes.tools.find(t => t.name === 'open_usage_overview');
      assert.equal(openTool.title, '用量统计');
      assert.deepEqual(openTool._meta?.['com.google.antigravity/ui']?.entrypoints, [
        { type: 'global', title: '用量统计' },
        { type: 'aux_pane', title: '用量统计' }
      ]);
    } finally {
      zhChild.kill('SIGTERM');
    }

    // 2. Empty dataDir with en_US.UTF-8 starts with Usage, then syncs to zh-CN
    const child1 = startServer(dataDir, 'en_US.UTF-8');
    try {
      const rpc = await initClient(child1);
      const initialTools = await rpc.request('tools/list', {});
      const initialOpen = initialTools.tools.find(t => t.name === 'open_usage_overview');
      assert.equal(initialOpen.title, 'Usage');
      assert.deepEqual(initialOpen._meta?.['com.google.antigravity/ui']?.entrypoints, [
        { type: 'global', title: 'Usage' },
        { type: 'aux_pane', title: 'Usage' }
      ]);

      const notifMark1 = rpc.notifications.length;
      const zhSync = await rpc.request('tools/call', {
        name: 'sync_usage_locale',
        arguments: { locale: 'zh-CN' }
      });
      assert.deepEqual(zhSync.structuredContent, { lang: 'zh', title: '用量统计', updated: true });
      await rpc.waitForNotification('notifications/tools/list_changed', notifMark1);

      const updatedTools = await rpc.request('tools/list', {});
      const updatedOpen = updatedTools.tools.find(t => t.name === 'open_usage_overview');
      assert.equal(updatedOpen.title, '用量统计');
      const zhHtmlRes = await rpc.request('resources/read', { uri: 'ui://agy-usage-stats/overview.html' });
      const zhHtml = zhHtmlRes.contents?.[0]?.text || '';
      assert.ok(zhHtml.includes('<title>用量统计</title>'), 'HTML title should match synced zh locale');
      assert.ok(zhHtml.includes('<h1 id="us-title">用量统计</h1>'), 'HTML heading should match synced zh locale');
      assert.equal(updatedOpen._meta?.ui?.resourceUri, 'ui://agy-usage-stats/overview.html');
      assert.equal(updatedOpen._meta?.['ui/resourceUri'], 'ui://agy-usage-stats/overview.html');
      assert.deepEqual(updatedOpen._meta?.['com.google.antigravity/ui']?.entrypoints, [
        { type: 'global', title: '用量统计' },
        { type: 'aux_pane', title: '用量统计' }
      ]);

      const localeFile = join(dataDir, 'host-locale.json');
      assert.ok(existsSync(localeFile), 'host-locale.json should be persisted');
      assert.deepEqual(JSON.parse(readFileSync(localeFile, 'utf8')), { lang: 'zh' });

      // Same effective language (zh-TW -> zh) does not trigger another tools/list_changed
      const notifMark2 = rpc.notifications.length;
      const zhTwSync = await rpc.request('tools/call', {
        name: 'sync_usage_locale',
        arguments: { locale: 'zh-TW' }
      });
      assert.deepEqual(zhTwSync.structuredContent, { lang: 'zh', title: '用量统计', updated: false });
      await new Promise(res => setTimeout(res, 100));
      assert.equal(
        rpc.notifications.slice(notifMark2).some(n => n.method === 'notifications/tools/list_changed'),
        false,
        'must not emit tools/list_changed when normalized language is unchanged'
      );
    } finally {
      child1.kill('SIGTERM');
    }

    // 3. Restart pointing to same dataDir with en_US.UTF-8 env prefers persisted zh locale
    const child2 = startServer(dataDir, 'en_US.UTF-8');
    try {
      const rpc = await initClient(child2);
      const persistedTools = await rpc.request('tools/list', {});
      const persistedOpen = persistedTools.tools.find(t => t.name === 'open_usage_overview');
      assert.equal(persistedOpen.title, '用量统计');
      assert.deepEqual(persistedOpen._meta?.['com.google.antigravity/ui']?.entrypoints, [
        { type: 'global', title: '用量统计' },
        { type: 'aux_pane', title: '用量统计' }
      ]);

      const notifMark3 = rpc.notifications.length;
      const enSync = await rpc.request('tools/call', {
        name: 'sync_usage_locale',
        arguments: { locale: 'en-US' }
      });
      assert.deepEqual(enSync.structuredContent, { lang: 'en', title: 'Usage', updated: true });
      await rpc.waitForNotification('notifications/tools/list_changed', notifMark3);

      const enTools = await rpc.request('tools/list', {});
      const enOpen = enTools.tools.find(t => t.name === 'open_usage_overview');
      assert.equal(enOpen.title, 'Usage');
      assert.deepEqual(enOpen._meta?.['com.google.antigravity/ui']?.entrypoints, [
        { type: 'global', title: 'Usage' },
        { type: 'aux_pane', title: 'Usage' }
      ]);
      assert.deepEqual(JSON.parse(readFileSync(join(dataDir, 'host-locale.json'), 'utf8')), { lang: 'en' });

      // Other non-Chinese locale falls back to Usage without emitting update
      const jaSync = await rpc.request('tools/call', {
        name: 'sync_usage_locale',
        arguments: { locale: 'ja-JP' }
      });
      assert.deepEqual(jaSync.structuredContent, { lang: 'en', title: 'Usage', updated: false });
    } finally {
      child2.kill('SIGTERM');
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) {
      crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function buildSyntheticReleaseZip(version, htmlMarker) {
  const prefix = `agy-usage-stats-v${version}/`;
  const locals = [];
  const central = [];
  let offset = 0;
  for (const rel of RUNTIME_FILES) {
    let data = readFileSync(join(projectRoot, rel));
    if (rel === 'plugin.json') {
      const manifest = JSON.parse(data.toString('utf8'));
      manifest.version = version;
      data = Buffer.from(JSON.stringify(manifest, null, 2) + '\n', 'utf8');
    } else if (rel === 'dist/usage-app.html') {
      data = Buffer.from(data.toString('utf8').replace('</body>', `<!--${htmlMarker}--></body>`), 'utf8');
    }
    const filename = Buffer.from(prefix + rel, 'utf8');
    const sum = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt32LE(sum, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(filename.length, 26);

    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE((3 << 8) | 20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(0x0800, 8);
    cd.writeUInt32LE(sum, 16);
    cd.writeUInt32LE(data.length, 20);
    cd.writeUInt32LE(data.length, 24);
    cd.writeUInt16LE(filename.length, 28);
    cd.writeUInt32LE(offset, 42);

    locals.push(local, filename, data);
    central.push(cd, filename);
    offset += local.length + filename.length + data.length;
  }
  const directory = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(RUNTIME_FILES.length, 8);
  eocd.writeUInt16LE(RUNTIME_FILES.length, 10);
  eocd.writeUInt32LE(directory.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, eocd]);
}

test('MCP server performs check_plugin_update, apply_plugin_update, pins old HTML, and boots into new version', async () => {
  const root = mkdtempSync(join(tmpdir(), 'agy-usage-e2e-update-'));
  const appDataDir = join(root, 'antigravity');
  createSyntheticAppData(appDataDir);
  const installed = installPlugin({ source: projectRoot, home: root, platform: 'darwin' });
  const currentVer = installed.version;
  const targetVer = '99.1.0';
  const marker = 'UPDATED_V99_1_0_MARKER';

  const zipBytes = buildSyntheticReleaseZip(targetVer, marker);
  const zipSha = createHash('sha256').update(zipBytes).digest('hex');

  const httpServer = http.createServer((req, res) => {
    const addr = httpServer.address();
    const base = `http://127.0.0.1:${addr.port}`;
    if (req.url === '/releases/latest') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        tag_name: `v${targetVer}`,
        name: `v${targetVer}`,
        body: 'Test release notes',
        html_url: `https://github.com/melo7up/agy-usage-reply/releases/tag/v${targetVer}`,
        published_at: '2026-12-25T02:00:00Z',
        assets: [
          {
            name: `agy-usage-stats-v${targetVer}.zip`,
            size: zipBytes.length,
            browser_download_url: `${base}/download/agy-usage-stats-v${targetVer}.zip`
          },
          {
            name: `agy-usage-stats-v${targetVer}.zip.sha256`,
            size: 96,
            browser_download_url: `${base}/download/agy-usage-stats-v${targetVer}.zip.sha256`
          }
        ]
      }));
      return;
    }
    if (req.url === `/download/agy-usage-stats-v${targetVer}.zip`) {
      res.writeHead(200, { 'Content-Type': 'application/zip' });
      res.end(zipBytes);
      return;
    }
    if (req.url === `/download/agy-usage-stats-v${targetVer}.zip.sha256`) {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end(`${zipSha}  agy-usage-stats-v${targetVer}.zip\n`);
      return;
    }
    res.writeHead(404);
    res.end('Not Found');
  });

  await new Promise(res => httpServer.listen(0, '127.0.0.1', res));
  const port = httpServer.address().port;
  const apiUrl = `http://127.0.0.1:${port}/releases/latest`;
  const installedServer = join(installed.destination, 'dist', 'server.mjs');

  try {
    const child1 = spawn(process.execPath, [
      installedServer,
      `--data-dir=${installed.dataDir}`,
      `--app-data-dir=${appDataDir}`,
      `--plugin-dir=${installed.destination}`,
      `--release-api-url=${apiUrl}`
    ], { stdio: ['pipe', 'pipe', 'pipe'] });

    try {
      const rpc = createRpcClient(child1);
      const init1 = await rpc.request('initialize', {
        protocolVersion: '2024-11-05',
        capabilities: {},
        clientInfo: { name: 'test-client', version: '1.0.0' }
      });
      assert.equal(init1.serverInfo.version, currentVer);
      rpc.notify('notifications/initialized', {});

      // Prime HTML cache before update
      const htmlBefore = (await rpc.request('resources/read', { uri: 'ui://agy-usage-stats/overview.html' })).contents?.[0]?.text || '';
      assert.ok(!htmlBefore.includes(marker));

      const checkRes = await rpc.request('tools/call', {
        name: 'check_plugin_update',
        arguments: { force: true }
      });
      assert.equal(checkRes.structuredContent?.hasUpdate, true);
      assert.equal(checkRes.structuredContent?.latestVersion, targetVer);
      assert.equal(checkRes.structuredContent?.canSelfUpdate, true);

      const applyRes = await rpc.request('tools/call', {
        name: 'apply_plugin_update',
        arguments: { version: targetVer }
      });
      assert.equal(applyRes.isError, undefined);
      assert.equal(applyRes.structuredContent?.status, 'applied');
      assert.equal(applyRes.structuredContent?.hotReloaded, true);
      assert.equal(applyRes.structuredContent?.requiresRestart, false);
      assert.equal(applyRes.structuredContent?.currentVersion, targetVer);
      assert.equal(JSON.parse(readFileSync(join(installed.destination, 'plugin.json'), 'utf8')).version, targetVer);
      assert.equal(JSON.parse(readFileSync(join(installed.destination, INSTALL_MANIFEST_FILE), 'utf8')).version, targetVer);
      assert.ok(existsSync(join(installed.destination, 'hooks.json')));
      assert.ok(existsSync(join(installed.destination, 'dist', 'turn-duration-hook.mjs')));
      assert.ok(existsSync(join(installed.destination, 'dist', 'server-core.mjs')));

      // Hot-reloaded server serves updated HTML immediately without restarting child1
      const htmlAfter = (await rpc.request('resources/read', { uri: 'ui://agy-usage-stats/overview.html' })).contents?.[0]?.text || '';
      assert.ok(htmlAfter.includes(marker), 'hot-reloaded server must serve updated HTML without restart');
      const bootstrapMatch = htmlAfter.match(/window\.__US_BOOTSTRAP__=(\{[\s\S]*?\});<\/script>/);
      assert.ok(bootstrapMatch);
      const bootstrap = JSON.parse(bootstrapMatch[1]);
      assert.equal(bootstrap?.update?.currentVersion, targetVer);
    } finally {
      child1.kill('SIGTERM');
    }

    // Fresh server process boots into targetVer and serves updated HTML
    const child2 = spawn(process.execPath, [
      installedServer,
      '--offline',
      `--data-dir=${installed.dataDir}`,
      `--app-data-dir=${appDataDir}`,
      `--plugin-dir=${installed.destination}`
    ], { stdio: ['pipe', 'pipe', 'pipe'] });

    try {
      const rpc2 = createRpcClient(child2);
      const init2 = await rpc2.request('initialize', {
        protocolVersion: '2024-11-05',
        capabilities: {},
        clientInfo: { name: 'test-client', version: '1.0.0' }
      });
      assert.equal(init2.serverInfo.version, targetVer);
      rpc2.notify('notifications/initialized', {});
      const htmlRestarted = (await rpc2.request('resources/read', { uri: 'ui://agy-usage-stats/overview.html' })).contents?.[0]?.text || '';
      assert.ok(htmlRestarted.includes(marker), 'restarted server must serve updated HTML');
    } finally {
      child2.kill('SIGTERM');
    }
  } finally {
    await new Promise(res => httpServer.close(res));
    rmSync(root, { recursive: true, force: true });
  }
});
