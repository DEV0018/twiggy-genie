import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** Repository root. src/ and dist/ sit at the same depth, so this holds in dev and production. */
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const envFile = path.join(ROOT, ".env");
if (existsSync(envFile) && process.env.NODE_ENV !== "test") process.loadEnvFile(envFile);

const env = (name: string, fallback = "") => (process.env[name] ?? "").trim() || fallback;
const num = (name: string, fallback: number) => {
  const raw = env(name);
  if (!raw) return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n)) throw new Error(`${name} must be a number, got "${raw}"`);
  return n;
};

const isProd = env("NODE_ENV") === "production";
/** The compiled server also serves the web app. Under tsx, the Next dev server does. */
const isBuilt = import.meta.url.includes("/dist/");

function jwtSecret(): string {
  const set = env("JWT_SECRET");
  if (set) {
    if (set.length < 32) throw new Error("JWT_SECRET must be at least 32 characters. Run `npm run setup` to generate one.");
    return set;
  }
  if (isProd) throw new Error("JWT_SECRET is required in production.");
  // Development only: keep a random secret on disk so logins survive restarts.
  const file = path.join(ROOT, ".data", "dev-jwt-secret");
  if (existsSync(file)) return readFileSync(file, "utf8").trim();
  mkdirSync(path.dirname(file), { recursive: true });
  const secret = randomBytes(48).toString("hex");
  writeFileSync(file, secret, { mode: 0o600 });
  return secret;
}

const port = num("PORT", 4000);
const provider = env("AI_PROVIDER", "gemini").toLowerCase();
if (provider !== "gemini" && provider !== "openai") throw new Error('AI_PROVIDER must be "gemini" or "openai".');

export const config = {
  isProd,
  port,
  /** Public origin, used for OAuth metadata and share links. Render sets RENDER_EXTERNAL_URL itself. */
  publicUrl: env("PUBLIC_URL", env("RENDER_EXTERNAL_URL", `http://localhost:${port}`)).replace(/\/+$/, ""),
  /** Origin the web pages are served from. Same as publicUrl in production; the Next dev server in development. */
  webUrl: env("WEB_URL", env("PUBLIC_URL", env("RENDER_EXTERNAL_URL", isBuilt ? `http://localhost:${port}` : "http://localhost:3000"))).replace(/\/+$/, ""),
  databaseUrl: env("DATABASE_URL", "pglite://.data/pglite"),
  jwtSecret: jwtSecret(),
  confirmationTtlMs: num("CONFIRMATION_TTL_SECONDS", 300) * 1000,
  highValueLimit: 2000,
  simulatorSpeed: num("ORDER_SIM_SPEED", 1),
  rateLimit: env("RATE_LIMIT", "on") !== "off",
  ai: {
    provider: provider as "gemini" | "openai",
    apiKey: env("AI_API_KEY"),
    model: env("AI_MODEL", provider === "gemini" ? "gemini-3.8-flash" : ""),
    baseUrl: env("AI_BASE_URL"),
    inputPricePerM: env("AI_PRICE_INPUT_PER_M") ? num("AI_PRICE_INPUT_PER_M", 0) : null,
    outputPricePerM: env("AI_PRICE_OUTPUT_PER_M") ? num("AI_PRICE_OUTPUT_PER_M", 0) : null,
  },
};
export const liveAiEnabled = () => Boolean(config.ai.apiKey && config.ai.model);
