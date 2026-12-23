import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const distDir = join(root, 'dist');
mkdirSync(distDir, { recursive: true });

// 1. Bundle browser UI into a single self-contained CSP-compliant HTML document.
const uiBuild = await esbuild.build({
  entryPoints: [join(root, 'src', 'ui', 'app.js')],
  bundle: true,
  write: false,
  format: 'iife',
  platform: 'browser',
  target: ['es2022'],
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

// 2. Bundle MCP stdio server (zero runtime node_modules dependency).
await esbuild.build({
  entryPoints: [join(root, 'src', 'server.mjs')],
  bundle: true,
  outfile: join(distDir, 'server.mjs'),
  format: 'esm',
  platform: 'node',
  target: ['node22'],
  external: ['node:*'],
  banner: {
    js: "import { createRequire as __usCreateRequire } from 'node:module'; const require = __usCreateRequire(import.meta.url);"
  },
  minify: false,
  legalComments: 'none'
});

const serverBytes = readFileSync(join(distDir, 'server.mjs')).byteLength;
console.log(`Built dist/usage-app.html (${(htmlBytes / 1024).toFixed(1)} KB) and dist/server.mjs (${(serverBytes / 1024).toFixed(1)} KB)`);
