import { Router } from "express";
import { and, asc, desc, eq, gte } from "drizzle-orm";
import { z } from "zod";
import { requireUser } from "../auth/middleware.js";
import type { User } from "../auth/tokens.js";
import { setOrderLimits } from "../commerce/cart.js";
import { config, liveAiEnabled } from "../config.js";
import { db } from "../db/client.js";
import { conversations, messages } from "../db/schema.js";
import { AppError } from "../lib/errors.js";
import { limiter } from "../lib/limits.js";
import { openSse } from "../lib/sse.js";
import { llmAgent } from "./llm-agent.js";
import { lexicon, parseMessage } from "./nlu.js";
import { costUsd, createProvider, type Msg, type Provider } from "./providers.js";
import { rulesAgent } from "./rules-agent.js";
import { ToolBox, type GenieEvent, type GenieState } from "./session.js";

export const genieRouter = Router();
genieRouter.use(requireUser);

const ownConversation = async (userId: string, id: string) => {
  const [c] = await db.select().from(conversations).where(and(eq(conversations.id, id), eq(conversations.userId, userId)));
  if (!c) throw new AppError("NOT_FOUND", "Conversation not found.", 404);
  return c;
};

/** The provider can be replaced in tests. It is created on first use, so the app starts without a key. */
let provider: Provider | null = null;
export const setProvider = (p: Provider | null) => { provider = p; };
const getProvider = () => provider ?? (liveAiEnabled() ? (provider = createProvider()) : null);

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export type TurnResult = { conversationId: string; text: string; mode: "live-ai" | "rules"; notice?: string; toolCalls: number; usage: { input: number; output: number } | null; costUsd: number | null; ms: number };

/** One chat turn: understand limits, run an agent over the MCP tools, then store the result. */
export async function runTurn(user: User, input: { conversationId?: string; message: string; forceRules?: boolean }, emit: (e: GenieEvent) => void, opts: { stream?: boolean; signal?: AbortSignal } = {}): Promise<TurnResult> {
  const started = performance.now();
  const conv = input.conversationId ? await ownConversation(user.id, input.conversationId)
    : (await db.insert(conversations).values({ userId: user.id, title: input.message.slice(0, 60) }).returning())[0]!;
  const state = conv.state as GenieState;
  const past = await db.select().from(messages).where(eq(messages.conversationId, conv.id)).orderBy(desc(messages.createdAt)).limit(16);
  await db.insert(messages).values({ conversationId: conv.id, role: "user", content: input.message });

  const lex = await lexicon();
  const parsed = parseMessage(input.message, lex, user.city);
  // Limits the user states are applied by code before any model runs, so a model cannot forget "no peanuts".
  if (parsed.allergens.length || parsed.diet || parsed.maxPrice) {
    state.limits = {
      ...state.limits, ...(parsed.allergens.length ? { allergens: [...new Set([...(state.limits?.allergens ?? []), ...parsed.allergens])] } : {}),
      ...(parsed.diet ? { diet: state.limits?.diet === "jain" ? "jain" : parsed.diet } : {}), ...(parsed.maxPrice ? { budgetCap: parsed.maxPrice } : {}),
    };
  }
  if (state.limits) await setOrderLimits(user, state.limits);

  const pendingBefore = state.pending;
  let text = "";
  const events = { chips: [] as string[], preview: null as unknown, order: null as unknown };
  const relay = (e: GenieEvent) => {
    if (e.type === "text") text += e.delta;
    if (e.type === "chips") events.chips = e.chips;
    if (e.type === "preview") events.preview = e.preview;
    if (e.type === "order") events.order = e.order;
    emit(e);
  };
  const box = await ToolBox.open(user, state, relay, parsed.yes);
  let mode: TurnResult["mode"] = "rules";
  let notice: string | undefined;
  let usage: TurnResult["usage"] = null;

  const runRules = async () => {
    const r = await rulesAgent(user, parsed, box, lex);
    // Sent in small pieces so both modes use the same streaming path.
    for (const piece of r.text.match(/\S+\s*/g) ?? []) { relay({ type: "text", delta: piece }); if (opts.stream) await wait(14); }
    if (r.chips?.length) relay({ type: "chips", chips: r.chips });
  };

  try {
    const ai = input.forceRules ? null : getProvider();
    if (!ai) await runRules();
    else {
      mode = "live-ai";
      const history: Msg[] = past.reverse().map((m) => (m.role === "user" ? { role: "user", text: m.content } : { role: "assistant", text: m.content, calls: [] }));
      try {
        const r = await llmAgent({ user, provider: ai, box, history, message: input.message, limits: state.limits ?? {}, emit: relay, ...(opts.signal ? { signal: opts.signal } : {}) });
        usage = r.usage;
        // Whatever the model did, a changed cart always ends in a preview the user can see.
        if (box.cartChanged && !box.previewed) await box.call("preview_order", state.limits?.budgetCap ? { max_total: state.limits.budgetCap } : {});
        if (!text.trim()) relay({ type: "text", delta: box.previewed ? "Here is your order. Shall I place it?" : "Sorry, I did not catch that. What would you like to eat?" });
      } catch (e) {
        console.error("[genie] AI provider failed:", (e as Error).message?.slice(0, 300));
        notice = "The AI provider did not respond, so this reply came from the built-in rules.";
        mode = "rules";
        // If the model had already changed something, do not act a second time. Just show where things stand.
        if (box.wrote || text) {
          relay({ type: "text", delta: `${text ? "\n" : ""}I lost the connection to the AI service partway through. Your cart shows what has been done so far. Nothing is ordered until you confirm a preview.` });
        } else await runRules();
      }
    }
  } finally {
    await box.close();
    // A preview can be confirmed only in the very next message. After that, "yes" could be answering something else.
    if (state.pending && !box.previewed && state.pending.additionalId === pendingBefore?.additionalId) state.pending = undefined;
    const meta = { mode, tools: box.trace, chips: events.chips, ...(events.preview ? { preview: events.preview } : {}), ...(events.order ? { order: events.order } : {}), ...(notice ? { notice } : {}), ...(usage ? { usage } : {}) };
    if (text) await db.insert(messages).values({ conversationId: conv.id, role: "assistant", content: text, meta });
    await db.update(conversations).set({ state: state as Record<string, unknown>, updatedAt: new Date() }).where(eq(conversations.id, conv.id));
  }
  return { conversationId: conv.id, text, mode, ...(notice ? { notice } : {}), toolCalls: box.trace.length, usage, costUsd: usage ? costUsd(usage) : null, ms: Math.round(performance.now() - started) };
}

genieRouter.get("/genie/status", (_req, res) => {
  res.json({ mcp_url: `${config.publicUrl}/mcp`, mode: getProvider() ? "live-ai" : "rules", provider: liveAiEnabled() ? config.ai.provider : null, model: liveAiEnabled() ? config.ai.model : null });
});

const busy = new Set<string>();
const Chat = z.object({ message: z.string().trim().min(1, "Type a message first.").max(1000), conversation_id: z.uuid().optional(), mode: z.enum(["auto", "rules"]).default("auto") }).strict();
genieRouter.post("/genie/chat", limiter(60), async (req, res) => {
  const b = Chat.parse(req.body);
  const user = req.ctx!.user;
  if (b.conversation_id) await ownConversation(user.id, b.conversation_id);
  if (busy.has(user.id)) throw new AppError("GENIE_BUSY", "Genie is still working on your last message.", 409);
  busy.add(user.id);
  const sse = openSse(req, res);
  const abort = new AbortController();
  sse.onClose(() => abort.abort());
  try {
    const r = await runTurn(user, { message: b.message, forceRules: b.mode === "rules", ...(b.conversation_id ? { conversationId: b.conversation_id } : {}) }, (e) => { const { type, ...data } = e; sse.send(type, data); }, { stream: !user.isEval, signal: abort.signal });
    sse.send("done", { conversation_id: r.conversationId, mode: r.mode, notice: r.notice ?? null, tool_calls: r.toolCalls, usage: r.usage, cost_usd: r.costUsd, ms: r.ms });
  } catch (e) {
    if (!(e instanceof AppError)) console.error("[genie]", e);
    sse.send("error", e instanceof AppError ? e.toJSON() : { code: "INTERNAL_ERROR", message: "Genie hit a problem. Nothing was ordered. Please try again." });
  } finally {
    busy.delete(user.id);
    sse.end();
  }
});

genieRouter.get("/genie/conversations", async (req, res) => {
  const rows = await db.select().from(conversations).where(eq(conversations.userId, req.ctx!.user.id)).orderBy(desc(conversations.updatedAt)).limit(30);
  res.json({ conversations: rows.map((c) => ({ id: c.id, title: c.title, updated_at: c.updatedAt })) });
});
genieRouter.get("/genie/conversations/:id", async (req, res) => {
  const c = await ownConversation(req.ctx!.user.id, z.uuid().parse(req.params.id));
  const rows = await db.select().from(messages).where(and(eq(messages.conversationId, c.id), gte(messages.createdAt, c.createdAt))).orderBy(asc(messages.createdAt)).limit(200);
  res.json({ id: c.id, title: c.title, messages: rows.map((m) => ({ id: m.id, role: m.role, content: m.content, meta: m.meta })) });
});
genieRouter.delete("/genie/conversations/:id", async (req, res) => {
  const c = await ownConversation(req.ctx!.user.id, z.uuid().parse(req.params.id));
  await db.delete(conversations).where(eq(conversations.id, c.id));
  res.json({ ok: true });
});
