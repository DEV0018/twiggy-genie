import jwt from "jsonwebtoken";
import { and, eq, gt, isNull } from "drizzle-orm";
import { config } from "../config.js";
import { db } from "../db/client.js";
import { sessions, users } from "../db/schema.js";

export type TokenKind = (typeof sessions.$inferSelect)["kind"];
export type User = typeof users.$inferSelect;
export type AuthContext = { user: User; sessionId: string; kind: TokenKind; clientId: string | null; expiresAt: Date };

const DAY = 86_400_000;
const LIFETIME: Record<TokenKind, number> = { web: 14 * DAY, mcp: 60 * DAY, eval: 60 * DAY, oauth: DAY, oauth_refresh: 60 * DAY };
const ISSUER = "twiggy-genie";

/** Issues a signed token backed by a sessions row. The signature proves we made it; the row lets us revoke it. */
export async function issueToken(userId: string, kind: TokenKind, opts: { label?: string; clientId?: string } = {}) {
  const expiresAt = new Date(Date.now() + LIFETIME[kind]);
  const [row] = await db.insert(sessions).values({ userId, kind, expiresAt, label: opts.label ?? "", clientId: opts.clientId ?? null }).returning();
  const token = jwt.sign({ kind }, config.jwtSecret, { algorithm: "HS256", subject: userId, jwtid: row!.id, issuer: ISSUER, audience: kind, expiresIn: Math.floor(LIFETIME[kind] / 1000) });
  return { token, sessionId: row!.id, expiresAt };
}

/** Returns null for anything that is not a live token of an accepted kind. */
export async function verifyToken(token: string, accept: TokenKind[]): Promise<AuthContext | null> {
  let claims: jwt.JwtPayload;
  try {
    claims = jwt.verify(token, config.jwtSecret, { algorithms: ["HS256"], issuer: ISSUER, audience: accept as [string, ...string[]] }) as jwt.JwtPayload;
  } catch {
    return null;
  }
  const [row] = await db.select().from(sessions).innerJoin(users, eq(users.id, sessions.userId))
    .where(and(eq(sessions.id, claims.jti ?? ""), eq(sessions.userId, claims.sub ?? ""), isNull(sessions.revokedAt), gt(sessions.expiresAt, new Date())));
  if (!row || !accept.includes(row.sessions.kind)) return null;
  return { user: row.users, sessionId: row.sessions.id, kind: row.sessions.kind, clientId: row.sessions.clientId, expiresAt: row.sessions.expiresAt };
}

export async function revokeSession(sessionId: string, userId: string) {
  const rows = await db.update(sessions).set({ revokedAt: new Date() }).where(and(eq(sessions.id, sessionId), eq(sessions.userId, userId), isNull(sessions.revokedAt))).returning();
  return rows.length > 0;
}
