// First-time setup on a new computer: creates .env with a random secret, then prepares the database. Safe to run again.
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const [major, minor] = process.versions.node.split(".").map(Number);
if (major < 22 || (major === 22 && minor < 12)) { console.error(`Node.js 22.12 or newer is needed. This is ${process.version}. Get it from https://nodejs.org`); process.exit(1); }
const env = path.join(root, ".env");
if (existsSync(env)) console.log(".env already exists, so it was left as it is.");
else { writeFileSync(env, readFileSync(path.join(root, ".env.example"), "utf8").replace(/^JWT_SECRET=$/m, `JWT_SECRET=${randomBytes(48).toString("hex")}`)); console.log("Created .env with a new random JWT_SECRET."); }
const r = spawnSync("npm", ["run", "db:import"], { cwd: root, stdio: "inherit", shell: process.platform === "win32" });
if (r.status !== 0) process.exit(r.status ?? 1);
console.log("\nReady. Start it with:  npm run dev   and open http://localhost:3000\nTo use a live AI, put your key in .env as AI_API_KEY, then run:  npm run ai:check");
