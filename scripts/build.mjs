import { build } from 'esbuild';
import { copyFile, mkdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import vm from 'node:vm';

const root = fileURLToPath(new URL('../', import.meta.url));
const fromRoot = (...parts) => path.join(root, ...parts);

await build({
  entryPoints: [fromRoot('src/extract.js')],
  outfile: fromRoot('src/extract.iife.js'),
  bundle: true,
  format: 'iife',
  globalName: 'CaseLens',
  platform: 'browser',
  target: ['chrome120'],
  minify: true,
  legalComments: 'eof',
  sourcemap: false,
  // executeScript resolves this final Promise and returns the extraction directly.
  // The document guard keeps Node's build-time API probe side-effect free.
  footer: { js: '\n;globalThis.document && globalThis.location ? Promise.resolve(globalThis.CaseLens.extractPage(globalThis.document, { url: globalThis.location.href })) : globalThis.CaseLens;' },
});

await build({
  entryPoints: [fromRoot('scripts/chart-deps.mjs')],
  outfile: fromRoot('vendor/d3/charts.mjs'),
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: ['chrome120'],
  minify: true,
  legalComments: 'eof',
  sourcemap: false,
});

const chartBundle = await readFile(fromRoot('vendor/d3/charts.mjs'), 'utf8');
if (/\b(?:eval|Function)\s*\(/.test(chartBundle)) {
  throw new Error('The chart bundle contains dynamic code generation');
}

await mkdir(fromRoot('vendor/pdfjs'), { recursive: true });
await mkdir(fromRoot('vendor/licenses'), { recursive: true });

const chartPackages = [
  'd3-array', 'd3-axis', 'd3-brush', 'd3-color', 'd3-dispatch', 'd3-drag',
  'd3-ease', 'd3-force', 'd3-format', 'd3-interpolate', 'd3-quadtree',
  'd3-scale', 'd3-selection', 'd3-time', 'd3-time-format', 'd3-timer',
  'd3-transition', 'internmap',
];
const copies = [
  ...chartPackages.map(name => [`node_modules/${name}/LICENSE`, `vendor/licenses/${name}-LICENSE`]),
  ['node_modules/pdfjs-dist/build/pdf.mjs', 'vendor/pdfjs/pdf.mjs'],
  ['node_modules/pdfjs-dist/build/pdf.worker.min.mjs', 'vendor/pdfjs/pdf.worker.min.mjs'],
  ['node_modules/pdfjs-dist/LICENSE', 'vendor/licenses/pdfjs-LICENSE'],
  ['node_modules/defuddle/LICENSE', 'vendor/licenses/defuddle-LICENSE'],
  ['node_modules/@mozilla/readability/LICENSE.md', 'vendor/licenses/readability-LICENSE.md'],
  ['node_modules/linkedom/LICENSE', 'vendor/licenses/linkedom-LICENSE'],
  ['node_modules/esbuild/LICENSE.md', 'vendor/licenses/esbuild-LICENSE.md'],
];

for (const [source, destination] of copies) {
  await copyFile(fromRoot(source), fromRoot(destination));
}

// Remote executable imports are forbidden even though ordinary URL string data
// (for example Schema.org identifiers) is allowed inside packaged libraries.
const bundle = await readFile(fromRoot('src/extract.iife.js'), 'utf8');
const withoutComments = bundle.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1');
const remoteImport = /(?:\bimport\s*(?:\(|[^'\"]*?from\s*)|\brequire\s*\()\s*['\"]https?:\/\//i;
if (remoteImport.test(withoutComments)) {
  throw new Error('Build contains a remote code import');
}

// Defuddle's UMD interop has previously produced an undefined named export.
// Evaluate the actual IIFE and fail the build unless the default import survived.
const sandbox = Object.assign(Object.create(null), { TextEncoder, TextDecoder, URL });
const ExportedDefuddle = vm.runInNewContext(`${bundle}\n;CaseLens.Defuddle;`, sandbox);
if (typeof ExportedDefuddle !== 'function') {
  throw new Error('Built CaseLens.Defuddle is not callable');
}

console.log('Built the extractor and chart modules, and copied PDF.js and licences.');
