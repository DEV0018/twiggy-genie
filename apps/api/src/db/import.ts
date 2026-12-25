import { readFile } from "node:fs/promises";
import path from "node:path";
import { count, sql } from "drizzle-orm";
import { z } from "zod";
import { ROOT } from "../config.js";
import { db } from "./client.js";
import { dishes, restaurants } from "./schema.js";

export const DATASET_DIR = path.join(ROOT, "data/twiggy_genie_v1");

const Restaurant = z.object({
  id: z.string().regex(/^R\d{3,}$/), name: z.string().min(1), city: z.string().min(1), cuisine: z.string().min(1),
  description: z.string(), lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180), rating: z.number().min(0).max(5),
  open_hours: z.string(), is_open: z.boolean(), price_band: z.number().int().min(1).max(4),
});
const Dish = z.object({
  id: z.string().regex(/^D\d{4,}$/), restaurant_id: z.string(), name: z.string().min(1), veg_type: z.enum(["veg", "egg", "nonveg"]),
  jain_friendly: z.boolean(),
  // The dataset README says 1 to 5, but 430 dishes carry 0. Both are accepted.
  spice_level: z.number().int().min(0).max(5),
  allergens: z.array(z.string()).nullish().transform((v) => v ?? null),
  price: z.number().int().positive(), prep_minutes: z.number().int().min(0), rating: z.number().min(0).max(5),
});

export type ImportReport = { restaurants: number; dishes: number; rejected: { file: string; index: number; id: unknown; reason: string }[] };

function validate<T extends { id: string }>(file: string, rows: unknown, schema: z.ZodType<T>, rejected: ImportReport["rejected"]): T[] {
  if (!Array.isArray(rows)) throw new Error(`${file} is not a JSON array`);
  const byId = new Map<string, T>();
  rows.forEach((row, index) => {
    const parsed = schema.safeParse(row);
    const id = (row as { id?: unknown } | null)?.id;
    if (!parsed.success) rejected.push({ file, index, id, reason: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") });
    else if (byId.has(parsed.data.id)) rejected.push({ file, index, id, reason: "duplicate id" });
    else byId.set(parsed.data.id, parsed.data);
  });
  return [...byId.values()];
}

/** Idempotent: rows are upserted by their original ids, so repeated imports never create duplicates. Bad rows are skipped and reported. */
export async function importDataset(dir = DATASET_DIR): Promise<ImportReport> {
  const read = async (f: string) => JSON.parse(await readFile(path.join(dir, f), "utf8")) as unknown;
  const rejected: ImportReport["rejected"] = [];
  const rs = validate("restaurants.json", await read("restaurants.json"), Restaurant, rejected);
  const known = new Set(rs.map((r) => r.id));
  const ds = validate("dishes.json", await read("dishes.json"), Dish, rejected).filter((d, index) => {
    if (known.has(d.restaurant_id)) return true;
    rejected.push({ file: "dishes.json", index, id: d.id, reason: `unknown restaurant ${d.restaurant_id}` });
    return false;
  });

  const ex = (c: string) => sql.raw(`excluded.${c}`);
  await db.transaction(async (tx) => {
    for (let i = 0; i < rs.length; i += 500) {
      await tx.insert(restaurants).values(rs.slice(i, i + 500).map((r) => ({
        id: r.id, name: r.name, city: r.city, cuisine: r.cuisine, description: r.description, lat: r.lat, lng: r.lng,
        rating: r.rating, openHours: r.open_hours, isOpen: r.is_open, priceBand: r.price_band,
      }))).onConflictDoUpdate({ target: restaurants.id, set: {
        name: ex("name"), city: ex("city"), cuisine: ex("cuisine"), description: ex("description"), lat: ex("lat"), lng: ex("lng"),
        rating: ex("rating"), openHours: ex("open_hours"), isOpen: ex("is_open"), priceBand: ex("price_band"),
      } });
    }
    for (let i = 0; i < ds.length; i += 500) {
      await tx.insert(dishes).values(ds.slice(i, i + 500).map((d) => ({
        id: d.id, restaurantId: d.restaurant_id, name: d.name, vegType: d.veg_type, jainFriendly: d.jain_friendly, spiceLevel: d.spice_level,
        allergens: d.allergens, price: d.price, prepMinutes: d.prep_minutes, rating: d.rating,
      }))).onConflictDoUpdate({ target: dishes.id, set: {
        restaurantId: ex("restaurant_id"), name: ex("name"), vegType: ex("veg_type"), jainFriendly: ex("jain_friendly"), spiceLevel: ex("spice_level"),
        allergens: ex("allergens"), price: ex("price"), prepMinutes: ex("prep_minutes"), rating: ex("rating"),
      } });
    }
  });
  const [r] = await db.select({ n: count() }).from(restaurants);
  const [d] = await db.select({ n: count() }).from(dishes);
  return { restaurants: r!.n, dishes: d!.n, rejected };
}

export async function catalogueIsEmpty() {
  const [d] = await db.select({ n: count() }).from(dishes);
  return d!.n === 0;
}
