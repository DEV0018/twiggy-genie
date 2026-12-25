import type { NextFunction, Request, Response } from "express";
import { AppError } from "../lib/errors.js";
import { verifyToken, type AuthContext } from "./tokens.js";

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request { ctx?: AuthContext }
  }
}

export const COOKIE = "twiggy_session";
export function readCookie(req: Request, name: string): string | undefined {
  for (const part of (req.headers.cookie ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return undefined;
}
export function bearer(req: Request): string | undefined {
  return /^Bearer ([^\s]+)$/i.exec(req.headers.authorization ?? "")?.[1];
}

/**
 * Guards the REST API. Browsers send the httpOnly cookie; the eval harness sends its bearer token.
 * Tokens made for AI assistants (mcp, oauth) are refused here on purpose: an assistant may order food,
 * but it must not be able to edit the profile that protects the user.
 */
export async function requireUser(req: Request, _res: Response, next: NextFunction) {
  const header = bearer(req);
  const token = header ?? readCookie(req, COOKIE);
  const ctx = token ? await verifyToken(token, header ? ["web", "eval"] : ["web"]) : null;
  if (!ctx) throw new AppError("UNAUTHENTICATED", "Please log in to continue.", 401);
  req.ctx = ctx;
  next();
}
