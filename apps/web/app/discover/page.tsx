"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { ErrorBox, useApp, useLoad } from "@/components/app";
import { DishRow } from "@/components/food";
import { api, CUISINES, type Restaurant } from "@/lib/api";

type Result = { city: string; count: number; notes: string[]; dishes_excluded_for_safety: number; restaurants: Restaurant[] };
export default function Discover() {
  const { user, setItem } = useApp();
  const [f, setF] = useState({ query: "", cuisine: "", max_price: "", max_eta_minutes: "", min_rating: "", veg_only: false, spice: "", sort: "relevance", include_closed: false });
  const [q, setQ] = useState("");
  useEffect(() => { const t = setTimeout(() => setF((x) => ({ ...x, query: q.trim() })), 300); return () => clearTimeout(t); }, [q]);
  const p = new URLSearchParams({ limit: "20", sort: f.sort });
  for (const k of ["query", "cuisine", "max_price", "max_eta_minutes", "min_rating"] as const) if (f[k]) p.set(k, f[k]);
  if (f.veg_only) p.set("veg_only", "true"); if (f.include_closed) p.set("include_closed", "true");
  if (f.spice === "hot") p.set("min_spice", "4"); if (f.spice === "mild") p.set("max_spice", "1");
  const { data, error, loading, reload } = useLoad(`${user?.city}?${p}`, () => api<Result>(`/restaurants?${p}`));
  const select = (key: "max_price" | "max_eta_minutes" | "min_rating" | "spice" | "sort", label: string, opts: [string, string][]) => <label><span className="label">{label}</span><select className="field" value={f[key]} onChange={(e) => setF({ ...f, [key]: e.target.value })}>{opts.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>;
  return (
    <div className="page">
      <h1 className="mb-5">Restaurants in {user?.city}</h1>
      <label htmlFor="q" className="sr-only">Search dishes or restaurants</label><input id="q" type="search" className="field text-lg" placeholder="Search a dish or restaurant" maxLength={100} value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="my-4 flex flex-wrap gap-2" role="group" aria-label="Cuisine">{CUISINES.map((c) => <button key={c} className="chip" aria-pressed={f.cuisine === c} onClick={() => setF({ ...f, cuisine: f.cuisine === c ? "" : c })}>{c}</button>)}</div>
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-5">
        {select("max_price", "Dish price", [["", "Any"], ["150", "Up to ₹150"], ["300", "Up to ₹300"], ["500", "Up to ₹500"]])}{select("max_eta_minutes", "Arrives in", [["", "Any time"], ["25", "25 minutes"], ["35", "35 minutes"], ["45", "45 minutes"]])}
        {select("min_rating", "Restaurant rating", [["", "Any"], ["3.5", "3.5 and up"], ["4", "4 and up"], ["4.5", "4.5 and up"]])}{select("spice", "Spice", [["", "Any"], ["mild", "Mild"], ["hot", "Spicy"]])}{select("sort", "Sort by", [["relevance", "Best match"], ["rating", "Rating"], ["eta", "Fastest"], ["price", "Lowest price"]])}
      </div>
      <div className="mb-6 flex flex-wrap gap-6"><label className="flex min-h-11 items-center gap-2"><input type="checkbox" className="size-5" checked={f.veg_only} onChange={(e) => setF({ ...f, veg_only: e.target.checked })} />Vegetarian dishes only</label><label className="flex min-h-11 items-center gap-2"><input type="checkbox" className="size-5" checked={f.include_closed} onChange={(e) => setF({ ...f, include_closed: e.target.checked })} />Show closed restaurants</label></div>
      {error && <ErrorBox message={error} retry={reload} />}
      {!data && loading && <p role="status" className="muted">Finding restaurants…</p>}
      {data && !error && (
        <div aria-busy={loading} className={loading ? "opacity-60" : ""}>
          <p className="mb-3" role="status">{data.count} {data.count === 1 ? "restaurant" : "restaurants"}{data.dishes_excluded_for_safety ? `. ${data.dishes_excluded_for_safety} dishes are hidden because they do not fit your diet or allergies.` : ""}</p>
          {!data.count && <p className="bg-paper p-6">Nothing matches all of these filters. Try a higher price, a longer delivery time or another cuisine.</p>}
          <ul className="space-y-5">{data.restaurants.map((r) => (
            <li key={r.id} className="grid gap-x-8 bg-paper p-5 md:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)]">
              <div><h2><Link href={`/restaurant?id=${r.id}`}>{r.name}</Link></h2><p className="font-medium">{r.cuisine}, {r.rating} rating</p><p className="muted">{r.distance_km} km away, from {r.fastest_eta_minutes} minutes</p>{!r.is_open && <p className="font-bold text-chilli">Closed right now</p>}<Link href={`/restaurant?id=${r.id}`} className="btn-text inline-flex items-center">See the full menu</Link></div>
              <ul>{r.matching_dishes?.slice(0, 3).map((d) => <DishRow key={d.dish_id} dish={d} onAdd={() => setItem(d.dish_id, 1, "add", d.name)} />)}</ul>
            </li>))}</ul>
        </div>)}
    </div>
  );
}
