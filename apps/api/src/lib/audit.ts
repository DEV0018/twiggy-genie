import { db } from "../db/client.js";
import { auditLogs } from "../db/schema.js";

/** Security audit trail. Written outside the caller's transaction so a rolled-back attempt is still recorded. Never pass secrets here. */
export async function audit(userId: string | null, event: string, outcome: "allowed" | "blocked" | "info", detail: Record<string, unknown> = {}) {
  try {
    await db.insert(auditLogs).values({ userId, event, outcome, detail });
  } catch (e) {
    console.error("[audit] could not record", event, (e as Error).message);
  }
}
