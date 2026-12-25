import { sql } from "drizzle-orm";
import { closeDb, db, dbEngine, migrateDb } from "./client.js";
import { importDataset } from "./import.js";
import { config } from "../config.js";

const cmd = process.argv[2];
try {
  if (cmd === "reset") {
    if (config.isProd) throw new Error("db:reset is disabled when NODE_ENV=production.");
    await db.execute(sql`drop schema if exists public cascade`);
    await db.execute(sql`drop schema if exists drizzle cascade`);
    await db.execute(sql`create schema public`);
    console.log("Database cleared.");
  }
  await migrateDb();
  console.log(`Migrations applied (${dbEngine}).`);
  if (cmd === "import" || cmd === "reset") {
    const r = await importDataset();
    console.log(`Dataset imported: ${r.restaurants} restaurants, ${r.dishes} dishes, ${r.rejected.length} rejected rows.`);
    for (const x of r.rejected) console.warn(`  rejected ${x.file}[${x.index}] ${String(x.id)}: ${x.reason}`);
  }
} finally {
  await closeDb();
}
