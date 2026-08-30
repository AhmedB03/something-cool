/**
 * tools/bundle.mjs — produce single-file builds.
 *
 * The app is deliberately buildless in development (ES modules straight to the
 * browser, no watch process). This exists only to emit a self-contained file:
 *   dist/corpus.html    a complete standalone page, openable from the filesystem
 *   dist/artifact.html  the same page as a body fragment, for publishing
 *
 * three.js is bundled in rather than pulled from a CDN so the output has no
 * network dependency at all.
 */
import * as esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'dist');
fs.mkdirSync(out, { recursive: true });

const result = await esbuild.build({
  entryPoints: [path.join(root, 'web/main.js')],
  bundle: true, format: 'esm', minify: true, write: false,
  target: ['es2022'],
  logLevel: 'warning',
});
const js = result.outputFiles[0].text;

const html = fs.readFileSync(path.join(root, 'web/index.html'), 'utf8');
const head = html.match(/<title>([\s\S]*?)<\/title>/)[0];
const style = html.match(/<style>[\s\S]*?<\/style>/)[0];
const body = html.match(/<body>([\s\S]*?)<script type="importmap">/)[1];

const fragment = `${head}\n${style}\n${body}\n<script type="module">\n${js}\n</script>\n`;
fs.writeFileSync(path.join(out, 'artifact.html'), fragment);
fs.writeFileSync(
  path.join(out, 'corpus.html'),
  `<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n` +
  `<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">\n` +
  `${head}\n${style}\n</head>\n<body style="margin:0">\n${body}\n` +
  `<script type="module">\n${js}\n</script>\n</body>\n</html>\n`,
);

const kb = (f) => (fs.statSync(path.join(out, f)).size / 1024).toFixed(0);
console.log(`dist/corpus.html   ${kb('corpus.html')} KB`);
console.log(`dist/artifact.html ${kb('artifact.html')} KB`);
