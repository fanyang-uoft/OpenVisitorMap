import { build } from 'esbuild';
import { copyFile, cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

// Only static display assets go to Pages. Do not publish app-dist, Worker
// bindings, the production session module, setup, or the embed widget.
const out = '.wrangler/ovm/pages/';
await mkdir(out, { recursive: true });
for (const file of [
  'mark.svg',
  'credits.txt',
  'inter.woff2',
  'manrope.woff2',
  'leaflet.css',
  'leaflet.js',
]) {
  await copyFile('app-dist/' + file, out + file);
}
await cp('app-dist/flags', out + 'flags', { recursive: true });
const source = (path) => readFile(path, 'utf8');
const css = await Promise.all(['web/styles.css', 'stage/stage.css', 'demo/demo.css'].map(source));
await writeFile(out + 'demo.css', css.join('\n').replaceAll('url(/', 'url(./'));

const html = (await source('stage/index.html'))
  .replace('Visitor Map · OpenVisitorMap', 'Demo · OpenVisitorMap')
  .replaceAll('"/mark.svg"', '"./mark.svg"')
  .replace(
    /<link rel="stylesheet"[\s\S]*?<\/script>/,
    `<meta http-equiv="Content-Security-Policy" content="default-src 'self'; connect-src 'none'; img-src 'self' data: https://tile.openstreetmap.org; style-src 'self' 'unsafe-inline'; object-src 'none'; form-action 'none'; base-uri 'none'" />
    <link rel="stylesheet" href="./demo.css?v=3" />
    <script defer src="./demo.js?v=4"></script>`,
  )
  .replace('<h1>Visitor Map</h1>', '<h1>Visitor Map <span>Demo</span></h1>')
  .replace(
    /<button\s+id="refresh"[\s\S]*?id="access"[\s\S]*?<\/button>/,
    `<button id="refresh" hidden></button>
          <nav class="demo-view" aria-label="Demo view">
            <a href="?view=public">Public</a>
            <a href="?view=admin">Admin</a>
          </nav>`,
  )
  .replace(/<dialog id="login"[\s\S]*?<\/dialog>/, '');
if (!html.includes('class="demo-view"') || /<form|password|src="\/|href="\/|\/public\.js/.test(html))
  throw new Error('Unexpected demo template');
await writeFile(out + 'index.html', html);

await build({
  entryPoints: ['stage/public.js'],
  outfile: out + 'demo.js',
  bundle: true,
  minify: true,
  target: 'es2022',
  loader: { '.html': 'text' },
  inject: [resolve('demo/runtime.js')],
  plugins: [
    {
      name: 'demo-controls',
      setup(b) {
        b.onResolve({ filter: /^\.\/session\.js$/ }, () => ({
          path: resolve('demo/controls.js'),
        }));
        // The Worker serves Leaflet at the origin root. Pages serves it beside demo.js.
        b.onLoad({ filter: /[\\/]stage[\\/]visit-map\.js$/ }, async ({ path }) => ({
          contents: (await source(path)).replaceAll("'/leaflet.", "'./leaflet."),
        }));
      },
    },
  ],
});
