"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ErrorBox, useApp } from "@/components/app";
import { Slip } from "@/components/food";
import { api, ApiError, rupees, type Cart, type Order } from "@/lib/api";

type Preview = { confirmation_id: string; expires_at: string; cart: Cart; deliver_to: string; requires_additional_confirmation: boolean; additional_confirmation_reasons: string[] };
export default function CartPage() {
  const { cart, setCart, refreshCart, toast } = useApp(); const router = useRouter();
  const [preview, setPreview] = useState<Preview | null>(null); const [second, setSecond] = useState<{ id: string; reasons: string[] } | null>(null);
  const [error, setError] = useState(""); const [busy, setBusy] = useState(false); const [left, setLeft] = useState(0);
  useEffect(() => { if (!preview) return; const tick = () => setLeft(Math.max(0, Math.round((Date.parse(preview.expires_at) - Date.now()) / 1000))); tick(); const t = setInterval(tick, 1000); return () => clearInterval(t); }, [preview]);
  const act = async (fn: () => Promise<void>) => { setBusy(true); setError(""); try { await fn(); } catch (e) { setError((e as Error).message); if (e instanceof ApiError && e.code.startsWith("CONFIRMATION")) { setPreview(null); setSecond(null); void refreshCart(); } } setBusy(false); };
  const review = () => act(async () => { setSecond(null); setPreview(await api<Preview>("/orders/preview", "POST")); });
  const place = () => act(async () => {
    const r = await api<{ status: string; order?: Order; additional_confirmation_id?: string; reasons?: string[] }>("/orders", "POST", { confirmation_id: preview!.confirmation_id, ...(second ? { additional_confirmation_id: second.id } : {}) });
    if (r.status !== "placed") return setSecond({ id: r.additional_confirmation_id!, reasons: r.reasons! });
    toast("Order placed"); void refreshCart(); router.push(`/order?id=${r.order!.order_id}`);
  });
  const share = () => act(async () => { const { code } = await api<{ code: string }>("/group", "POST"); const url = `${location.origin}/group?code=${code}`; await refreshCart(); try { await navigator.clipboard.writeText(url); toast("Group link copied"); } catch { toast("Group link is ready below"); } });
  const full = !!cart?.items.length;
  return (
    <div className="page max-w-xl"><h1 className="mb-5">{preview ? "Check your order" : "Your cart"}</h1>{error && <div className="mb-4"><ErrorBox message={error} /></div>}
      {preview ? (
        <Slip cart={preview.cart} editable={false}>
          <div className="slip-rule" /><p><b>Deliver to</b> {preview.deliver_to}</p>
          {second ? <div className="mt-4 bg-turmeric-pale p-4" role="alert"><p className="font-bold">Please confirm once more</p>{second.reasons.map((x) => <p key={x}>{x}</p>)}</div> : preview.additional_confirmation_reasons.map((x) => <p key={x} className="mt-2 bg-turmeric-pale px-3 py-2 font-medium">{x}</p>)}
          {left > 0 ? <button className="btn btn-main mt-4 w-full" disabled={busy} onClick={() => void place()}>{busy ? "Placing…" : second ? `Yes, order for ${rupees(preview.cart.total)}` : `Place order for ${rupees(preview.cart.total)}`}</button> : <button className="btn btn-main mt-4 w-full" disabled={busy} onClick={() => void review()}>Refresh this summary</button>}
          <p className="muted mt-2 text-center">{left > 0 ? `This summary is valid for ${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}` : "This summary has expired. Refresh it to continue."}</p>
          <button className="btn-text w-full" onClick={() => { setPreview(null); setSecond(null); }}>Change something</button>
        </Slip>
      ) : (
        <><Slip cart={cart}>{full && <button className="btn btn-main mt-4 w-full" disabled={busy} onClick={() => void review()}>{busy ? "Checking…" : "Review order"}</button>}</Slip>
          {full && <div className="mt-5 flex flex-wrap items-center gap-4"><button className="btn btn-line" disabled={busy} onClick={() => void share()}>{cart?.group_code ? "Copy group link" : "Order with friends"}</button><button className="btn-text" disabled={busy} onClick={() => void act(async () => setCart(await api<Cart>("/cart", "DELETE")))}>Empty cart</button></div>}
          {cart?.group_code && <p className="mt-3">Friends can add dishes at <Link className="break-all" href={`/group?code=${cart.group_code}`}>{typeof location === "undefined" ? "" : location.origin}/group?code={cart.group_code}</Link>. Only you can place the order. <button className="btn-text" onClick={() => void act(async () => { await api("/group", "DELETE"); await refreshCart(); })}>Stop sharing</button></p>}</>
      )}
    </div>
  );
}
