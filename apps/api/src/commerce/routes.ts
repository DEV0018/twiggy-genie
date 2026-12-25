import { Router } from "express";
import { z } from "zod";
import { requireUser } from "../auth/middleware.js";
import { normalizeAllergens } from "../guardrails/safety.js";
import { onOrder } from "../lib/events.js";
import { openSse } from "../lib/sse.js";
import { changeItem, cartView, clearCart, viewCart } from "./cart.js";
import { getMenu, searchRestaurants } from "./catalog.js";
import { changeGroupItem, closeGroup, openGroup, viewGroup } from "./group.js";
import { insights, moodFor, securityTrail, usualOrder } from "./insights.js";
import { cancelOrder, getOrder, listOrders, placeOrder, previewOrder } from "./orders.js";

export const commerceRouter = Router();
commerceRouter.use(requireUser);

const Bool = z.enum(["true", "false"]).transform((v) => v === "true");
const Search = z.object({
  query: z.string().max(100), cuisine: z.string().max(40), city: z.string().max(40), veg_only: Bool, max_price: z.coerce.number().positive(), min_rating: z.coerce.number().min(0).max(5),
  max_eta_minutes: z.coerce.number().positive(), min_spice: z.coerce.number().int().min(0).max(5), max_spice: z.coerce.number().int().min(0).max(5), include_closed: Bool,
  exclude_allergens: z.string().transform((s) => normalizeAllergens(s.split(","))), sort: z.enum(["relevance", "rating", "eta", "price"]), limit: z.coerce.number().int().min(1).max(20),
}).partial();

commerceRouter.get("/restaurants", async (req, res) => { res.json(await searchRestaurants(req.ctx!.user, Search.parse(req.query))); });
commerceRouter.get("/restaurants/:id/menu", async (req, res) => { res.json(await getMenu(req.ctx!.user, req.params.id)); });

commerceRouter.get("/cart", async (req, res) => { res.json(await viewCart(req.ctx!.user)); });
const Item = z.object({ dish_id: z.string().max(20), quantity: z.number(), mode: z.enum(["add", "set"]).default("add"), replace_cart: z.boolean().default(false) }).strict();
commerceRouter.post("/cart/items", async (req, res) => {
  const b = Item.parse(req.body);
  const u = req.ctx!.user;
  res.json(cartView(u, await changeItem(u, { dishId: b.dish_id, quantity: b.quantity, mode: b.mode, replaceCart: b.replace_cart })));
});
commerceRouter.delete("/cart", async (req, res) => { res.json(await clearCart(req.ctx!.user)); });

commerceRouter.post("/orders/preview", async (req, res) => { res.json(await previewOrder(req.ctx!.user)); });
const Place = z.object({ confirmation_id: z.string().max(200), additional_confirmation_id: z.string().max(200).optional() }).strict();
commerceRouter.post("/orders", async (req, res) => {
  const b = Place.parse(req.body);
  const r = await placeOrder(req.ctx!.user, b.confirmation_id, b.additional_confirmation_id);
  res.status(r.status === "placed" ? 201 : 200).json(r);
});
commerceRouter.get("/orders", async (req, res) => { res.json({ orders: await listOrders(req.ctx!.user.id) }); });

/** Live order updates for this user only. A fresh snapshot is sent on connect, so reconnecting never loses a change. */
commerceRouter.get("/orders/stream", async (req, res) => {
  const userId = req.ctx!.user.id;
  const sse = openSse(req, res);
  const off = onOrder(userId, (e) => sse.send("order", e));
  sse.onClose(off);
  sse.send("snapshot", { orders: (await listOrders(userId, 10)).map((o) => ({ order_id: o.order_id, status: o.status, restaurant: o.restaurant.name })) });
});
commerceRouter.get("/orders/:id", async (req, res) => { res.json(await getOrder(req.ctx!.user.id, req.params.id)); });
commerceRouter.post("/orders/:id/cancel", async (req, res) => { res.json(await cancelOrder(req.ctx!.user, req.params.id)); });

commerceRouter.post("/group", async (req, res) => { res.json(await openGroup(req.ctx!.user)); });
commerceRouter.delete("/group", async (req, res) => { await closeGroup(req.ctx!.user); res.json({ ok: true }); });
commerceRouter.get("/group/:code", async (req, res) => { res.json(await viewGroup(req.params.code, req.ctx!.user)); });
commerceRouter.post("/group/:code/items", async (req, res) => {
  const b = z.object({ dish_id: z.string().max(20), quantity: z.number() }).strict().parse(req.body);
  res.json(await changeGroupItem(req.params.code, req.ctx!.user, b.dish_id, b.quantity));
});

commerceRouter.get("/suggestions", async (req, res) => {
  const u = req.ctx!.user;
  const [usual, mood] = await Promise.all([usualOrder(u), moodFor(u.city)]);
  res.json({ usual, mood });
});
commerceRouter.get("/insights", async (req, res) => { res.json(await insights(req.ctx!.user)); });
commerceRouter.get("/audit", async (req, res) => { res.json({ events: await securityTrail(req.ctx!.user.id) }); });
