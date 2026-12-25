export type User = { id: string; email: string; name: string; city: string; diet: string; allergens: string[]; budget: number | null; memory_enabled: boolean };
export type Address = { id: string; label: string; line: string; city: string; isDefault: boolean };
export type Dish = { dish_id: string; name: string; price: number; veg_type: "veg" | "egg" | "nonveg"; jain_friendly: boolean; spice_level: number; allergens: string[] | null; rating: number; eta_minutes: number; allowed: boolean; blocked_reasons: string[]; unverified: string[]; is_available: boolean };
export type Restaurant = { id: string; name: string; city: string; cuisine: string; rating: number; is_open: boolean; open_hours: string; distance_km: number; travel_minutes: number; description: string; description_flagged: boolean; fastest_eta_minutes?: number; matching_dish_count?: number; matching_dishes?: Dish[] };
export type SafetyCheck = { rule: string; result: "pass" | "blocked" | "unverified"; detail: string };
export type CartItem = { dish_id: string; name: string; quantity: number; unit_price: number; line_total: number; veg_type: Dish["veg_type"]; spice_level: number; allergens: string[] | null; added_by: string; added_by_me: boolean; safety: { verdict: string; checks: SafetyCheck[] } };
export type Cart = { restaurant: { id: string; name: string; is_open: boolean } | null; items: CartItem[]; item_count: number; subtotal: number; delivery_fee: number; total: number; eta_minutes: number | null; budget: number | null; over_budget: boolean; order_limits: { avoid_allergens: string[]; diet: string | null; budget: number | null }; group_code: string | null; warnings: string[] };
export type Order = { order_id: string; status: string; restaurant: { id: string; name: string }; total: number; eta_minutes: number; placed_at: string; deliver_to: string; can_cancel: boolean; items: { dish_id: string; name: string; quantity: number; unit_price: number }[]; timeline: { status: string; at: string }[] };

export class ApiError extends Error {
  constructor(public code: string, message: string, public status: number, public details?: Record<string, unknown>) { super(message); }
}
async function fail(res: Response): Promise<never> {
  const body = await res.json().catch(() => null);
  throw new ApiError(body?.error?.code ?? "HTTP_ERROR", body?.error?.message ?? `The server answered with an error (${res.status}). Try again.`, res.status, body?.error?.details);
}
export async function api<T = unknown>(path: string, method: "GET" | "POST" | "PATCH" | "DELETE" = "GET", body?: unknown): Promise<T> {
  let res: Response;
  try { res = await fetch(`/api${path}`, { method, credentials: "same-origin", ...(body !== undefined ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}) }); }
  catch { throw new ApiError("OFFLINE", "Cannot reach Twiggy. Check your connection and try again.", 0); }
  if (!res.ok) return fail(res);
  return res.json();
}

export type SseEvent = { type: string; data: any };
/** Splits a Server-Sent Events buffer into complete events and the unfinished remainder. */
export function parseSse(buffer: string): { events: SseEvent[]; rest: string } {
  const blocks = buffer.split("\n\n");
  const rest = blocks.pop() ?? "";
  const events = blocks.flatMap((b) => {
    const type = /^event: (.*)$/m.exec(b)?.[1];
    const data = /^data: (.*)$/m.exec(b)?.[1];
    return type && data ? [{ type, data: JSON.parse(data) }] : [];
  });
  return { events, rest };
}
export async function streamChat(body: { message: string; conversation_id?: string }, onEvent: (e: SseEvent) => void, signal: AbortSignal) {
  const res = await fetch("/api/genie/chat", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal });
  if (!res.ok || !res.body) return fail(res);
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buf = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return;
    const { events, rest } = parseSse(buf + value);
    buf = rest;
    events.forEach(onEvent);
  }
}
export const rupees = (n: number) => `₹${n.toLocaleString("en-IN")}`;
export const pretty = (s: string) => { const t = s.replaceAll("_", " ").toLowerCase(); return t.charAt(0).toUpperCase() + t.slice(1); };
export const ALLERGENS = ["dairy", "gluten", "soy", "peanut", "tree_nut", "egg", "shellfish"];
export const DIETS: [string, string][] = [["veg", "Vegetarian"], ["jain", "Jain"], ["eggetarian", "Eggetarian"], ["nonveg", "Everything"]];
export const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"];
export const CUISINES = ["South Indian", "North Indian", "Chinese", "Biryani", "Street Food", "Healthy", "Seafood", "Desserts"];
