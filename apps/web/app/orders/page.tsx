"use client";
import Link from "next/link";
import { ErrorBox, Loading, useLoad } from "@/components/app";
import { api, rupees, type Order } from "@/lib/api";
import { stageLabel, useOrderEvents } from "@/lib/orders";

export default function Orders() {
  const { data, error, reload } = useLoad("orders", () => api<{ orders: Order[] }>("/orders")); useOrderEvents(reload);
  if (error) return <div className="page"><ErrorBox message={error} retry={reload} /></div>;
  if (!data) return <Loading label="Loading your orders" />;
  return <div className="page max-w-3xl"><h1 className="mb-5">Your orders</h1>{!data.orders.length ? <div className="bg-paper p-6"><p className="mb-4">You have not ordered anything yet.</p><Link href="/genie" className="btn btn-main">Ask Genie for something</Link></div> : (
    <ul className="space-y-3">{data.orders.map((o) => <li key={o.order_id} className="bg-paper"><Link href={`/order?id=${o.order_id}`} className="flex flex-wrap items-start justify-between gap-x-6 gap-y-1 p-5 no-underline hover:bg-turmeric-pale"><span><span className="block font-display text-lg font-semibold">{o.restaurant.name}</span><span className="block">{o.items.map((i) => `${i.quantity} × ${i.name}`).join(", ")}</span><span className="muted block">{new Date(o.placed_at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}, {o.order_id}</span></span><span className="text-right"><span className="block font-bold">{rupees(o.total)}</span><span className={`block font-medium ${o.status === "CANCELLED" ? "text-chilli" : "text-leaf"}`}>{stageLabel(o.status)}</span></span></Link></li>)}</ul>)}</div>;
}
