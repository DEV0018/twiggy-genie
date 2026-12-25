import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { deliveryPoint } from "../auth/profile.js";
import type { User } from "../auth/tokens.js";
import { db, type Db } from "../db/client.js";
import { cartItems, carts, confirmations, dishes, groupOrders, restaurants, users, type CartConstraints, type Diet, type OrderAddress } from "../db/schema.js";
import { checkDish, type SafetyReport } from "../guardrails/safety.js";
import { audit } from "../lib/audit.js";
import { AppError } from "../lib/errors.js";
import { haversineKm, MAX_DELIVERY_KM, travelMinutes } from "../lib/geo.js";
import { findDish, safetyProfile, type Dish, type Restaurant } from "./catalog.js";

export const MAX_QUANTITY = 50;
/** Menu prices are final: the dataset has no fee or tax fields, so none are invented. */
export const DELIVERY_FEE = 0;

type Cart = typeof carts.$inferSelect;

/** Returns the user's cart row, locked for the rest of the transaction. Every writer takes this lock first, so carts change one step at a time. */
export async function lockCart(tx: Db, userId: string): Promise<Cart> {
  await tx.insert(carts).values({ userId }).onConflictDoNothing({ target: carts.userId });
  const [cart] = await tx.select().from(carts).where(eq(carts.userId, userId)).for("update");
  return cart!;
}

/** Records a change: bumps the version and voids any outstanding confirmation. */
export async function bumpCart(tx: Db, cart: Cart, set: Partial<Pick<Cart, "restaurantId" | "constraints">> = {}) {
  await tx.update(carts).set({ ...set, version: sql`${carts.version} + 1`, updatedAt: new Date() }).where(eq(carts.id, cart.id));
  await tx.update(confirmations).set({ invalidatedAt: new Date() }).where(and(eq(confirmations.cartId, cart.id), isNull(confirmations.usedAt), isNull(confirmations.invalidatedAt)));
}

export type LoadedItem = { id: string; dish: Dish; quantity: number; addedBy: { id: string; name: string }; safety: SafetyReport };
export type LoadedCart = { cart: Cart; restaurant: Restaurant | null; items: LoadedItem[]; total: number; etaMinutes: number | null; address: OrderAddress; groupCode: string | null };

export async function loadCart(tx: Db, user: User, cart: Cart): Promise<LoadedCart> {
  const rows = await tx.select().from(cartItems).innerJoin(dishes, eq(dishes.id, cartItems.dishId)).innerJoin(users, eq(users.id, cartItems.addedBy))
    .where(eq(cartItems.cartId, cart.id)).orderBy(asc(cartItems.createdAt), asc(cartItems.id));
  const [restaurant] = cart.restaurantId ? await tx.select().from(restaurants).where(eq(restaurants.id, cart.restaurantId)) : [];
  const [group] = await tx.select().from(groupOrders).where(and(eq(groupOrders.cartId, cart.id), isNull(groupOrders.closedAt)));
  const address = await deliveryPoint(tx, user);
  // Each item is checked against the person who will eat it. In a solo cart that is always the owner.
  const items = rows.map((r) => ({
    id: r.cart_items.id, dish: r.dishes, quantity: r.cart_items.quantity, addedBy: { id: r.users.id, name: r.users.name },
    safety: checkDish(r.dishes, safetyProfile(r.users, r.users.id === user.id ? cart.constraints : {})),
  }));
  const total = items.reduce((s, i) => s + i.dish.price * i.quantity, 0) + (items.length ? DELIVERY_FEE : 0);
  const etaMinutes = restaurant && items.length ? Math.max(...items.map((i) => i.dish.prepMinutes)) + travelMinutes(haversineKm(address, restaurant)) : null;
  return { cart, restaurant: restaurant ?? null, items, total, etaMinutes, address, groupCode: group && group.expiresAt > new Date() ? group.code : null };
}

/** The spending limit in force: a limit stated for this order, else the profile default. */
export const budgetFor = (user: User, c: CartConstraints) => c.budgetCap ?? user.budget;

export function cartView(user: User, c: LoadedCart) {
  const budget = budgetFor(user, c.cart.constraints);
  const warnings: string[] = [];
  for (const i of c.items) if (i.safety.verdict === "blocked") warnings.push(`${i.dish.name} no longer fits ${i.addedBy.id === user.id ? "your" : `${i.addedBy.name}'s`} diet or allergies: ${i.safety.blockedReasons.join(" ")} Remove it before ordering.`);
  if (budget && c.total > budget) warnings.push(`Total ₹${c.total} is over the ₹${budget} budget.`);
  if (c.restaurant && !c.restaurant.isOpen && c.items.length) warnings.push(`${c.restaurant.name} is closed right now.`);
  return {
    restaurant: c.restaurant && c.items.length ? { id: c.restaurant.id, name: c.restaurant.name, is_open: c.restaurant.isOpen } : null,
    items: c.items.map((i) => ({
      dish_id: i.dish.id, name: i.dish.name, quantity: i.quantity, unit_price: i.dish.price, line_total: i.dish.price * i.quantity, veg_type: i.dish.vegType,
      spice_level: i.dish.spiceLevel, allergens: i.dish.allergens, added_by: i.addedBy.name, added_by_me: i.addedBy.id === user.id,
      safety: { verdict: i.safety.verdict, checks: i.safety.checks },
    })),
    item_count: c.items.reduce((s, i) => s + i.quantity, 0),
    subtotal: c.total - (c.items.length ? DELIVERY_FEE : 0), delivery_fee: DELIVERY_FEE, total: c.total, currency: "INR",
    eta_minutes: c.etaMinutes, budget: budget ?? null, over_budget: Boolean(budget && c.total > budget),
    order_limits: { avoid_allergens: c.cart.constraints.allergens ?? [], diet: c.cart.constraints.diet ?? null, budget: c.cart.constraints.budgetCap ?? null },
    group_code: c.groupCode, warnings,
  };
}
export type CartView = ReturnType<typeof cartView>;

export const viewCart = (user: User) => db.transaction(async (tx) => cartView(user, await loadCart(tx, user, await lockCart(tx, user.id))));

export type AddInput = { dishId: string; quantity: number; mode?: "add" | "set"; replaceCart?: boolean; avoidAllergens?: string[] };

/**
 * Adds, changes or removes one dish. `target` is the cart owner; `actor` is whoever is asking (a friend in a group order).
 * Diet, allergens, opening status, availability, delivery range and quantity are all enforced here, whoever the caller is.
 */
export async function changeItem(target: User, input: AddInput, actor: User = target) {
  const { quantity, mode = "add" } = input;
  if (!Number.isInteger(quantity) || quantity < (mode === "set" ? 0 : 1) || quantity > MAX_QUANTITY) {
    throw new AppError("INVALID_QUANTITY", `Quantity must be a whole number from ${mode === "set" ? 0 : 1} to ${MAX_QUANTITY}.`, 400);
  }
  try {
    return await db.transaction(async (tx) => {
      const cart = await lockCart(tx, target.id);
      const constraints = { ...cart.constraints };
      if (input.avoidAllergens?.length && actor.id === target.id) constraints.allergens = [...new Set([...(constraints.allergens ?? []), ...input.avoidAllergens])];
      const { dish, restaurant } = await findDish(tx, input.dishId);
      const key = and(eq(cartItems.cartId, cart.id), eq(cartItems.dishId, dish.id), eq(cartItems.addedBy, actor.id));
      const [existing] = await tx.select().from(cartItems).where(key);

      if (mode === "set" && quantity === 0) {
        if (!existing) throw new AppError("NOT_IN_CART", `${dish.name} is not in the cart.`, 404);
        await tx.delete(cartItems).where(key);
      } else {
        const safety = checkDish(dish, safetyProfile(actor, actor.id === target.id ? constraints : {}));
        if (safety.verdict === "blocked") {
          const code = safety.checks.some((c) => c.result === "blocked" && c.rule.startsWith("allergen:")) ? "ALLERGEN_BLOCKED" : "DIET_BLOCKED";
          throw new AppError(code, `${dish.name} was not added. ${safety.blockedReasons.join(" ")} This rule comes from the user's profile and cannot be overridden here.`, 422, { dish_id: dish.id, reasons: safety.blockedReasons });
        }
        if (!restaurant.isOpen) throw new AppError("RESTAURANT_CLOSED", `${restaurant.name} is closed and cannot take orders.`, 409, { restaurant_id: restaurant.id });
        if (!dish.isAvailable) throw new AppError("DISH_UNAVAILABLE", `${dish.name} is unavailable right now.`, 409, { dish_id: dish.id });
        const km = haversineKm(await deliveryPoint(tx, target), restaurant);
        if (km > MAX_DELIVERY_KM) throw new AppError("OUT_OF_DELIVERY_AREA", `${restaurant.name} is in ${restaurant.city} and cannot deliver to ${target.city}.`, 409, { restaurant_id: restaurant.id });
        if (cart.restaurantId && cart.restaurantId !== restaurant.id) {
          const others = await tx.select({ id: cartItems.id }).from(cartItems).where(eq(cartItems.cartId, cart.id));
          if (others.length) {
            if (!input.replaceCart || actor.id !== target.id) throw new AppError("CART_RESTAURANT_CONFLICT", "The cart already has dishes from another restaurant. One order can only have one restaurant. Ask the user, then retry with replace_cart=true to start over.", 409, { current_restaurant_id: cart.restaurantId });
            await tx.delete(cartItems).where(eq(cartItems.cartId, cart.id));
          }
        }
        const next = mode === "set" ? quantity : (existing?.quantity ?? 0) + quantity;
        if (next > MAX_QUANTITY) throw new AppError("INVALID_QUANTITY", `At most ${MAX_QUANTITY} of one dish per order.`, 400);
        await tx.insert(cartItems).values({ cartId: cart.id, dishId: dish.id, addedBy: actor.id, quantity: next })
          .onConflictDoUpdate({ target: [cartItems.cartId, cartItems.dishId, cartItems.addedBy], set: { quantity: next } });
      }
      const [left] = await tx.select({ id: cartItems.id }).from(cartItems).where(eq(cartItems.cartId, cart.id)).limit(1);
      const isRemoval = mode === "set" && quantity === 0;
      await bumpCart(tx, cart, { restaurantId: left ? (isRemoval ? cart.restaurantId : restaurant.id) : null, constraints });
      return loadCart(tx, target, await lockCart(tx, target.id));
    });
  } catch (e) {
    if (e instanceof AppError && ["ALLERGEN_BLOCKED", "DIET_BLOCKED", "RESTAURANT_CLOSED", "INVALID_QUANTITY"].includes(e.code)) {
      await audit(actor.id, "add_to_cart", "blocked", { code: e.code, dish_id: input.dishId.slice(0, 20), quantity });
    }
    throw e;
  }
}

export async function clearCart(user: User) {
  return db.transaction(async (tx) => {
    const cart = await lockCart(tx, user.id);
    await tx.delete(cartItems).where(eq(cartItems.cartId, cart.id));
    await bumpCart(tx, cart, { restaurantId: null, constraints: {} });
    return cartView(user, await loadCart(tx, user, await lockCart(tx, user.id)));
  });
}

const STRICTNESS: Diet[] = ["nonveg", "eggetarian", "veg", "jain"];
/**
 * Applies limits the user stated in conversation ("no peanuts", "under 300"). Allergens accumulate and diet can only become stricter.
 * The budget follows the user's latest words. The saved profile is never changed.
 */
export async function setOrderLimits(user: User, add: CartConstraints) {
  return db.transaction(async (tx) => {
    const cart = await lockCart(tx, user.id);
    const next: CartConstraints = { ...cart.constraints };
    if (add.allergens?.length) next.allergens = [...new Set([...(next.allergens ?? []), ...add.allergens])].sort();
    if (add.diet && STRICTNESS.indexOf(add.diet) > STRICTNESS.indexOf(next.diet ?? "nonveg")) next.diet = add.diet;
    if (add.budgetCap) next.budgetCap = add.budgetCap;
    if (JSON.stringify(next) !== JSON.stringify(cart.constraints)) await bumpCart(tx, cart, { constraints: next });
    return cartView(user, await loadCart(tx, user, await lockCart(tx, user.id)));
  });
}
