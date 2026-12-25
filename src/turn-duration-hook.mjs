import { evaluatePostInvocation, getDefaultPluginDataDir } from '../lib/turn-duration.mjs';

function readStdin() {
  return new Promise(resolve => {
    const chunks = [];
    process.stdin.on('data', chunk => chunks.push(chunk));
    process.stdin.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    process.stdin.on('error', () => resolve(''));
  });
}

void (async () => {
  try {
    const raw = await readStdin();
    const input = raw.trim() ? JSON.parse(raw) : {};
    const result = evaluatePostInvocation(input, { dataDir: getDefaultPluginDataDir() });
    process.stdout.write(`${JSON.stringify(result)}\n`);
  } catch {
    process.stdout.write('{}\n');
  }
})();
