import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';

export function database(t, migrations = Infinity) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  for (const name of [
    '0001_views',
    '0002_visits',
    '0003_referrers',
    '0004_navigation',
    '0005_platform',
    '0006_agents',
    '0007_owner_sessions',
    '0008_visit_ip',
    '0009_owner_setup',
    '0010_site_settings',
    '0011_ip_window',
  ].slice(0, migrations)) {
    db.exec(readFileSync(new URL('../migrations/' + name + '.sql', import.meta.url), 'utf8'));
  }
  const DB = {
    prepare(sql) {
      const stmt = db.prepare(sql);
      return {
        bind: (...args) => ({
          run: () => stmt.run(...args),
          all: () => ({ results: stmt.all(...args) }),
        }),
      };
    },
    batch(statements) {
      db.exec('BEGIN');
      try {
        const result = statements.map((s) => s.all());
        db.exec('COMMIT');
        return result;
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
    },
  };
  return { DB, db };
}
