import { Router, type RequestHandler, type Response } from "express";
import jwt from "jsonwebtoken";
import { and, eq, isNull } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { mcpAuthRouter } from "@modelcontextprotocol/sdk/server/auth/router.js";
import { InvalidGrantError, InvalidTokenError } from "@modelcontextprotocol/sdk/server/auth/errors.js";
import type { AuthorizationParams, OAuthServerProvider } from "@modelcontextprotocol/sdk/server/auth/provider.js";
import type { OAuthClientInformationFull, OAuthTokens } from "@modelcontextprotocol/sdk/shared/auth.js";
import { config } from "../config.js";
import { db } from "../db/client.js";
import { oauthClients, oauthCodes, sessions } from "../db/schema.js";
import { audit } from "../lib/audit.js";
import { AppError } from "../lib/errors.js";
import { secretId, sha256 } from "../lib/ids.js";
import { requireUser } from "./middleware.js";
import { issueToken, revokeSession, verifyToken } from "./tokens.js";

/**
 * OAuth 2.1 with PKCE and dynamic client registration, so Claude and ChatGPT can connect by URL alone. The SDK supplies the
 * endpoints and PKCE check; this class supplies storage. The user signs in and approves on our own /oauth page.
 */
type Pending = { client_id: string; redirect_uri: string; code_challenge: string; state?: string };

async function tokensFor(userId: string, client: OAuthClientInformationFull): Promise<OAuthTokens> {
  const label = client.client_name?.slice(0, 60) || "Connected app";
  const access = await issueToken(userId, "oauth", { label, clientId: client.client_id });
  const refresh = await issueToken(userId, "oauth_refresh", { label, clientId: client.client_id });
  return { access_token: access.token, token_type: "bearer", expires_in: Math.floor((access.expiresAt.getTime() - Date.now()) / 1000), refresh_token: refresh.token, scope: "order" };
}

const provider: OAuthServerProvider = {
  clientsStore: {
    async getClient(id) {
      const [c] = await db.select().from(oauthClients).where(eq(oauthClients.id, id));
      return c?.data as OAuthClientInformationFull | undefined;
    },
    async registerClient(client) {
      const full = { ...client, client_id: randomUUID(), client_id_issued_at: Math.floor(Date.now() / 1000) } as OAuthClientInformationFull;
      await db.insert(oauthClients).values({ id: full.client_id, data: full as unknown as Record<string, unknown> });
      return full;
    },
  },
  async authorize(client, params: AuthorizationParams, res: Response) {
    // The request travels to our consent page inside a signed, short-lived ticket, so its fields cannot be altered on the way.
    const pending: Pending = { client_id: client.client_id, redirect_uri: params.redirectUri, code_challenge: params.codeChallenge, ...(params.state ? { state: params.state } : {}) };
    const ticket = jwt.sign(pending, config.jwtSecret, { algorithm: "HS256", audience: "oauth-ticket", expiresIn: 600 });
    res.redirect(`${config.webUrl}/oauth?ticket=${encodeURIComponent(ticket)}`);
  },
  async challengeForAuthorizationCode(client, code) {
    const [c] = await db.select().from(oauthCodes).where(and(eq(oauthCodes.codeHash, sha256(code)), eq(oauthCodes.clientId, client.client_id)));
    if (!c || c.usedAt || c.expiresAt <= new Date()) throw new InvalidGrantError("Authorization code is invalid or expired.");
    return c.codeChallenge;
  },
  async exchangeAuthorizationCode(client, code, _verifier, redirectUri) {
    const [c] = await db.update(oauthCodes).set({ usedAt: new Date() }).where(and(eq(oauthCodes.codeHash, sha256(code)), eq(oauthCodes.clientId, client.client_id), isNull(oauthCodes.usedAt))).returning();
    if (!c || c.expiresAt <= new Date() || (redirectUri && redirectUri !== c.redirectUri)) throw new InvalidGrantError("Authorization code is invalid or expired.");
    await audit(c.userId, "ai_app_connected", "info", { app: client.client_name ?? client.client_id });
    return tokensFor(c.userId, client);
  },
  async exchangeRefreshToken(client, refreshToken) {
    const ctx = await verifyToken(refreshToken, ["oauth_refresh"]);
    // Rotation: a refresh token works once, and the update decides which of two racing calls wins.
    if (!ctx || ctx.clientId !== client.client_id || !(await revokeSession(ctx.sessionId, ctx.user.id))) throw new InvalidGrantError("Refresh token is invalid or expired.");
    return tokensFor(ctx.user.id, client);
  },
  async verifyAccessToken(token) {
    const ctx = await verifyToken(token, ["oauth"]);
    if (!ctx) throw new InvalidTokenError("Invalid token.");
    return { token, clientId: ctx.clientId ?? "", scopes: ["order"], expiresAt: Math.floor(ctx.expiresAt.getTime() / 1000) };
  },
  async revokeToken(client, { token }) {
    const ctx = await verifyToken(token, ["oauth", "oauth_refresh"]);
    if (ctx && ctx.clientId === client.client_id) await db.update(sessions).set({ revokedAt: new Date() }).where(and(eq(sessions.userId, ctx.user.id), eq(sessions.clientId, client.client_id), isNull(sessions.revokedAt)));
  },
};

export const oauthEndpoints = (): RequestHandler =>
  mcpAuthRouter({ provider, issuerUrl: new URL(config.publicUrl), resourceServerUrl: new URL("/mcp", config.publicUrl), scopesSupported: ["order"], resourceName: "Twiggy Genie",
    ...(config.rateLimit ? {} : { authorizationOptions: { rateLimit: false }, tokenOptions: { rateLimit: false }, clientRegistrationOptions: { rateLimit: false }, revocationOptions: { rateLimit: false } }) });

/** Consent API used by the /oauth page. */
export const oauthConsentRouter = Router();
async function readTicket(ticket: unknown) {
  let p: Pending;
  try { p = jwt.verify(z.string().parse(ticket), config.jwtSecret, { algorithms: ["HS256"], audience: "oauth-ticket" }) as unknown as Pending; }
  catch { throw new AppError("TICKET_EXPIRED", "This connection request has expired. Start again from your AI app.", 400); }
  const client = await provider.clientsStore.getClient(p.client_id);
  if (!client) throw new AppError("TICKET_EXPIRED", "Unknown app.", 400);
  return { p, client };
}
oauthConsentRouter.get("/oauth/request", requireUser, async (req, res) => {
  const { p, client } = await readTicket(req.query.ticket);
  res.json({ app: client.client_name ?? "An AI app", redirect_host: new URL(p.redirect_uri).host, email: req.ctx!.user.email });
});
oauthConsentRouter.post("/oauth/decision", requireUser, async (req, res) => {
  const b = z.object({ ticket: z.string(), allow: z.boolean() }).parse(req.body);
  const { p } = await readTicket(b.ticket);
  const url = new URL(p.redirect_uri);
  if (p.state) url.searchParams.set("state", p.state);
  if (b.allow) {
    const code = secretId("code");
    await db.insert(oauthCodes).values({ codeHash: sha256(code), clientId: p.client_id, userId: req.ctx!.user.id, codeChallenge: p.code_challenge, redirectUri: p.redirect_uri, expiresAt: new Date(Date.now() + 5 * 60_000) });
    url.searchParams.set("code", code);
  } else url.searchParams.set("error", "access_denied");
  res.json({ redirect: url.toString() });
});
