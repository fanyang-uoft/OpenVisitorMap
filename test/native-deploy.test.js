import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createApp } from '../src/installation.js';
import { emptySchema } from '../scripts/schema.mjs';
import { publishButton, read, template } from '../scripts/release.mjs';

test('the hosted installer asks for three secrets and supplies all D1 defaults', () => {
  const config = read(template);
  const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
  const fields = ['WEBSITE_URL', 'ADMIN_EMAIL', 'ADMIN_PASSWORD'];
  assert.deepEqual(
    readFileSync('.dev.vars.example', 'utf8').trim().split(/\r?\n/),
    fields.map((k) => k + '='),
  );
  assert.ok(fields.every((k) => pkg.cloudflare.bindings[k].description && !(k in (config.vars || {}))));
  assert.equal(pkg.scripts.deploy, 'node scripts/deploy.mjs');
  assert.equal(pkg.scripts.build, 'node scripts/build.mjs');
  assert.equal(config.d1_databases.length, 1);
  const db = config.d1_databases[0];
  assert.equal(db.binding, 'DB');
  assert.ok(db.database_name);
  assert.equal(db.database_id, '00000000-0000-0000-0000-000000000000');
  assert.equal(db.remote, undefined);
  assert.equal(config.account_id, undefined);
});

test('a provisioned copy keeps the same ID through redeploys and never runs remote SQL', (t) => {
  const file = join(tmpdir(), 'ovm-button-' + randomUUID() + '.jsonc');
  const config = read(template);
  config.name = 'my-visitor-map';
  const id = randomUUID();
  Object.assign(config.d1_databases[0], { database_id: id, database_name: 'my-visitor-map-visits' });
  writeFileSync(file, JSON.stringify(config), { flag: 'wx' });
  t.after(() => unlinkSync(file));
  const calls = [];
  for (let i = 0; i < 2; i++) {
    publishButton(file, (...args) => calls.push(args));
    assert.equal(read(file).d1_databases[0].database_id, id);
  }
  assert.deepEqual(calls, [
    ['deploy', '--config', file],
    ['deploy', '--config', file],
  ]);
  config.d1_databases[0].binding = 'WRONG_DB';
  writeFileSync(file, JSON.stringify(config));
  assert.throws(() => publishButton(file, () => calls.push('unexpected')));
  assert.equal(calls.length, 2);
});

test('first request leaves an unrelated nonempty database untouched', async (t) => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec("CREATE TABLE existing(value TEXT); INSERT INTO existing VALUES('keep');");
  let attemptedBatches = 0;
  const before = db.prepare('SELECT name FROM sqlite_schema').all();
  const app = createApp({ schema: emptySchema(), script: '' });
  const response = await app.fetch(new Request('https://map.example.edu/api/setup'), {
    DB: {
      prepare(sql) {
        return {
          all: () => ({ results: db.prepare(sql).all() }),
          bind: (...args) => ({ all: () => ({ results: db.prepare(sql).all(...args) }) }),
        };
      },
      batch: () => {
        attemptedBatches++;
        throw new Error('Unexpected batch');
      },
    },
    WEBSITE_URL: 'https://home.example.edu',
    ADMIN_EMAIL: 'owner@example.edu',
    ADMIN_PASSWORD: randomUUID(),
  });
  assert.equal(response.status, 503);
  assert.equal(attemptedBatches, 0);
  assert.deepEqual(db.prepare('SELECT name FROM sqlite_schema').all(), before);
  assert.equal(db.prepare('SELECT value FROM existing').get().value, 'keep');
});

test('all three README images link to the corresponding live demo views', () => {
  const guide = readFileSync('README.md', 'utf8');
  for (const value of [
    'OpenVisitorMap/fork',
    'CLOUDFLARE_API_TOKEN',
    'WEBSITE_URL',
    'ADMIN_EMAIL',
    'ADMIN_PASSWORD',
    'Deploy map',
  ])
    assert.ok(guide.includes(value));
  const intro = guide.split('## Deploy your own')[0];
  const demo = 'https://fanyang-uoft.github.io/OpenVisitorMap/demo/';
  const [header, widgetSection] = intro.split('## Public map')[0].split('## Map widget');
  assert.ok(header.includes('(' + demo + ')'));
  const widget = widgetSection.match(/<a href="([^"]+)">\s*<img src="([^"]+)"[^>]*>\s*<\/a>/);
  assert.deepEqual(widget?.slice(1), [demo, 'docs/demo-widget.png']);
  const previews = [...intro.matchAll(/\[!\[[^\]]+\]\(([^)]+)\)\]\(([^)]+)\)/g)].map((m) => m.slice(1));
  assert.deepEqual(previews, [
    ['docs/demo-public.png', demo],
    ['docs/demo-admin.png', demo + '?view=admin'],
  ]);
  for (const file of [widget[2], ...previews.map(([path]) => path)]) {
    assert.equal(readFileSync(file).subarray(1, 4).toString(), 'PNG');
  }
});
