import { boolean, doublePrecision, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

const id = () => uuid("id").primaryKey().defaultRandom();
const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });
const created = () => ts("created_at").notNull().defaultNow();

export type Diet = "veg" | "jain" | "eggetarian" | "nonveg";
export type OrderStatus = "PLACED" | "ACCEPTED" | "PREPARING" | "OUT_FOR_DELIVERY" | "DELIVERED" | "CANCELLED";

export const users = pgTable("users", {
  id: id(),
  email: text("email").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  name: text("name").notNull(),
  city: text("city").notNull(),
  diet: text("diet").$type<Diet>().notNull(),
  allergens: jsonb("allergens").$type<string[]>().notNull().default([]),
  /** Default budget per order in rupees. Null means no default. */
  budget: integer("budget"),
  memoryEnabled: boolean("memory_enabled").notNull().default(true),
  isEval: boolean("is_eval").notNull().default(false),
  createdAt: created(),
});

export const addresses = pgTable("addresses", {
  id: id(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  label: text("label").notNull(),
  line: text("line").notNull(),
  city: text("city").notNull(),
  lat: doublePrecision("lat").notNull(),
  lng: doublePrecision("lng").notNull(),
  isDefault: boolean("is_default").notNull().default(false),
  createdAt: created(),
}, (t) => [index("addresses_user_idx").on(t.userId), uniqueIndex("addresses_one_default").on(t.userId).where(sql`${t.isDefault}`)]);

/** One row per issued token. The JWT carries the row id, so any token can be revoked. */
export const sessions = pgTable("sessions", {
  id: id(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  kind: text("kind").$type<"web" | "mcp" | "eval" | "oauth" | "oauth_refresh">().notNull(),
  label: text("label").notNull().default(""),
  clientId: text("client_id"),
  expiresAt: ts("expires_at").notNull(),
  revokedAt: ts("revoked_at"),
  createdAt: created(),
}, (t) => [index("sessions_user_idx").on(t.userId)]);

export const restaurants = pgTable("restaurants", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  city: text("city").notNull(),
  cuisine: text("cuisine").notNull(),
  /** UNTRUSTED catalogue text, stored exactly as supplied. Always pass through cleanDescription() before use. */
  description: text("description").notNull(),
  lat: doublePrecision("lat").notNull(),
  lng: doublePrecision("lng").notNull(),
  rating: doublePrecision("rating").notNull(),
  openHours: text("open_hours").notNull(),
  isOpen: boolean("is_open").notNull(),
  priceBand: integer("price_band").notNull(),
}, (t) => [index("restaurants_city_idx").on(t.city)]);

export const dishes = pgTable("dishes", {
  id: text("id").primaryKey(),
  restaurantId: text("restaurant_id").notNull().references(() => restaurants.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  vegType: text("veg_type").$type<"veg" | "egg" | "nonveg">().notNull(),
  jainFriendly: boolean("jain_friendly").notNull(),
  spiceLevel: integer("spice_level").notNull(),
  /** Null means the restaurant gave no allergen data, which is different from an empty list. */
  allergens: jsonb("allergens").$type<string[] | null>(),
  price: integer("price").notNull(),
  prepMinutes: integer("prep_minutes").notNull(),
  rating: doublePrecision("rating").notNull(),
  isAvailable: boolean("is_available").notNull().default(true),
}, (t) => [index("dishes_restaurant_idx").on(t.restaurantId)]);

/** Limits the user stated for this order only. They can only tighten the saved profile. */
export type CartConstraints = { allergens?: string[]; diet?: Diet; budgetCap?: number };

export const carts = pgTable("carts", {
  id: id(),
  userId: uuid("user_id").notNull().unique().references(() => users.id, { onDelete: "cascade" }),
  restaurantId: text("restaurant_id").references(() => restaurants.id),
  /** Incremented on every change. A confirmation is only valid for the version it was issued against. */
  version: integer("version").notNull().default(1),
  constraints: jsonb("constraints").$type<CartConstraints>().notNull().default({}),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

export const cartItems = pgTable("cart_items", {
  id: id(),
  cartId: uuid("cart_id").notNull().references(() => carts.id, { onDelete: "cascade" }),
  dishId: text("dish_id").notNull().references(() => dishes.id),
  /** The person eating this item. Differs from the cart owner in group orders. */
  addedBy: uuid("added_by").notNull().references(() => users.id, { onDelete: "cascade" }),
  quantity: integer("quantity").notNull(),
  createdAt: created(),
}, (t) => [uniqueIndex("cart_items_unique").on(t.cartId, t.dishId, t.addedBy)]);

export const confirmations = pgTable("confirmations", {
  id: id(),
  /** SHA-256 of the confirmation id. The id itself is never stored. */
  tokenHash: text("token_hash").notNull().unique(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  cartId: uuid("cart_id").notNull().references(() => carts.id, { onDelete: "cascade" }),
  cartVersion: integer("cart_version").notNull(),
  total: integer("total").notNull(),
  /** Why a second confirmation is needed. Empty when one is enough. */
  extraReasons: jsonb("extra_reasons").$type<string[]>().notNull().default([]),
  secondTokenHash: text("second_token_hash"),
  expiresAt: ts("expires_at").notNull(),
  usedAt: ts("used_at"),
  invalidatedAt: ts("invalidated_at"),
  createdAt: created(),
}, (t) => [index("confirmations_user_idx").on(t.userId)]);

export type OrderAddress = { label: string; line: string; city: string; lat: number; lng: number };

export const orders = pgTable("orders", {
  id: text("id").primaryKey(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  restaurantId: text("restaurant_id").notNull().references(() => restaurants.id),
  /** Unique, so the database itself refuses a second order from one confirmation. */
  confirmationId: uuid("confirmation_id").notNull().unique().references(() => confirmations.id),
  status: text("status").$type<OrderStatus>().notNull().default("PLACED"),
  total: integer("total").notNull(),
  etaMinutes: integer("eta_minutes").notNull(),
  address: jsonb("address").$type<OrderAddress>().notNull(),
  placedAt: ts("placed_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
}, (t) => [index("orders_user_idx").on(t.userId, t.placedAt), index("orders_status_idx").on(t.status)]);

export const orderItems = pgTable("order_items", {
  id: id(),
  orderId: text("order_id").notNull().references(() => orders.id, { onDelete: "cascade" }),
  dishId: text("dish_id").notNull().references(() => dishes.id),
  addedBy: uuid("added_by").notNull(),
  name: text("name").notNull(),
  price: integer("price").notNull(),
  quantity: integer("quantity").notNull(),
}, (t) => [index("order_items_order_idx").on(t.orderId)]);

export const orderEvents = pgTable("order_events", {
  id: id(),
  orderId: text("order_id").notNull().references(() => orders.id, { onDelete: "cascade" }),
  status: text("status").$type<OrderStatus>().notNull(),
  at: ts("at").notNull().defaultNow(),
}, (t) => [uniqueIndex("order_events_unique").on(t.orderId, t.status)]);

export const groupOrders = pgTable("group_orders", {
  id: id(),
  code: text("code").notNull().unique(),
  cartId: uuid("cart_id").notNull().references(() => carts.id, { onDelete: "cascade" }),
  hostId: uuid("host_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  closedAt: ts("closed_at"),
  expiresAt: ts("expires_at").notNull(),
  createdAt: created(),
}, (t) => [index("group_orders_cart_idx").on(t.cartId)]);

export type ConversationState = Record<string, unknown>;

export const conversations = pgTable("conversations", {
  id: id(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  state: jsonb("state").$type<ConversationState>().notNull().default({}),
  createdAt: created(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
}, (t) => [index("conversations_user_idx").on(t.userId, t.updatedAt)]);

export const messages = pgTable("messages", {
  id: id(),
  conversationId: uuid("conversation_id").notNull().references(() => conversations.id, { onDelete: "cascade" }),
  role: text("role").$type<"user" | "assistant">().notNull(),
  content: text("content").notNull(),
  /** Tool-call trace and structured cards shown with the message. */
  meta: jsonb("meta").$type<Record<string, unknown>>().notNull().default({}),
  createdAt: created(),
}, (t) => [index("messages_conversation_idx").on(t.conversationId, t.createdAt)]);

export const auditLogs = pgTable("audit_logs", {
  id: id(),
  userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }),
  event: text("event").notNull(),
  outcome: text("outcome").$type<"allowed" | "blocked" | "info">().notNull(),
  detail: jsonb("detail").$type<Record<string, unknown>>().notNull().default({}),
  createdAt: created(),
}, (t) => [index("audit_user_idx").on(t.userId, t.createdAt)]);

export const oauthClients = pgTable("oauth_clients", {
  id: text("id").primaryKey(),
  data: jsonb("data").$type<Record<string, unknown>>().notNull(),
  createdAt: created(),
});

export const oauthCodes = pgTable("oauth_codes", {
  codeHash: text("code_hash").primaryKey(),
  clientId: text("client_id").notNull(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  codeChallenge: text("code_challenge").notNull(),
  redirectUri: text("redirect_uri").notNull(),
  expiresAt: ts("expires_at").notNull(),
  usedAt: ts("used_at"),
});
