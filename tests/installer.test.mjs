import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  INSTALL_MANIFEST_FILE,
  installPlugin,
  reconcileManagedRuntimeFiles,
  resolveWindowsNodeCommand,
  uninstallPlugin
} from '../lib/installer.mjs';
import { extractZipBuffer } from '../lib/updater.mjs';

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

test('resolveWindowsNodeCommand handles non-windows, ASCII, non-ASCII, and broken agy-node', () => {
  assert.deepEqual(resolveWindowsNodeCommand({ platform: 'darwin' }), {
    patched: false,
    command: 'node',
    reason: 'non-windows'
  });

  // ASCII Windows path without agy-node issue -> no patch needed
  const cleanWin = resolveWindowsNodeCommand({
    platform: 'win32',
    home: 'C:\\Users\\alice',
    env: { USERPROFILE: 'C:\\Users\\alice', APPDATA: 'C:\\Users\\alice\\AppData\\Roaming' },
    execPath: 'C:\\Program Files\\nodejs\\node.exe'
  });
  assert.equal(cleanWin.patched, false);
  assert.equal(cleanWin.command, 'node');
  assert.equal(cleanWin.reason, 'not-needed');

  // Non-ASCII Windows path with valid ASCII node.exe -> patched
  const zhWin = resolveWindowsNodeCommand({
    platform: 'win32',
    home: 'C:\\Users\\张三',
    env: { USERPROFILE: 'C:\\Users\\张三', APPDATA: 'C:\\Users\\张三\\AppData\\Roaming' },
    execPath: 'C:\\Program Files\\nodejs\\node.exe',
    probeNode: cmd => (cmd === 'C:\\Program Files\\nodejs\\node.exe' ? { exit: 0, version: 'v24.1.0' } : { exit: 1, version: '' }),
    findNodeInPath: () => []
  });
  assert.equal(zhWin.patched, true);
  assert.equal(zhWin.command, 'C:\\Program Files\\nodejs\\node.exe');
  assert.equal(zhWin.trigger, 'non-ascii-path');

  // Non-ASCII Windows path without ASCII node.exe -> warning
  const zhWinMissing = resolveWindowsNodeCommand({
    platform: 'win32',
    home: 'C:\\Users\\张三',
    env: { USERPROFILE: 'C:\\Users\\张三', APPDATA: 'C:\\Users\\张三\\AppData\\Roaming' },
    execPath: 'C:\\Users\\张三\\node.exe',
    probeNode: () => ({ exit: 1, version: '' }),
    findNodeInPath: () => ['C:\\Users\\张三\\node.exe']
  });
  assert.equal(zhWinMissing.patched, false);
  assert.equal(zhWinMissing.reason, 'node-not-found');
  assert.ok(zhWinMissing.warning && zhWinMissing.warning.includes('ASCII'));

  // Broken agy-node.cmd on ASCII Windows path -> falls back to ASCII node.exe
  const tempRoot = mkdtempSync(join(tmpdir(), 'agy-win-probe-'));
  try {
    const fakeBin = join(tempRoot, 'Antigravity', 'bin');
    mkdirSync(fakeBin, { recursive: true });
    writeFileSync(join(fakeBin, 'agy-node.cmd'), '@echo off\r\nexit /b 1\r\n');
    const brokenRes = resolveWindowsNodeCommand({
      platform: 'win32',
      home: tempRoot,
      env: { USERPROFILE: tempRoot, APPDATA: tempRoot },
      execPath: 'C:\\Program Files\\nodejs\\node.exe',
      probeNode: cmd => {
        if (cmd.endsWith('agy-node.cmd')) return { exit: 1, version: '' };
        return { exit: 0, version: 'v22.13.0' };
      },
      findNodeInPath: () => ['C:\\Program Files\\nodejs\\node.exe']
    });
    assert.equal(brokenRes.patched, true);
    assert.equal(brokenRes.trigger, 'broken-agy-node');
    assert.equal(brokenRes.command, 'C:\\Program Files\\nodejs\\node.exe');
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('installPlugin and uninstallPlugin manage files, hashes, Windows patching, and settings preservation', () => {
  const fakeHome = mkdtempSync(join(tmpdir(), 'agy-inst-test-'));
  try {
    const res = installPlugin({
      source: projectRoot,
      home: fakeHome,
      platform: 'win32',
      env: { USERPROFILE: 'C:\\Users\\测试', APPDATA: 'C:\\Users\\测试\\AppData\\Roaming' },
      execPath: 'C:\\Program Files\\nodejs\\node.exe',
      probeNode: () => ({ exit: 0, version: 'v24.0.0' }),
      findNodeInPath: () => []
    });

    const expectedVersion = JSON.parse(readFileSync(join(projectRoot, 'package.json'), 'utf8')).version;
    assert.equal(res.version, expectedVersion);
    assert.equal(res.nodeCommand, 'C:\\Program Files\\nodejs\\node.exe');
    assert.ok(!existsSync(join(fakeHome, '.gemini', 'config', 'config.json')), 'must never touch config.json');

    const installedMcp = JSON.parse(readFileSync(join(res.destination, 'mcp_config.json'), 'utf8'));
    assert.equal(installedMcp.mcpServers['usage-stats'].command, 'C:\\Program Files\\nodejs\\node.exe');
    const sourceMcp = JSON.parse(readFileSync(join(projectRoot, 'mcp_config.json'), 'utf8'));
    assert.equal(sourceMcp.mcpServers['usage-stats'].command, 'node');

    const installedHooks = JSON.parse(readFileSync(join(res.destination, 'hooks.json'), 'utf8'));
    assert.equal(installedHooks['turn-duration'].PostInvocation[0].command, '"C:\\Program Files\\nodejs\\node.exe" dist/turn-duration-hook.mjs');
    const sourceHooks = JSON.parse(readFileSync(join(projectRoot, 'hooks.json'), 'utf8'));
    assert.equal(sourceHooks['turn-duration'].PostInvocation[0].command, 'node dist/turn-duration-hook.mjs');

    const manifest = JSON.parse(readFileSync(join(res.destination, INSTALL_MANIFEST_FILE), 'utf8'));
    assert.equal(manifest.name, 'agy-usage-stats');
    assert.ok(manifest.files.length >= 10);

    // Preserve preferences on reinstall & uninstall with keepSettings
    mkdirSync(res.dataDir, { recursive: true });
    writeFileSync(join(res.dataDir, 'preferences.json'), '{"range":"30d"}\n');
    writeFileSync(join(res.dataDir, 'db-events-cache.json'), '{}');

    installPlugin({ source: projectRoot, home: fakeHome, platform: 'darwin' });
    assert.equal(readFileSync(join(res.dataDir, 'preferences.json'), 'utf8'), '{"range":"30d"}\n');

    const kept = uninstallPlugin({ home: fakeHome, keepSettings: true });
    assert.equal(kept.removedPlugin, true);
    assert.equal(kept.keptSettings, true);
    assert.ok(existsSync(join(res.dataDir, 'preferences.json')));
    assert.ok(!existsSync(join(res.dataDir, 'db-events-cache.json')));

    // Full purge on uninstall without keepSettings
    installPlugin({ source: projectRoot, home: fakeHome, platform: 'darwin' });
    const purged = uninstallPlugin({ home: fakeHome, keepSettings: false });
    assert.equal(purged.purgedData, true);
    assert.ok(!existsSync(res.dataDir));

    // Refuse overwriting a directory owned by a different plugin
    const foreignDir = join(fakeHome, '.gemini', 'config', 'plugins', 'foreign');
    mkdirSync(foreignDir, { recursive: true });
    writeFileSync(join(foreignDir, 'plugin.json'), JSON.stringify({ name: 'other-plugin' }));
    assert.throws(
      () => installPlugin({ source: projectRoot, home: fakeHome, targetDir: foreignDir }),
      /其他插件/
    );
  } finally {
    rmSync(fakeHome, { recursive: true, force: true });
  }
});

test('reconcileManagedRuntimeFiles backfills missing hook and core files in managed install dirs only', () => {
  const fakeHome = mkdtempSync(join(tmpdir(), 'agy-reconcile-test-'));
  try {
    const installed = installPlugin({
      source: projectRoot,
      home: fakeHome,
      platform: 'win32',
      env: { USERPROFILE: 'C:\\Users\\测试', APPDATA: 'C:\\Users\\测试\\AppData\\Roaming' },
      execPath: 'C:\\Program Files\\nodejs\\node.exe',
      probeNode: () => ({ exit: 0, version: 'v24.0.0' }),
      findNodeInPath: () => []
    });

    const hooksDst = join(installed.destination, 'hooks.json');
    const scriptDst = join(installed.destination, 'dist', 'turn-duration-hook.mjs');
    const coreDst = join(installed.destination, 'dist', 'server-core.mjs');
    rmSync(hooksDst, { force: true });
    rmSync(scriptDst, { force: true });
    rmSync(coreDst, { force: true });

    const hooksRaw = readFileSync(join(projectRoot, 'hooks.json'), 'utf8');
    const scriptRaw = '// hook bundle';
    const coreRaw = '// core bundle';
    const res = reconcileManagedRuntimeFiles({
      pluginDir: installed.destination,
      hooksJsonText: hooksRaw,
      hookScriptText: scriptRaw,
      serverCoreText: coreRaw
    });
    assert.equal(res.reconciled, true);
    assert.equal(res.wroteHooks, true);
    assert.equal(res.wroteScript, true);
    assert.equal(res.wroteCore, true);
    assert.equal(readFileSync(scriptDst, 'utf8'), scriptRaw);
    assert.equal(readFileSync(coreDst, 'utf8'), coreRaw);
    const patchedHooks = JSON.parse(readFileSync(hooksDst, 'utf8'));
    assert.equal(patchedHooks['turn-duration'].PostInvocation[0].command, '"C:\\Program Files\\nodejs\\node.exe" dist/turn-duration-hook.mjs');

    const manifest = JSON.parse(readFileSync(join(installed.destination, INSTALL_MANIFEST_FILE), 'utf8'));
    assert.ok(manifest.files.some(f => f.path === 'hooks.json'));
    assert.ok(manifest.files.some(f => f.path === 'dist/turn-duration-hook.mjs'));
    assert.ok(manifest.files.some(f => f.path === 'dist/server-core.mjs'));

    // Second call is a no-op
    const noop = reconcileManagedRuntimeFiles({
      pluginDir: installed.destination,
      hooksJsonText: hooksRaw,
      hookScriptText: scriptRaw,
      serverCoreText: coreRaw
    });
    assert.equal(noop.reconciled, false);
    assert.equal(noop.reason, 'already-present');

    // Dev repo is never touched
    const devRes = reconcileManagedRuntimeFiles({
      pluginDir: projectRoot,
      hooksJsonText: hooksRaw,
      hookScriptText: scriptRaw,
      serverCoreText: coreRaw
    });
    assert.equal(devRes.reconciled, false);
    assert.equal(devRes.reason, 'dev-repo');
  } finally {
    rmSync(fakeHome, { recursive: true, force: true });
  }
});

test('shell and PowerShell scripts satisfy encoding, line-ending, and ConstrainedLanguage rules', () => {
  for (const name of ['install.sh', 'uninstall.sh']) {
    const filePath = join(projectRoot, name);
    const raw = readFileSync(filePath, 'utf8');
    assert.ok(!raw.includes('\r'), `${name} must use LF line endings`);
    const mode = statSync(filePath).mode & 0o111;
    assert.ok(mode !== 0, `${name} must be executable`);
    const check = spawnSync('sh', ['-n', filePath], { encoding: 'utf8' });
    assert.equal(check.status, 0, `${name} syntax check failed: ${check.stderr}`);
  }

  for (const name of ['install.ps1', 'uninstall.ps1']) {
    const buf = readFileSync(join(projectRoot, name));
    assert.deepEqual([...buf.subarray(0, 3)], [0xef, 0xbb, 0xbf], `${name} must start with UTF-8 BOM`);
    const text = buf.subarray(3).toString('utf8');
    assert.ok(text.includes('\r\n'), `${name} must use CRLF line endings`);
    assert.ok(!/\[Environment\]::GetFolderPath/i.test(text), `${name} must stay ConstrainedLanguage-safe`);
  }
});

test('build-release.mjs creates valid cross-platform ZIP with matching SHA-256', () => {
  const pkg = JSON.parse(readFileSync(join(projectRoot, 'package.json'), 'utf8'));
  const zipPath = join(projectRoot, 'release', `agy-usage-stats-v${pkg.version}.zip`);
  const shaPath = `${zipPath}.sha256`;
  assert.ok(existsSync(zipPath), 'release ZIP must exist (run npm run build:release)');
  assert.ok(existsSync(shaPath), 'release .sha256 must exist');

  const bytes = readFileSync(zipPath);
  assert.equal(bytes.subarray(0, 4).toString('binary'), 'PK\x03\x04');
  const expectedSha = readFileSync(shaPath, 'utf8').trim().split(/\s+/)[0];
  const actualSha = createHash('sha256').update(bytes).digest('hex');
  assert.equal(actualSha, expectedSha);
  assert.ok(bytes.length < 800 * 1024, `compressed release ZIP should be < 800 KB, got ${bytes.length}`);

  const extractDir = mkdtempSync(join(tmpdir(), 'agy-rel-extract-'));
  try {
    const extracted = extractZipBuffer(bytes, extractDir);
    for (const entry of ['install.ps1', 'install.sh', 'uninstall.ps1', 'uninstall.sh', 'hooks.json', 'dist/server.mjs', 'dist/server-core.mjs', 'dist/turn-duration-hook.mjs', 'dist/usage-app.html']) {
      assert.ok(existsSync(join(extracted, entry)), `extracted ZIP missing ${entry}`);
    }
  } finally {
    rmSync(extractDir, { recursive: true, force: true });
  }
});
