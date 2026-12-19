/**
 * Seeds a clearly labeled synthetic demo cohort plus a demo practice and demo
 * employer, so the console and reports can be explored before test users have
 * produced data. Run: npm run seed:demo [-- --reset] [-- --count=60]
 */
import { todayIn } from "@projectx/shared";
import { loadConfig } from "./config.js";
import { createPool, one } from "./db.js";
import { hashSecret, randomToken } from "./lib/crypto.js";
import { migrate } from "./migrate.js";
import { seedDemoCohort } from "./services/demoCohort.js";

const args = process.argv.slice(2);
const reset = args.includes("--reset");
const count = Number(args.find((a) => a.startsWith("--count="))?.split("=")[1] ?? 60);

const db = createPool(loadConfig().DATABASE_URL);
try {
  await migrate(db, () => {});
  if (reset) {
    await db.query("DELETE FROM patients WHERE is_synthetic");
    console.log("Removed existing synthetic patients.");
  }
  const existing = await one<{ n: number }>(db, "SELECT count(*)::int AS n FROM patients WHERE is_synthetic");
  if ((existing?.n ?? 0) > 0) {
    console.log(`Demo cohort already present (${existing!.n} synthetic patients). Use --reset to rebuild.`);
  } else {
    const codes: string[] = [];
    async function ensureOrg(table: "employers" | "practices", name: string, code: string) {
      const row = await one<{ id: string }>(db, `SELECT id FROM ${table} WHERE join_code = $1`, [code]);
      if (row) return row.id;
      const accessCode = randomToken(9);
      const created = await one<{ id: string }>(db, `INSERT INTO ${table} (name, join_code, access_hash) VALUES ($1, $2, $3) RETURNING id`, [name, code, await hashSecret(accessCode)]);
      codes.push(`${name}: code ${code}, access code ${accessCode}`);
      return created!.id;
    }
    const employerId = await ensureOrg("employers", "Demo Employer", "DEMO-EMPLOYER");
    const practiceId = await ensureOrg("practices", "Demo Spine Practice", "DEMO-PRACTICE");
    const n = await seedDemoCohort(db, { count, employerId, practiceId, today: todayIn("America/Chicago") });
    console.log(`Seeded ${n} synthetic demo patients.`);
    if (codes.length) {
      console.log("Console sign in (shown once, store it now):");
      for (const c of codes) console.log(`  ${c}`);
    }
  }
} finally {
  await db.end();
}
