import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const distDir = join(root, 'dist');
mkdirSync(distDir, { recursive: true });

const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const pluginManifest = JSON.parse(readFileSync(join(root, 'plugin.json'), 'utf8'));
if (pkg.version !== pluginManifest.version) {
  throw new Error(`Version mismatch: package.json (${pkg.version}) !== plugin.json (${pluginManifest.version})`);
}
const version = String(pluginManifest.version || '1.0.0');
const versionDefine = { __AGY_PLUGIN_VERSION__: JSON.stringify(version) };

// 1. Bundle browser UI into a single self-contained CSP-compliant HTML document.
const uiBuild = await esbuild.build({
  entryPoints: [join(root, 'src', 'ui', 'app.js')],
  bundle: true,
  write: false,
  format: 'iife',
  platform: 'browser',
  target: ['es2022'],
  define: versionDefine,
  minify: true,
  legalComments: 'none'
});
const uiJs = uiBuild.outputFiles[0].text.replaceAll('</script', '<\\/script');
const uiCss = readFileSync(join(root, 'src', 'ui', 'styles.css'), 'utf8');
const htmlTemplate = readFileSync(join(root, 'src', 'ui', 'index.html'), 'utf8');

if (!htmlTemplate.includes('/*__INLINE_CSS__*/') || !htmlTemplate.includes('/*__INLINE_JS__*/')) {
  throw new Error('UI HTML template is missing inline CSS/JS placeholders');
}

const finalHtml = htmlTemplate
  .replace('/*__INLINE_CSS__*/', () => uiCss)
  .replace('/*__INLINE_JS__*/', () => uiJs);

const htmlBytes = Buffer.byteLength(finalHtml, 'utf8');
if (htmlBytes >= 1024 * 1024) {
  throw new Error(`dist/usage-app.html exceeds 1 MiB (${htmlBytes} bytes)`);
}
if (/<script[^>]+src=/i.test(finalHtml) || /<link[^>]+rel=["']stylesheet["']/i.test(finalHtml)) {
  throw new Error('dist/usage-app.html must not contain external script or stylesheet references');
}

const htmlOut = join(distDir, 'usage-app.html');
writeFileSync(htmlOut, finalHtml, 'utf8');

// 2. Bundle PostInvocation turn-duration hook (zero runtime node_modules dependency).
await esbuild.build({
  entryPoints: [join(root, 'src', 'turn-duration-hook.mjs')],
  bundle: true,
  outfile: join(distDir, 'turn-duration-hook.mjs'),
  format: 'esm',
  platform: 'node',
  target: ['node14'],
  external: ['node:*'],
  minify: false,
  legalComments: 'none'
});

const hookBytes = readFileSync(join(distDir, 'turn-duration-hook.mjs')).byteLength;
const hooksJsonText = readFileSync(join(root, 'hooks.json'), 'utf8');
const hookBundleText = readFileSync(join(distDir, 'turn-duration-hook.mjs'), 'utf8');

// 3. Bundle hot-reloadable server core (zero MCP SDK dependency).
await esbuild.build({
  entryPoints: [join(root, 'src', 'server-core.mjs')],
  bundle: true,
  outfile: join(distDir, 'server-core.mjs'),
  format: 'esm',
  platform: 'node',
  target: ['node22'],
  external: ['node:*'],
  define: versionDefine,
  minify: false,
  legalComments: 'none'
});

const coreBytes = readFileSync(join(distDir, 'server-core.mjs')).byteLength;
const serverCoreBundleText = readFileSync(join(distDir, 'server-core.mjs'), 'utf8');

// 4. Bundle thin MCP stdio server shell (zero runtime node_modules dependency).
await esbuild.build({
  entryPoints: [join(root, 'src', 'server.mjs')],
  bundle: true,
  outfile: join(distDir, 'server.mjs'),
  format: 'esm',
  platform: 'node',
  target: ['node22'],
  external: ['node:*'],
  define: {
    ...versionDefine,
    __AGY_HOOKS_JSON__: JSON.stringify(hooksJsonText),
    __AGY_HOOK_BUNDLE__: JSON.stringify(hookBundleText),
    __AGY_SERVER_CORE_BUNDLE__: JSON.stringify(serverCoreBundleText)
  },
  banner: {
    js: "import { createRequire as __usCreateRequire } from 'node:module'; const require = __usCreateRequire(import.meta.url);"
  },
  minify: false,
  legalComments: 'none'
});

const serverBytes = readFileSync(join(distDir, 'server.mjs')).byteLength;
console.log(`Built dist/usage-app.html (${(htmlBytes / 1024).toFixed(1)} KB), dist/server.mjs (${(serverBytes / 1024).toFixed(1)} KB), dist/server-core.mjs (${(coreBytes / 1024).toFixed(1)} KB), and dist/turn-duration-hook.mjs (${(hookBytes / 1024).toFixed(1)} KB)`);
