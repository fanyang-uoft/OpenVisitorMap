import { build } from 'esbuild';
import { appendFile, copyFile, cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { emptySchema } from './schema.mjs';

const out = 'app-dist/';
await mkdir(out, { recursive: true });
for (const file of ['widget.js', 'styles.css', 'embed.html', 'mark.svg']) {
  await copyFile('web/' + file, out + file);
}
const fonts = ['inter', 'manrope'];
for (const name of fonts) {
  await copyFile(
    'node_modules/@fontsource-variable/' + name + '/files/' + name + '-latin-wght-normal.woff2',
    'app-dist/' + name + '.woff2',
  );
}
await cp('node_modules/flag-icons/flags/4x3', 'app-dist/flags', { recursive: true });
const vendors = [
  'd3-geo',
  'd3-array',
  'internmap',
  'topojson-client',
  'world-atlas',
  'flag-icons',
  ...fonts.map((name) => '@fontsource-variable/' + name),
];
let notices = 'Map data: Natural Earth · https://www.naturalearthdata.com/ (public domain)\n';
notices += 'GitHub mark: Simple Icons (CC0) · https://simpleicons.org/\n';
for (const vendor of vendors) {
  notices +=
    '\n' + vendor + '\n' + (await readFile('node_modules/' + vendor + '/LICENSE', 'utf8')) + '\n';
}
await writeFile('app-dist/credits.txt', notices);
await copyFile('stage/stage.css', out + 'stage.css');
const headers = await readFile('web/_headers', 'utf8');
await writeFile(
  out + '_headers',
  headers
    .replace(/^\/\*\r?\n/, '/*\n  X-Robots-Tag: noindex, nofollow\n')
    .replace("img-src 'self' data:;", "img-src 'self' data: https://tile.openstreetmap.org;") +
    ['/', '/index.html', '/dashboard', '/dashboard.html', '/setup', '/setup.html']
      .map((path) => '\n' + path + '\n  X-Frame-Options: DENY\n  Cache-Control: no-store\n')
      .join(''),
);
await writeFile(out + '_redirects', '/check / 302\n');
for (const file of ['index.html', 'dashboard.html']) await copyFile('stage/index.html', out + file);
const options = {
  bundle: true,
  minify: true,
  target: 'es2022',
};
await copyFile('stage/setup.html', out + 'setup.html');
await copyFile('stage/setup.css', out + 'setup.css');
await build({
  ...options,
  entryPoints: ['stage/setup.js', 'web/frame.js'],
  entryNames: '[name]',
  outdir: out,
});
await build({
  ...options,
  entryPoints: ['stage/public.js'],
  outdir: out,
  define: { __SHOW_SETTINGS__: JSON.stringify(process.env.OVM_EXISTING_SITE !== '1') },
});
// Only the library is static. The owner module loads it on the first map click.
await build({
  ...options,
  entryPoints: ['stage/leaflet.js'],
  outdir: out,
  format: 'esm',
  loader: { '.png': 'dataurl' },
});
await appendFile(
  out + 'credits.txt',
  '\nLeaflet\n' + (await readFile('node_modules/leaflet/LICENSE', 'utf8')),
);
// Keep administrative assets out of the public static directory entirely.
const { outputFiles } = await build({
  ...options,
  entryPoints: ['stage/visit.js'],
  format: 'esm',
  loader: { '.html': 'text' },
  write: false,
});
await mkdir('.wrangler/ovm', { recursive: true });
const schema = emptySchema();
await writeFile(
  '.wrangler/ovm/app-admin.js',
  'export default ' + JSON.stringify({ script: outputFiles[0].text, schema }) + ';\n',
);
