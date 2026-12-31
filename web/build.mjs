import { copyFileSync, mkdirSync, rmSync } from 'node:fs';
import { build } from 'esbuild';

const out = new URL('../dist-web/', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
await build({
  entryPoints: { app: 'web/app.tsx' }, outdir: out, bundle: true, minify: true, format: 'esm', target: 'es2022',
  jsx: 'automatic', jsxImportSource: 'preact', loader: { '.woff2': 'file', '.woff': 'empty' }, assetNames: '[name]-[hash]', logLevel: 'warning',
});
copyFileSync('web/index.html', `${out}index.html`);
