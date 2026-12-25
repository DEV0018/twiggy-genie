"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ErrorBox, useApp, useParam } from "@/components/app";
import { PreferenceFields, type Prefs } from "@/components/profile-fields";
import { api, type User } from "@/lib/api";
import { safeNext } from "@/lib/next";

export default function Signup() {
  const { setUser } = useApp(); const router = useRouter(); const next = useParam("next");
  const [prefs, setPrefs] = useState<Prefs>({ city: "Bengaluru", diet: "", allergens: [], budget: "" });
  const [error, setError] = useState(""); const [busy, setBusy] = useState(false);
  return (
    <div className="page max-w-2xl"><h1 className="mb-1">Create your account</h1><p className="muted mb-6">Your diet and allergies apply to every order, including ones placed through an AI assistant.</p>
      <form className="space-y-5" onSubmit={async (e) => {
        e.preventDefault(); const f = new FormData(e.currentTarget);
        if (!prefs.diet) return setError("Choose what you eat, so Genie knows which dishes to leave out.");
        setBusy(true); setError("");
        try { const r = await api<{ user: User }>("/auth/signup", "POST", { name: f.get("name"), email: f.get("email"), password: f.get("password"), city: prefs.city, diet: prefs.diet, allergens: prefs.allergens, budget: prefs.budget ? Number(prefs.budget) : null }); setUser(r.user); router.push(safeNext(next)); }
        catch (err) { setError((err as Error).message); setBusy(false); }
      }}>
        <div className="grid gap-4 sm:grid-cols-2"><div><label className="label" htmlFor="name">Name</label><input id="name" name="name" className="field" required maxLength={80} autoComplete="name" /></div><div><label className="label" htmlFor="email">Email</label><input id="email" name="email" type="email" className="field" required autoComplete="email" /></div></div>
        <div><label className="label" htmlFor="password">Password</label><input id="password" name="password" type="password" className="field" required minLength={8} autoComplete="new-password" aria-describedby="pw" /><p id="pw" className="muted">At least 8 characters</p></div>
        <PreferenceFields value={prefs} onChange={setPrefs} />
        {error && <ErrorBox message={error} />}
        <button className="btn btn-main" disabled={busy}>{busy ? "Creating account…" : "Create account"}</button>
      </form><p className="mt-6">Already have an account? <Link href={`/login${next ? `?next=${encodeURIComponent(next)}` : ""}`}>Log in</Link></p></div>
  );
}
