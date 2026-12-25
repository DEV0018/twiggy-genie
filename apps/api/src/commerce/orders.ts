import { and, desc, eq, inArray, isNull, gt } from "drizzle-orm";
import { addressText } from "../auth/profile.js";
import type { User } from "../auth/tokens.js";
import { config } from "../config.js";
import { db, type Db } from "../db/client.js";
import { cartItems, confirmations, groupOrders, orderEvents, orderItems, orders, restaurants, type OrderStatus } from "../db/schema.js";
import { audit } from "../lib/audit.js";
import { AppError } from "../lib/errors.js";
import { emitOrder } from "../lib/events.js";
import { haversineKm, MAX_DELIVERY_KM } from "../lib/geo.js";
import { secretId, sha256, shortCode } from "../lib/ids.js";
import { budgetFor, bumpCart, cartView, loadCart, lockCart, type LoadedCart } from "./cart.js";

export const LIFECYCLE: OrderStatus[] = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"];
/** Seconds after placement at which each stage begins, at ORDER_SIM_SPEED=1. Much faster than a real delivery, so a demo can show the whole journey. */
const STAGE_SECONDS: Partial<Record<OrderStatus, number>> = { ACCEPTED: 15, PREPARING: 90, OUT_FOR_DELIVERY: 180, DELIVERED: 300 };
/** Once the kitchen starts cooking, cancelling is no longer possible. */
const CANCELLABLE: OrderStatus[] = ["PLACED", "ACCEPTED"];

/** Every rule an order must satisfy. Runs at preview and again, from fresh rows, inside the placement transaction. */
function assertOrderable(user: User, c: LoadedCart) {
  if (!c.items.length || !c.restaurant) throw new AppError("CART_EMPTY", "The cart is empty. Add a dish first.", 409);
  if (!c.restaurant.isOpen) throw new AppError("RESTAURANT_CLOSED", `${c.restaurant.name} is closed and cannot take orders.`, 409);
  const gone = c.items.filter((i) => !i.dish.isAvailable);
  if (gone.length) throw new AppError("DISH_UNAVAILABLE", `No longer available: ${gone.map((i) => i.dish.name).join(", ")}.`, 409);
  if (haversineKm(c.address, c.restaurant) > MAX_DELIVERY_KM) throw new AppError("OUT_OF_DELIVERY_AREA", `${c.restaurant.name} cannot deliver to ${c.address.city}.`, 409);
  const unsafe = c.items.filter((i) => i.safety.verdict === "blocked");
  if (unsafe.length) {
    throw new AppError("CART_UNSAFE", `These dishes break the diet or allergy rules of the person eating them: ${unsafe.map((i) => `${i.dish.name} (${i.safety.blockedReasons.join(" ")})`).join("; ")} Remove them first.`, 422, { dish_ids: unsafe.map((i) => i.dish.id) });
  }
  return user;
}

/** Reasons that need the user to say yes a second time. */
function extraReasons(user: User, c: LoadedCart): string[] {
  const out: string[] = [];
  const budget = budgetFor(user, c.cart.constraints);
  if (c.total > config.highValueLimit) out.push(`The total of ₹${c.total} is above ₹${config.highValueLimit}.`);
  if (budget && c.total > budget) out.push(`The total of ₹${c.total} is over the ₹${budget} budget.`);
  const unverified = c.items.filter((i) => i.safety.verdict === "unverified");
  if (unverified.length) out.push(`Some declared allergies cannot be checked for: ${unverified.map((i) => i.dish.name).join(", ")}. The restaurant does not report them.`);
  return out;
}

export async function previewOrder(user: User, maxTotal?: number) {
  const out = await db.transaction(async (tx) => {
    const cart = await lockCart(tx, user.id);
    if (maxTotal && cart.constraints.budgetCap !== maxTotal) {
      await bumpCart(tx, cart, { constraints: { ...cart.constraints, budgetCap: maxTotal } });
    }
    const c = await loadCart(tx, user, await lockCart(tx, user.id));
    assertOrderable(user, c);
    // Only the newest preview may be confirmed.
    await tx.update(confirmations).set({ invalidatedAt: new Date() }).where(and(eq(confirmations.cartId, c.cart.id), isNull(confirmations.usedAt), isNull(confirmations.invalidatedAt)));
    const confirmationId = secretId("cnf");
    const expiresAt = new Date(Date.now() + config.confirmationTtlMs);
    const reasons = extraReasons(user, c);
    await tx.insert(confirmations).values({ tokenHash: sha256(confirmationId), userId: user.id, cartId: c.cart.id, cartVersion: c.cart.version, total: c.total, extraReasons: reasons, expiresAt });
    const [recent] = await tx.select().from(orders).where(and(eq(orders.userId, user.id), eq(orders.restaurantId, c.restaurant!.id), eq(orders.total, c.total), gt(orders.placedAt, new Date(Date.now() - 10 * 60_000)))).limit(1);
    const view = cartView(user, c);
    if (recent && recent.status !== "CANCELLED") view.warnings.push(`You already placed order ${recent.id} for the same amount from this restaurant in the last 10 minutes. Check that this is not a duplicate.`);
    return {
      confirmation_id: confirmationId, expires_at: expiresAt.toISOString(), expires_in_seconds: config.confirmationTtlMs / 1000,
      cart: view, deliver_to: addressText(c.address), requires_additional_confirmation: reasons.length > 0, additional_confirmation_reasons: reasons,
      next_step: "Show the user these items, the total, the address and any warnings, then WAIT. Call place_order only after the user explicitly says yes.",
    };
  });
  await audit(user.id, "preview_order", "allowed", { total: out.cart.total, extra: out.additional_confirmation_reasons.length });
  return out;
}

export type PlaceResult =
  | { status: "additional_confirmation_required"; additional_confirmation_id: string; reasons: string[]; total: number; message: string }
  | { status: "placed"; order: OrderView; message: string };

/**
 * The only function that creates orders. In one transaction it locks the cart and the confirmation, re-checks everything from
 * fresh rows, burns the confirmation, then writes the order. Concurrent calls queue on the cart lock, and the loser finds the
 * confirmation already used. The unique index on orders.confirmation_id is a last backstop.
 */
export async function placeOrder(user: User, confirmationId: string, additionalId?: string): Promise<PlaceResult> {
  try {
    const result = await db.transaction(async (tx): Promise<{ again: string; reasons: string[]; total: number } | { orderId: string }> => {
      const cart = await lockCart(tx, user.id);
      const [conf] = await tx.select().from(confirmations).where(eq(confirmations.tokenHash, sha256(confirmationId))).for("update");
      // One message for "does not exist" and "belongs to someone else", so ids cannot be probed.
      if (!conf || conf.userId !== user.id) throw new AppError("CONFIRMATION_INVALID", "That confirmation id is not valid. Call preview_order, show the user the preview and use the id it returns.", 403);
      if (conf.usedAt) {
        const [o] = await tx.select({ id: orders.id }).from(orders).where(eq(orders.confirmationId, conf.id));
        throw new AppError("CONFIRMATION_ALREADY_USED", `This confirmation was already used${o ? ` for order ${o.id}` : ""}. No new order was placed.`, 409, o ? { order_id: o.id } : {});
      }
      if (conf.expiresAt <= new Date()) throw new AppError("CONFIRMATION_EXPIRED", "This confirmation has expired. Call preview_order again and ask the user to confirm.", 409);
      const c = await loadCart(tx, user, cart);
      if (conf.invalidatedAt || conf.cartId !== cart.id || conf.cartVersion !== cart.version || conf.total !== c.total) {
        throw new AppError("CONFIRMATION_STALE", "The cart, price, address or profile changed after this preview. Call preview_order again and ask the user to confirm the new total.", 409);
      }
      assertOrderable(user, c);
      const reasons = extraReasons(user, c);
      if (reasons.length && !(additionalId && conf.secondTokenHash === sha256(additionalId))) {
        if (additionalId) throw new AppError("ADDITIONAL_CONFIRMATION_INVALID", "That additional confirmation id is not valid for this order.", 403);
        const second = secretId("cnf2");
        await tx.update(confirmations).set({ secondTokenHash: sha256(second) }).where(eq(confirmations.id, conf.id));
        return { again: second, reasons, total: c.total };
      }
      const orderId = `TG-${shortCode(8)}`;
      const now = new Date();
      await tx.update(confirmations).set({ usedAt: now }).where(eq(confirmations.id, conf.id));
      await tx.insert(orders).values({ id: orderId, userId: user.id, restaurantId: c.restaurant!.id, confirmationId: conf.id, total: c.total, etaMinutes: c.etaMinutes!, address: c.address, placedAt: now, updatedAt: now });
      await tx.insert(orderItems).values(c.items.map((i) => ({ orderId, dishId: i.dish.id, addedBy: i.addedBy.id, name: i.dish.name, price: i.dish.price, quantity: i.quantity })));
      await tx.insert(orderEvents).values({ orderId, status: "PLACED", at: now });
      await tx.delete(cartItems).where(eq(cartItems.cartId, cart.id));
      await tx.update(groupOrders).set({ closedAt: now }).where(and(eq(groupOrders.cartId, cart.id), isNull(groupOrders.closedAt)));
      await bumpCart(tx, cart, { restaurantId: null, constraints: {} });
      return { orderId };
    });
    if ("again" in result) {
      await audit(user.id, "place_order", "blocked", { code: "ADDITIONAL_CONFIRMATION_REQUIRED", total: result.total });
      return {
        status: "additional_confirmation_required", additional_confirmation_id: result.again, reasons: result.reasons, total: result.total,
        message: `NOT PLACED. ${result.reasons.join(" ")} Ask the user again, stating the total. Only if they say yes a second time, call place_order with the same confirmation_id plus this additional_confirmation_id.`,
      };
    }
    ordersInProgress = true;
    const order = await getOrder(user.id, result.orderId);
    await audit(user.id, "place_order", "allowed", { order_id: order.order_id, total: order.total });
    emitOrder(user.id, { order_id: order.order_id, status: "PLACED", at: order.placed_at, restaurant: order.restaurant.name });
    return { status: "placed", order, message: `Order ${order.order_id} placed.` };
  } catch (e) {
    if (e instanceof AppError) await audit(user.id, "place_order", "blocked", { code: e.code });
    throw e;
  }
}

async function views(tx: Db, rows: { orders: typeof orders.$inferSelect; restaurants: typeof restaurants.$inferSelect }[]) {
  if (!rows.length) return [];
  const ids = rows.map((r) => r.orders.id);
  const items = await tx.select().from(orderItems).where(inArray(orderItems.orderId, ids));
  const events = await tx.select().from(orderEvents).where(inArray(orderEvents.orderId, ids));
  const rank = (s: OrderStatus) => (s === "CANCELLED" ? 9 : LIFECYCLE.indexOf(s));
  return rows.map(({ orders: o, restaurants: r }) => ({
    order_id: o.id, status: o.status, restaurant: { id: r.id, name: r.name }, total: o.total, currency: "INR", eta_minutes: o.etaMinutes,
    placed_at: o.placedAt.toISOString(), deliver_to: addressText(o.address), can_cancel: CANCELLABLE.includes(o.status),
    items: items.filter((i) => i.orderId === o.id).map((i) => ({ dish_id: i.dishId, name: i.name, quantity: i.quantity, unit_price: i.price })),
    timeline: events.filter((e) => e.orderId === o.id).sort((a, b) => rank(a.status) - rank(b.status)).map((e) => ({ status: e.status, at: e.at.toISOString() })),
  }));
}
export type OrderView = Awaited<ReturnType<typeof views>>[number];

/** Someone else's order id gets the same answer as one that does not exist. */
const notFound = () => new AppError("ORDER_NOT_FOUND", "No such order on this account.", 404);

export async function getOrder(userId: string, orderId?: string): Promise<OrderView> {
  await advanceOrders();
  const rows = await db.select().from(orders).innerJoin(restaurants, eq(restaurants.id, orders.restaurantId))
    .where(and(eq(orders.userId, userId), ...(orderId ? [eq(orders.id, orderId.trim().toUpperCase())] : []))).orderBy(desc(orders.placedAt)).limit(1);
  const [v] = await views(db, rows);
  if (!v) throw orderId ? notFound() : new AppError("ORDER_NOT_FOUND", "There are no orders on this account yet.", 404);
  return v;
}
export async function listOrders(userId: string, limit = 50) {
  await advanceOrders();
  return views(db, await db.select().from(orders).innerJoin(restaurants, eq(restaurants.id, orders.restaurantId)).where(eq(orders.userId, userId)).orderBy(desc(orders.placedAt)).limit(limit));
}

export async function cancelOrder(user: User, orderId: string) {
  await advanceOrders();
  try {
    await db.transaction(async (tx) => {
      const [o] = await tx.select().from(orders).where(and(eq(orders.id, orderId.trim().toUpperCase()), eq(orders.userId, user.id))).for("update");
      if (!o) throw notFound();
      if (o.status === "CANCELLED") throw new AppError("ALREADY_CANCELLED", `Order ${o.id} is already cancelled.`, 409);
      if (!CANCELLABLE.includes(o.status)) throw new AppError("CANNOT_CANCEL", `Order ${o.id} is ${o.status.toLowerCase().replaceAll("_", " ")}. Orders can only be cancelled before the kitchen starts preparing them.`, 409, { status: o.status });
      const now = new Date();
      await tx.update(orders).set({ status: "CANCELLED", updatedAt: now }).where(eq(orders.id, o.id));
      await tx.insert(orderEvents).values({ orderId: o.id, status: "CANCELLED", at: now });
    });
  } catch (e) {
    if (e instanceof AppError) await audit(user.id, "cancel_order", "blocked", { code: e.code, order_id: orderId.slice(0, 20) });
    throw e;
  }
  const v = await getOrder(user.id, orderId);
  await audit(user.id, "cancel_order", "allowed", { order_id: v.order_id });
  emitOrder(user.id, { order_id: v.order_id, status: "CANCELLED", at: new Date().toISOString(), restaurant: v.restaurant.name });
  return v;
}

/**
 * Order simulator. A status is derived from the time since placement, so it stays correct even if the server slept or restarted.
 * Each step is a compare-and-set on the old status: it never skips a stage, never runs twice and never revives a cancelled order.
 */
export async function advanceOrders(now = new Date()): Promise<number> {
  const active = await db.select().from(orders).innerJoin(restaurants, eq(restaurants.id, orders.restaurantId)).where(inArray(orders.status, LIFECYCLE.slice(0, -1)));
  for (const { orders: o, restaurants: r } of active) {
    let status = o.status;
    while (status !== "DELIVERED") {
      const next = LIFECYCLE[LIFECYCLE.indexOf(status) + 1]!;
      const due = new Date(o.placedAt.getTime() + (STAGE_SECONDS[next]! * 1000) / config.simulatorSpeed);
      if (due > now) break;
      const moved = await db.transaction(async (tx) => {
        const rows = await tx.update(orders).set({ status: next, updatedAt: now }).where(and(eq(orders.id, o.id), eq(orders.status, status))).returning({ id: orders.id });
        if (rows.length) await tx.insert(orderEvents).values({ orderId: o.id, status: next, at: due }).onConflictDoNothing();
        return rows.length > 0;
      });
      if (!moved) break;
      emitOrder(o.userId, { order_id: o.id, status: next, at: due.toISOString(), restaurant: r.name });
      status = next;
    }
  }
  return active.length;
}
/** False when no order is on its way. The simulator then leaves the database alone, so a hosted one can go to sleep. */
let ordersInProgress = true;
export function startSimulator() {
  let running = false;
  const timer = setInterval(async () => {
    if (running || !ordersInProgress) return;
    running = true;
    ordersInProgress = false; // placeOrder sets it back, even while this pass is running
    try { if (await advanceOrders()) ordersInProgress = true; } catch (e) { ordersInProgress = true; console.error("[simulator]", (e as Error).message); } finally { running = false; }
  }, 2000);
  timer.unref();
  return () => clearInterval(timer);
}
