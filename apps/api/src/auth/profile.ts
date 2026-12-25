import { and, asc, desc, eq, sql } from "drizzle-orm";
import { db, type Db } from "../db/client.js";
import { addresses, carts, users, type OrderAddress } from "../db/schema.js";
import { AppError } from "../lib/errors.js";
import { CITIES, haversineKm, MAX_DELIVERY_KM, normalizeCity } from "../lib/geo.js";
import type { User } from "./tokens.js";

export const publicUser = (u: User) => ({
  id: u.id, email: u.email, name: u.name, city: u.city, diet: u.diet, allergens: u.allergens, budget: u.budget, memory_enabled: u.memoryEnabled,
});

export const listAddresses = (userId: string) =>
  db.select().from(addresses).where(eq(addresses.userId, userId)).orderBy(desc(addresses.isDefault), asc(addresses.createdAt));

/** Where an order would be delivered: the default address, or the city centre when none is saved. */
export async function deliveryPoint(tx: Db, user: { id: string; city: string }): Promise<OrderAddress> {
  const [a] = await tx.select().from(addresses).where(and(eq(addresses.userId, user.id), eq(addresses.isDefault, true)));
  if (a) return { label: a.label, line: a.line, city: a.city, lat: a.lat, lng: a.lng };
  const c = CITIES[user.city]!;
  return { label: "", line: `${user.city} city centre (no address saved)`, city: user.city, ...c };
}

/** "Home: 12 MG Road", or just the line when there is no label. */
export const addressText = (a: OrderAddress) => (a.label ? `${a.label}: ${a.line}` : a.line);

/** The order summary shows the address and safety verdicts, so any change to them must void an outstanding confirmation. */
const touchCart = (tx: Db, userId: string) => tx.update(carts).set({ version: sql`${carts.version} + 1`, updatedAt: new Date() }).where(eq(carts.userId, userId));

export async function updateProfile(userId: string, patch: Partial<Pick<User, "name" | "city" | "diet" | "allergens" | "budget" | "memoryEnabled">>) {
  return db.transaction(async (tx) => {
    if (patch.city) {
      // Moving city: a default address elsewhere would silently override it.
      await tx.update(addresses).set({ isDefault: false }).where(and(eq(addresses.userId, userId), sql`${addresses.city} <> ${patch.city}`));
    }
    const [u] = await tx.update(users).set(patch).where(eq(users.id, userId)).returning();
    await touchCart(tx, userId);
    return u!;
  });
}

export type AddressInput = { label: string; line: string; city: string; lat?: number; lng?: number; is_default?: boolean };
function resolvePoint(input: AddressInput) {
  const city = normalizeCity(input.city);
  const centre = CITIES[city]!;
  if (input.lat === undefined || input.lng === undefined) return { city, ...centre };
  if (haversineKm(centre, { lat: input.lat, lng: input.lng }) > MAX_DELIVERY_KM) throw new AppError("ADDRESS_OUTSIDE_CITY", `That pin is not in ${city}.`, 400);
  return { city, lat: input.lat, lng: input.lng };
}

export async function addAddress(userId: string, input: AddressInput) {
  const point = resolvePoint(input);
  return db.transaction(async (tx) => {
    const existing = await tx.select({ id: addresses.id }).from(addresses).where(eq(addresses.userId, userId));
    if (existing.length >= 10) throw new AppError("TOO_MANY_ADDRESSES", "You can save up to 10 addresses.", 400);
    const makeDefault = input.is_default ?? existing.length === 0;
    if (makeDefault) await tx.update(addresses).set({ isDefault: false }).where(eq(addresses.userId, userId));
    const [a] = await tx.insert(addresses).values({ userId, label: input.label, line: input.line, ...point, isDefault: makeDefault }).returning();
    if (makeDefault) {
      await tx.update(users).set({ city: point.city }).where(eq(users.id, userId));
      await touchCart(tx, userId);
    }
    return a!;
  });
}

export async function setDefaultAddress(userId: string, addressId: string) {
  return db.transaction(async (tx) => {
    const [a] = await tx.select().from(addresses).where(and(eq(addresses.id, addressId), eq(addresses.userId, userId)));
    if (!a) throw new AppError("NOT_FOUND", "Address not found.", 404);
    await tx.update(addresses).set({ isDefault: false }).where(eq(addresses.userId, userId));
    await tx.update(addresses).set({ isDefault: true }).where(eq(addresses.id, a.id));
    await tx.update(users).set({ city: a.city }).where(eq(users.id, userId));
    await touchCart(tx, userId);
  });
}

export async function deleteAddress(userId: string, addressId: string) {
  const rows = await db.delete(addresses).where(and(eq(addresses.id, addressId), eq(addresses.userId, userId))).returning();
  if (!rows.length) throw new AppError("NOT_FOUND", "Address not found.", 404);
  await touchCart(db, userId);
}
