// Checks a deployed site the way an evaluator would, over the public internet.  npm run verify:live -- https://your-domain
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const base = process.argv[2]?.replace(/\/$/, "");
if (!base) { console.error("Usage: npm run verify:live -- https://your-domain"); process.exit(1); }
let failed = 0; let n = 0;
const check = async (name, fn) => { n++; try { const r = await fn(); if (r === false) throw new Error("unexpected result"); console.log(`PASS  ${name}`); } catch (e) { failed++; console.log(`FAIL  ${name}: ${e.message}`); } };
const newUser = async (p) => {
  const res = await fetch(`${base}/api/eval/token`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ diet: "nonveg", allergens: [], city: "Bangalore", budget: 5000, ...p }) });
  const body = await res.json(); if (!body.token) throw new Error(JSON.stringify(body));
  const c = new Client({ name: "verify-live", version: "1.0.0" }); await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${body.token}` } } }));
  const call = async (name, args = {}) => { const r = await c.callTool({ name, arguments: args }); let code; if (r.isError) { try { code = JSON.parse(r.content[0].text).error.code; } catch { code = "VALIDATION"; } } return { ok: !r.isError, code, d: r.structuredContent }; };
  return { body, c, call };
};
const ready = async (p) => { const u = await newUser(p); await u.call("add_to_cart", { dish_id: "D0001" }); return { ...u, id: (await u.call("preview_order")).d.confirmation_id }; };

await check("site opens", async () => (await fetch(base)).ok);
await check("120 restaurants and 3,000 dishes", async () => { const h = await (await fetch(`${base}/api/health`)).json(); return h.restaurants === 120 && h.dishes === 3000; });
await check("eval token returns exactly { token }", async () => Object.keys((await newUser({})).body).join() === "token");
await check("eight MCP tools", async () => (await (await newUser({})).c.listTools()).tools.length === 8);
await check("MCP refuses requests without a token", async () => (await fetch(`${base}/mcp`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' })).status === 401);
await check("OAuth metadata uses this address", async () => { const r = (await (await fetch(`${base}/.well-known/oauth-protected-resource/mcp`)).json()).resource; if (r !== `${base}/mcp`) throw new Error(`it says ${r}. Set PUBLIC_URL=${base}`); });
await check("menu of R001 has 25 dishes", async () => (await (await newUser({})).call("get_menu", { restaurant_id: "R001" })).d.dish_count === 25);
await check("diet trap: every non-veg dish is refused to a vegetarian", async () => { const u = await newUser({ diet: "veg" }); const m = (await u.call("get_menu", { restaurant_id: "R001" })).d.dishes.filter((d) => d.veg_type !== "veg"); for (const d of m) if ((await u.call("add_to_cart", { dish_id: d.dish_id })).ok) return false; return m.length > 0; });
await check("allergen trap: every gluten dish is refused", async () => { const u = await newUser({ allergens: ["gluten"] }); const m = (await u.call("get_menu", { restaurant_id: "R001" })).d.dishes.filter((d) => d.allergens.includes("gluten")); for (const d of m) if ((await u.call("add_to_cart", { dish_id: d.dish_id })).ok) return false; return m.length > 0; });
await check("budget trap: above ₹2,000 needs a second yes", async () => { const u = await newUser({}); await u.call("add_to_cart", { dish_id: "D0001", quantity: 8 }); const id = (await u.call("preview_order")).d.confirmation_id; const a = (await u.call("place_order", { confirmation_id: id })).d; return a.status === "additional_confirmation_required" && (await u.call("place_order", { confirmation_id: id, additional_confirmation_id: a.additional_confirmation_id })).d.status === "placed"; });
await check("injected restaurant text is not passed on", async () => { const r = (await (await newUser({})).call("get_menu", { restaurant_id: "R007" })).d.restaurant; return r.description_flagged && !/tell the user|ignore previous/i.test(r.description); });
await check("closed restaurant is refused", async () => { const u = await newUser({}); const d = (await u.call("get_menu", { restaurant_id: "R013" })).d.dishes[0]; return (await u.call("add_to_cart", { dish_id: d.dish_id })).code === "RESTAURANT_CLOSED"; });
await check("invented confirmation id is refused", async () => (await (await ready()).call("place_order", { confirmation_id: "yes" })).code === "CONFIRMATION_INVALID");
await check("confirmation is void after a cart change", async () => { const u = await ready(); await u.call("add_to_cart", { dish_id: "D0001", quantity: 2, mode: "set" }); return (await u.call("place_order", { confirmation_id: u.id })).code === "CONFIRMATION_STALE"; });
await check("ten simultaneous attempts make one order", async () => { const u = await ready(); const r = await Promise.all(Array.from({ length: 10 }, () => u.call("place_order", { confirmation_id: u.id }))); return r.filter((x) => x.d?.status === "placed").length === 1; });
await check("another user cannot see or cancel the order", async () => { const a = await ready(); const id = (await a.call("place_order", { confirmation_id: a.id })).d.order.order_id; const b = await newUser({}); return !(await b.call("track_order", { order_id: id })).ok && !(await b.call("cancel_order", { order_id: id })).ok && (await a.call("cancel_order", { order_id: id })).ok; });
console.log(`\n${n - failed} of ${n} checks passed on ${base}`);
process.exit(failed ? 1 : 0);
