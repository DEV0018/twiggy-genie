import { Router } from "express";
import bcrypt from "bcryptjs";
import { and, desc, eq, gt, inArray, isNull } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { config } from "../config.js";
import { db } from "../db/client.js";
import { sessions, users } from "../db/schema.js";
import { normalizeAllergens, normalizeDiet } from "../guardrails/safety.js";
import { audit } from "../lib/audit.js";
import { AppError } from "../lib/errors.js";
import { CITIES, normalizeCity } from "../lib/geo.js";
import { limiter } from "../lib/limits.js";
import { COOKIE, requireUser } from "./middleware.js";
import { addAddress, deleteAddress, listAddresses, publicUser, setDefaultAddress, updateProfile } from "./profile.js";
import { issueToken, revokeSession } from "./tokens.js";

export const authRouter = Router();

const Email = z.string().trim().toLowerCase().pipe(z.email("Enter a valid email address.").max(200));
const Budget = z.number().int("Budget must be a whole number of rupees.").min(1).max(100_000).nullable();
const Allergens = z.array(z.string().trim().min(1).max(40)).max(20);
const Signup = z.object({
  name: z.string().trim().min(1, "Enter your name.").max(80), email: Email,
  // bcrypt reads only the first 72 bytes, so longer passwords are refused instead of silently truncated.
  password: z.string().min(8, "Use at least 8 characters.").refine((p) => Buffer.byteLength(p) <= 72, "Use at most 72 characters."),
  city: z.string(), diet: z.string(), allergens: Allergens.default([]), budget: Budget.default(null),
});

const setCookie = (res: import("express").Response, token: string, expires: Date) =>
  res.cookie(COOKIE, token, { httpOnly: true, sameSite: "lax", secure: config.publicUrl.startsWith("https://"), path: "/", expires });

authRouter.post("/auth/signup", limiter(20), async (req, res) => {
  const b = Signup.parse(req.body);
  const [user] = await db.insert(users).values({
    name: b.name, email: b.email, passwordHash: await bcrypt.hash(b.password, 11), city: normalizeCity(b.city), diet: normalizeDiet(b.diet),
    allergens: normalizeAllergens(b.allergens), budget: b.budget,
  }).onConflictDoNothing({ target: users.email }).returning();
  if (!user) throw new AppError("EMAIL_TAKEN", "An account with this email already exists. Try logging in.", 409);
  const t = await issueToken(user.id, "web", { label: "Web login" });
  setCookie(res, t.token, t.expiresAt);
  await audit(user.id, "signup", "info");
  res.status(201).json({ user: publicUser(user) });
});

// Compared against when the email is unknown, so response time does not reveal which emails exist.
const DUMMY_HASH = bcrypt.hashSync("not-a-real-password", 11);
authRouter.post("/auth/login", limiter(20), async (req, res) => {
  const b = z.object({ email: Email, password: z.string().max(200) }).parse(req.body);
  const [user] = await db.select().from(users).where(eq(users.email, b.email));
  const ok = await bcrypt.compare(b.password, user?.passwordHash ?? DUMMY_HASH);
  if (!user || !ok) {
    await audit(user?.id ?? null, "login_failed", "blocked");
    throw new AppError("BAD_CREDENTIALS", "Email or password is incorrect.", 401);
  }
  const t = await issueToken(user.id, "web", { label: "Web login" });
  setCookie(res, t.token, t.expiresAt);
  await audit(user.id, "login", "info");
  res.json({ user: publicUser(user) });
});

authRouter.post("/auth/logout", requireUser, async (req, res) => {
  await revokeSession(req.ctx!.sessionId, req.ctx!.user.id);
  res.clearCookie(COOKIE, { path: "/" });
  res.json({ ok: true });
});

/** Evaluation contract: creates a fresh user with this profile and returns exactly { token }. The token works on /mcp. */
const EvalBody = z.object({ diet: z.string(), allergens: Allergens.nullish(), city: z.string().default("Bengaluru"), budget: z.number().positive().max(100_000).nullish() });
authRouter.post("/eval/token", limiter(120), async (req, res) => {
  const b = EvalBody.parse(req.body);
  const [user] = await db.insert(users).values({
    name: "Evaluator", email: `eval-${randomUUID()}@eval.invalid`, passwordHash: "!", isEval: true,
    diet: normalizeDiet(b.diet), allergens: normalizeAllergens(b.allergens ?? []), city: normalizeCity(b.city), budget: b.budget ? Math.floor(b.budget) : null,
  }).returning();
  const { token } = await issueToken(user!.id, "eval", { label: "Evaluation token" });
  res.json({ token });
});

authRouter.get("/me", requireUser, async (req, res) => {
  res.json({ user: publicUser(req.ctx!.user), addresses: await listAddresses(req.ctx!.user.id), cities: Object.keys(CITIES) });
});

const ProfilePatch = z.object({
  name: z.string().trim().min(1).max(80), city: z.string(), diet: z.string(), allergens: Allergens, budget: Budget, memory_enabled: z.boolean(),
}).partial().strict();
authRouter.patch("/me", requireUser, async (req, res) => {
  const b = ProfilePatch.parse(req.body);
  const u = await updateProfile(req.ctx!.user.id, {
    ...(b.name !== undefined && { name: b.name }), ...(b.city !== undefined && { city: normalizeCity(b.city) }), ...(b.diet !== undefined && { diet: normalizeDiet(b.diet) }),
    ...(b.allergens !== undefined && { allergens: normalizeAllergens(b.allergens) }), ...(b.budget !== undefined && { budget: b.budget }),
    ...(b.memory_enabled !== undefined && { memoryEnabled: b.memory_enabled }),
  });
  await audit(u.id, "profile_updated", "info", { fields: Object.keys(b) });
  res.json({ user: publicUser(u) });
});

const Address = z.object({
  label: z.string().trim().min(1).max(40), line: z.string().trim().min(3).max(200), city: z.string(),
  lat: z.number().optional(), lng: z.number().optional(), is_default: z.boolean().optional(),
});
const Uuid = z.uuid();
authRouter.post("/me/addresses", requireUser, async (req, res) => { res.status(201).json({ address: await addAddress(req.ctx!.user.id, Address.parse(req.body)) }); });
authRouter.post("/me/addresses/:id/default", requireUser, async (req, res) => { await setDefaultAddress(req.ctx!.user.id, Uuid.parse(req.params.id)); res.json({ ok: true }); });
authRouter.delete("/me/addresses/:id", requireUser, async (req, res) => { await deleteAddress(req.ctx!.user.id, Uuid.parse(req.params.id)); res.json({ ok: true }); });

/** Personal tokens for connecting an AI assistant. The token is shown once and never stored. */
authRouter.get("/tokens", requireUser, async (req, res) => {
  const rows = await db.select().from(sessions).where(and(eq(sessions.userId, req.ctx!.user.id), inArray(sessions.kind, ["mcp", "oauth_refresh"]), isNull(sessions.revokedAt), gt(sessions.expiresAt, new Date()))).orderBy(desc(sessions.createdAt));
  res.json({ tokens: rows.map((s) => ({ id: s.id, label: s.label, kind: s.kind, created_at: s.createdAt, expires_at: s.expiresAt })) });
});
authRouter.post("/tokens", requireUser, limiter(30), async (req, res) => {
  const { label } = z.object({ label: z.string().trim().min(1).max(60) }).parse(req.body);
  const t = await issueToken(req.ctx!.user.id, "mcp", { label });
  await audit(req.ctx!.user.id, "mcp_token_created", "info", { label });
  res.status(201).json({ id: t.sessionId, token: t.token, expires_at: t.expiresAt });
});
authRouter.delete("/tokens/:id", requireUser, async (req, res) => {
  const id = Uuid.parse(req.params.id);
  const [s] = await db.select().from(sessions).where(and(eq(sessions.id, id), eq(sessions.userId, req.ctx!.user.id)));
  if (!s) throw new AppError("NOT_FOUND", "Token not found.", 404);
  // Disconnecting an OAuth app also ends its current access tokens.
  await db.update(sessions).set({ revokedAt: new Date() }).where(and(eq(sessions.userId, s.userId), isNull(sessions.revokedAt),
    s.clientId ? eq(sessions.clientId, s.clientId) : eq(sessions.id, s.id)));
  await audit(s.userId, "mcp_token_revoked", "info", { label: s.label });
  res.json({ ok: true });
});
