import path from "node:path";
import { mkdirSync } from "node:fs";
import pg from "pg";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { migrate as migratePg } from "drizzle-orm/node-postgres/migrator";
import { config, ROOT } from "../config.js";
import * as schema from "./schema.js";

export type Database = NodePgDatabase<typeof schema>;
/** Either the pool or an open transaction. */
export type Db = Database | Parameters<Parameters<Database["transaction"]>[0]>[0];

const MIGRATIONS = path.join(ROOT, "apps/api/drizzle");

type Handle = { db: Database; migrate: () => Promise<void>; close: () => Promise<void>; engine: "postgres" | "pglite" };

async function connect(url: string): Promise<Handle> {
  if (url.startsWith("pglite://")) {
    // Embedded Postgres compiled to WebAssembly: real Postgres SQL, nothing to install. Local use only.
    const { PGlite } = await import("@electric-sql/pglite");
    const { drizzle: drizzlePglite } = await import("drizzle-orm/pglite");
    const { migrate } = await import("drizzle-orm/pglite/migrator");
    const location = url.slice("pglite://".length);
    let client;
    if (location === "memory") client = new PGlite();
    else {
      const dir = path.resolve(ROOT, location);
      mkdirSync(path.dirname(dir), { recursive: true });
      client = new PGlite(dir);
    }
    await client.waitReady;
    const db = drizzlePglite(client, { schema });
    return { db: db as unknown as Database, migrate: () => migrate(db, { migrationsFolder: MIGRATIONS }), close: () => client.close(), engine: "pglite" };
  }
  const pool = new pg.Pool({ connectionString: url, max: 10, connectionTimeoutMillis: 15_000 });
  pool.on("error", (e) => console.error("[db] idle connection error:", e.message));
  const db = drizzle(pool, { schema });
  return { db, migrate: () => migratePg(db, { migrationsFolder: MIGRATIONS }), close: () => pool.end(), engine: "postgres" };
}

const handle = await connect(config.databaseUrl);
export const db = handle.db;
export const dbEngine = handle.engine;
export const migrateDb = handle.migrate;
export const closeDb = handle.close;
