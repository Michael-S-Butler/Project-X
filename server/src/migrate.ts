import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { createPool, type Db } from "./db.js";
import { loadConfig } from "./config.js";

const MIGRATIONS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../migrations");

/** Applies pending SQL migrations in file name order, each in its own transaction. */
export async function migrate(db: Db, log: (m: string) => void = console.log): Promise<void> {
  const lock = await db.connect();
  try {
    // Serialize concurrent deploys; the lock is held on this one connection.
    await lock.query("SELECT pg_advisory_lock(727274)");
    await lock.query(
      "CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())",
    );
    const applied = new Set((await lock.query<{ name: string }>("SELECT name FROM schema_migrations")).rows.map((r) => r.name));
    const files = (await readdir(MIGRATIONS_DIR)).filter((f) => f.endsWith(".sql")).sort();
    for (const file of files) {
      if (applied.has(file)) continue;
      const sql = await readFile(path.join(MIGRATIONS_DIR, file), "utf8");
      try {
        await lock.query("BEGIN");
        await lock.query(sql);
        await lock.query("INSERT INTO schema_migrations (name) VALUES ($1)", [file]);
        await lock.query("COMMIT");
        log(`applied ${file}`);
      } catch (err) {
        await lock.query("ROLLBACK");
        throw err;
      }
    }
  } finally {
    await lock.query("SELECT pg_advisory_unlock(727274)").catch(() => undefined);
    lock.release();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const db = createPool(loadConfig().DATABASE_URL);
  migrate(db)
    .then(() => console.log("migrations up to date"))
    .finally(() => db.end());
}
