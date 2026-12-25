"use client";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ErrorBox, useApp, useLoad } from "@/components/app";
import { PreferenceFields, type Prefs } from "@/components/profile-fields";
import { api, CITIES, type Address, type User } from "@/lib/api";

export default function Profile() {
  const { user, setUser, toast, refreshCart } = useApp(); const router = useRouter();
  const [prefs, setPrefs] = useState<Prefs | null>(null); const [error, setError] = useState(""); const [busy, setBusy] = useState(false); const [pin, setPin] = useState<{ lat: number; lng: number } | null>(null);
  const { data, reload } = useLoad(user?.id ?? null, () => api<{ user: User; addresses: Address[] }>("/me"));
  useEffect(() => { if (data) { setUser(data.user); setPrefs({ city: data.user.city, diet: data.user.diet, allergens: data.user.allergens, budget: data.user.budget?.toString() ?? "" }); } }, [data, setUser]);
  if (!user || !prefs) return <div className="page muted">Loading your profile…</div>;
  const run = async (fn: () => Promise<void>, done: string) => { setBusy(true); setError(""); try { await fn(); toast(done); reload(); void refreshCart(); } catch (e) { setError((e as Error).message); } setBusy(false); };
  return (
    <div className="page max-w-3xl space-y-12">
      <section><h1>{user.name}</h1><p className="muted mb-5">{user.email}</p>{error && <div className="mb-4"><ErrorBox message={error} /></div>}
        <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); const memory_enabled = new FormData(e.currentTarget).get("memory") === "on"; void run(async () => { await api("/me", "PATCH", { city: prefs.city, diet: prefs.diet, allergens: prefs.allergens, budget: prefs.budget ? Number(prefs.budget) : null, memory_enabled }); }, "Preferences saved"); }}>
          <PreferenceFields value={prefs} onChange={setPrefs} />
          <label className="flex min-h-11 items-start gap-2"><input name="memory" type="checkbox" className="mt-0.5 size-5" defaultChecked={user.memory_enabled} />Let Genie use my past orders to suggest my usual</label>
          <button className="btn btn-main" disabled={busy}>Save preferences</button></form></section>
      <section><h2 className="mb-3">Delivery addresses</h2>{!data?.addresses.length && <p className="mb-4">No address yet. Until you add one, delivery times are measured from the centre of {user.city}.</p>}
        <ul className="mb-6 space-y-2">{data?.addresses.map((a) => <li key={a.id} className="flex flex-wrap items-center justify-between gap-3 bg-paper p-4"><span><b>{a.label}</b>{a.isDefault && " (deliver here)"}<br />{a.line}, {a.city}</span><span className="flex gap-4">{!a.isDefault && <button className="btn-text" onClick={() => void run(async () => { await api(`/me/addresses/${a.id}/default`, "POST"); }, `Delivering to ${a.label}`)}>Deliver here</button>}<button className="btn-text" onClick={() => void run(async () => { await api(`/me/addresses/${a.id}`, "DELETE"); }, "Address deleted")}>Delete</button></span></li>)}</ul>
        <form className="grid gap-4 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); const form = e.currentTarget; const f = new FormData(form); void run(async () => { await api("/me/addresses", "POST", { label: f.get("label"), line: f.get("line"), city: f.get("city"), is_default: true, ...(pin ?? {}) }); form.reset(); setPin(null); }, "Address saved"); }}>
          <label><span className="label">Name</span><input name="label" className="field" required maxLength={40} placeholder="Home" /></label><label><span className="label">City</span><select name="city" className="field" defaultValue={user.city}>{CITIES.map((c) => <option key={c}>{c}</option>)}</select></label>
          <label className="sm:col-span-2"><span className="label">Address</span><input name="line" className="field" required minLength={3} maxLength={200} placeholder="House number, street, area" /></label>
          <div className="sm:col-span-2"><button type="button" className="btn-text" onClick={() => { if (!navigator.geolocation) return toast("This browser cannot share a location", true); navigator.geolocation.getCurrentPosition((g) => { setPin({ lat: g.coords.latitude, lng: g.coords.longitude }); toast("Location pinned"); }, () => toast("Location was not shared. The city centre will be used for delivery times.", true)); }}>{pin ? "Location pinned" : "Use my current location for delivery times"}</button></div>
          <button className="btn btn-line justify-self-start" disabled={busy}>Save address</button></form></section>
      <button className="btn btn-line" onClick={async () => { await api("/auth/logout", "POST").catch(() => {}); router.push("/"); setUser(null); }}>Log out</button>
    </div>
  );
}
