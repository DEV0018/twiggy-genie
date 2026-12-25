"use client";
import Link from "next/link";
import { useState } from "react";
import { pretty, rupees, type Cart, type CartItem, type Dish } from "@/lib/api";
import { useApp } from "./app";

/** The marks printed on food packets in India: green dot for veg, brown triangle for non-veg. */
export function VegMark({ type }: { type: Dish["veg_type"] }) {
  const color = { veg: "#17693b", egg: "#b77a00", nonveg: "#8a2f1b" }[type];
  return (
    <svg viewBox="0 0 16 16" className="mt-[5px] size-4 shrink-0" role="img" aria-label={{ veg: "Vegetarian", egg: "Contains egg", nonveg: "Non-vegetarian" }[type]}>
      <rect x="1" y="1" width="14" height="14" fill="#fff" stroke={color} strokeWidth="1.6" />
      {type === "nonveg" ? <path d="M8 4l4.2 7.6H3.8z" fill={color} /> : <circle cx="8" cy="8" r="3.6" fill={color} />}
    </svg>
  );
}
export function Heat({ level }: { level: number }) {
  return (
    <span className="inline-flex items-center gap-0.5 align-middle" role="img" aria-label={`Spice ${level} out of 5`} title={`Spice ${level} of 5`}>
      {[1, 2, 3, 4, 5].map((i) => <svg key={i} viewBox="0 0 10 14" className="h-3.5 w-2.5" aria-hidden><path d="M6.5 1.2C5.6 1.4 5.4 2.3 5.4 3 8.6 3.6 9.6 6.4 7.8 9 6.3 11.2 3.8 12.8 1 13 3 11 3.2 9 2.8 6.6 2.5 4.6 3.4 3.4 4.6 3 4.6 1.9 5.2.7 6.5.6z" fill={i <= level ? "#b3261e" : "#c6d0d4"} /></svg>)}
    </span>
  );
}
export function DishRow({ dish, onAdd, action = "Add" }: { dish: Dish; onAdd: (d: Dish) => Promise<unknown>; action?: string }) {
  const [busy, setBusy] = useState(false);
  return (
    <li className="flex items-start gap-3 border-b-2 border-steel py-3.5 last:border-0">
      <VegMark type={dish.veg_type} />
      <div className={`min-w-0 flex-1 ${dish.allowed ? "" : "opacity-70"}`}>
        <p className="font-bold leading-snug">{dish.name}</p>
        <p className="muted flex flex-wrap items-center gap-x-3 text-[0.94rem]"><span className="font-bold text-aubergine">{rupees(dish.price)}</span><span>{dish.eta_minutes} min</span><span>{dish.rating} rating</span><Heat level={dish.spice_level} />{dish.jain_friendly && <span>Jain-friendly</span>}</p>
        <p className="muted text-[0.94rem]">{dish.allergens === null ? "No allergen information provided" : dish.allergens.length ? `Contains ${dish.allergens.map((a) => a.replace("_", " ")).join(", ")}` : "No allergens listed"}</p>
        {!dish.allowed && <p className="text-[0.94rem] font-medium text-chilli">{dish.is_available ? `Not for you: ${dish.blocked_reasons.join(" ")}` : "Unavailable right now"}</p>}
      </div>
      {dish.allowed && <button className="btn btn-line" disabled={busy} aria-label={`${action} ${dish.name}`} onClick={async () => { setBusy(true); await onAdd(dish); setBusy(false); }}>{busy ? "…" : action}</button>}
    </li>
  );
}
function Stepper({ item }: { item: CartItem }) {
  const { setItem } = useApp();
  const [busy, setBusy] = useState(false);
  const go = async (q: number) => { setBusy(true); await setItem(item.dish_id, q, "set", item.name); setBusy(false); };
  return (
    <span className="inline-flex items-center rounded-lg bg-steel">
      <button className="size-9 font-bold" disabled={busy} aria-label={`One less ${item.name}`} onClick={() => void go(item.quantity - 1)}>−</button>
      <span className="min-w-5 text-center font-bold">{item.quantity}</span>
      <button className="size-9 font-bold" disabled={busy || item.quantity >= 50} aria-label={`One more ${item.name}`} onClick={() => void go(item.quantity + 1)}>+</button>
    </span>
  );
}
/** Food safety passport: every diet and allergy check the server ran for one dish. */
export function Passport({ item }: { item: CartItem }) {
  const bad = item.safety.verdict !== "ok";
  return (
    <details className="text-[0.92rem]" open={bad}>
      <summary className={`cursor-pointer py-1 font-medium ${item.safety.verdict === "blocked" ? "text-chilli" : bad ? "text-[#7a5200]" : "text-leaf"}`}>{item.safety.verdict === "blocked" ? "Does not fit your profile" : bad ? "Some checks could not be done" : `${item.safety.checks.length} safety ${item.safety.checks.length === 1 ? "check" : "checks"} passed`}</summary>
      <ul className="mb-1 space-y-1">{item.safety.checks.map((c) => <li key={c.rule} className="flex gap-2"><span className={`w-20 shrink-0 font-bold ${c.result === "pass" ? "text-leaf" : c.result === "blocked" ? "text-chilli" : "text-[#7a5200]"}`}>{{ pass: "Passed", blocked: "Blocked", unverified: "Unknown" }[c.result]}</span><span>{c.detail}</span></li>)}</ul>
    </details>
  );
}
export function Slip({ cart, editable = true, children }: { cart: Cart | null; editable?: boolean; children?: React.ReactNode }) {
  if (!cart) return <div className="slip"><p role="status" className="muted">Loading your cart…</p></div>;
  if (!cart.items.length || !cart.restaurant) return <div className="slip"><h2>Your order slip</h2><p className="muted mt-2">Nothing on it yet. Ask Genie for something, or <Link href="/discover">browse restaurants</Link>.</p></div>;
  return (
    <div className="slip">
      <h2>{cart.restaurant.name}</h2>
      <p className="muted">Arrives in about {cart.eta_minutes} minutes</p>
      <div className="slip-rule" />
      <ul className="space-y-3">
        {cart.items.map((i) => (
          <li key={i.dish_id + i.added_by}>
            <div className="flex items-start gap-2"><VegMark type={i.veg_type} /><span className="flex-1 font-medium leading-snug">{i.name}{!i.added_by_me && <span className="muted block text-[0.9rem]">for {i.added_by}</span>}</span><span className="font-bold">{rupees(i.line_total)}</span></div>
            <div className="mt-1 flex items-center justify-between pl-6"><span className="muted text-[0.94rem]">{rupees(i.unit_price)} each</span>{editable && i.added_by_me ? <Stepper item={i} /> : <span className="font-bold">× {i.quantity}</span>}</div>
            <div className="pl-6"><Passport item={i} /></div>
          </li>
        ))}
      </ul>
      <div className="slip-rule" />
      <dl className="grid grid-cols-[1fr_auto] gap-y-0.5"><dt>Subtotal</dt><dd className="text-right">{rupees(cart.subtotal)}</dd><dt>Delivery</dt><dd className="text-right">{cart.delivery_fee ? rupees(cart.delivery_fee) : "Free"}</dd><dt>Taxes</dt><dd className="text-right">Included</dd><dt className="font-display text-xl font-bold">Total</dt><dd className="text-right font-display text-xl font-bold">{rupees(cart.total)}</dd></dl>
      {(cart.order_limits.avoid_allergens.length > 0 || cart.order_limits.diet || cart.order_limits.budget) && <p className="mt-2 text-[0.94rem]">For this order: {[cart.order_limits.diet && pretty(cart.order_limits.diet), ...cart.order_limits.avoid_allergens.map((a) => `no ${a.replace("_", " ")}`), cart.order_limits.budget && `up to ${rupees(cart.order_limits.budget)}`].filter(Boolean).join(", ")}</p>}
      {cart.warnings.map((w) => <p key={w} className="mt-2 bg-turmeric-pale px-3 py-2 text-[0.94rem] font-medium">{w}</p>)}
      {children}
    </div>
  );
}
