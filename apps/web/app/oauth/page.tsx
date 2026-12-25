"use client";
import { useState } from "react";
import { ErrorBox, Loading, useLoad, useParam } from "@/components/app";
import { api } from "@/lib/api";
export default function OAuth() {
  const ticket = useParam("ticket"); const [busy, setBusy] = useState(false); const [err, setErr] = useState("");
  const { data, error } = useLoad(ticket, () => api<{ app: string; redirect_host: string; email: string }>(`/oauth/request?ticket=${encodeURIComponent(ticket ?? "")}`));
  if (error) return <div className="page max-w-lg"><ErrorBox message={error} /></div>; if (!data) return <Loading label="Checking the request" />;
  const decide = async (allow: boolean) => { setBusy(true); try { location.href = (await api<{ redirect: string }>("/oauth/decision", "POST", { ticket, allow })).redirect; } catch (e) { setErr((e as Error).message); setBusy(false); } };
  return <div className="page max-w-lg"><h1>Let {data.app} order food for you?</h1><p className="mt-3">You are signed in as {data.email}. After you allow it, you will return to <b>{data.redirect_host}</b>. Only continue if you started this.</p>
    <h2 className="mt-6">It will be able to</h2><ul className="ml-5 list-disc"><li>Search restaurants and menus</li><li>See and change your cart</li><li>Place, track and cancel orders</li></ul><h2 className="mt-5">It will not be able to</h2><ul className="ml-5 list-disc"><li>Change your diet, allergies, budget or addresses</li><li>See your password</li></ul>
    {err && <div className="mt-4"><ErrorBox message={err} /></div>}<div className="mt-7 flex gap-3"><button className="btn btn-main" disabled={busy} onClick={() => void decide(true)}>Allow</button><button className="btn btn-line" disabled={busy} onClick={() => void decide(false)}>Do not allow</button></div></div>;
}
