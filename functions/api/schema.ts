/// <reference types="@cloudflare/workers-types" />
// The Worker keeps its D1 database up to date by itself: on the first API call of each instance it
// applies, in order, every migration (migrations/*.sql, bundled into migrations.generated.ts) not yet
// recorded in d1_migrations, the same table `wrangler d1 migrations apply` uses. Every migration is
// written to be repeatable (CREATE ... IF NOT EXISTS, ALTER TABLE ... ADD COLUMN), so a database that
// was set up by hand or only partly migrated is completed safely: a column or table that already
// exists is skipped. Nobody has to run a migration command after a deploy.
import { MIGRATIONS } from "./migrations.generated";

/** The statements of one migration file, without comments. */
export function statements(sql: string) {
  return sql
    .split("\n")
    .map((line) => line.replace(/--.*$/, ""))
    .join("\n")
    .split(";")
    .map((s) => s.trim())
    .filter(Boolean);
}

const ALREADY = /duplicate column name|already exists/i;

/** Applies the migrations missing from d1_migrations. Returns the names it applied. */
export async function migrate(db: D1Database) {
  await db.prepare(`CREATE TABLE IF NOT EXISTS d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL)`).run();
  const done = new Set(((await db.prepare(`SELECT name FROM d1_migrations`).all<{ name: string }>()).results ?? []).map((r) => r.name));
  const applied: string[] = [];
  for (const m of MIGRATIONS) {
    if (done.has(m.name)) continue;
    for (const sql of statements(m.sql)) {
      try {
        await db.prepare(sql).run();
      } catch (e) {
        if (!ALREADY.test(String(e))) throw new Error(`migration ${m.name} failed: ${String(e)}`);
      }
    }
    await db.prepare(`INSERT OR IGNORE INTO d1_migrations (name) VALUES (?1)`).bind(m.name).run();
    applied.push(m.name);
  }
  return applied;
}

let ready: Promise<void> | null = null;

/** Once per Worker instance; a failure is logged and retried on the next call. */
export function ensureSchema(db: D1Database | undefined) {
  if (!db) return Promise.resolve();
  ready ??= migrate(db).then(
    (applied) => { if (applied.length) console.log("database migrated:", applied.join(", ")); },
    (e) => { ready = null; console.error("database migration failed", e); },
  );
  return ready;
}

/** For tests: forget that this instance already checked. */
export const resetSchemaCheck = () => { ready = null; };
