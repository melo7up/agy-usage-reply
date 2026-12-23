import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createSyntheticAppData } from './helpers/synthetic-db.mjs';

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const serverPath = join(projectRoot, 'dist', 'server.mjs');

function createRpcClient(child) {
  let buffer = '';
  let nextId = 1;
  const pending = new Map();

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
      }
    }
  });

  return {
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
  createSyntheticAppData(appDataDir);

  const child = spawn(process.execPath, [serverPath, '--offline', `--data-dir=${dataDir}`, `--app-data-dir=${appDataDir}`], {
    stdio: ['pipe', 'pipe', 'pipe']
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
    assert.ok(openTool, 'open_usage_overview should be registered');
    assert.ok(queryTool, 'query_usage_overview should be registered');
    assert.equal(openTool._meta?.ui?.resourceUri, 'ui://agy-usage-stats/overview.html');
    assert.deepEqual(openTool._meta?.['com.google.antigravity/ui']?.entrypoints, [
      { type: 'global', title: 'Usage' },
      { type: 'aux_pane', title: 'Usage' }
    ]);
    assert.deepEqual(queryTool._meta?.ui?.visibility, ['app']);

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

    // 3. Call open_usage_overview with empty args (entrypoint launch contract)
    const openCall = await rpc.request('tools/call', { name: 'open_usage_overview', arguments: {} });
    assert.ok(openCall.content?.[0]?.text?.includes('用量统计概览'));
    assert.equal(openCall.structuredContent?.summary?.totalRequests, 3);
    assert.equal(openCall.structuredContent?.heatmap?.totalCells, 371);
    assert.equal(openCall.structuredContent?.projects?.items?.[0]?.name, 'project-alpha');
    assert.ok((openCall.structuredContent?.pricing?.rateCount || 0) > 0, 'pricing.rateCount should be populated');

    // 4. Call app-only query_usage_overview with persist=true
    const queryCall = await rpc.request('tools/call', {
      name: 'query_usage_overview',
      arguments: { range: '30d', currency: 'CNY', tokenUnit: 'zh', pricingMode: 'promo', persist: true }
    });
    assert.equal(queryCall.structuredContent?.summary?.totalRequests, 4);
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
