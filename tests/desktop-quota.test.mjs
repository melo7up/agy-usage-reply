import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { test } from 'node:test';
import { fetchDesktopQuota } from '../lib/desktop-quota.mjs';

const resetTime = '2027-01-04T00:43:14Z';
const server = `
  import assert from 'node:assert/strict';
  import http from 'node:http';
  const args = process.argv.slice(1);
  const csrf = args[args.indexOf('--csrf_token') + 1];
  assert.match(csrf, /^[a-f0-9-]+$/);
  const service = http.createServer(async (req, res) => {
    assert.equal(req.method, 'POST');
    assert.equal(req.url, '/exa.language_server_pb.LanguageServerService/RetrieveUserQuotaSummary');
    assert.equal(req.headers['x-codeium-csrf-token'], csrf);
    assert.equal(req.headers['connect-protocol-version'], '1');
    let body = '';
    for await (const chunk of req) body += chunk;
    assert.equal(body, '{}');
    res.end(JSON.stringify({ response: { groups: [{ buckets: [{
      bucketId: 'gemini-weekly', window: 'weekly', resetTime: '${resetTime}'
    }] }] } }));
  });
  service.listen(0, '127.0.0.1', () => {
    // Chunked startup logs (including an HTTPS listener) must not give the wrong port.
    process.stderr.write('listening on random port at 1 for HTTP');
    setTimeout(() => {
      process.stderr.write('S\\r\\n');
      process.stderr.write('listening on random port at ' + service.address().port + ' for HTTP\\r\\n');
    }, 200);
  });
`;

function fakeWindowsInstall(t) {
  const temp = realpathSync(tmpdir());
  const home = realpathSync(mkdtempSync(join(temp, 'agy-quota-test-')));
  assert.equal(dirname(home), temp);
  assert.ok(basename(home).startsWith('agy-quota-test-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  return home;
}

function writeInstall(root, version) {
  const resources = join(root, 'Antigravity', 'resources');
  const binary = join(resources, 'bin', 'language_server.exe');
  mkdirSync(dirname(binary), { recursive: true });
  writeFileSync(binary, 'fake language server');
  writeFileSync(join(resources, '..', 'Antigravity.exe'), 'fake desktop app');
  const manifest = Buffer.from(JSON.stringify({ name: 'antigravity', version }));
  const index = Buffer.from(JSON.stringify({ files: { 'package.json': { size: manifest.length, offset: '17' } } }));
  const padding = Buffer.alloc((4 - index.length % 4) % 4);
  const prefix = Buffer.alloc(16);
  prefix.writeUInt32LE(4);
  prefix.writeUInt32LE(8 + index.length + padding.length, 4);
  prefix.writeUInt32LE(4 + index.length + padding.length, 8);
  prefix.writeUInt32LE(index.length, 12);
  writeFileSync(join(resources, 'app.asar'), Buffer.concat([prefix, index, padding, Buffer.alloc(17), manifest]));
  return binary;
}

test('Windows desktop queries its own service and removes scratch files', async t => {
  const home = fakeWindowsInstall(t);
  const local = join(home, '本地应用');
  const binary = writeInstall(join(local, 'Programs'), '2.43.1');
  const machine = join(home, 'Program Files');
  writeInstall(machine, '2.43.0');
  let launch;
  const quota = await fetchDesktopQuota({
    platform: 'win32', home, env: { ...process.env, LOCALAPPDATA: local, ProgramW6432: machine },
    spawnProcess(file, args, options) {
      const child = spawn(process.execPath, ['--input-type=module', '--eval', server, '--', ...args], options);
      launch = { file, args, options, child };
      return child;
    }
  });
  assert.ok(launch, 'launch the desktop language server');
  const { file, args, options, child } = launch;
  assert.equal(file, binary);
  assert.equal(args[args.indexOf('--override_ide_version') + 1], '2.43.1');
  assert.equal(args[args.indexOf('--gemini_dir') + 1], options.cwd);
  assert.equal(options.env.ANTIGRAVITY_GEMINI_DIR, options.cwd);
  assert.equal(options.windowsHide, true);
  assert.equal(options.detached, false);
  assert.ok(child.signalCode != null || child.exitCode != null, 'stop only the child started for this request');
  assert.equal(existsSync(options.cwd), false);
  assert.deepEqual(quota, { resetMs: Date.parse(resetTime), separateArgon: false });
});

test('Windows desktop skips invalid per-user metadata and stops without launching login', async t => {
  const home = fakeWindowsInstall(t);
  writeInstall(join(home, 'AppData', 'Local', 'Programs'), 'not a version');
  const machine = join(home, 'Program Files (x86)');
  const binary = writeInstall(machine, '2.42.0');
  let launch;
  const quota = await fetchDesktopQuota({
    platform: 'win32', home,
    env: { ...process.env, LOCALAPPDATA: '', ProgramW6432: '', ProgramFiles: '', 'ProgramFiles(x86)': machine },
    spawnProcess(file, args, options) {
      const child = spawn(process.execPath, ['--eval', 'process.stdout.write("ANTIGRAVITY_OPEN_URL:\\n"); setInterval(() => {}, 1000)'], options);
      launch = { file, options, child };
      return child;
    }
  });
  assert.equal(quota, null);
  assert.equal(launch?.file, binary);
  assert.ok(launch.child.signalCode != null || launch.child.exitCode != null);
  assert.equal(existsSync(launch.options.cwd), false);
});

test('Windows without a standard desktop installation does not start a quota process', async t => {
  const home = fakeWindowsInstall(t);
  let launched = false;
  const quota = await fetchDesktopQuota({
    platform: 'win32', home, env: { LOCALAPPDATA: 'relative', ProgramFiles: join(home, 'missing') },
    spawnProcess() { launched = true; throw new Error('unexpected spawn'); }
  });
  assert.equal(quota, null);
  assert.equal(launched, false);
});
