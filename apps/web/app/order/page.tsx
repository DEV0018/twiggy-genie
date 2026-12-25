"use client";
import Link from "next/link";
import { useState } from "react";
import { ErrorBox, Loading, useApp, useLoad, useParam } from "@/components/app";
import { api, rupees, type Order } from "@/lib/api";
import { stageLabel, STAGES, useOrderEvents } from "@/lib/orders";

const time = (iso: string) => new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", second: "2-digit" });
export default function OrderPage() {
  const id = useParam("id"); const { toast } = useApp(); const [busy, setBusy] = useState(false);
  const { data: o, error, reload } = useLoad(id, () => api<Order>(`/orders/${encodeURIComponent(id ?? "")}`));
  useOrderEvents((e) => { if (e.order_id === id) reload(); }, reload);
  if (error && !o) return <div className="page"><ErrorBox message={error} retry={reload} /></div>;
  if (!o) return <Loading label="Loading your order" />;
  const at = new Map(o.timeline.map((t) => [t.status, t.at])); const cancelled = o.status === "CANCELLED"; const now = STAGES.findIndex(([s]) => s === o.status);
  return (
    <div className="page grid max-w-4xl gap-8 md:grid-cols-2">
      <div><h1 aria-live="polite">{stageLabel(o.status)}</h1><p className="muted mt-1">Order {o.order_id} from {o.restaurant.name}</p>
        {cancelled ? <p className="mt-6 bg-chilli-pale p-4 font-medium text-chilli">Cancelled at {time(at.get("CANCELLED")!)}. Nothing will be delivered.</p> : (
          <ol className="mt-6">{STAGES.map(([s, label], i) => { const done = i <= now; return (
            <li key={s} aria-current={i === now ? "step" : undefined} className="relative flex gap-4 pb-7 last:pb-0">{i < STAGES.length - 1 && <span className={`absolute left-[11px] top-6 h-full w-0.5 ${i < now ? "bg-leaf" : "bg-steel-dark"}`} />}<span className={`relative z-10 mt-0.5 size-6 shrink-0 rounded-full border-4 ${done ? "border-leaf bg-leaf" : "border-steel-dark bg-steel"} ${i === now && s !== "DELIVERED" ? "!bg-turmeric" : ""}`} /><span><span className={i === now ? "text-lg font-bold" : done ? "font-medium" : "muted"}>{label}</span>{at.has(s) && <span className="muted block">{time(at.get(s)!)}</span>}</span></li>); })}</ol>)}
        {o.can_cancel && <button className="btn btn-line mt-6" disabled={busy} onClick={async () => { setBusy(true); try { await api(`/orders/${o.order_id}/cancel`, "POST"); toast("Order cancelled"); } catch (e) { toast((e as Error).message, true); } reload(); setBusy(false); }}>{busy ? "Cancelling…" : "Cancel order"}</button>}
        <p className="muted mt-6 text-[0.94rem]">Real delivery estimate: {o.eta_minutes} minutes. This demo runs faster and finishes in about five.</p></div>
      <div className="slip self-start"><h2>{o.restaurant.name}</h2><p className="muted">{o.deliver_to}</p><div className="slip-rule" /><ul>{o.items.map((i) => <li key={i.dish_id} className="flex justify-between gap-4 py-1"><span>{i.quantity} × {i.name}</span><span className="font-bold">{rupees(i.quantity * i.unit_price)}</span></li>)}</ul><div className="slip-rule" /><p className="flex justify-between font-display text-xl font-bold"><span>Total</span><span>{rupees(o.total)}</span></p><Link href="/orders" className="mt-4 inline-block">All orders</Link></div>
    </div>
  );
}
