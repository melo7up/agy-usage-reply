import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import http from 'node:http';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { parseGeminiWeeklyQuota } from './weekly-quota.mjs';

const QUOTA_PATH = '/exa.language_server_pb.LanguageServerService/RetrieveUserQuotaSummary';
const QUOTA_RESPONSE_LIMIT = 1024 * 1024;

function findDesktop() {
  if (process.platform !== 'darwin') return null;
  for (const root of ['/Applications', join(homedir(), 'Applications')]) {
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
export async function fetchDesktopQuota() {
  const desktop = findDesktop();
  if (!desktop) return null;
  const scratch = mkdtempSync(join(tmpdir(), 'agy-usage-quota-'));
  const csrf = randomUUID();
  const lifetime = new AbortController();
  const timeout = setTimeout(() => lifetime.abort(), 8000);
  let child;
  let closed;
  function stop(signal = 'SIGKILL') {
    if (child?.pid) {
      try { process.kill(-child.pid, signal); } catch { /* Already gone. */ }
    }
  }
  function cleanScratch() {
    try { rmSync(scratch, { recursive: true, force: true }); } catch {}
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
    child = spawn(desktop.binary, [
      '--standalone', '--override_ide_name', 'antigravity', '--subclient_type', 'hub',
      '--override_ide_version', desktop.version, '--override_user_agent_name', 'antigravity',
      '--https_server_port', '0', '--http_server_port', '0', '--csrf_token', csrf,
      '--app_data_dir', 'antigravity', '--gemini_dir', scratch,
      '--api_server_url', 'https://generativelanguage.googleapis.com',
      '--cloud_code_endpoint', 'https://daily-cloudcode-pa.googleapis.com'
    ], {
      cwd: scratch, stdio: ['ignore', 'pipe', 'pipe'], detached: true,
      env: { ...process.env, ANTIGRAVITY_GEMINI_DIR: scratch, ANTIGRAVITY_VSCODE_HOST: '1' }
    });
    child.once('error', () => lifetime.abort());
    closed = new Promise(resolve => child.once('close', () => { lifetime.abort(); resolve(); }));
    let port;
    for (const stream of [child.stdout, child.stderr]) {
      let tail = '';
      stream.on('data', chunk => {
        const text = tail + chunk.toString();
        // Match the child's HTTP loopback listener, not its HTTPS listener.
        port ||= Number(/listening on \w+ port at (\d+) for HTTP\b/i.exec(text)?.[1]);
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
