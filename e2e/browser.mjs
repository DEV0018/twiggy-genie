// Drives a real browser through every main screen. Start the app first (npm run build && npm start), then: npm run test:e2e
// Set BASE_URL to test another address. First run on a new computer: npx playwright install chromium
import { mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const base = (process.env.BASE_URL ?? "http://localhost:4000").replace(/\/$/, "");
const shots = path.join(path.dirname(fileURLToPath(import.meta.url)), "screenshots");
mkdirSync(shots, { recursive: true });
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
const results = [];
const problems = [];
let page;
const watch = (p) => { p.setDefaultTimeout(12_000); p.on("pageerror", (e) => problems.push(`page error on ${p.url()}: ${e.message}`)); p.on("console", (m) => { if (m.type() === "error" && !/status of (401|404|409|422)/.test(m.text())) problems.push(`console error on ${p.url()}: ${m.text()}`); }); return p; };
const step = async (name, fn) => { try { await fn(); results.push([name, "PASS"]); console.log(`PASS  ${name}`); } catch (e) { results.push([name, "FAIL"]); console.log(`FAIL  ${name}\n      ${e.message.split("\n").slice(0, 3).join(" ")}`); await page.screenshot({ path: path.join(shots, `fail-${results.length}.png`) }).catch(() => {}); } };
const shot = (n, p = page) => p.screenshot({ path: path.join(shots, `${n}.png`) });
const must = (c, m) => { if (!c) throw new Error(m); };
const text = (t, p = page) => p.getByText(t).first().waitFor();
const signup = async (p, name, pick) => { await p.goto(`${base}/signup`); await p.getByLabel("Name", { exact: true }).fill(name); await p.getByLabel("Email").fill(`${name.toLowerCase()}-${Date.now()}@example.com`); await p.getByLabel("Password").fill("correct horse battery"); for (const b of pick) await p.getByRole("button", { name: b, exact: true }).click(); await p.getByRole("button", { name: "Create account" }).click(); };
const say = async (m) => { await page.getByLabel("Message Genie").fill(m); await page.getByRole("button", { name: "Send" }).click(); await page.getByRole("button", { name: "Send" }).waitFor(); };

const ctx = await browser.newContext({ viewport: { width: 1360, height: 860 } });
page = watch(await ctx.newPage());
await step("landing page", async () => { await page.goto(base); await text("Say what you feel like eating."); await shot("01-landing"); });
await step("protected pages send visitors to login", async () => { await page.goto(`${base}/cart`); await page.waitForURL(/login\?next=/); });
await step("signup with diet and allergy", async () => { await signup(page, "Asha", ["Vegetarian", "Peanut"]); await page.waitForURL(/genie/); await text("What are you hungry for, Asha?"); await shot("02-genie-empty"); });
await step("Genie builds a cart and asks", async () => { await say("Order something spicy under ₹300 that arrives in 30 minutes"); await page.getByRole("button", { name: "Yes, place the order" }).waitFor(); await text("steps taken"); await page.getByRole("complementary", { name: "Live cart" }).getByText("Total", { exact: true }).waitFor(); await shot("03-genie-preview"); });
await step("multi-turn edit: make it two", async () => { await say("make it two"); await text(/Changed to 2/); });
await step("clicking yes places the order", async () => { await page.getByRole("button", { name: "Yes, place the order" }).click(); /* two portions pass the stated ₹300, so a second yes is due */ await page.getByRole("button", { name: "Yes, I am sure" }).click(); await page.getByRole("link", { name: /Track order TG-/ }).waitFor(); await shot("04-genie-ordered"); });
await step("live tracking updates without a reload", async () => { await page.getByRole("link", { name: /Track order TG-/ }).click(); await page.getByRole("heading", { name: "Order placed" }).waitFor(); await page.getByRole("heading", { name: "Restaurant accepted" }).waitFor({ timeout: 30_000 }); await shot("05-tracking"); });
await step("cancel from the tracking page", async () => { await page.getByRole("button", { name: "Cancel order" }).click(); await page.getByRole("heading", { name: "Cancelled" }).waitFor(); });
await step("order history", async () => { await page.getByRole("link", { name: "Orders", exact: true }).click(); await page.getByRole("heading", { name: "Your orders" }).waitFor(); await page.getByText(/TG-/).waitFor(); await shot("06-orders"); });
await step("past chat reopens", async () => { await page.getByRole("link", { name: "Genie", exact: true }).click(); await page.getByRole("button", { name: "Past chats" }).click(); await page.getByRole("button", { name: /^Order something spicy/ }).click(); await text(/Changed to 2/); });
await step("restaurant search with filters", async () => { await page.getByRole("link", { name: "Restaurants", exact: true }).click(); await page.getByRole("button", { name: "South Indian" }).click(); await page.getByRole("link", { name: "See the full menu" }).first().waitFor(); await shot("07-discover"); });
await step("menu, add to cart", async () => { await page.goto(`${base}/restaurant?id=R001`); await page.getByRole("button", { name: /^Add / }).first().click(); await page.getByRole("link", { name: /View cart/ }).waitFor(); await page.getByLabel(/Only dishes that fit me/).uncheck(); await text(/Not for you/); await shot("08-menu"); });
await step("adding from another restaurant asks first", async () => { await page.goto(`${base}/restaurant?id=R007`); await text("We removed text from this description"); await page.getByRole("button", { name: /^Add / }).first().click(); await page.getByRole("button", { name: "Keep my cart" }).click(); });
await step("cart quantity above ₹2,000 needs two confirmations", async () => { await page.goto(`${base}/cart`); const more = page.getByRole("button", { name: /^One more/ }); await more.waitFor(); for (let i = 0; i < 20 && !/₹[2-9],\d{3}/.test(await page.locator(".slip dl").innerText()); i++) { const before = await page.locator(".slip dl").innerText(); await more.click(); await page.waitForFunction((b) => document.querySelector(".slip dl")?.innerText !== b, before); } await page.getByRole("button", { name: "Review order" }).click(); await page.getByRole("button", { name: /^Place order for/ }).click(); await text("Please confirm once more"); await shot("09-second-confirmation"); await page.getByRole("button", { name: /^Yes, order for/ }).click(); await page.waitForURL(/order\?id=TG-/); });
await step("group order: a friend adds under their own diet", async () => {
  await page.goto(`${base}/restaurant?id=R001`); await page.getByRole("button", { name: /^Add / }).first().click(); await page.getByRole("link", { name: /View cart/ }).click(); await page.getByRole("button", { name: "Order with friends" }).click(); const href = await page.getByRole("link", { name: /group\?code=/ }).getAttribute("href");
  const c2 = await browser.newContext({ viewport: { width: 1200, height: 800 } }); const p2 = watch(await c2.newPage()); await signup(p2, "Ravi", ["Jain"]); await p2.waitForURL(/genie/); await p2.goto(base + href); await p2.getByRole("button", { name: /^Add / }).first().click(); await text("Remove one", p2); await text("Only Asha can place this order.", p2); await shot("10-group", p2); await c2.close(); await page.reload(); await text("for Ravi"); });
await step("profile: save diet and an address", async () => { await page.goto(`${base}/profile`); await page.getByRole("button", { name: "Dairy" }).click(); await page.getByRole("button", { name: "Save preferences" }).click(); await text("Preferences saved"); await page.getByPlaceholder("Home", { exact: true }).fill("Home"); await page.getByPlaceholder("House number, street, area").fill("12 MG Road"); await page.getByRole("button", { name: "Save address" }).click(); await text("(deliver here)"); await page.reload(); must(await page.getByRole("button", { name: "Dairy" }).getAttribute("aria-pressed") === "true", "dairy did not persist"); await shot("11-profile"); });
await step("connect page: token and live MCP playground", async () => { await page.goto(`${base}/connect`); await page.getByRole("button", { name: "Open playground" }).click(); const tool = page.locator("main select"); await tool.waitFor(); must(await tool.locator("option").count() === 8, "expected 8 tools"); await page.getByRole("button", { name: "Run search_restaurants" }).click(); await text(/Success in/); await tool.selectOption("place_order"); await page.getByRole("button", { name: "Run place_order" }).click(); await text(/Refused in/); await shot("12-connect"); });
await step("insights and security log", async () => { await page.goto(`${base}/insights`); await page.getByRole("heading", { name: "Security log" }).waitFor(); await text("Stopped"); await shot("13-insights"); });
await step("unknown page", async () => { const r = await page.goto(`${base}/nope`); must(r.status() === 404, `status ${r.status()}`); await text("This page does not exist"); });
await step("mobile layout has no sideways scroll", async () => { await page.setViewportSize({ width: 375, height: 740 }); for (const p of ["/", "/genie", "/discover", "/restaurant?id=R001", "/cart", "/profile", "/connect", "/insights", "/orders"]) { await page.goto(base + p); await page.waitForLoadState("load"); await page.waitForTimeout(500); const w = await page.evaluate(() => document.documentElement.scrollWidth); if (p === "/" || p === "/genie") await shot(`14-mobile${p === "/" ? "-landing" : "-genie"}`); must(w <= 376, `${p} is ${w}px wide`); } await page.goto(`${base}/genie`); await page.getByRole("button", { name: /Order slip/ }).click(); await shot("15-mobile-slip"); });
await step("log out", async () => { await page.setViewportSize({ width: 1360, height: 860 }); await page.goto(`${base}/profile`); await page.getByRole("button", { name: "Log out" }).click(); await page.getByRole("link", { name: "Log in" }).waitFor(); });
await step("no browser errors", async () => must(!problems.length, problems.join(" | ")));
await browser.close();
const failed = results.filter(([, r]) => r === "FAIL").length;
console.log(`\n${results.length - failed} of ${results.length} browser checks passed`);
process.exit(failed ? 1 : 0);
