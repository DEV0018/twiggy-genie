import { and, eq, inArray } from "drizzle-orm";
import { deliveryPoint } from "../auth/profile.js";
import type { User } from "../auth/tokens.js";
import { db, type Db } from "../db/client.js";
import { dishes, restaurants, type CartConstraints } from "../db/schema.js";
import { checkDish, normalizeAllergens, type SafetyProfile } from "../guardrails/safety.js";
import { cleanDescription } from "../guardrails/untrusted.js";
import { AppError } from "../lib/errors.js";
import { CITIES, haversineKm, normalizeCity, travelMinutes, type Point } from "../lib/geo.js";

export type Restaurant = typeof restaurants.$inferSelect;
export type Dish = typeof dishes.$inferSelect;

/** Saved profile plus whatever the user added for this order. Both must pass, so order limits can only tighten. */
export const safetyProfile = (user: Pick<User, "diet" | "allergens">, extra: CartConstraints = {}): SafetyProfile => ({
  diets: [user.diet, ...(extra.diet ? [extra.diet] : [])],
  allergens: [...new Set([...user.allergens, ...(extra.allergens ?? [])])],
});

export function restaurantView(r: Restaurant, from: Point) {
  const km = haversineKm(from, r);
  const d = cleanDescription(r.description);
  return {
    id: r.id, name: r.name, city: r.city, cuisine: r.cuisine, rating: r.rating, price_band: r.priceBand, is_open: r.isOpen, open_hours: r.openHours,
    distance_km: Math.round(km * 10) / 10, travel_minutes: travelMinutes(km), description: d.text, description_flagged: d.flagged,
  };
}
export function dishView(d: Dish, profile: SafetyProfile, travel: number) {
  const s = checkDish(d, profile);
  return {
    dish_id: d.id, name: d.name, price: d.price, veg_type: d.vegType, jain_friendly: d.jainFriendly, spice_level: d.spiceLevel, allergens: d.allergens,
    rating: d.rating, prep_minutes: d.prepMinutes, eta_minutes: d.prepMinutes + travel, is_available: d.isAvailable,
    allowed: s.verdict !== "blocked" && d.isAvailable, blocked_reasons: s.blockedReasons, unverified: s.checks.filter((c) => c.result === "unverified").map((c) => c.detail),
  };
}
export type DishView = ReturnType<typeof dishView>;

export type SearchFilters = {
  query?: string; cuisine?: string; city?: string; veg_only?: boolean; max_price?: number; min_rating?: number; max_eta_minutes?: number;
  min_spice?: number; max_spice?: number; exclude_allergens?: string[]; include_closed?: boolean; limit?: number;
  sort?: "relevance" | "rating" | "eta" | "price";
};

const NOISE = new Set("a an the some any me my i want order get food dish dishes meal lunch dinner breakfast snack please with and or for of in from near spicy mild veg vegetarian nonveg restaurant restaurants something good best nice".split(" "));
const stem = (w: string) => (w.length > 3 ? w.replace(/ies$/, "i").replace(/(?<!s)s$/, "") : w);
export const words = (s: string) => s.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).map(stem);

export async function searchRestaurants(user: User, f: SearchFilters, extra: CartConstraints = {}) {
  const city = f.city ? normalizeCity(f.city) : user.city;
  const home = await deliveryPoint(db, user);
  // Searching another city is allowed for browsing; distances are then measured from that city's centre.
  const from = home.city === city ? home : CITIES[city]!;
  const profile = safetyProfile(user, { ...extra, allergens: [...(extra.allergens ?? []), ...normalizeAllergens(f.exclude_allergens ?? [])] });

  const rs = (await db.select().from(restaurants).where(eq(restaurants.city, city))).filter((r) => (f.include_closed || r.isOpen) && r.rating >= (f.min_rating ?? 0));
  const cuisine = f.cuisine?.trim().toLowerCase();
  const pool = cuisine ? rs.filter((r) => r.cuisine.toLowerCase().includes(cuisine) || cuisine.includes(r.cuisine.toLowerCase())) : rs;
  const menu = pool.length ? await db.select().from(dishes).where(and(inArray(dishes.restaurantId, pool.map((r) => r.id)), eq(dishes.isAvailable, true))) : [];
  const byRestaurant = Map.groupBy(menu, (d) => d.restaurantId);

  const terms = f.query ? words(f.query).filter((w) => !NOISE.has(w)) : [];
  const hits = (text: string) => { const w = words(text); return terms.filter((t) => w.some((x) => x === t || (t.length > 3 && x.startsWith(t)))).length; };
  const run = (need: number) => {
    let hidden = 0;
    const reasons = new Set<string>();
    const results = [];
    for (const r of pool) {
      const view = restaurantView(r, from);
      const placeMatch = terms.length > 0 && hits(`${r.name} ${r.cuisine}`) >= need;
      const matching: (DishView & { score: number })[] = [];
      for (const d of byRestaurant.get(r.id) ?? []) {
        const n = terms.length ? hits(d.name) : 0;
        if (terms.length && !placeMatch && n < need) continue;
        const v = dishView(d, profile, view.travel_minutes);
        if (f.max_price !== undefined && v.price > f.max_price) continue;
        if (f.max_eta_minutes !== undefined && v.eta_minutes > f.max_eta_minutes) continue;
        if (f.min_spice !== undefined && v.spice_level < f.min_spice) continue;
        if (f.max_spice !== undefined && v.spice_level > f.max_spice) continue;
        if (f.veg_only && v.veg_type !== "veg") continue;
        if (!v.allowed) { hidden++; v.blocked_reasons.forEach((x) => reasons.add(x)); continue; }
        matching.push({ ...v, score: n * 2 + v.rating });
      }
      if (!matching.length) continue;
      matching.sort(f.sort === "price" ? (a, b) => a.price - b.price : f.sort === "eta" ? (a, b) => a.eta_minutes - b.eta_minutes : (a, b) => b.score - a.score || a.price - b.price);
      results.push({
        ...view, fastest_eta_minutes: Math.min(...matching.map((m) => m.eta_minutes)), matching_dish_count: matching.length,
        matching_dishes: matching.slice(0, 5).map(({ score: _s, ...m }) => m), top: matching[0]!.score,
      });
    }
    results.sort((a, b) =>
      f.sort === "rating" ? b.rating - a.rating : f.sort === "eta" ? a.fastest_eta_minutes - b.fastest_eta_minutes
        : f.sort === "price" ? a.matching_dishes[0]!.price - b.matching_dishes[0]!.price
          : b.top + b.rating - b.travel_minutes / 30 - (a.top + a.rating - a.travel_minutes / 30));
    return { results, hidden, reasons };
  };

  let out = run(terms.length);
  let approximate = false;
  if (terms.length > 1 && !out.results.length && !out.hidden) {
    out = run(1);
    approximate = out.results.length > 0;
  }
  const notes: string[] = [];
  if (approximate) notes.push(`No exact match for "${f.query}". These are only partial matches: tell the user it is not available before offering one.`);
  if (out.hidden) notes.push(`${out.hidden} matching dishes were left out because they do not fit the user's diet or allergies: ${[...out.reasons].slice(0, 4).join(" ")}`);
  if (!out.results.length) notes.push("Nothing available fits every filter. Do not relax diet or allergy limits. Offer to relax price, time or cuisine instead.");
  return {
    city, count: out.results.length, exact_match: !approximate, dishes_excluded_for_safety: out.hidden, notes,
    restaurants: out.results.slice(0, Math.min(f.limit ?? 10, 20)).map(({ top: _t, ...r }) => r),
  };
}

export async function getMenu(user: User, restaurantId: string, extra: CartConstraints = {}, onlyAllowed = false) {
  const [r] = await db.select().from(restaurants).where(eq(restaurants.id, restaurantId.trim().toUpperCase()));
  if (!r) throw new AppError("RESTAURANT_NOT_FOUND", `No restaurant with id "${restaurantId.slice(0, 20)}". Use search_restaurants to find one.`, 404);
  const home = await deliveryPoint(db, user);
  const from = home.city === r.city ? home : CITIES[r.city] ?? home;
  const view = restaurantView(r, from);
  const profile = safetyProfile(user, extra);
  const rows = (await db.select().from(dishes).where(eq(dishes.restaurantId, r.id)).orderBy(dishes.id)).map((d) => dishView(d, profile, view.travel_minutes));
  const list = onlyAllowed ? rows.filter((d) => d.allowed) : rows;
  return { restaurant: view, dish_count: list.length, dishes: list };
}

export async function findDish(tx: Db, dishId: string) {
  const [row] = await tx.select().from(dishes).innerJoin(restaurants, eq(restaurants.id, dishes.restaurantId)).where(eq(dishes.id, dishId.trim().toUpperCase()));
  if (!row) throw new AppError("DISH_NOT_FOUND", `No dish with id "${dishId.slice(0, 20)}". Use get_menu to find valid dish ids.`, 404);
  return { dish: row.dishes, restaurant: row.restaurants };
}
