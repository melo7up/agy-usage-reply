import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compareSemver, parseSemver } from '../lib/updater.mjs';

const ACTIONS_URL = 'https://github.com/melo7up/agy-usage-reply/actions';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const pkgPath = join(root, 'package.json');
const pluginPath = join(root, 'plugin.json');
const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';

export function computeNextVersion(current, spec) {
  const parsedCurrent = parseSemver(current);
  if (!parsedCurrent) {
    throw new Error(`当前版本号格式无效：${current}`);
  }
  const normalizedSpec = String(spec || '').trim();
  if (!normalizedSpec) {
    throw new Error('请指定目标版本：patch | minor | major | current | X.Y.Z');
  }
  if (normalizedSpec === 'current') {
    return parsedCurrent.normalized;
  }
  if (normalizedSpec === 'patch') {
    return `${parsedCurrent.major}.${parsedCurrent.minor}.${parsedCurrent.patch + 1}`;
  }
  if (normalizedSpec === 'minor') {
    return `${parsedCurrent.major}.${parsedCurrent.minor + 1}.0`;
  }
  if (normalizedSpec === 'major') {
    return `${parsedCurrent.major + 1}.0.0`;
  }
  const parsedTarget = parseSemver(normalizedSpec);
  if (!parsedTarget) {
    throw new Error(`不支持的版本参数：${normalizedSpec}（可选 patch | minor | major | current | X.Y.Z）`);
  }
  if (compareSemver(parsedTarget.normalized, parsedCurrent.normalized) <= 0) {
    throw new Error(`目标版本 (${parsedTarget.normalized}) 必须大于当前版本 (${parsedCurrent.normalized})`);
  }
  return parsedTarget.normalized;
}

function parseCliArgs(argv) {
  let target = '';
  let message = '';
  let noPush = false;
  let dryRun = false;
  let allowBranch = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--no-push') noPush = true;
    else if (arg === '--dry-run') dryRun = true;
    else if (arg === '--allow-branch') allowBranch = true;
    else if (arg === '-m' || arg === '--message') {
      const next = argv[++i];
      if (!next) throw new Error(`${arg} 缺少提交说明`);
      message = next;
    } else if (arg.startsWith('--message=')) {
      message = arg.slice('--message='.length);
    } else if (arg.startsWith('-')) {
      throw new Error(`未知参数：${arg}`);
    } else if (!target) {
      target = arg;
    } else {
      throw new Error(`多余的位置参数：${arg}`);
    }
  }

  return { target, message, noPush, dryRun, allowBranch };
}

function runCommand(cmd, args, { capture = false } = {}) {
  const result = spawnSync(cmd, args, {
    cwd: root,
    encoding: 'utf8',
    stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'inherit'
  });
  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    const detail = capture ? (result.stderr || result.stdout || '').trim() : '';
    throw new Error(`命令执行失败：${cmd} ${args.join(' ')}${detail ? `\n${detail}` : ''}`);
  }
  return capture ? String(result.stdout || '').trim() : '';
}

function main() {
  const opts = parseCliArgs(process.argv.slice(2));
  const branch = runCommand('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { capture: true });
  if (!opts.allowBranch && branch !== 'main') {
    throw new Error(`当前分支是 ${branch}，请切换到 main 分支后再发版（或显式传入 --allow-branch）`);
  }

  const pkgRaw = readFileSync(pkgPath, 'utf8');
  const pluginRaw = readFileSync(pluginPath, 'utf8');
  const pkg = JSON.parse(pkgRaw);
  const plugin = JSON.parse(pluginRaw);

  const pkgVer = String(pkg.version || '').trim();
  const pluginVer = String(plugin.version || '').trim();
  if (!pkgVer || pkgVer !== pluginVer) {
    throw new Error(`版本号不一致：package.json (${pkgVer}) !== plugin.json (${pluginVer})`);
  }

  const nextVersion = computeNextVersion(pkgVer, opts.target);
  const versionChanged = nextVersion !== pkgVer;
  const commitMessage = opts.message || `release: v${nextVersion}`;

  if (opts.dryRun) {
    console.log(JSON.stringify({
      dryRun: true,
      branch,
      currentVersion: pkgVer,
      nextVersion,
      versionChanged,
      commitMessage,
      push: !opts.noPush,
      actionsUrl: ACTIONS_URL
    }, null, 2));
    return;
  }

  let modifiedManifests = false;
  try {
    if (versionChanged) {
      pkg.version = nextVersion;
      plugin.version = nextVersion;
      writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n', 'utf8');
      writeFileSync(pluginPath, JSON.stringify(plugin, null, 2) + '\n', 'utf8');
      modifiedManifests = true;
    }

    runCommand(npmCmd, ['run', 'build:release']);
    runCommand(npmCmd, ['test']);
  } catch (err) {
    if (modifiedManifests) {
      writeFileSync(pkgPath, pkgRaw, 'utf8');
      writeFileSync(pluginPath, pluginRaw, 'utf8');
      console.error('已回滚 package.json 与 plugin.json 的版本号修改。');
    }
    throw err;
  }

  const statusOutput = runCommand('git', ['status', '--porcelain'], { capture: true });
  if (statusOutput) {
    runCommand('git', ['add', '-A']);
    runCommand('git', ['commit', '-m', commitMessage]);
  } else {
    const aheadCount = Number(runCommand('git', ['rev-list', '--count', '@{u}..HEAD'], { capture: true }));
    if (!Number.isFinite(aheadCount) || aheadCount <= 0) {
      console.log('工作区无未提交改动，也无待推送提交，已跳过 commit/push。');
      return;
    }
  }

  const commitSha = runCommand('git', ['rev-parse', '--short', 'HEAD'], { capture: true });
  if (!opts.noPush) {
    runCommand('git', ['push', 'origin', branch]);
  }

  console.log(`\n发版流程完成：v${nextVersion} (${commitSha})`);
  if (!opts.noPush) {
    console.log(`GitHub Actions 将自动构建并发布 Release：${ACTIONS_URL}`);
  } else {
    console.log('已跳过 git push（--no-push）。');
  }
}

const currentFile = fileURLToPath(import.meta.url);
const isDirectExecution = process.argv[1] && resolve(process.argv[1]) === currentFile;
if (isDirectExecution) {
  try {
    main();
  } catch (err) {
    console.error(`发版失败：${err?.message || err}`);
    process.exitCode = 1;
  }
}
