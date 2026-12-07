/// <reference types="node" />
import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { ensureSchema, migrate, resetSchemaCheck, statements } from "../functions/api/schema";
import { MIGRATIONS } from "../functions/api/migrations.generated";
// @ts-expect-error plain ES module script without types
import { bundle } from "../scripts/bundle-migrations.mjs";
import { d1 } from "./d1";

const ALL = MIGRATIONS.map((m) => m.name);
const tables = (db: DatabaseSync) => (db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name`).all() as { name: string }[]).map((r) => r.name);
const columns = (db: DatabaseSync, t: string) => (db.prepare(`PRAGMA table_info(${t})`).all() as { name: string }[]).map((r) => r.name);
const byHand = (db: DatabaseSync, names: string[]) => { for (const m of MIGRATIONS) if (names.includes(m.name)) db.exec(m.sql); };

describe("the database keeps itself up to date", () => {
  afterEach(() => { vi.restoreAllMocks(); resetSchemaCheck(); });

  it("bundles every file in migrations/ (run scripts/bundle-migrations.mjs after adding one)", () => {
    expect(readFileSync("functions/api/migrations.generated.ts", "utf8")).toBe(bundle());
  });

  it("splits a migration into statements and drops comments", () => {
    expect(statements(`-- intro; with a semicolon\nALTER TABLE quotes ADD COLUMN a TEXT; -- JSON: {"x":1;}\nCREATE TABLE IF NOT EXISTS t (k TEXT);\n`))
      .toEqual(["ALTER TABLE quotes ADD COLUMN a TEXT", "CREATE TABLE IF NOT EXISTS t (k TEXT)"]);
  });

  it("builds an empty database from scratch, then does nothing on the next run", async () => {
    const db = new DatabaseSync(":memory:");
    expect(await migrate(d1(db))).toEqual(ALL);
    expect(tables(db)).toEqual(expect.arrayContaining(["leads", "lead_events", "quotes", "quote_milestones", "meetings", "contracts", "work_stages", "settings", "sla_alerts", "social_posts"]));
    expect(await migrate(d1(db))).toEqual([]);
  });

  it("completes a database set up by hand without the later migrations (the live case: no quotes table)", async () => {
    const db = new DatabaseSync(":memory:");
    byHand(db, ["0001_leads.sql", "0002_tracking.sql", "0003_social.sql", "0004_social_video.sql"]);
    // Part of 0007 applied by hand before it stopped at the missing quotes table.
    db.exec(`ALTER TABLE leads ADD COLUMN portal_token TEXT; ALTER TABLE leads ADD COLUMN quote_due_at TEXT;
      CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL);`);
    db.exec(`INSERT INTO leads (lead_id, kind, submitted_at, email, contact_name) VALUES ('SEL-2026-000050', 'request', '2026-11-29 07:00:00', 'a@b.sa', 'A')`);

    expect(await migrate(d1(db))).toEqual(ALL);
    expect(tables(db)).toEqual(expect.arrayContaining(["quotes", "quote_milestones", "meetings", "contracts", "work_stages", "sla_alerts"]));
    expect(columns(db, "quotes")).toEqual(expect.arrayContaining(["negotiable", "change_request", "replaces", "revision_note"]));
    expect(columns(db, "quote_milestones")).toContain("stage_seq");
    expect(columns(db, "leads")).toEqual(expect.arrayContaining(["status", "portal_token", "quote_due_at", "drive_folder_id", "drive_folder_url"]));
    expect(db.prepare(`SELECT COUNT(*) AS n FROM leads`).get()).toEqual({ n: 1 }); // data untouched
  });

  it("applies only what wrangler has not recorded", async () => {
    const db = new DatabaseSync(":memory:");
    byHand(db, ["0001_leads.sql", "0002_tracking.sql"]);
    db.exec(`CREATE TABLE d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL);
      INSERT INTO d1_migrations (name) VALUES ('0001_leads.sql'), ('0002_tracking.sql');`);
    expect(await migrate(d1(db))).toEqual(ALL.slice(2));
  });

  it("never blocks a request: a failure is logged and retried on the next call", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "log").mockImplementation(() => {});
    const broken = { prepare: () => { throw new Error("D1 unavailable"); } } as unknown as D1Database;
    await expect(ensureSchema(broken)).resolves.toBeUndefined();
    expect(errors).toHaveBeenCalled();
    const db = new DatabaseSync(":memory:");
    await ensureSchema(d1(db));
    expect(tables(db)).toContain("quotes");
    await expect(ensureSchema(undefined)).resolves.toBeUndefined();
  });
});
