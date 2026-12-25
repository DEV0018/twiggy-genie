import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import request from "supertest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { sql } from "drizzle-orm";
import { createApp } from "../src/app.js";
import { closeDb, db, migrateDb } from "../src/db/client.js";
import { importDataset } from "../src/db/import.js";

let server: Server;
export let base = "";
export async function boot() {
  if (process.env.TEST_DATABASE_URL) {
    await db.execute(sql`drop schema if exists public cascade`);
    await db.execute(sql`drop schema if exists drizzle cascade`);
    await db.execute(sql`create schema public`);
  }
  await migrateDb();
  await importDataset();
  server = createApp().listen(0);
  await new Promise((r) => server.once("listening", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}
export async function halt() { server.closeAllConnections(); server.close(); await closeDb(); }

export const api = () => request(base);
export type Profile = { diet?: string; allergens?: string[]; city?: string; budget?: number };
export async function evalToken(p: Profile = {}): Promise<string> {
  const res = await api().post("/api/eval/token").send({ diet: "nonveg", allergens: [], city: "Bengaluru", ...p });
  if (res.status !== 200) throw new Error(JSON.stringify(res.body));
  return res.body.token;
}
export async function mcp(token: string) {
  const client = new Client({ name: "test", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${token}` } } }));
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = await client.callTool({ name, arguments: args });
    const text = (r.content as { text: string }[])[0]!.text;
    let error: { code: string; message: string } | undefined;
    if (r.isError) { try { error = JSON.parse(text).error; } catch { error = { code: "SDK_VALIDATION", message: text }; } }
    return { data: r.structuredContent as any, error };
  };
  return { client, call };
}
export const user = async (p: Profile = {}) => { const token = await evalToken(p); return { token, ...(await mcp(token)) }; };
export async function chat(token: string, message: string, conversation_id?: string) {
  const res = await fetch(`${base}/api/genie/chat`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify({ message, ...(conversation_id ? { conversation_id } : {}) }) });
  const events = (await res.text()).split("\n\n").filter((b) => b.startsWith("event:")).map((b) => ({ type: b.match(/^event: (.*)$/m)![1]!, data: JSON.parse(b.match(/^data: (.*)$/m)![1]!) }));
  return { text: events.filter((e) => e.type === "text").map((e) => e.data.delta).join(""), events, done: events.find((e) => e.type === "done")?.data, tools: events.filter((e) => e.type === "tool_end").map((e) => e.data) };
}
