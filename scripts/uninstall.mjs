import { tmpdir } from 'node:os';
import { uninstallPlugin } from '../lib/installer.mjs';

function flagValue(args, name) {
  const idx = args.indexOf(name);
  if (idx >= 0 && args[idx + 1]) return args[idx + 1];
  const prefix = `${name}=`;
  const found = args.find(a => a.startsWith(prefix));
  return found ? found.slice(prefix.length) : undefined;
}

const args = process.argv.slice(2);
try {
  // Release CWD handle before removing install directory (avoids Windows EBUSY).
  process.chdir(tmpdir());
  const keepSettings = args.includes('--keep-settings');
  const result = uninstallPlugin({
    home: flagValue(args, '--home'),
    targetDir: flagValue(args, '--target'),
    keepSettings
  });

  if (args.includes('--json')) {
    console.log(JSON.stringify(result));
  } else if (result.removedPlugin) {
    console.log(result.keptSettings ? '已卸载 Usage (agy-usage-stats)，偏好设置已保留，原生聊天记录未受影响。' : '已卸载 Usage (agy-usage-stats) 并清理插件缓存数据，原生聊天记录未受影响。');
  } else {
    console.log(`未发现已安装的 Usage (agy-usage-stats)：${result.pluginDir}`);
  }
} catch (error) {
  console.error(`卸载失败：${error.message}`);
  process.exitCode = 1;
}
