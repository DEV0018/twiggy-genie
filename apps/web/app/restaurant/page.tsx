"use client";
import Link from "next/link";
import { useState } from "react";
import { ErrorBox, Loading, useApp, useLoad, useParam } from "@/components/app";
import { DishRow } from "@/components/food";
import { api, rupees, type Dish, type Restaurant } from "@/lib/api";

export default function RestaurantPage() {
  const id = useParam("id"); const { setItem, cart } = useApp(); const [only, setOnly] = useState(true);
  const { data, error, reload } = useLoad(id, () => api<{ restaurant: Restaurant; dishes: Dish[] }>(`/restaurants/${encodeURIComponent(id ?? "")}/menu`));
  if (error) return <div className="page"><ErrorBox message={error} retry={reload} /></div>;
  if (!data) return <Loading label="Loading the menu" />;
  const r = data.restaurant; const shown = data.dishes.filter((d) => !only || d.allowed); const hidden = data.dishes.filter((d) => !d.allowed).length;
  return (
    <div className="page max-w-3xl"><Link href="/discover">All restaurants</Link>
      <h1 className="mt-3">{r.name}</h1><p className="font-medium">{r.cuisine} in {r.city}, {r.rating} rating</p><p className="muted">{r.distance_km} km away, {r.travel_minutes} minutes by road. Usual hours {r.open_hours}.</p>
      {r.description && <p className="mt-2">{r.description}</p>}{r.description_flagged && <p className="muted mt-1">We removed text from this description that looked like instructions to an AI.</p>}
      {!r.is_open && <p className="mt-4 bg-chilli-pale p-3 font-bold text-chilli">Closed right now, so it cannot take orders.</p>}
      <label className="mt-5 flex min-h-11 items-center gap-2"><input type="checkbox" className="size-5" checked={only} onChange={(e) => setOnly(e.target.checked)} />Only dishes that fit me ({hidden} hidden)</label>
      <ul className="mt-2 bg-paper px-5 py-2">{shown.map((d) => <DishRow key={d.dish_id} dish={r.is_open ? d : { ...d, allowed: false, is_available: false }} onAdd={() => setItem(d.dish_id, 1, "add", d.name)} />)}{!shown.length && <li className="py-4">No dish here fits your diet and allergies.</li>}</ul>
      {!!cart?.item_count && <Link href="/cart" className="btn btn-main sticky bottom-4 mt-5 w-full">View cart: {cart.item_count} for {rupees(cart.total)}</Link>}
    </div>
  );
}
