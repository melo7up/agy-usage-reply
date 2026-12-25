import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { atomicWriteFile, atomicWriteJson } from './atomic-fs.mjs';

export const PLUGIN_NAME = 'agy-usage-stats';
export const INSTALL_MANIFEST_FILE = '.agy-usage-stats-install.json';
export const MIN_NODE_VERSION = [22, 13];

export const RUNTIME_FILES = Object.freeze([
  'plugin.json',
  'mcp_config.json',
  'hooks.json',
  'README.md',
  'LICENSE',
  'assets/logo.svg',
  'rules/AGENTS.md',
  'dist/server.mjs',
  'dist/server-core.mjs',
  'dist/turn-duration-hook.mjs',
  'dist/usage-app.html',
  'lib/atomic-fs.mjs',
  'lib/installer.mjs',
  'scripts/uninstall.mjs'
]);

const CACHE_DATA_FILES = Object.freeze([
  'db-events-cache.json',
  'usage-history-cache.json',
  'fx-rate.json',
  'pricing.json',
  'update-check.json'
]);

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const hasNonAscii = value => typeof value === 'string' && /[^\x00-\x7f]/.test(value);
const isAsciiNodePath = value => typeof value === 'string' && value.length > 0 && !/[^\x20-\x7e]/.test(value) && /(?:^|[\\/])node\.exe$/i.test(value);

function getEnvValue(env, name) {
  if (!env || typeof env !== 'object') return '';
  if (typeof env[name] === 'string') return env[name];
  const lower = name.toLowerCase();
  for (const [key, value] of Object.entries(env)) {
    if (key.toLowerCase() === lower && typeof value === 'string') return value;
  }
  return '';
}

export function parseNodeVersion(value) {
  const match = String(value || '').match(/v?(\d+)\.(\d+)(?:\.(\d+))?/i);
  return match ? [Number(match[1]), Number(match[2])] : null;
}

export function isSupportedNodeVersion(value) {
  const version = parseNodeVersion(value);
  return Boolean(version && (version[0] > MIN_NODE_VERSION[0] || (version[0] === MIN_NODE_VERSION[0] && version[1] >= MIN_NODE_VERSION[1])));
}

function defaultProbeNode(command) {
  if (typeof command !== 'string' || !command.trim() || /[\r\n]/.test(command)) {
    return { exit: 1, version: '' };
  }
  let result;
  if (/\.(?:cmd|bat)$/i.test(command)) {
    if (command.includes('"')) return { exit: 1, version: '' };
    result = spawnSync(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `""${command}" --version"`], {
      encoding: 'utf8',
      windowsHide: true,
      windowsVerbatimArguments: true,
      timeout: 5000
    });
  } else {
    result = spawnSync(command, ['--version'], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 5000
    });
  }
  if (result.error) return { exit: 1, version: '' };
  return { exit: result.status ?? 1, version: `${result.stdout || ''}${result.stderr || ''}` };
}

function defaultFindNodeInPath(env) {
  const result = spawnSync('where.exe', ['node'], {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 5000,
    ...(env ? { env } : {})
  });
  if (result.error || result.status !== 0) return [];
  return String(result.stdout || '').split(/\r?\n/).map(line => line.trim()).filter(Boolean);
}

function probeSucceeded(result) {
  if (typeof result === 'boolean') return result;
  if (typeof result === 'number') return result === 0;
  if (result && typeof result === 'object') {
    if ('ok' in result) return Boolean(result.ok);
    return Number(result.exit ?? result.status ?? result.exitCode) === 0;
  }
  return false;
}

function probeVersion(result) {
  if (typeof result === 'string') return result;
  return String(result?.version ?? result?.stdout ?? '');
}

export function resolveInstallPaths({ home = homedir(), targetDir } = {}) {
  const resolvedHome = resolve(home);
  const pluginDir = targetDir
    ? resolve(targetDir)
    : join(resolvedHome, '.gemini', 'config', 'plugins', PLUGIN_NAME);
  const dataDir = join(resolvedHome, '.gemini', 'antigravity', 'plugin_data', PLUGIN_NAME);
  return { home: resolvedHome, pluginDir, dataDir };
}

export function resolveWindowsNodeCommand({
  platform = process.platform,
  env = process.env,
  home = homedir(),
  execPath = process.execPath,
  probeNode = defaultProbeNode,
  findNodeInPath = defaultFindNodeInPath
} = {}) {
  if (platform !== 'win32') {
    return { patched: false, command: 'node', reason: 'non-windows' };
  }
  const appData = getEnvValue(env, 'APPDATA');
  const userProfile = getEnvValue(env, 'USERPROFILE');
  const sidecarPath = appData ? join(appData, 'Antigravity', 'bin', 'agy-node.cmd') : null;
  const nonAsciiTrigger = [home, userProfile, appData].some(hasNonAscii);
  let brokenAgyNodeTrigger = false;
  if (!nonAsciiTrigger && sidecarPath && existsSync(sidecarPath)) {
    try {
      const res = probeNode(sidecarPath);
      const versionText = probeVersion(res).trim();
      brokenAgyNodeTrigger = !probeSucceeded(res) || (versionText.length > 0 && !parseNodeVersion(versionText));
    } catch {
      brokenAgyNodeTrigger = true;
    }
  }
  if (!nonAsciiTrigger && !brokenAgyNodeTrigger) {
    return { patched: false, command: 'node', reason: 'not-needed' };
  }

  const trigger = nonAsciiTrigger ? 'non-ascii-path' : 'broken-agy-node';
  const candidates = [];
  const trimmedExec = typeof execPath === 'string' ? execPath.trim() : '';
  if (isAsciiNodePath(trimmedExec)) candidates.push(trimmedExec);
  try {
    for (const raw of findNodeInPath(env) || []) {
      const candidate = typeof raw === 'string' ? raw.trim() : '';
      if (isAsciiNodePath(candidate)) candidates.push(candidate);
    }
  } catch {}

  const seen = new Set();
  for (const candidate of candidates) {
    const key = candidate.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    try {
      const res = probeNode(candidate);
      if (probeSucceeded(res) && isSupportedNodeVersion(probeVersion(res))) {
        return { patched: true, command: candidate, reason: 'ascii-node', trigger };
      }
    } catch {}
  }

  return {
    patched: false,
    command: 'node',
    reason: 'node-not-found',
    trigger,
    warning: '检测到 Windows 用户目录包含非 ASCII 字符或 Antigravity 自带 agy-node.cmd 无法正常执行，但未找到可用的纯 ASCII 路径 Node.js（>= 22.13）。请将 Node.js 22.13+ 安装到纯 ASCII 路径（例如 C:\\Program Files\\nodejs\\）后重新安装。'
  };
}

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

function assertOwnedInstallDir(pluginDir) {
  if (!existsSync(pluginDir)) return;
  const manifestPath = join(pluginDir, 'plugin.json');
  if (existsSync(manifestPath)) {
    const manifest = readJson(manifestPath);
    if (manifest?.name !== PLUGIN_NAME) {
      throw new Error(`目标目录已包含其他插件（${manifest?.name || 'unknown'}）：${pluginDir}`);
    }
    return;
  }
  const installMetaPath = join(pluginDir, INSTALL_MANIFEST_FILE);
  if (existsSync(installMetaPath)) {
    const meta = readJson(installMetaPath);
    if (meta?.name !== PLUGIN_NAME) {
      throw new Error(`目标目录已包含其他项目：${pluginDir}`);
    }
  }
}

export function patchHooksConfigJson(rawText, nodeCommand) {
  if (!nodeCommand || nodeCommand === 'node') {
    return typeof rawText === 'string' ? rawText : Buffer.from(rawText).toString('utf8');
  }
  const text = typeof rawText === 'string' ? rawText : Buffer.from(rawText).toString('utf8');
  const hooksConfig = JSON.parse(text);
  const patchHandler = handler => {
    if (handler && typeof handler.command === 'string' && handler.command.startsWith('node ')) {
      handler.command = `"${nodeCommand}" ${handler.command.slice(5)}`;
    }
  };
  for (const spec of Object.values(hooksConfig || {})) {
    if (!spec || typeof spec !== 'object') continue;
    for (const key of ['SessionStart', 'PreInvocation', 'PostInvocation', 'Stop']) {
      if (Array.isArray(spec[key])) spec[key].forEach(patchHandler);
    }
    for (const key of ['PreToolUse', 'PostToolUse']) {
      if (!Array.isArray(spec[key])) continue;
      for (const group of spec[key]) {
        if (Array.isArray(group?.hooks)) group.hooks.forEach(patchHandler);
      }
    }
  }
  return JSON.stringify(hooksConfig, null, 2) + '\n';
}

export function reconcileManagedRuntimeFiles({ pluginDir, hooksJsonText, hookScriptText, serverCoreText } = {}) {
  if (!pluginDir) {
    return { reconciled: false, reason: 'invalid-args' };
  }
  const resolved = resolve(pluginDir);
  if (existsSync(join(resolved, '.git'))) {
    return { reconciled: false, reason: 'dev-repo' };
  }
  const manifestPath = join(resolved, 'plugin.json');
  const installMetaPath = join(resolved, INSTALL_MANIFEST_FILE);
  if (!existsSync(manifestPath) || !existsSync(installMetaPath)) {
    return { reconciled: false, reason: 'unmanaged-dir' };
  }
  const manifest = readJson(manifestPath);
  const installMeta = readJson(installMetaPath);
  if (manifest?.name !== PLUGIN_NAME || installMeta?.name !== PLUGIN_NAME) {
    return { reconciled: false, reason: 'unmanaged-dir' };
  }

  const hooksDst = join(resolved, 'hooks.json');
  const scriptDst = join(resolved, 'dist', 'turn-duration-hook.mjs');
  const coreDst = join(resolved, 'dist', 'server-core.mjs');
  const needHooks = typeof hooksJsonText === 'string' && !existsSync(hooksDst);
  const needScript = typeof hookScriptText === 'string' && !existsSync(scriptDst);
  const needCore = typeof serverCoreText === 'string' && !existsSync(coreDst);
  if (!needHooks && !needScript && !needCore) {
    return { reconciled: false, reason: 'already-present' };
  }

  const nodeCommand = typeof installMeta.nodeCommand === 'string' && installMeta.nodeCommand.trim()
    ? installMeta.nodeCommand.trim()
    : 'node';
  const fileEntries = Array.isArray(installMeta.files) ? [...installMeta.files] : [];
  const upsertEntry = (relPath, bytes) => {
    const hash = sha256(bytes);
    const idx = fileEntries.findIndex(entry => entry?.path === relPath);
    if (idx >= 0) fileEntries[idx] = { path: relPath, sha256: hash };
    else fileEntries.push({ path: relPath, sha256: hash });
  };

  if (needCore) {
    const coreBytes = Buffer.from(serverCoreText, 'utf8');
    atomicWriteFile(coreDst, coreBytes);
    upsertEntry('dist/server-core.mjs', coreBytes);
  }
  if (needScript) {
    const scriptBytes = Buffer.from(hookScriptText, 'utf8');
    atomicWriteFile(scriptDst, scriptBytes);
    upsertEntry('dist/turn-duration-hook.mjs', scriptBytes);
  }
  if (needHooks) {
    const hooksBytes = Buffer.from(patchHooksConfigJson(hooksJsonText, nodeCommand), 'utf8');
    atomicWriteFile(hooksDst, hooksBytes);
    upsertEntry('hooks.json', hooksBytes);
  }

  atomicWriteJson(installMetaPath, { ...installMeta, files: fileEntries });
  return { reconciled: true, wroteHooks: needHooks, wroteScript: needScript, wroteCore: needCore };
}

export function reconcileHookRuntimeFiles(options = {}) {
  return reconcileManagedRuntimeFiles(options);
}

export function installPlugin({
  source,
  home = homedir(),
  targetDir,
  platform = process.platform,
  env = process.env,
  execPath = process.execPath,
  probeNode,
  findNodeInPath
} = {}) {
  const sourceDir = resolve(source);
  const srcManifestPath = join(sourceDir, 'plugin.json');
  if (!existsSync(srcManifestPath)) {
    throw new Error(`源目录缺少 plugin.json：${sourceDir}`);
  }
  const srcManifest = readJson(srcManifestPath);
  if (srcManifest?.name !== PLUGIN_NAME) {
    throw new Error(`源目录插件名称不匹配：${srcManifest?.name || 'unknown'}`);
  }
  const version = String(srcManifest.version || '1.0.0');

  for (const rel of RUNTIME_FILES) {
    if (!existsSync(join(sourceDir, rel))) {
      throw new Error(`缺少运行文件：${rel}（请先运行 npm run build 或使用完整 Release 包）`);
    }
  }

  const { home: resolvedHome, pluginDir, dataDir } = resolveInstallPaths({ home, targetDir });
  assertOwnedInstallDir(pluginDir);

  const nodeRes = resolveWindowsNodeCommand({
    platform,
    env,
    home: resolvedHome,
    execPath,
    ...(probeNode ? { probeNode } : {}),
    ...(findNodeInPath ? { findNodeInPath } : {})
  });

  const plannedWrites = RUNTIME_FILES.map(rel => {
    const src = join(sourceDir, rel);
    const dst = join(pluginDir, rel);
    let nextBytes = readFileSync(src);
    if (rel === 'mcp_config.json' && nodeRes.patched) {
      const mcpConfig = JSON.parse(nextBytes.toString('utf8'));
      if (mcpConfig?.mcpServers?.['usage-stats']) {
        mcpConfig.mcpServers['usage-stats'].command = nodeRes.command;
        nextBytes = Buffer.from(JSON.stringify(mcpConfig, null, 2) + '\n', 'utf8');
      }
    } else if (rel === 'hooks.json' && nodeRes.patched) {
      nextBytes = Buffer.from(patchHooksConfigJson(nextBytes, nodeRes.command), 'utf8');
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
    installedAt: new Date().toISOString(),
    nodeCommand: nodeRes.command,
    files
  };

  mkdirSync(pluginDir, { recursive: true });
  const backups = [];
  const manifestDst = join(pluginDir, INSTALL_MANIFEST_FILE);
  try {
    for (const item of plannedWrites) {
      const existed = existsSync(item.dst);
      const prevBytes = existed ? readFileSync(item.dst) : null;
      backups.push({ dst: item.dst, existed, prevBytes });
      atomicWriteFile(item.dst, item.nextBytes);
    }

    const manifestExisted = existsSync(manifestDst);
    const manifestPrevBytes = manifestExisted ? readFileSync(manifestDst) : null;
    backups.push({ dst: manifestDst, existed: manifestExisted, prevBytes: manifestPrevBytes });
    atomicWriteJson(manifestDst, installManifest);

    for (const file of files) {
      const actual = sha256(readFileSync(join(pluginDir, file.path)));
      if (actual !== file.sha256) {
        throw new Error(`安装后校验失败：${file.path}`);
      }
    }
  } catch (err) {
    for (let i = backups.length - 1; i >= 0; i--) {
      const backup = backups[i];
      try {
        if (backup.existed && backup.prevBytes != null) {
          atomicWriteFile(backup.dst, backup.prevBytes);
        } else {
          rmSync(backup.dst, { force: true });
        }
      } catch {}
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
    ...(nodeRes.warning ? { nodeWarning: nodeRes.warning } : {})
  };
}

export function uninstallPlugin({ home = homedir(), targetDir, keepSettings = false } = {}) {
  const { pluginDir, dataDir } = resolveInstallPaths({ home, targetDir });
  let removedPlugin = false;

  if (existsSync(pluginDir)) {
    const manifestPath = join(pluginDir, 'plugin.json');
    const installMetaPath = join(pluginDir, INSTALL_MANIFEST_FILE);
    const owned = (existsSync(manifestPath) && readJson(manifestPath)?.name === PLUGIN_NAME)
      || (existsSync(installMetaPath) && readJson(installMetaPath)?.name === PLUGIN_NAME);
    if (!owned) {
      throw new Error(`目标目录不属于 ${PLUGIN_NAME}，已中止卸载：${pluginDir}`);
    }
    rmSync(pluginDir, { recursive: true, force: true });
    removedPlugin = true;
  }

  if (existsSync(dataDir)) {
    if (keepSettings) {
      for (const name of CACHE_DATA_FILES) {
        const filePath = join(dataDir, name);
        if (existsSync(filePath)) rmSync(filePath, { force: true });
      }
    } else {
      rmSync(dataDir, { recursive: true, force: true });
    }
  }

  return {
    name: PLUGIN_NAME,
    removedPlugin,
    purgedData: !keepSettings,
    keptSettings: Boolean(keepSettings),
    pluginDir,
    dataDir
  };
}
