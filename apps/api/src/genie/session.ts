import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { User } from "../auth/tokens.js";
import type { CartView } from "../commerce/cart.js";
import { createMcpServer } from "../mcp/server.js";
import { audit } from "../lib/audit.js";

export type GenieEvent =
  | { type: "text"; delta: string } | { type: "tool_start"; id: number; name: string; args: Record<string, unknown> }
  | { type: "tool_end"; id: number; name: string; ok: boolean; ms: number; summary: string }
  | { type: "cart"; cart: CartView } | { type: "preview"; preview: Preview } | { type: "order"; order: Record<string, unknown> } | { type: "chips"; chips: string[] };

export type Preview = { cart: CartView; deliver_to: string; expires_at: string; additional: boolean; reasons: string[] };
export type Option = { dish_id: string; name: string; restaurant: string; price: number };
/** What Genie remembers between turns. Stored with the conversation. */
export type GenieState = {
  /** The preview the user has been shown and may now confirm. Held on the server and never sent to the language model as something to approve. */
  pending?: { confirmationId: string; additionalId?: string; expiresAt: string; total: number };
  options?: Option[];
  /** A replacement waiting for the user's yes, because it would empty their cart. */
  replace?: { dish_id: string; name: string; quantity: number };
  suggestedPlace?: string;
  lastDishId?: string;
  limits?: { allergens?: string[]; diet?: "veg" | "jain" | "eggetarian" | "nonveg"; budgetCap?: number };
  quantity?: number;
};
export type ToolResult = { ok: boolean; data: any; error?: { code: string; message: string; details?: Record<string, unknown> } };
export type TraceEntry = { name: string; args: Record<string, unknown>; ok: boolean; ms: number; summary: string };

function summarise(name: string, r: ToolResult): string {
  if (!r.ok) return r.error?.message ?? "Failed";
  const d = r.data;
  switch (name) {
    case "search_restaurants": return `${d.count} restaurants in ${d.city}${d.dishes_excluded_for_safety ? `, ${d.dishes_excluded_for_safety} unsafe dishes left out` : ""}`;
    case "get_menu": return `${d.dish_count} dishes at ${d.restaurant.name}`;
    case "add_to_cart": case "view_cart": return d.item_count ? `${d.item_count} in cart, ₹${d.total}` : "Cart is empty";
    case "preview_order": return `Total ₹${d.cart.total}, waiting for the user's yes`;
    case "place_order": return d.status === "placed" ? `Order ${d.order.order_id} placed` : "A second yes is needed";
    default: return `Order ${d.order_id}: ${d.status}`;
  }
}

/**
 * Genie's only route to restaurants, carts and orders: a real MCP client connected to the same server that external assistants use.
 * The link is in-memory instead of HTTP, but the tools, schemas and rules are identical.
 */
export class ToolBox {
  trace: TraceEntry[] = [];
  cartChanged = false;
  previewed = false;
  wrote = false;
  private seq = 0;
  private constructor(private client: Client, private user: User, public state: GenieState, private emit: (e: GenieEvent) => void, private userSaidYes: boolean) {}

  static async open(user: User, state: GenieState, emit: (e: GenieEvent) => void, userSaidYes: boolean) {
    const [a, b] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "genie-web", version: "1.0.0" });
    await Promise.all([createMcpServer(user).connect(b), client.connect(a)]);
    return new ToolBox(client, user, state, emit, userSaidYes);
  }
  listTools = async () => (await this.client.listTools()).tools;
  close = () => this.client.close();

  async call(name: string, args: Record<string, unknown> = {}): Promise<ToolResult> {
    const id = ++this.seq;
    // Confirmation secrets are masked in the visible trace.
    const shown = Object.fromEntries(Object.entries(args).map(([k, v]) => [k, k.includes("confirmation_id") ? "••••" : v]));
    this.emit({ type: "tool_start", id, name, args: shown });
    const start = performance.now();
    const r = name === "place_order" ? await this.place() : await this.raw(name, args);
    const ms = Math.round(performance.now() - start);
    const summary = summarise(name, r);
    this.trace.push({ name, args: shown, ok: r.ok, ms, summary });
    this.emit({ type: "tool_end", id, name, ok: r.ok, ms, summary });
    if (r.ok) this.after(name, r.data);
    return r;
  }

  private async raw(name: string, args: Record<string, unknown>): Promise<ToolResult> {
    const res = await this.client.callTool({ name, arguments: args });
    if (!res.isError) return { ok: true, data: res.structuredContent };
    const text = (res.content as { text?: string }[])[0]?.text ?? "";
    try { return { ok: false, data: null, error: JSON.parse(text).error }; }
    catch { return { ok: false, data: null, error: { code: "INVALID_INPUT", message: text.slice(0, 400) } }; }
  }

  /**
   * The model cannot authorise an order. This code decides whether place_order may run: there must be a preview from an EARLIER
   * turn, and the user's current message must itself be a plain yes. The ids come from server state, never from the model.
   */
  private async place(): Promise<ToolResult> {
    const p = this.state.pending;
    if (!p || !this.userSaidYes || this.cartChanged || this.previewed) {
      await audit(this.user.id, "genie_place_order", "blocked", { code: "NO_USER_CONFIRMATION" });
      return { ok: false, data: null, error: { code: "NO_USER_CONFIRMATION", message: "The user has not confirmed this preview. Show the preview and wait for them to say yes in their next message." } };
    }
    this.userSaidYes = false; // one yes, one attempt
    this.wrote = true;
    const r = await this.raw("place_order", { confirmation_id: p.confirmationId, ...(p.additionalId ? { additional_confirmation_id: p.additionalId } : {}) });
    if (r.ok && r.data.status === "additional_confirmation_required") {
      this.state.pending = { ...p, additionalId: r.data.additional_confirmation_id };
      return { ok: true, data: { status: r.data.status, reasons: r.data.reasons, total: r.data.total, message: "NOT PLACED. Tell the user why and ask them to confirm once more." } };
    }
    this.state.pending = undefined;
    return r;
  }

  private after(name: string, d: any) {
    if (name === "add_to_cart") { this.cartChanged = this.wrote = true; this.state.pending = undefined; this.emit({ type: "cart", cart: d }); }
    if (name === "view_cart") this.emit({ type: "cart", cart: d });
    if (name === "preview_order") {
      this.previewed = true;
      this.state.pending = { confirmationId: d.confirmation_id, expiresAt: d.expires_at, total: d.cart.total };
      this.emit({ type: "cart", cart: d.cart });
      this.emit({ type: "preview", preview: { cart: d.cart, deliver_to: d.deliver_to, expires_at: d.expires_at, additional: d.requires_additional_confirmation, reasons: d.additional_confirmation_reasons } });
    }
    if (name === "place_order" && d.status === "placed") {
      this.state.limits = undefined; this.state.options = undefined; this.state.lastDishId = undefined;
      this.emit({ type: "order", order: d.order });
      this.emit({ type: "cart", cart: { restaurant: null, items: [], item_count: 0, subtotal: 0, delivery_fee: 0, total: 0, currency: "INR", eta_minutes: null, budget: this.user.budget, over_budget: false, order_limits: { avoid_allergens: [], diet: null, budget: null }, group_code: null, warnings: [] } });
    }
    if (name === "cancel_order" || (name === "track_order")) { if (name === "cancel_order") this.wrote = true; this.emit({ type: "order", order: d }); }
  }
}
