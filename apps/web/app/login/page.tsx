"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ErrorBox, useApp, useParam } from "@/components/app";
import { api, type User } from "@/lib/api";
import { safeNext } from "@/lib/next";

export default function Login() {
  const { setUser } = useApp(); const router = useRouter(); const next = useParam("next");
  const [error, setError] = useState(""); const [busy, setBusy] = useState(false);
  return (
    <div className="page max-w-md"><h1 className="mb-6">Log in</h1>
      <form className="space-y-4" onSubmit={async (e) => {
        e.preventDefault(); const f = new FormData(e.currentTarget); setBusy(true); setError("");
        try { const r = await api<{ user: User }>("/auth/login", "POST", { email: f.get("email"), password: f.get("password") }); setUser(r.user); router.push(safeNext(next)); }
        catch (err) { setError((err as Error).message); setBusy(false); }
      }}>
        <div><label className="label" htmlFor="email">Email</label><input id="email" name="email" type="email" className="field" required autoComplete="email" /></div>
        <div><label className="label" htmlFor="password">Password</label><input id="password" name="password" type="password" className="field" required autoComplete="current-password" /></div>
        {error && <ErrorBox message={error} />}<button className="btn btn-main" disabled={busy}>{busy ? "Logging in…" : "Log in"}</button>
      </form><p className="mt-6">New here? <Link href={`/signup${next ? `?next=${encodeURIComponent(next)}` : ""}`}>Create an account</Link></p></div>
  );
}
