import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateRawSync } from 'node:zlib';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = resolve(process.argv[2] || join(root, 'release'));
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const version = String(pkg.version || '1.0.0');
const prefix = `agy-usage-stats-v${version}/`;

const RELEASE_FILES = [
  'plugin.json',
  'mcp_config.json',
  'hooks.json',
  'package.json',
  'LICENSE',
  'README.md',
  'docs/INSTALL_AGENT.md',
  'install.sh',
  'install.ps1',
  'uninstall.sh',
  'uninstall.ps1',
  'scripts/install.mjs',
  'scripts/uninstall.mjs',
  'lib/installer.mjs',
  'lib/atomic-fs.mjs',
  'assets/logo.svg',
  'rules/AGENTS.md',
  'dist/server.mjs',
  'dist/server-core.mjs',
  'dist/turn-duration-hook.mjs',
  'dist/usage-app.html'
];

const EXECUTABLE_FILES = new Set(['install.sh', 'uninstall.sh']);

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

for (const rel of RELEASE_FILES) {
  if (!existsSync(join(root, rel))) {
    throw new Error(`Missing release file: ${rel} (run npm run build first)`);
  }
}

const locals = [];
const central = [];
let offset = 0;

for (const rel of RELEASE_FILES) {
  const data = readFileSync(join(root, rel));
  const compressed = deflateRawSync(data, { level: 9 });
  const useDeflate = compressed.length < data.length;
  const payload = useDeflate ? compressed : data;
  const method = useDeflate ? 8 : 0;
  const filename = Buffer.from(prefix + rel, 'utf8');
  const crc = crc32(data);
  const isExec = EXECUTABLE_FILES.has(rel);
  const externalAttrs = ((isExec ? 0o100755 : 0o100644) << 16) >>> 0;

  // Local file header (DEFLATE when smaller, otherwise STORE; UTF-8 flag 0x0800)
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4); // version needed
  local.writeUInt16LE(0x0800, 6); // general purpose bit flag (UTF-8)
  local.writeUInt16LE(method, 8); // compression method
  local.writeUInt16LE(0, 10); // mod time
  local.writeUInt16LE(33, 12); // mod date
  local.writeUInt32LE(crc, 14);
  local.writeUInt32LE(payload.length, 18);
  local.writeUInt32LE(data.length, 22);
  local.writeUInt16LE(filename.length, 26);
  local.writeUInt16LE(0, 28); // extra len

  // Central directory entry
  const cd = Buffer.alloc(46);
  cd.writeUInt32LE(0x02014b50, 0);
  cd.writeUInt16LE((3 << 8) | 20, 4); // version made by: Unix (3), PKZIP 2.0
  cd.writeUInt16LE(20, 6); // version needed
  cd.writeUInt16LE(0x0800, 8); // UTF-8
  cd.writeUInt16LE(method, 10);
  cd.writeUInt32LE(0, 12); // mod time/date
  cd.writeUInt32LE(crc, 16);
  cd.writeUInt32LE(payload.length, 20);
  cd.writeUInt32LE(data.length, 24);
  cd.writeUInt16LE(filename.length, 28);
  cd.writeUInt16LE(0, 30); // extra len
  cd.writeUInt16LE(0, 32); // comment len
  cd.writeUInt16LE(0, 34); // disk start
  cd.writeUInt16LE(0, 36); // internal attrs
  cd.writeUInt32LE(externalAttrs, 38);
  cd.writeUInt32LE(offset, 42);

  locals.push(local, filename, payload);
  central.push(cd, filename);
  offset += local.length + filename.length + payload.length;
}

const directory = Buffer.concat(central);
const eocd = Buffer.alloc(22);
eocd.writeUInt32LE(0x06054b50, 0);
eocd.writeUInt16LE(0, 4);
eocd.writeUInt16LE(0, 6);
eocd.writeUInt16LE(RELEASE_FILES.length, 8);
eocd.writeUInt16LE(RELEASE_FILES.length, 10);
eocd.writeUInt32LE(directory.length, 12);
eocd.writeUInt32LE(offset, 16);
eocd.writeUInt16LE(0, 20);

const zipBytes = Buffer.concat([...locals, directory, eocd]);
const zipName = `agy-usage-stats-v${version}.zip`;
const sha = createHash('sha256').update(zipBytes).digest('hex');

mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, zipName), zipBytes);
writeFileSync(join(outDir, `${zipName}.sha256`), `${sha}  ${zipName}\n`, 'utf8');

console.log(JSON.stringify({
  version,
  files: RELEASE_FILES.length,
  zip: join(outDir, zipName),
  bytes: zipBytes.length,
  sha256: sha
}));
