import { rateLimit } from "express-rate-limit";
import type { RequestHandler } from "express";
import { config } from "../config.js";

/** Per-IP limit for one minute. Off in tests and when RATE_LIMIT=off. */
export const limiter = (perMinute: number): RequestHandler =>
  config.rateLimit
    ? rateLimit({ windowMs: 60_000, limit: perMinute, standardHeaders: "draft-7", legacyHeaders: false, message: { error: { code: "RATE_LIMITED", message: "Too many requests. Please wait a minute and try again." } } })
    : (_req, _res, next) => next();
