import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, posix, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { inflateRawSync } from 'node:zlib';
import { atomicWriteJson } from './atomic-fs.mjs';
import { INSTALL_MANIFEST_FILE, PLUGIN_NAME, installPlugin } from './installer.mjs';

export const DEFAULT_REPO = 'melo7up/agy-usage-reply';
export const DEFAULT_RELEASE_API_URL = `https://api.github.com/repos/${DEFAULT_REPO}/releases/latest`;
export const UPDATE_CACHE_FILE = 'update-check.json';
export const DEFAULT_CHECK_TTL_MS = 6 * 60 * 60 * 1000;

const ALLOWED_GITHUB_HOSTS = new Set([
  'github.com',
  'api.github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
  'raw.githubusercontent.com',
  'codeload.github.com'
]);

const CHECK_TIMEOUT_MS = 15000;
const DOWNLOAD_TIMEOUT_MS = 60000;
const RETRY_DELAY_MS = 600;
const MAX_RELEASE_NOTES_CHARS = 4000;
const MAX_ZIP_ENTRIES = 200;
const MAX_ZIP_TOTAL_BYTES = 32 * 1024 * 1024;
const MAX_DOWNLOAD_BYTES = 20 * 1024 * 1024;
const MAX_SHA_FILE_BYTES = 64 * 1024;

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function sha256Hex(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function truncateText(value, maxChars = MAX_RELEASE_NOTES_CHARS) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (text.length <= maxChars) return text;
  return `${text.slice(0, maxChars - 1)}…`;
}

export function parseSemver(raw) {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().replace(/^[vV]/, '').split('+')[0];
  const match = cleaned.match(/^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/);
  if (!match) return null;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);
  if (![major, minor, patch].every(Number.isSafeInteger)) return null;
  const prerelease = match[4]
    ? match[4].split('.').map(part => (/^\d+$/.test(part) ? Number(part) : part))
    : [];
  return { major, minor, patch, prerelease, normalized: `${major}.${minor}.${patch}${match[4] ? `-${match[4]}` : ''}` };
}

export function compareSemver(a, b) {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) return 0;
  if (pa.major !== pb.major) return pa.major > pb.major ? 1 : -1;
  if (pa.minor !== pb.minor) return pa.minor > pb.minor ? 1 : -1;
  if (pa.patch !== pb.patch) return pa.patch > pb.patch ? 1 : -1;

  const aPre = pa.prerelease;
  const bPre = pb.prerelease;
  if (aPre.length === 0 && bPre.length === 0) return 0;
  if (aPre.length === 0) return 1;
  if (bPre.length === 0) return -1;

  const len = Math.max(aPre.length, bPre.length);
  for (let i = 0; i < len; i++) {
    if (i >= aPre.length) return -1;
    if (i >= bPre.length) return 1;
    const ai = aPre[i];
    const bi = bPre[i];
    if (ai === bi) continue;
    const aNum = typeof ai === 'number';
    const bNum = typeof bi === 'number';
    if (aNum && bNum) return ai > bi ? 1 : -1;
    if (aNum) return -1;
    if (bNum) return 1;
    return String(ai) > String(bi) ? 1 : -1;
  }
  return 0;
}

export function isNewerVersion(remote, current) {
  const pr = parseSemver(remote);
  const pc = parseSemver(current);
  if (!pr || !pc) return false;
  return compareSemver(pr.normalized, pc.normalized) > 0;
}

export function parseSha256Text(text) {
  if (typeof text !== 'string') return null;
  const trimmed = text.trim();
  if (!trimmed) return null;
  const prefixed = trimmed.match(/^sha256:([0-9a-fA-F]{64})$/);
  if (prefixed) return prefixed[1].toLowerCase();
  const line = trimmed.split(/\r?\n/)[0].trim();
  const match = line.match(/^([0-9a-fA-F]{64})(?:\s+\*?.+)?$/);
  return match ? match[1].toLowerCase() : null;
}

function getAllowedOrigin(releaseApiUrl) {
  if (!releaseApiUrl || releaseApiUrl === DEFAULT_RELEASE_API_URL) return null;
  try {
    return new URL(releaseApiUrl).origin;
  } catch {
    return null;
  }
}

export function isAllowedDownloadUrl(rawUrl, { releaseApiUrl = DEFAULT_RELEASE_API_URL } = {}) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return false;
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  const customOrigin = getAllowedOrigin(releaseApiUrl);
  if (customOrigin && parsed.origin === customOrigin && (parsed.protocol === 'https:' || parsed.protocol === 'http:')) {
    return true;
  }
  return parsed.protocol === 'https:' && ALLOWED_GITHUB_HOSTS.has(parsed.hostname.toLowerCase());
}

function normalizeZipEntryName(rawName) {
  if (typeof rawName !== 'string' || !rawName || rawName.includes('\0')) {
    throw new Error('压缩包包含非法文件路径');
  }
  const unixPath = rawName.replaceAll('\\', '/');
  if (unixPath.startsWith('/') || /^[A-Za-z]:/.test(unixPath)) {
    throw new Error(`压缩包包含绝对路径：${rawName}`);
  }
  const isDir = unixPath.endsWith('/');
  const normalized = posix.normalize(unixPath);
  if (normalized === '..' || normalized.startsWith('../') || normalized.includes('/../')) {
    throw new Error(`压缩包包含越界路径：${rawName}`);
  }
  return { relPath: isDir ? normalized.replace(/\/+$/, '') : normalized, isDir };
}

function ensureInsideDir(baseDir, relPath) {
  const resolvedBase = resolve(baseDir);
  const resolvedTarget = resolve(resolvedBase, relPath);
  const rel = relative(resolvedBase, resolvedTarget);
  if (rel.startsWith('..') || isAbsolute(rel)) {
    throw new Error(`压缩包路径越界：${relPath}`);
  }
  if (resolvedTarget !== resolvedBase && !resolvedTarget.startsWith(resolvedBase + sep)) {
    throw new Error(`压缩包路径越界：${relPath}`);
  }
  return resolvedTarget;
}

function findEocdOffset(buf) {
  const minOffset = Math.max(0, buf.length - 65557);
  for (let i = buf.length - 22; i >= minOffset; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      return i;
    }
  }
  return -1;
}

export function extractZipBuffer(zipBuffer, destDir) {
  const buf = Buffer.isBuffer(zipBuffer) ? zipBuffer : Buffer.from(zipBuffer);
  if (buf.length < 22) {
    throw new Error('更新包不是有效的 ZIP 文件');
  }
  const eocdOffset = findEocdOffset(buf);
  if (eocdOffset < 0) {
    throw new Error('更新包缺少 ZIP 结束目录记录');
  }

  const entryCount = buf.readUInt16LE(eocdOffset + 10);
  const cdSize = buf.readUInt32LE(eocdOffset + 12);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);
  if (entryCount === 0 || entryCount > MAX_ZIP_ENTRIES) {
    throw new Error(`更新包条目数量异常（${entryCount}）`);
  }
  if (cdOffset + cdSize > buf.length) {
    throw new Error('更新包中央目录已损坏');
  }

  const resolvedDest = resolve(destDir);
  mkdirSync(resolvedDest, { recursive: true });

  let cursor = cdOffset;
  let totalBytes = 0;
  const topDirs = new Set();
  let hasRootPluginJson = false;

  for (let i = 0; i < entryCount; i++) {
    if (cursor + 46 > buf.length || buf.readUInt32LE(cursor) !== 0x02014b50) {
      throw new Error('更新包中央目录条目已损坏');
    }
    const method = buf.readUInt16LE(cursor + 10);
    const expectedCrc = buf.readUInt32LE(cursor + 16);
    const compSize = buf.readUInt32LE(cursor + 20);
    const uncompSize = buf.readUInt32LE(cursor + 24);
    const nameLen = buf.readUInt16LE(cursor + 28);
    const extraLen = buf.readUInt16LE(cursor + 30);
    const commentLen = buf.readUInt16LE(cursor + 32);
    const localHeaderOffset = buf.readUInt32LE(cursor + 42);

    const nameEnd = cursor + 46 + nameLen;
    if (nameEnd > buf.length) {
      throw new Error('更新包文件名字段越界');
    }
    const rawName = buf.subarray(cursor + 46, nameEnd).toString('utf8');
    cursor = nameEnd + extraLen + commentLen;

    const { relPath, isDir } = normalizeZipEntryName(rawName);
    if (!relPath || relPath === '.') continue;

    const segments = relPath.split('/').filter(Boolean);
    if (segments.length === 1 && relPath === 'plugin.json' && !isDir) {
      hasRootPluginJson = true;
    } else if (segments.length > 0) {
      topDirs.add(segments[0]);
    }

    const outPath = ensureInsideDir(resolvedDest, relPath);
    if (isDir) {
      mkdirSync(outPath, { recursive: true });
      continue;
    }

    if (localHeaderOffset + 30 > buf.length || buf.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
      throw new Error(`更新包本地文件头损坏：${rawName}`);
    }
    const localNameLen = buf.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = buf.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compSize;
    if (dataEnd > buf.length) {
      throw new Error(`更新包数据段越界：${rawName}`);
    }

    if (totalBytes + uncompSize > MAX_ZIP_TOTAL_BYTES) {
      throw new Error('更新包解压体积超过安全上限');
    }

    const compBytes = buf.subarray(dataStart, dataEnd);
    let fileBytes;
    if (method === 0) {
      fileBytes = compBytes;
    } else if (method === 8) {
      fileBytes = inflateRawSync(compBytes, { maxOutputLength: MAX_ZIP_TOTAL_BYTES - totalBytes + 1 });
    } else {
      throw new Error(`不支持的 ZIP 压缩方式（${method}）：${rawName}`);
    }

    if (fileBytes.length !== uncompSize) {
      throw new Error(`更新包文件大小校验失败：${rawName}`);
    }
    const actualCrc = crc32(fileBytes);
    if (actualCrc !== expectedCrc) {
      throw new Error(`更新包 CRC32 校验失败：${rawName}`);
    }

    totalBytes += fileBytes.length;
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, fileBytes);
  }

  if (hasRootPluginJson) {
    return resolvedDest;
  }
  if (topDirs.size === 1) {
    const candidate = join(resolvedDest, [...topDirs][0]);
    if (existsSync(join(candidate, 'plugin.json'))) {
      return candidate;
    }
  }
  throw new Error('更新包中未找到有效的 plugin.json');
}

export function inspectInstallTarget(pluginDir) {
  if (!pluginDir) {
    return { canSelfUpdate: false, reason: 'unmanaged-dir' };
  }
  const resolved = resolve(pluginDir);
  if (existsSync(join(resolved, '.git'))) {
    return { canSelfUpdate: false, reason: 'dev-repo' };
  }
  try {
    const manifestPath = join(resolved, 'plugin.json');
    const installMetaPath = join(resolved, INSTALL_MANIFEST_FILE);
    if (!existsSync(manifestPath) || !existsSync(installMetaPath)) {
      return { canSelfUpdate: false, reason: 'unmanaged-dir' };
    }
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    const installMeta = JSON.parse(readFileSync(installMetaPath, 'utf8'));
    if (manifest?.name !== PLUGIN_NAME || installMeta?.name !== PLUGIN_NAME) {
      return { canSelfUpdate: false, reason: 'unmanaged-dir' };
    }
    return { canSelfUpdate: true, reason: null };
  } catch {
    return { canSelfUpdate: false, reason: 'unmanaged-dir' };
  }
}

function selectReleaseAssets(assets) {
  if (!Array.isArray(assets) || assets.length === 0) {
    return { assetName: null, assetUrl: null, assetSize: null, sha256AssetUrl: null, assetDigest: null };
  }
  const zipAssets = assets.filter(a => typeof a?.name === 'string' && /\.zip$/i.test(a.name) && typeof a?.browser_download_url === 'string');
  const preferredZip = zipAssets.find(a => /^agy-usage-stats-v.*\.zip$/i.test(a.name))
    || (zipAssets.length === 1 ? zipAssets[0] : null);
  if (!preferredZip) {
    return { assetName: null, assetUrl: null, assetSize: null, sha256AssetUrl: null, assetDigest: null };
  }
  const shaName = `${preferredZip.name}.sha256`;
  const shaAsset = assets.find(a => typeof a?.name === 'string' && a.name === shaName && typeof a?.browser_download_url === 'string');
  const assetDigest = parseSha256Text(preferredZip.digest);
  const size = Number(preferredZip.size);
  return {
    assetName: preferredZip.name,
    assetUrl: preferredZip.browser_download_url,
    assetSize: Number.isFinite(size) && size >= 0 ? size : null,
    sha256AssetUrl: shaAsset?.browser_download_url || null,
    assetDigest
  };
}

async function readResponseBufferWithLimit(res, maxBytes) {
  const contentLength = Number(res.headers?.get?.('content-length'));
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    throw new Error('下载文件体积超过安全上限');
  }
  if (typeof res.arrayBuffer === 'function') {
    const ab = await res.arrayBuffer();
    const buf = Buffer.from(ab);
    if (buf.length > maxBytes) {
      throw new Error('下载文件体积超过安全上限');
    }
    return buf;
  }
  const text = await res.text();
  const buf = Buffer.from(text, 'utf8');
  if (buf.length > maxBytes) {
    throw new Error('下载文件体积超过安全上限');
  }
  return buf;
}

function isTimeoutError(err) {
  const name = String(err?.name || '');
  const msg = String(err?.message || '');
  return name === 'TimeoutError' || name === 'AbortError' || /timeout|timed?\s*out|aborted/i.test(msg);
}

function formatNetworkError(err, fallback = '网络请求失败，请检查网络连接后重试') {
  if (isTimeoutError(err)) {
    return `${fallback}（请求超时，请检查网络或代理设置后重试，也可点击「查看 Release」手动下载）`;
  }
  const msg = String(err?.message || '').trim();
  return msg || fallback;
}

const sleep = ms => new Promise(resolve => {
  const timer = setTimeout(resolve, ms);
  timer.unref?.();
});

async function fetchWithRetry(fetcher, url, init = {}, { attempts = 2, timeoutMs = CHECK_TIMEOUT_MS, retryDelayMs = RETRY_DELAY_MS } = {}) {
  let lastErr = null;
  for (let i = 0; i < attempts; i++) {
    try {
      const res = await fetcher(url, {
        ...init,
        signal: AbortSignal.timeout(timeoutMs)
      });
      if (res && typeof res.status === 'number' && res.status >= 500 && i < attempts - 1) {
        if (retryDelayMs > 0) await sleep(retryDelayMs);
        continue;
      }
      return res;
    } catch (err) {
      lastErr = err;
      if (i < attempts - 1) {
        if (retryDelayMs > 0) await sleep(retryDelayMs);
        continue;
      }
    }
  }
  throw lastErr;
}

export function createUpdateStore({
  dataDir,
  pluginDir,
  currentVersion = '1.0.0',
  offline = false,
  releaseApiUrl = DEFAULT_RELEASE_API_URL,
  fetcher = globalThis.fetch,
  ttlMs = DEFAULT_CHECK_TTL_MS,
  checkTimeoutMs = CHECK_TIMEOUT_MS,
  downloadTimeoutMs = DOWNLOAD_TIMEOUT_MS,
  retryDelayMs = RETRY_DELAY_MS,
  platform = process.platform,
  env = process.env,
  home,
  execPath
} = {}) {
  const cachePath = join(dataDir, UPDATE_CACHE_FILE);
  let inFlightCheck = null;
  let inFlightApply = null;
  let isChecking = false;
  let isUpdating = false;
  let appliedVersion = null;
  let lastError = null;
  let lastStatus = offline ? 'offline' : 'idle';

  const readCache = () => {
    try {
      if (!existsSync(cachePath)) return {};
      const parsed = JSON.parse(readFileSync(cachePath, 'utf8'));
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  };

  const writeCache = record => {
    try {
      atomicWriteJson(cachePath, record);
    } catch {}
  };

  const hasValidAsset = cache => {
    if (!cache?.assetUrl || !isAllowedDownloadUrl(cache.assetUrl, { releaseApiUrl })) return false;
    const hasShaAsset = Boolean(cache.sha256AssetUrl && isAllowedDownloadUrl(cache.sha256AssetUrl, { releaseApiUrl }));
    const hasDigest = Boolean(parseSha256Text(cache.assetDigest));
    return hasShaAsset || hasDigest;
  };

  const getState = () => {
    const cache = readCache();
    const latestVersion = parseSemver(cache.latestVersion)?.normalized || null;
    const normCurrent = parseSemver(currentVersion)?.normalized || String(currentVersion || '1.0.0');
    const hasUpdate = Boolean(latestVersion && isNewerVersion(latestVersion, normCurrent) && latestVersion !== appliedVersion);
    const dismissedVersion = typeof cache.dismissedVersion === 'string' && cache.dismissedVersion ? cache.dismissedVersion : null;
    const isDismissed = Boolean(hasUpdate && dismissedVersion && latestVersion === dismissedVersion);
    const targetInfo = inspectInstallTarget(pluginDir);
    const hasAsset = hasValidAsset(cache);

    let cannotUpdateReason = null;
    if (offline) cannotUpdateReason = 'offline';
    else if (!targetInfo.canSelfUpdate) cannotUpdateReason = targetInfo.reason;
    else if (hasUpdate && !hasAsset) cannotUpdateReason = 'missing-asset';

    let status = lastStatus;
    if (appliedVersion) status = 'applied';
    else if (isUpdating) status = 'updating';
    else if (isChecking) status = 'checking';
    else if (offline) status = 'offline';
    else if (lastError) status = 'error';
    else if (hasUpdate) status = 'available';
    else if (cache.checkedAt) status = 'up-to-date';

    return {
      currentVersion: normCurrent,
      latestVersion,
      hasUpdate,
      dismissedVersion,
      isDismissed,
      releaseName: typeof cache.releaseName === 'string' && cache.releaseName ? cache.releaseName : null,
      releaseNotes: truncateText(cache.releaseNotes),
      releaseUrl: typeof cache.releaseUrl === 'string' && cache.releaseUrl ? cache.releaseUrl : null,
      publishedAt: typeof cache.publishedAt === 'string' && cache.publishedAt ? cache.publishedAt : null,
      assetName: typeof cache.assetName === 'string' && cache.assetName ? cache.assetName : null,
      assetSize: Number.isFinite(Number(cache.assetSize)) ? Number(cache.assetSize) : null,
      hasAsset,
      canSelfUpdate: targetInfo.canSelfUpdate,
      cannotUpdateReason,
      checkedAt: typeof cache.checkedAt === 'string' && cache.checkedAt ? cache.checkedAt : null,
      status,
      appliedVersion,
      requiresRestart: Boolean(appliedVersion),
      error: lastError
    };
  };

  const isStale = () => {
    const cache = readCache();
    const checkedMs = Date.parse(cache.checkedAt || '');
    return !Number.isFinite(checkedMs) || (Date.now() - checkedMs) >= ttlMs;
  };

  const dismissVersion = version => {
    const cache = readCache();
    const normalized = typeof version === 'string' && version.trim()
      ? (parseSemver(version)?.normalized || version.trim())
      : null;
    writeCache({ ...cache, dismissedVersion: normalized });
    return getState();
  };

  const check = async ({ force = false } = {}) => {
    if (offline) {
      lastStatus = 'offline';
      lastError = null;
      return getState();
    }
    if (!force && !isStale()) {
      return getState();
    }
    if (inFlightCheck) return inFlightCheck;

    const run = (async () => {
      isChecking = true;
      lastError = null;
      const prev = readCache();
      try {
        const headers = {
          Accept: 'application/vnd.github+json',
          'User-Agent': `${PLUGIN_NAME}/${currentVersion}`,
          'X-GitHub-Api-Version': '2022-11-28'
        };
        if (prev.etag && prev.latestVersion) {
          headers['If-None-Match'] = prev.etag;
        }
        const res = await fetchWithRetry(fetcher, releaseApiUrl, { headers }, {
          attempts: 2,
          timeoutMs: checkTimeoutMs,
          retryDelayMs
        });
        const checkedAt = new Date().toISOString();

        if (res.status === 304) {
          writeCache({ ...prev, checkedAt });
          lastStatus = isNewerVersion(prev.latestVersion, currentVersion) ? 'available' : 'up-to-date';
          isChecking = false;
          return getState();
        }
        if (res.status === 404) {
          writeCache({
            ...prev,
            latestVersion: parseSemver(currentVersion)?.normalized || String(currentVersion),
            releaseName: null,
            releaseNotes: '',
            releaseUrl: null,
            publishedAt: null,
            assetName: null,
            assetUrl: null,
            assetSize: null,
            sha256AssetUrl: null,
            assetDigest: null,
            etag: null,
            checkedAt
          });
          lastStatus = 'up-to-date';
          isChecking = false;
          return getState();
        }
        if (res.status === 403 || res.status === 429) {
          lastError = 'GitHub API 请求频率受限，请稍后再试';
          lastStatus = 'error';
          throw new Error(lastError);
        }
        if (!res.ok) {
          lastError = `检查更新失败（HTTP ${res.status}）`;
          lastStatus = 'error';
          throw new Error(lastError);
        }

        const data = typeof res.text === 'function'
          ? JSON.parse(await res.text())
          : await res.json();

        if (data?.draft || data?.prerelease) {
          writeCache({
            ...prev,
            checkedAt,
            etag: res.headers?.get?.('etag') || prev.etag || null
          });
          lastStatus = isNewerVersion(prev.latestVersion, currentVersion) ? 'available' : 'up-to-date';
          isChecking = false;
          return getState();
        }

        const parsedTag = parseSemver(data?.tag_name || '');
        if (!parsedTag) {
          lastError = '远端 Release 版本号格式无效';
          lastStatus = 'error';
          throw new Error(lastError);
        }

        const assets = selectReleaseAssets(data?.assets);
        const etag = res.headers?.get?.('etag') || null;
        writeCache({
          ...prev,
          latestVersion: parsedTag.normalized,
          releaseName: typeof data?.name === 'string' && data.name.trim() ? data.name.trim() : `v${parsedTag.normalized}`,
          releaseNotes: truncateText(data?.body || ''),
          releaseUrl: typeof data?.html_url === 'string' ? data.html_url : null,
          publishedAt: typeof data?.published_at === 'string' ? data.published_at : null,
          assetName: assets.assetName,
          assetUrl: assets.assetUrl,
          assetSize: assets.assetSize,
          sha256AssetUrl: assets.sha256AssetUrl,
          assetDigest: assets.assetDigest,
          etag,
          checkedAt
        });
        lastStatus = isNewerVersion(parsedTag.normalized, currentVersion) ? 'available' : 'up-to-date';
        isChecking = false;
        return getState();
      } catch (err) {
        if (!lastError) {
          lastError = formatNetworkError(err, '检查更新失败，请检查网络连接');
        }
        lastStatus = 'error';
        throw new Error(lastError);
      } finally {
        isChecking = false;
        if (inFlightCheck === run) inFlightCheck = null;
      }
    })();

    inFlightCheck = run;
    return run;
  };

  const checkSafe = opts => check(opts).catch(() => getState());

  const applyUpdate = async ({ expectedVersion, onBeforeWrite } = {}) => {
    if (inFlightApply) return inFlightApply;

    const normExpected = expectedVersion ? (parseSemver(expectedVersion)?.normalized || expectedVersion) : null;
    if (appliedVersion && (!normExpected || normExpected === appliedVersion)) {
      return getState();
    }

    const run = (async () => {
      isUpdating = true;
      lastError = null;
      let tempRoot = null;
      try {
        if (offline) {
          throw new Error('当前处于离线模式，无法下载更新');
        }
        const targetInfo = inspectInstallTarget(pluginDir);
        if (!targetInfo.canSelfUpdate) {
          throw new Error(targetInfo.reason === 'dev-repo'
            ? '当前运行于源码开发目录，请使用 git pull 更新'
            : '当前插件目录缺少安装清单，请手动下载 Release 包更新');
        }

        const cache = readCache();
        const state = getState();
        if (!state.hasUpdate || !state.latestVersion) {
          throw new Error('当前没有可安装的新版本');
        }
        if (normExpected && state.latestVersion !== normExpected) {
          throw new Error(`目标版本已变化（期望 v${normExpected}，当前最新 v${state.latestVersion}）`);
        }
        if (!state.hasAsset || !cache.assetUrl) {
          throw new Error('该 Release 缺少安装包或 SHA-256 校验信息');
        }
        if (!isAllowedDownloadUrl(cache.assetUrl, { releaseApiUrl })) {
          throw new Error('更新包下载地址不在受信任的域名白名单内');
        }

        // 1. Download ZIP asset (with timeout retry)
        let zipRes;
        try {
          zipRes = await fetchWithRetry(fetcher, cache.assetUrl, {
            headers: { 'User-Agent': `${PLUGIN_NAME}/${currentVersion}` }
          }, {
            attempts: 2,
            timeoutMs: downloadTimeoutMs,
            retryDelayMs
          });
        } catch (err) {
          throw new Error(formatNetworkError(err, '下载更新包失败'));
        }
        if (!zipRes.ok) {
          throw new Error(`下载更新包失败（HTTP ${zipRes.status}）`);
        }
        if (zipRes.url && !isAllowedDownloadUrl(zipRes.url, { releaseApiUrl })) {
          throw new Error('更新包重定向目标不在受信任的域名白名单内');
        }
        const zipBuffer = await readResponseBufferWithLimit(zipRes, MAX_DOWNLOAD_BYTES);

        // 2. Resolve and verify expected SHA-256 (fall back to API assetDigest if .sha256 fetch times out)
        const shaFromDigest = parseSha256Text(cache.assetDigest);
        let shaFromAsset = null;
        if (cache.sha256AssetUrl) {
          if (!isAllowedDownloadUrl(cache.sha256AssetUrl, { releaseApiUrl })) {
            throw new Error('校验文件下载地址不在受信任的域名白名单内');
          }
          try {
            const shaRes = await fetchWithRetry(fetcher, cache.sha256AssetUrl, {
              headers: { 'User-Agent': `${PLUGIN_NAME}/${currentVersion}` }
            }, {
              attempts: 2,
              timeoutMs: checkTimeoutMs,
              retryDelayMs
            });
            if (!shaRes.ok) {
              if (!shaFromDigest) {
                throw new Error(`下载校验文件失败（HTTP ${shaRes.status}）`);
              }
            } else {
              if (shaRes.url && !isAllowedDownloadUrl(shaRes.url, { releaseApiUrl })) {
                throw new Error('校验文件重定向目标不在受信任的域名白名单内');
              }
              const shaBuf = await readResponseBufferWithLimit(shaRes, MAX_SHA_FILE_BYTES);
              shaFromAsset = parseSha256Text(shaBuf.toString('utf8'));
              if (!shaFromAsset && !shaFromDigest) {
                throw new Error('校验文件内容格式无效');
              }
            }
          } catch (err) {
            if (!shaFromDigest) {
              throw new Error(formatNetworkError(err, '下载校验文件失败'));
            }
          }
        }
        if (shaFromAsset && shaFromDigest && shaFromAsset !== shaFromDigest) {
          throw new Error('Release 校验文件与 GitHub 摘要不一致，已中止更新');
        }
        const expectedSha = shaFromAsset || shaFromDigest;
        if (!expectedSha) {
          throw new Error('缺少有效的 SHA-256 校验摘要，已中止更新');
        }

        const actualSha = sha256Hex(zipBuffer);
        if (actualSha !== expectedSha) {
          throw new Error('更新包 SHA-256 校验不匹配，已中止更新');
        }

        // 3. Extract and verify extracted manifest
        tempRoot = mkdtempSync(join(tmpdir(), 'agy-usage-update-'));
        const extractedRoot = extractZipBuffer(zipBuffer, tempRoot);
        const extractedManifest = JSON.parse(readFileSync(join(extractedRoot, 'plugin.json'), 'utf8'));
        if (extractedManifest?.name !== PLUGIN_NAME) {
          throw new Error('更新包插件名称不匹配');
        }
        const extractedVersion = parseSemver(extractedManifest?.version || '')?.normalized;
        if (!extractedVersion || extractedVersion !== state.latestVersion) {
          throw new Error(`更新包版本不匹配（期望 v${state.latestVersion}，实际 ${extractedManifest?.version || 'unknown'}）`);
        }

        // 4. Pin running server HTML template right before overwriting files on disk
        if (typeof onBeforeWrite === 'function') {
          onBeforeWrite();
        }

        // 5. Atomically install over the managed plugin directory (prefer extracted installer for new RUNTIME_FILES)
        let activeInstallPlugin = installPlugin;
        const extractedInstallerPath = join(extractedRoot, 'lib', 'installer.mjs');
        if (existsSync(extractedInstallerPath)) {
          try {
            const mod = await import(`${pathToFileURL(extractedInstallerPath).href}?t=${Date.now()}`);
            if (typeof mod?.installPlugin === 'function') {
              activeInstallPlugin = mod.installPlugin;
            }
          } catch {
            // Fall back to bundled installer if dynamic import fails.
          }
        }
        activeInstallPlugin({
          source: extractedRoot,
          targetDir: pluginDir,
          ...(home ? { home } : {}),
          platform,
          env,
          ...(execPath ? { execPath } : {})
        });

        appliedVersion = state.latestVersion;
        lastStatus = 'applied';
        lastError = null;
        isUpdating = false;
        return getState();
      } catch (err) {
        lastError = err?.message || '更新失败';
        lastStatus = 'error';
        throw err;
      } finally {
        isUpdating = false;
        if (tempRoot) {
          try { rmSync(tempRoot, { recursive: true, force: true }); } catch {}
        }
        if (inFlightApply === run) inFlightApply = null;
      }
    })();

    inFlightApply = run;
    return run;
  };

  return {
    getState,
    isStale,
    dismissVersion,
    check,
    checkSafe,
    applyUpdate
  };
}
