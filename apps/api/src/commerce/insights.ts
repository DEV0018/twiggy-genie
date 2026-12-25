import { and, desc, eq, ne } from "drizzle-orm";
import type { User } from "../auth/tokens.js";
import { db } from "../db/client.js";
import { auditLogs, dishes, orderItems, orders, restaurants } from "../db/schema.js";
import { AppError } from "../lib/errors.js";
import { CITIES } from "../lib/geo.js";

const history = (userId: string) =>
  db.select().from(orderItems).innerJoin(orders, eq(orders.id, orderItems.orderId)).innerJoin(dishes, eq(dishes.id, orderItems.dishId)).innerJoin(restaurants, eq(restaurants.id, orders.restaurantId))
    .where(and(eq(orders.userId, userId), eq(orderItems.addedBy, userId), ne(orders.status, "CANCELLED"))).orderBy(desc(orders.placedAt)).limit(500);

/** The dish this user orders most, latest first on ties. Only real order history is used, and only if the user allows it. */
export async function usualOrder(user: User) {
  if (!user.memoryEnabled) return null;
  const tally = new Map<string, { dish_id: string; dish: string; restaurant_id: string; restaurant: string; times: number }>();
  for (const h of await history(user.id)) {
    const t = tally.get(h.dishes.id) ?? { dish_id: h.dishes.id, dish: h.dishes.name, restaurant_id: h.restaurants.id, restaurant: h.restaurants.name, times: 0 };
    t.times++;
    tally.set(h.dishes.id, t);
  }
  return [...tally.values()].sort((a, b) => b.times - a.times)[0] ?? null;
}

export async function insights(user: User) {
  const rows = await history(user.id);
  const placed = await db.select().from(orders).innerJoin(restaurants, eq(restaurants.id, orders.restaurantId)).where(eq(orders.userId, user.id));
  const kept = placed.filter((p) => p.orders.status !== "CANCELLED");
  const top = (pairs: [string, number][]) => {
    const m = new Map<string, number>();
    for (const [k, n] of pairs) m.set(k, (m.get(k) ?? 0) + n);
    return [...m].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([name, value]) => ({ name, value }));
  };
  const spent = kept.reduce((s, p) => s + p.orders.total, 0);
  const portions = rows.reduce((s, r) => s + r.order_items.quantity, 0);
  return {
    orders: kept.length, cancelled: placed.length - kept.length, total_spent: spent, average_order: kept.length ? Math.round(spent / kept.length) : null,
    average_spice: portions ? Math.round((rows.reduce((s, r) => s + r.dishes.spiceLevel * r.order_items.quantity, 0) / portions) * 10) / 10 : null,
    top_dishes: top(rows.map((r) => [r.dishes.name, r.order_items.quantity])), spend_by_cuisine: top(kept.map((p) => [p.restaurants.cuisine, p.orders.total])),
  };
}
export async function securityTrail(userId: string) {
  const rows = await db.select().from(auditLogs).where(eq(auditLogs.userId, userId)).orderBy(desc(auditLogs.createdAt)).limit(100);
  return rows.map((r) => ({ event: r.event, outcome: r.outcome, detail: r.detail, at: r.createdAt }));
}

export type Mood = { hour: number; daypart: "breakfast" | "lunch" | "snack" | "dinner" | "late night"; weather: { temperature_c: number; raining: boolean } | null; weather_note: string; suggestion: { label: string; cuisine: string; min_spice?: number; max_spice?: number } };
const cache = new Map<string, { at: number; value: Mood["weather"] }>();
export function daypart(hour: number): Mood["daypart"] {
  return hour >= 5 && hour < 11 ? "breakfast" : hour < 16 && hour >= 11 ? "lunch" : hour >= 16 && hour < 19 ? "snack" : hour >= 19 && hour < 23 ? "dinner" : "late night";
}
/** Live weather from Open-Meteo (no key needed). Returns null when it cannot be fetched; a value is never guessed. */
async function fetchWeather(city: string, fetcher: typeof fetch): Promise<Mood["weather"]> {
  const hit = cache.get(city);
  if (hit && Date.now() - hit.at < 15 * 60_000) return hit.value;
  const p = CITIES[city];
  if (!p) throw new AppError("UNKNOWN_CITY", "Unknown city.", 400);
  let value: Mood["weather"] = null;
  try {
    const res = await fetcher(`https://api.open-meteo.com/v1/forecast?latitude=${p.lat}&longitude=${p.lng}&current=temperature_2m,precipitation`, { signal: AbortSignal.timeout(2500) });
    const j = (await res.json()) as { current?: { temperature_2m?: unknown; precipitation?: unknown } };
    if (res.ok && typeof j.current?.temperature_2m === "number") value = { temperature_c: j.current.temperature_2m, raining: Number(j.current.precipitation) > 0 };
  } catch { /* offline or slow: reported as unavailable */ }
  if (value) cache.set(city, { at: Date.now(), value });
  return value;
}
export async function moodFor(city: string, now = new Date(), fetcher: typeof fetch = fetch): Promise<Mood> {
  const hour = Number(new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hourCycle: "h23", timeZone: "Asia/Kolkata" }).format(now));
  const part = daypart(hour);
  const weather = await fetchWeather(city, fetcher);
  const byTime: Record<Mood["daypart"], Mood["suggestion"]> = {
    breakfast: { label: "A South Indian start to the day", cuisine: "South Indian" }, lunch: { label: "A proper North Indian lunch", cuisine: "North Indian" },
    snack: { label: "Evening chaat", cuisine: "Street Food" }, dinner: { label: "Biryani for dinner", cuisine: "Biryani" }, "late night": { label: "Something sweet, late", cuisine: "Desserts" },
  };
  let suggestion = byTime[part];
  if (weather?.raining) suggestion = { label: "It is raining: hot and spicy street food", cuisine: "Street Food", min_spice: 3 };
  else if (weather && weather.temperature_c >= 34) suggestion = { label: "It is hot out: something light", cuisine: "Healthy", max_spice: 2 };
  return { hour, daypart: part, weather, weather_note: weather ? `${Math.round(weather.temperature_c)}°C${weather.raining ? " and raining" : ""} in ${city}` : "Live weather is unavailable, so this is based on the time of day only.", suggestion };
}
