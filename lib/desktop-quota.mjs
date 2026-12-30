import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { closeSync, fstatSync, mkdtempSync, openSync, readFileSync, readSync, rmSync, statSync } from 'node:fs';
import http from 'node:http';
import { homedir, tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { parseGeminiWeeklyQuota } from './weekly-quota.mjs';

const QUOTA_PATH = '/exa.language_server_pb.LanguageServerService/RetrieveUserQuotaSummary';
const QUOTA_RESPONSE_LIMIT = 1024 * 1024;

function readAsarVersion(path) {
  const fd = openSync(path, 'r');
  try {
    // Electron ASAR: 8-byte header size pickle, then a pickle holding the file index.
    const prefix = Buffer.alloc(16);
    if (readSync(fd, prefix, 0, prefix.length, 0) !== prefix.length) return null;
    const size = fstatSync(fd).size;
    const dataStart = 8 + prefix.readUInt32LE(4);
    const indexSize = prefix.readUInt32LE(12);
    if (prefix.readUInt32LE(0) !== 4 || dataStart > size || indexSize < 2
      || indexSize > 4 * 1024 * 1024 || prefix.length + indexSize > dataStart) return null;
    const index = Buffer.alloc(indexSize);
    if (readSync(fd, index, 0, index.length, prefix.length) !== index.length) return null;
    const entry = JSON.parse(index.toString())?.files?.['package.json'];
    if (!entry || entry.unpacked || !Number.isInteger(entry.size) || entry.size < 2 || entry.size > 64 * 1024
      || typeof entry.offset !== 'string' || !/^\d+$/.test(entry.offset)) return null;
    const offset = Number(entry.offset);
    if (!Number.isSafeInteger(offset) || offset > size - dataStart - entry.size) return null;
    const manifest = Buffer.alloc(entry.size);
    if (readSync(fd, manifest, 0, manifest.length, dataStart + offset) !== manifest.length) return null;
    const { name, version } = JSON.parse(manifest.toString());
    return name === 'antigravity' && typeof version === 'string' && /^\d+\.\d+\.\d+(?:\.\d+)?$/.test(version)
      ? version : null;
  } finally {
    closeSync(fd);
  }
}

function findWindowsDesktop(env, home) {
  // Standard installations only; never search PATH or another process's files.
  const localRoot = env.LOCALAPPDATA || join(home, 'AppData', 'Local');
  const roots = [[localRoot, 'Programs'], [env.ProgramW6432], [env.ProgramFiles], [env['ProgramFiles(x86)']]];
  for (const [root, subdir] of roots) {
    if (!root || !isAbsolute(root) || (process.platform === 'win32' && !/^[a-z]:[\\/]/i.test(root))) continue;
    const install = join(root, subdir || '', 'Antigravity');
    const resources = join(install, 'resources');
    const binary = join(resources, 'bin', 'language_server.exe');
    try {
      if (!statSync(binary).isFile() || !statSync(join(install, 'Antigravity.exe')).isFile()) continue;
      const version = readAsarVersion(join(resources, 'app.asar'));
      if (version) return { binary, version };
    } catch { /* Try the next standard installation location. */ }
  }
  return null;
}

function findDesktop(platform, env, home) {
  if (platform === 'win32') return findWindowsDesktop(env, home);
  if (platform !== 'darwin') return null;
  for (const root of ['/Applications', join(home, 'Applications')]) {
    const contents = join(root, 'Antigravity.app', 'Contents');
    const binary = join(contents, 'Resources', 'bin', 'language_server');
    try {
      if (!statSync(binary).isFile()) continue;
      const plist = readFileSync(join(contents, 'Info.plist'), 'utf8');
      const version = /<key>CFBundleShortVersionString<\/key>\s*<string>(\d+\.\d+\.\d+(?:\.\d+)?)<\/string>/.exec(plist)?.[1];
      if (version) return { binary, version };
    } catch { /* Try the next standard installation location. */ }
  }
  return null;
}

function queryQuota(port, csrf, signal) {
  return new Promise((resolve, reject) => {
    // Talk only to the port announced by our child, never through an env proxy.
    const agent = new http.Agent();
    const req = http.request({ hostname: '127.0.0.1', port, path: QUOTA_PATH, method: 'POST', agent, signal,
      headers: { 'Content-Type': 'application/json', 'Connect-Protocol-Version': '1', 'X-Codeium-Csrf-Token': csrf } }, res => {
      if (res.statusCode !== 200) {
        res.resume();
        resolve(null);
        return;
      }
      let size = 0;
      const chunks = [];
      res.on('data', chunk => {
        size += chunk.length;
        if (size > QUOTA_RESPONSE_LIMIT) req.destroy(new Error('Quota response too large'));
        else chunks.push(chunk);
      });
      res.once('error', reject);
      res.once('end', () => {
        try { resolve(JSON.parse(Buffer.concat(chunks))); } catch (error) { reject(error); }
      });
    });
    req.once('close', () => agent.destroy());
    req.once('error', reject);
    req.end('{}');
  });
}

// A short-lived, prompt-free copy of the desktop engine. It owns authentication;
// the plugin never opens the credential store or probes another process's port.
export async function fetchDesktopQuota({ platform = process.platform, env = process.env, home = homedir(), spawnProcess = spawn } = {}) {
  const desktop = findDesktop(platform, env, home);
  if (!desktop) return null;
  const windows = platform === 'win32';
  const scratch = mkdtempSync(join(tmpdir(), 'agy-usage-quota-'));
  const csrf = randomUUID();
  const lifetime = new AbortController();
  const timeout = setTimeout(() => lifetime.abort(), windows ? 12000 : 8000);
  let child;
  let closed;
  function stop(signal = 'SIGKILL') {
    if (child?.pid) {
      try {
        if (!windows) process.kill(-child.pid, signal);
        else if (child.exitCode === null && child.signalCode === null) child.kill(signal);
      } catch { /* Already gone. */ }
    }
  }
  function cleanScratch() {
    try { rmSync(scratch, { recursive: true, force: true, maxRetries: windows ? 3 : 0, retryDelay: 100 }); } catch {}
  }
  function stopOnExit() { stop(); cleanScratch(); }
  const onTerm = () => stopOnSignal('SIGTERM');
  const onInt = () => stopOnSignal('SIGINT');
  function removeListeners() {
    process.removeListener('exit', stopOnExit);
    process.removeListener('SIGTERM', onTerm);
    process.removeListener('SIGINT', onInt);
  }
  function stopOnSignal(signal) {
    // MCP can be reloaded while the isolated engine is still starting.
    stopOnExit();
    removeListeners();
    process.kill(process.pid, signal);
  }
  process.once('exit', stopOnExit);
  process.once('SIGTERM', onTerm);
  process.once('SIGINT', onInt);
  try {
    child = spawnProcess(desktop.binary, [
      '--standalone', '--override_ide_name', 'antigravity', '--subclient_type', 'hub',
      '--override_ide_version', desktop.version, '--override_user_agent_name', 'antigravity',
      '--https_server_port', '0', '--http_server_port', '0', '--csrf_token', csrf,
      '--app_data_dir', 'antigravity', '--gemini_dir', scratch,
      '--api_server_url', 'https://generativelanguage.googleapis.com',
      '--cloud_code_endpoint', 'https://daily-cloudcode-pa.googleapis.com'
    ], {
      cwd: scratch, stdio: ['ignore', 'pipe', 'pipe'], detached: !windows, windowsHide: windows,
      env: { ...env, ANTIGRAVITY_GEMINI_DIR: scratch, ANTIGRAVITY_VSCODE_HOST: '1' }
    });
    child.once('error', () => lifetime.abort());
    closed = new Promise(resolve => child.once('close', () => { lifetime.abort(); resolve(); }));
    let port;
    for (const stream of [child.stdout, child.stderr]) {
      let tail = '';
      stream.on('data', chunk => {
        const text = tail + chunk.toString();
        // Match the child's HTTP loopback listener, not its HTTPS listener.
        port ||= Number(/listening on \w+ port at (\d+) for HTTP(?=\s)/i.exec(text)?.[1]);
        if (/ANTIGRAVITY_OPEN_URL:/.test(text)) lifetime.abort();
        tail = text.slice(-128);
      });
    }
    while (!port && !lifetime.signal.aborted) await delay(100, undefined, { signal: lifetime.signal });
    if (!Number.isInteger(port) || port < 1 || port > 65535 || lifetime.signal.aborted) return null;
    const payload = await queryQuota(port, csrf, lifetime.signal);
    return parseGeminiWeeklyQuota(payload?.response ?? payload);
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
    lifetime.abort();
    stop('SIGTERM');
    if (closed) await Promise.race([closed, delay(400, undefined, { ref: false })]);
    stop();
    removeListeners();
    cleanScratch();
  }
}
