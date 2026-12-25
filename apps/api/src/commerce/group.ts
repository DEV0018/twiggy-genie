import { and, eq, isNull } from "drizzle-orm";
import type { User } from "../auth/tokens.js";
import { db } from "../db/client.js";
import { groupOrders, users } from "../db/schema.js";
import { audit } from "../lib/audit.js";
import { AppError } from "../lib/errors.js";
import { shortCode } from "../lib/ids.js";
import { getMenu } from "./catalog.js";
import { cartView, changeItem, loadCart, lockCart } from "./cart.js";

/** Group ordering: friends add dishes to the host's cart through a shared code. Only the host can preview, confirm and place the order. */
export async function openGroup(host: User) {
  const code = await db.transaction(async (tx) => {
    const cart = await lockCart(tx, host.id);
    if (!cart.restaurantId) throw new AppError("CART_EMPTY", "Add a first dish to choose the restaurant, then share the link.", 409);
    const [open] = await tx.select().from(groupOrders).where(and(eq(groupOrders.cartId, cart.id), isNull(groupOrders.closedAt)));
    if (open && open.expiresAt > new Date()) return open.code;
    const [g] = await tx.insert(groupOrders).values({ code: shortCode(10), cartId: cart.id, hostId: host.id, expiresAt: new Date(Date.now() + 3 * 3_600_000) }).returning();
    return g!.code;
  });
  await audit(host.id, "group_opened", "info");
  return { code };
}
async function resolve(code: string) {
  const [g] = await db.select().from(groupOrders).innerJoin(users, eq(users.id, groupOrders.hostId)).where(eq(groupOrders.code, code.trim().toUpperCase()));
  if (!g || g.group_orders.closedAt || g.group_orders.expiresAt <= new Date()) throw new AppError("GROUP_NOT_FOUND", "This group order has closed or does not exist.", 404);
  return g.users;
}
/** What a friend sees: dishes and names, but not the host's budget, allergies, address or safety details. */
export async function viewGroup(code: string, me: User) {
  const host = await resolve(code);
  const loaded = await db.transaction(async (tx) => loadCart(tx, host, await lockCart(tx, host.id)));
  const c = cartView(host, loaded);
  return {
    code: code.trim().toUpperCase(), host: host.name, is_host: host.id === me.id, restaurant: c.restaurant, total: c.total,
    items: loaded.items.map((i) => ({ dish_id: i.dish.id, name: i.dish.name, quantity: i.quantity, unit_price: i.dish.price, veg_type: i.dish.vegType, added_by: i.addedBy.name, mine: i.addedBy.id === me.id })),
    menu: c.restaurant ? (await getMenu(me, c.restaurant.id, {}, true)).dishes : [],
  };
}
/** The friend's own diet and allergies are enforced, because they will eat the dish. They can only change their own lines. */
export async function changeGroupItem(code: string, me: User, dishId: string, quantity: number) {
  const host = await resolve(code);
  await changeItem(host, { dishId, quantity, mode: "set" }, me);
  return viewGroup(code, me);
}
export async function closeGroup(host: User) {
  await db.update(groupOrders).set({ closedAt: new Date() }).where(and(eq(groupOrders.hostId, host.id), isNull(groupOrders.closedAt)));
}
