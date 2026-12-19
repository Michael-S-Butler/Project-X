import pg from "pg";

// Return DATE columns as plain YYYY-MM-DD strings, never JS Dates, so calendar
// math is not shifted by the server's time zone.
pg.types.setTypeParser(1082, (v: string) => v);

export type Db = pg.Pool;
export type Queryable = pg.Pool | pg.PoolClient;

export function createPool(connectionString: string): Db {
  return new pg.Pool({ connectionString, max: 10 });
}

export async function tx<T>(db: Db, fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

export async function one<T extends pg.QueryResultRow>(q: Queryable, sql: string, params: unknown[] = []): Promise<T | null> {
  const r = await q.query<T>(sql, params);
  return r.rows[0] ?? null;
}

export async function many<T extends pg.QueryResultRow>(q: Queryable, sql: string, params: unknown[] = []): Promise<T[]> {
  return (await q.query<T>(sql, params)).rows;
}

export async function audit(q: Queryable, actor: string, action: string, detail?: unknown): Promise<void> {
  await q.query("INSERT INTO audit_log (actor, action, detail) VALUES ($1, $2, $3)", [actor, action, detail ?? null]);
}
