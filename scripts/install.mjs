import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { installPlugin, isSupportedNodeVersion } from '../lib/installer.mjs';

function flagValue(args, name) {
  const idx = args.indexOf(name);
  if (idx >= 0 && args[idx + 1]) return args[idx + 1];
  const prefix = `${name}=`;
  const found = args.find(a => a.startsWith(prefix));
  return found ? found.slice(prefix.length) : undefined;
}

const args = process.argv.slice(2);
try {
  if (!isSupportedNodeVersion(process.versions.node)) {
    throw new Error('需要 Node.js 22.13 或更高版本');
  }
  const source = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const result = installPlugin({
    source,
    home: flagValue(args, '--home'),
    targetDir: flagValue(args, '--target')
  });

  if (args.includes('--json')) {
    console.log(JSON.stringify(result));
  } else {
    console.log(`已安装 Usage (${result.name} v${result.version})`);
    console.log(`安装目录：${result.destination}`);
    if (result.nodeCommand !== 'node') {
      console.log(`已自动配置纯 ASCII Node 路径：${result.nodeCommand}`);
    }
    if (result.nodeWarning) {
      console.log(`警告：${result.nodeWarning}`);
    }
    console.log('未修改 ~/.gemini/config/config.json。请打开 Antigravity 的 Customizations / Plugins 页面刷新或启用该插件。');
  }
} catch (error) {
  console.error(`安装失败：${error.message}`);
  process.exitCode = 1;
}
