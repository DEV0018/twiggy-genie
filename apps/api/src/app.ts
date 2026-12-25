import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import express, { type ErrorRequestHandler } from "express";
import helmet from "helmet";
import { sql } from "drizzle-orm";
import { ZodError } from "zod";
import { oauthConsentRouter, oauthEndpoints } from "./auth/oauth.js";
import { authRouter } from "./auth/routes.js";
import { commerceRouter } from "./commerce/routes.js";
import { config, ROOT } from "./config.js";
import { db } from "./db/client.js";
import { genieRouter } from "./genie/routes.js";
import { AppError } from "./lib/errors.js";
import { mcpRouter } from "./mcp/http.js";

export function createApp() {
  const app = express();
  app.disable("x-powered-by");
  // One proxy (the hosting platform) sits in front in production. Needed for correct client IPs in rate limits.
  if (config.isProd) app.set("trust proxy", 1);
  app.use(helmet({
    contentSecurityPolicy: { directives: {
      defaultSrc: ["'self'"], scriptSrc: ["'self'", "'unsafe-inline'"], styleSrc: ["'self'", "'unsafe-inline'"], imgSrc: ["'self'", "data:"], fontSrc: ["'self'", "data:"], connectSrc: ["'self'"],
      frameAncestors: ["'none'"], formAction: ["'self'"], upgradeInsecureRequests: config.publicUrl.startsWith("https://") ? [] : null,
    } },
    crossOriginResourcePolicy: { policy: "cross-origin" },
  }));
  app.use(express.json({ limit: "100kb" }));

  // For the hosting platform's frequent checks. It leaves the database alone, so a hosted one can go to sleep.
  app.get("/api/ping", (_req, res) => { res.json({ ok: true }); });
  app.get("/api/health", async (_req, res) => {
    const r = await db.execute(sql`select (select count(*)::int from restaurants) as restaurants, (select count(*)::int from dishes) as dishes`);
    res.json({ ok: true, ...(r.rows[0] as object) });
  });
  app.use(oauthEndpoints());
  app.use("/mcp", mcpRouter);
  app.use("/api", authRouter);
  app.use("/api", oauthConsentRouter);
  app.use("/api", genieRouter);
  app.use("/api", commerceRouter);
  app.use("/api", (_req, _res, next) => next(new AppError("NOT_FOUND", "No such endpoint.", 404)));

  // In production this one server also serves the exported web app, so the site, API and MCP share a domain.
  const web = path.join(ROOT, "apps/web/out");
  if (existsSync(web)) {
    // The export writes both cart.html and a cart/ data folder, so pages are matched by name before static files are tried.
    const pages = new Map(readdirSync(web).filter((f) => f.endsWith(".html")).map((f) => [f === "index.html" ? "/" : `/${f.slice(0, -5)}`, path.join(web, f)]));
    app.get(/.*/, (req, res, next) => { const file = pages.get(req.path.replace(/(.)\/$/, "$1")); if (!file) return next(); res.setHeader("Cache-Control", "no-cache"); res.sendFile(file); });
    app.use(express.static(web, { index: false, redirect: false, maxAge: "1h", setHeaders: (res, file) => { if (file.includes(`${path.sep}_next${path.sep}static`)) res.setHeader("Cache-Control", "public, max-age=31536000, immutable"); } }));
    app.use((req, res, next) => (req.method === "GET" && req.accepts("html") ? res.status(404).sendFile(path.join(web, "404.html")) : next()));
  }

  const onError: ErrorRequestHandler = (err, _req, res, next) => {
    if (res.headersSent) return next(err);
    if (err instanceof AppError) return void res.status(err.status).json({ error: err.toJSON() });
    if (err instanceof ZodError) return void res.status(400).json({ error: { code: "INVALID_INPUT", message: err.issues.map((i) => (i.path.length ? `${i.path.join(".")}: ${i.message}` : i.message)).join("; ") } });
    if (err?.type === "entity.parse.failed") return void res.status(400).json({ error: { code: "INVALID_JSON", message: "The request body is not valid JSON." } });
    if (err?.type === "entity.too.large") return void res.status(413).json({ error: { code: "TOO_LARGE", message: "The request body is too large." } });
    console.error("[api]", err);
    res.status(500).json({ error: { code: "INTERNAL_ERROR", message: "Something went wrong on our side." } });
  };
  app.use(onError);
  return app;
}
