import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';

// Build the empty database once from the same migrations used by Wrangler.
// Ship only the resulting schema and migration ledger in the server bundle.
export function emptySchema() {
  const directory = new URL('../migrations/', import.meta.url);
  const files = readdirSync(directory)
    .filter((file) => file.endsWith('.sql'))
    .sort();
  const db = new DatabaseSync(':memory:');
  try {
    for (const file of files) db.exec(readFileSync(new URL(file, directory), 'utf8'));
    const statements = db
      .prepare(
        "SELECT sql FROM sqlite_schema WHERE sql IS NOT NULL AND name NOT GLOB 'sqlite_*' ORDER BY rowid",
      )
      .all()
      .map(({ sql }) => sql);
    statements.push(
      'CREATE TABLE d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL)',
      'INSERT INTO d1_migrations(name) VALUES ' +
        files.map((file) => "('" + file.replaceAll("'", "''") + "')").join(','),
    );
    return statements;
  } finally {
    db.close();
  }
}
