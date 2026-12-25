import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { deflateRawSync } from 'node:zlib';
import { INSTALL_MANIFEST_FILE, RUNTIME_FILES, installPlugin } from '../lib/installer.mjs';
import {
  compareSemver,
  createUpdateStore,
  defaultNativeDownloader,
  extractZipBuffer,
  inspectInstallTarget,
  isNewerVersion,
  parseMacScutilProxy,
  parseSemver,
  parseSha256Text,
  parseWindowsRegProxy
} from '../lib/updater.mjs';

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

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

function makeZip(entries, { method = 0, corruptCrc = false } = {}) {
  const locals = [];
  const central = [];
  let offset = 0;
  for (const entry of entries) {
    const raw = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data, 'utf8');
    const comp = method === 8 ? deflateRawSync(raw) : raw;
    const filename = Buffer.from(entry.name, 'utf8');
    const sum = (corruptCrc ? (crc32(raw) ^ 0xff) : crc32(raw)) >>> 0;

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(sum, 14);
    local.writeUInt32LE(comp.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(filename.length, 26);

    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE((3 << 8) | 20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(0x0800, 8);
    cd.writeUInt16LE(method, 10);
    cd.writeUInt32LE(sum, 16);
    cd.writeUInt32LE(comp.length, 20);
    cd.writeUInt32LE(raw.length, 24);
    cd.writeUInt16LE(filename.length, 28);
    cd.writeUInt32LE(offset, 42);

    locals.push(local, filename, comp);
    central.push(cd, filename);
    offset += local.length + filename.length + comp.length;
  }

  const directory = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(directory.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, eocd]);
}

function buildPluginZipFromWorkspace(targetVersion) {
  const prefix = `agy-usage-stats-v${targetVersion}/`;
  const entries = RUNTIME_FILES.map(rel => {
    let data = readFileSync(join(projectRoot, rel));
    if (rel === 'plugin.json') {
      const manifest = JSON.parse(data.toString('utf8'));
      manifest.version = targetVersion;
      data = Buffer.from(JSON.stringify(manifest, null, 2) + '\n', 'utf8');
    }
    return { name: prefix + rel, data };
  });
  return makeZip(entries, { method: 0 });
}

test('semver parsing, comparison, and sha256 parsing work as expected', () => {
  assert.equal(parseSemver('v1.2.3')?.normalized, '1.2.3');
  assert.equal(parseSemver('2.0.0-beta.1+build.9')?.normalized, '2.0.0-beta.1');
  assert.equal(parseSemver('not-a-version'), null);

  assert.equal(compareSemver('1.0.1', '1.0.0'), 1);
  assert.equal(compareSemver('1.0.0', '1.0.0-rc.1'), 1);
  assert.equal(compareSemver('1.0.0-rc.2', '1.0.0-rc.10'), -1);
  assert.equal(compareSemver('v1.2.0', '1.2.0'), 0);

  assert.equal(isNewerVersion('v1.1.0', '1.0.0'), true);
  assert.equal(isNewerVersion('1.0.0', '1.0.0'), false);
  assert.equal(isNewerVersion('0.9.9', '1.0.0'), false);
  assert.equal(isNewerVersion('1.1.0-alpha.1', '1.1.0'), false);

  const hex = 'a'.repeat(64);
  assert.equal(parseSha256Text(`${hex}  agy-usage-stats-v1.1.0.zip\n`), hex);
  assert.equal(parseSha256Text(`sha256:${hex.toUpperCase()}`), hex);
  assert.equal(parseSha256Text('invalid'), null);
});

test('extractZipBuffer handles stored/deflate ZIP and rejects corrupted or Zip Slip archives', () => {
  const root = mkdtempSync(join(tmpdir(), 'agy-zip-test-'));
  try {
    const storedZip = makeZip([
      { name: 'pkg-v1.1.0/plugin.json', data: '{"name":"agy-usage-stats","version":"1.1.0"}' },
      { name: 'pkg-v1.1.0/nested/hello.txt', data: 'world' }
    ], { method: 0 });
    const out1 = extractZipBuffer(storedZip, join(root, 'stored'));
    assert.equal(readFileSync(join(out1, 'nested', 'hello.txt'), 'utf8'), 'world');

    const deflateZip = makeZip([
      { name: 'pkg-v1.1.0/plugin.json', data: '{"name":"agy-usage-stats","version":"1.1.0"}' },
      { name: 'pkg-v1.1.0/nested/hello.txt', data: 'hello deflate '.repeat(20) }
    ], { method: 8 });
    const out2 = extractZipBuffer(deflateZip, join(root, 'deflate'));
    assert.equal(readFileSync(join(out2, 'nested', 'hello.txt'), 'utf8'), 'hello deflate '.repeat(20));

    const badCrc = makeZip([
      { name: 'pkg/plugin.json', data: '{"name":"agy-usage-stats","version":"1.1.0"}' }
    ], { corruptCrc: true });
    assert.throws(() => extractZipBuffer(badCrc, join(root, 'badcrc')), /CRC32/);

    const traversal = makeZip([
      { name: '../evil.txt', data: 'pwn' },
      { name: 'plugin.json', data: '{"name":"agy-usage-stats"}' }
    ]);
    assert.throws(() => extractZipBuffer(traversal, join(root, 'traversal')), /越界/);

    const absolute = makeZip([
      { name: '/etc/passwd', data: 'pwn' }
    ]);
    assert.throws(() => extractZipBuffer(absolute, join(root, 'abs')), /绝对路径/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('inspectInstallTarget protects dev repos and unmanaged directories', () => {
  const root = mkdtempSync(join(tmpdir(), 'agy-target-test-'));
  try {
    const devDir = join(root, 'dev');
    mkdirSync(join(devDir, '.git'), { recursive: true });
    assert.deepEqual(inspectInstallTarget(devDir), { canSelfUpdate: false, reason: 'dev-repo' });

    const unmanagedDir = join(root, 'unmanaged');
    mkdirSync(unmanagedDir, { recursive: true });
    writeFileSync(join(unmanagedDir, 'plugin.json'), JSON.stringify({ name: 'agy-usage-stats' }));
    assert.deepEqual(inspectInstallTarget(unmanagedDir), { canSelfUpdate: false, reason: 'unmanaged-dir' });

    const installed = installPlugin({ source: projectRoot, home: root, platform: 'darwin' });
    assert.deepEqual(inspectInstallTarget(installed.destination), { canSelfUpdate: true, reason: null });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('createUpdateStore checks releases with ETag/304, 404, offline, dismiss, and applies verified update', async () => {
  const fakeHome = mkdtempSync(join(tmpdir(), 'agy-updater-test-'));
  try {
    const installed = installPlugin({ source: projectRoot, home: fakeHome, platform: 'darwin' });
    const currentVer = installed.version;
    const targetVer = '99.1.0';
    const newerVer = '99.2.0';
    const zipBytes = buildPluginZipFromWorkspace(targetVer);
    const zipSha = createHash('sha256').update(zipBytes).digest('hex');

    // 1. Offline mode skips network
    let fetchCalls = 0;
    const offlineStore = createUpdateStore({
      dataDir: installed.dataDir,
      pluginDir: installed.destination,
      currentVersion: currentVer,
      offline: true,
      fetcher: async () => { fetchCalls++; throw new Error('should not fetch'); }
    });
    const offlineState = await offlineStore.checkSafe({ force: true });
    assert.equal(offlineState.status, 'offline');
    assert.equal(fetchCalls, 0);

    // 2. 404 (no published release yet) is treated as up-to-date without error
    const noRelStore = createUpdateStore({
      dataDir: join(fakeHome, 'data-404'),
      pluginDir: installed.destination,
      currentVersion: currentVer,
      fetcher: async () => new Response('Not Found', { status: 404 })
    });
    const noRelState = await noRelStore.check({ force: true });
    assert.equal(noRelState.status, 'up-to-date');
    assert.equal(noRelState.hasUpdate, false);
    assert.equal(noRelState.error, null);

    // 3. 200 -> available, then 304 -> preserves cache, then dismiss & higher version un-dismisses
    let apiMode = targetVer;
    let lastIfNoneMatch = null;
    const mockFetcher = async (url, opts = {}) => {
      if (String(url).includes('/releases/latest')) {
        lastIfNoneMatch = opts.headers?.['If-None-Match'] || null;
        if (apiMode === '304') {
          return new Response(null, { status: 304 });
        }
        const ver = apiMode;
        return new Response(JSON.stringify({
          tag_name: `v${ver}`,
          name: `Release v${ver}`,
          body: `Changes in ${ver}`,
          html_url: `https://github.com/melo7up/agy-usage-reply/releases/tag/v${ver}`,
          published_at: '2026-12-25T02:00:00Z',
          assets: [
            {
              name: `agy-usage-stats-v${ver}.zip`,
              size: zipBytes.length,
              digest: `sha256:${zipSha}`,
              browser_download_url: `https://github.com/melo7up/agy-usage-reply/releases/download/v${ver}/agy-usage-stats-v${ver}.zip`
            },
            {
              name: `agy-usage-stats-v${ver}.zip.sha256`,
              size: 96,
              browser_download_url: `https://github.com/melo7up/agy-usage-reply/releases/download/v${ver}/agy-usage-stats-v${ver}.zip.sha256`
            }
          ]
        }), { status: 200, headers: { etag: '"etag-9910"' } });
      }
      if (String(url).endsWith('.sha256')) {
        return new Response(`${zipSha}  agy-usage-stats-v${targetVer}.zip\n`, { status: 200 });
      }
      if (String(url).endsWith('.zip')) {
        return new Response(zipBytes, { status: 200 });
      }
      return new Response('nope', { status: 404 });
    };

    const store = createUpdateStore({
      dataDir: installed.dataDir,
      pluginDir: installed.destination,
      currentVersion: currentVer,
      fetcher: mockFetcher,
      ttlMs: 60000
    });

    const found = await store.check({ force: true });
    assert.equal(found.hasUpdate, true);
    assert.equal(found.latestVersion, targetVer);
    assert.equal(found.hasAsset, true);
    assert.equal(found.canSelfUpdate, true);
    assert.equal(found.status, 'available');

    apiMode = '304';
    const cached304 = await store.check({ force: true });
    assert.equal(lastIfNoneMatch, '"etag-9910"');
    assert.equal(cached304.latestVersion, targetVer);
    assert.equal(cached304.hasUpdate, true);

    const dismissed = store.dismissVersion(targetVer);
    assert.equal(dismissed.isDismissed, true);

    apiMode = newerVer;
    const newer = await store.check({ force: true });
    assert.equal(newer.latestVersion, newerVer);
    assert.equal(newer.isDismissed, false);

    // Switch back to targetVer and verify SHA-256 mismatch aborts update without modifying disk
    apiMode = targetVer;
    await store.check({ force: true });
    const badStore = createUpdateStore({
      dataDir: installed.dataDir,
      pluginDir: installed.destination,
      currentVersion: currentVer,
      fetcher: async url => {
        if (String(url).endsWith('.sha256')) return new Response(`${'0'.repeat(64)}  bad.zip\n`, { status: 200 });
        if (String(url).endsWith('.zip')) return new Response(zipBytes, { status: 200 });
        return new Response('not found', { status: 404 });
      }
    });
    await assert.rejects(() => badStore.applyUpdate({ expectedVersion: targetVer }), /不一致|SHA-256/);
    assert.equal(JSON.parse(readFileSync(join(installed.destination, 'plugin.json'), 'utf8')).version, currentVer);

    // Apply valid targetVer update and verify onBeforeWrite hook and disk manifest
    let pinnedCalled = false;
    const applied = await store.applyUpdate({
      expectedVersion: targetVer,
      onBeforeWrite: () => { pinnedCalled = true; }
    });
    assert.equal(pinnedCalled, true);
    assert.equal(applied.status, 'applied');
    assert.equal(applied.appliedVersion, targetVer);
    assert.equal(applied.requiresRestart, true);
    assert.equal(applied.hasUpdate, false);

    const diskPlugin = JSON.parse(readFileSync(join(installed.destination, 'plugin.json'), 'utf8'));
    assert.equal(diskPlugin.version, targetVer);
    const diskInstall = JSON.parse(readFileSync(join(installed.destination, INSTALL_MANIFEST_FILE), 'utf8'));
    assert.equal(diskInstall.version, targetVer);
    assert.ok(existsSync(join(installed.destination, 'dist', 'server.mjs')));
  } finally {
    rmSync(fakeHome, { recursive: true, force: true });
  }
});

test('createUpdateStore retries zip timeout, falls back to assetDigest if .sha256 times out, and formats timeout errors', async () => {
  const fakeHome = mkdtempSync(join(tmpdir(), 'agy-updater-retry-'));
  try {
    const installed = installPlugin({ source: projectRoot, home: fakeHome, platform: 'darwin' });
    const currentVer = installed.version;
    const targetVer = '99.5.0';
    const zipBytes = buildPluginZipFromWorkspace(targetVer);
    const zipSha = createHash('sha256').update(zipBytes).digest('hex');

    let zipAttempts = 0;
    const retryStore = createUpdateStore({
      dataDir: installed.dataDir,
      pluginDir: installed.destination,
      currentVersion: currentVer,
      retryDelayMs: 0,
      fetcher: async url => {
        if (String(url).includes('/releases/latest')) {
          return new Response(JSON.stringify({
            tag_name: `v${targetVer}`,
            name: `Release v${targetVer}`,
            assets: [
              {
                name: `agy-usage-stats-v${targetVer}.zip`,
                size: zipBytes.length,
                digest: `sha256:${zipSha}`,
                browser_download_url: `https://github.com/melo7up/agy-usage-reply/releases/download/v${targetVer}/agy-usage-stats-v${targetVer}.zip`
              },
              {
                name: `agy-usage-stats-v${targetVer}.zip.sha256`,
                size: 96,
                browser_download_url: `https://github.com/melo7up/agy-usage-reply/releases/download/v${targetVer}/agy-usage-stats-v${targetVer}.zip.sha256`
              }
            ]
          }), { status: 200 });
        }
        if (String(url).endsWith('.zip')) {
          zipAttempts++;
          if (zipAttempts === 1) {
            const err = new Error('The operation was aborted due to timeout');
            err.name = 'TimeoutError';
            throw err;
          }
          return new Response(zipBytes, { status: 200 });
        }
        if (String(url).endsWith('.sha256')) {
          const err = new Error('The operation was aborted due to timeout');
          err.name = 'TimeoutError';
          throw err;
        }
        return new Response('nope', { status: 404 });
      }
    });

    await retryStore.check({ force: true });
    const applied = await retryStore.applyUpdate({ expectedVersion: targetVer });
    assert.equal(zipAttempts, 2);
    assert.equal(applied.appliedVersion, targetVer);

    // Persistent timeout produces clear Chinese message
    const timeoutHome = mkdtempSync(join(tmpdir(), 'agy-updater-to-'));
    try {
      const installed2 = installPlugin({ source: projectRoot, home: timeoutHome, platform: 'darwin' });
      const timeoutStore = createUpdateStore({
        dataDir: installed2.dataDir,
        pluginDir: installed2.destination,
        currentVersion: installed2.version,
        retryDelayMs: 0,
        fetcher: async url => {
          if (String(url).includes('/releases/latest')) {
            return new Response(JSON.stringify({
              tag_name: `v${targetVer}`,
              assets: [{
                name: `agy-usage-stats-v${targetVer}.zip`,
                size: zipBytes.length,
                digest: `sha256:${zipSha}`,
                browser_download_url: `https://github.com/melo7up/agy-usage-reply/releases/download/v${targetVer}/agy-usage-stats-v${targetVer}.zip`
              }]
            }), { status: 200 });
          }
          const err = new Error('The operation was aborted due to timeout');
          err.name = 'TimeoutError';
          throw err;
        }
      });
      await timeoutStore.check({ force: true });
      await assert.rejects(() => timeoutStore.applyUpdate({ expectedVersion: targetVer }), /下载更新包失败（请求超时/);
    } finally {
      rmSync(timeoutHome, { recursive: true, force: true });
    }
  } finally {
    rmSync(fakeHome, { recursive: true, force: true });
  }
});

test('parseMacScutilProxy and parseWindowsRegProxy extract proxies cleanly', () => {
  assert.equal(parseMacScutilProxy('<dictionary> {\n  FTPPassive : 1\n}'), null);
  assert.equal(
    parseMacScutilProxy('  HTTPEnable : 1\n  HTTPPort : 7890\n  HTTPProxy : 127.0.0.1\n  HTTPSEnable : 1\n  HTTPSPort : 7891\n  HTTPSProxy : 127.0.0.1\n'),
    'http://127.0.0.1:7891'
  );
  assert.equal(
    parseMacScutilProxy('  SOCKSEnable : 1\n  SOCKSPort : 7892\n  SOCKSProxy : 127.0.0.1\n'),
    'socks5h://127.0.0.1:7892'
  );

  assert.equal(parseWindowsRegProxy('    ProxyEnable    REG_DWORD    0x0\r\n    ProxyServer    REG_SZ    127.0.0.1:7890\r\n'), null);
  assert.equal(parseWindowsRegProxy('    ProxyEnable    REG_DWORD    0x1\r\n    ProxyServer    REG_SZ    127.0.0.1:7890\r\n'), 'http://127.0.0.1:7890');
  assert.equal(parseWindowsRegProxy('    ProxyEnable    REG_DWORD    0x1\r\n    ProxyServer    REG_SZ    http=127.0.0.1:8080;https=127.0.0.1:8443\r\n'), 'http://127.0.0.1:8443');
  assert.equal(parseWindowsRegProxy('    ProxyEnable    REG_DWORD    0x1\r\n    ProxyServer    REG_SZ    socks=127.0.0.1:1080\r\n'), 'socks5h://127.0.0.1:1080');
});

test('createUpdateStore falls back to nativeDownloader on fetch failed and surfaces cause.code otherwise', async () => {
  const fakeHome = mkdtempSync(join(tmpdir(), 'agy-updater-native-'));
  try {
    const installed = installPlugin({ source: projectRoot, home: fakeHome, platform: 'darwin' });
    const targetVer = '99.6.0';
    const zipBytes = buildPluginZipFromWorkspace(targetVer);
    const zipSha = createHash('sha256').update(zipBytes).digest('hex');

    const failFetch = async () => {
      const err = new TypeError('fetch failed');
      err.cause = Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' });
      throw err;
    };

    // 1. Without nativeDownloader -> surfaces ECONNRESET code clearly
    const noFallbackStore = createUpdateStore({
      dataDir: installed.dataDir,
      pluginDir: installed.destination,
      currentVersion: installed.version,
      retryDelayMs: 0,
      fetcher: failFetch
    });
    await assert.rejects(() => noFallbackStore.check({ force: true }), /ECONNRESET/);

    // 2. With nativeDownloader -> seamlessly completes check and applyUpdate
    let nativeCalls = 0;
    const fallbackStore = createUpdateStore({
      dataDir: installed.dataDir,
      pluginDir: installed.destination,
      currentVersion: installed.version,
      retryDelayMs: 0,
      fetcher: failFetch,
      nativeDownloader: async ({ url }) => {
        nativeCalls++;
        if (String(url).includes('/releases/latest')) {
          return new Response(JSON.stringify({
            tag_name: `v${targetVer}`,
            name: `Release v${targetVer}`,
            assets: [{
              name: `agy-usage-stats-v${targetVer}.zip`,
              size: zipBytes.length,
              digest: `sha256:${zipSha}`,
              browser_download_url: `https://github.com/melo7up/agy-usage-reply/releases/download/v${targetVer}/agy-usage-stats-v${targetVer}.zip`
            }]
          }), { status: 200 });
        }
        return new Response(zipBytes, { status: 200 });
      }
    });

    const found = await fallbackStore.check({ force: true });
    assert.equal(found.hasUpdate, true);
    assert.equal(found.latestVersion, targetVer);
    const applied = await fallbackStore.applyUpdate({ expectedVersion: targetVer });
    assert.equal(applied.appliedVersion, targetVer);
    assert.equal(nativeCalls, 2);

    // 3. Real local curl test for defaultNativeDownloader
    const server = http.createServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
      res.end('CURL_FALLBACK_OK');
    });
    await new Promise(res => server.listen(0, '127.0.0.1', res));
    try {
      const port = server.address().port;
      const dlRes = await defaultNativeDownloader({
        url: `http://127.0.0.1:${port}/test.bin`,
        allowHttp: true,
        timeoutMs: 10000,
        maxBytes: 1024,
        env: {}
      });
      assert.equal(dlRes.ok, true);
      assert.equal(await dlRes.text(), 'CURL_FALLBACK_OK');
    } finally {
      await new Promise(res => server.close(res));
    }
  } finally {
    rmSync(fakeHome, { recursive: true, force: true });
  }
});

test('createUpdateStore honors custom maxAgeMs for auto-check with ETag 304 caching', async () => {
  const fakeHome = mkdtempSync(join(tmpdir(), 'agy-updater-maxage-'));
  try {
    const installed = installPlugin({ source: projectRoot, home: fakeHome, platform: 'darwin' });
    let calls = 0;
    let lastEtag = null;
    const store = createUpdateStore({
      dataDir: installed.dataDir,
      pluginDir: installed.destination,
      currentVersion: installed.version,
      ttlMs: 6 * 60 * 60 * 1000,
      fetcher: async (url, opts = {}) => {
        calls++;
        lastEtag = opts.headers?.['If-None-Match'] || null;
        if (calls === 1) {
          return new Response(JSON.stringify({ tag_name: `v${installed.version}`, assets: [] }), {
            status: 200,
            headers: { etag: '"etag-init"' }
          });
        }
        return new Response(null, { status: 304 });
      }
    });

    await store.check({ force: false, maxAgeMs: 60_000 });
    assert.equal(calls, 1);

    // Within 60s cooldown -> skipped
    await store.check({ force: false, maxAgeMs: 60_000 });
    assert.equal(calls, 1);

    // With maxAgeMs: 0 -> re-checks using ETag 304 even though default TTL is 6h
    await store.check({ force: false, maxAgeMs: 0 });
    assert.equal(calls, 2);
    assert.equal(lastEtag, '"etag-init"');
  } finally {
    rmSync(fakeHome, { recursive: true, force: true });
  }
});
