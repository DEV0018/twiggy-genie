"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { ErrorBox, Loading, useApp, useLoad, useParam } from "@/components/app";
import { DishRow, VegMark } from "@/components/food";
import { api, rupees, type Dish } from "@/lib/api";

type Group = { code: string; host: string; is_host: boolean; restaurant: { name: string } | null; total: number; items: { dish_id: string; name: string; quantity: number; unit_price: number; veg_type: Dish["veg_type"]; added_by: string; mine: boolean }[]; menu: Dish[] };
export default function GroupPage() {
  const code = useParam("code"); const { toast } = useApp(); const [g, setG] = useState<Group | null>(null);
  const { data, error, reload } = useLoad(code, () => api<Group>(`/group/${encodeURIComponent(code ?? "")}`));
  useEffect(() => { if (data) setG(data); }, [data]); useEffect(() => { const t = setInterval(reload, 5000); return () => clearInterval(t); }, [reload]);
  if (error) return <div className="page max-w-xl"><ErrorBox message={error} /><Link href="/genie" className="btn btn-main mt-4">Go to Genie</Link></div>;
  if (!g) return <Loading label="Opening the group order" />;
  const set = async (d: { dish_id: string }, q: number) => { try { setG(await api<Group>(`/group/${g.code}/items`, "POST", { dish_id: d.dish_id, quantity: q })); } catch (e) { toast((e as Error).message, true); } };
  return <div className="page grid gap-8 lg:grid-cols-[1fr_360px]"><div><h1>{g.is_host ? "Your group order" : `${g.host}'s group order`}</h1><p className="mb-4">{g.restaurant ? `Everything comes from ${g.restaurant.name}. This menu shows only dishes that fit your own diet and allergies.` : "The cart is empty right now."}</p><ul className="bg-paper px-5 py-2">{g.menu.map((d) => <DishRow key={d.dish_id} dish={d} onAdd={() => set(d, (g.items.find((i) => i.mine && i.dish_id === d.dish_id)?.quantity ?? 0) + 1)} />)}</ul></div>
    <div className="slip self-start lg:sticky lg:top-6"><h2>{g.restaurant?.name ?? "Order slip"}</h2><div className="slip-rule" /><ul className="space-y-2">{g.items.map((i) => <li key={i.dish_id + i.added_by + i.mine} className="flex gap-2"><VegMark type={i.veg_type} /><span className="flex-1">{i.quantity} × {i.name}<span className="muted block text-[0.92rem]">{i.mine ? "You" : i.added_by}{i.mine && <button className="ml-3 underline" onClick={() => void set(i, i.quantity - 1)}>Remove one</button>}</span></span><b>{rupees(i.unit_price * i.quantity)}</b></li>)}</ul><div className="slip-rule" /><p className="flex justify-between font-display text-xl font-bold"><span>Total</span><span>{rupees(g.total)}</span></p>{g.is_host ? <Link href="/cart" className="btn btn-main mt-4 w-full">Review and order</Link> : <p className="mt-3">Only {g.host} can place this order.</p>}</div></div>;
}
