import { build } from 'esbuild';
import { copyFile, cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { homepageOrigin } from '../src/config.js';

// Only static display assets go to Pages. Do not publish app-dist, Worker
// bindings, the production session module, setup, or the embed widget.
const root = '.wrangler/ovm/pages/';
const out = root + 'demo/';
await mkdir(out, { recursive: true });
// A local build or fork has no connection to the maintainer's report.
const worker = process.env.OVM_PORTAL_ORIGIN;
if (worker) {
  const shell = await readFile('demo/portal.html', 'utf8');
  await writeFile(root + 'index.html', shell.replaceAll('{{WORKER_ORIGIN}}', homepageOrigin(worker)));
} else {
  await copyFile('demo/redirect.html', root + 'index.html');
}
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
    <link rel="stylesheet" href="./demo.css?v=4" />
    <script defer src="./demo.js?v=8"></script>`,
  )
  .replace('<h1>Visitor Map</h1>', '<h1>Visitor Map <span>Demo</span></h1>')
  .replace(/<button\s+id="refresh"[\s\S]*?<\/button>/, '<button id="refresh" hidden></button>')
  .replace('<dialog id="login"', '<dialog id="login" aria-describedby="demo-note"')
  .replace('<form id="login-form" method="post">', '')
  .replace(
    /<input\s+type="password"[\s\S]*?<\/form>/,
    `<p id="demo-note">No password is required for this demo.</p>
        <button type="button" id="submit-login" autofocus>Continue</button>`,
  );
if (
  !html.includes('id="access"') ||
  !html.includes('id="demo-note"') ||
  /<form|<input|src="\/|href="\/|\/public\.js/.test(html)
)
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
      },
    },
  ],
});
