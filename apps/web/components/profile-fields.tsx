"use client";
import { ALLERGENS, CITIES, DIETS, pretty } from "@/lib/api";
export type Prefs = { city: string; diet: string; allergens: string[]; budget: string };
export function PreferenceFields({ value, onChange }: { value: Prefs; onChange: (p: Prefs) => void }) {
  const set = (p: Partial<Prefs>) => onChange({ ...value, ...p });
  const custom = value.allergens.filter((a) => !ALLERGENS.includes(a));
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2">
        <div><label className="label" htmlFor="city">City</label><select id="city" className="field" value={value.city} onChange={(e) => set({ city: e.target.value })}>{CITIES.map((c) => <option key={c}>{c}</option>)}</select></div>
        <div><label className="label" htmlFor="budget">Usual budget per order (₹)</label><input id="budget" className="field" type="number" inputMode="numeric" min={1} max={100000} placeholder="No limit" value={value.budget} onChange={(e) => set({ budget: e.target.value })} /></div>
      </div>
      <fieldset><legend className="label">What do you eat?</legend><div className="flex flex-wrap gap-2">{DIETS.map(([id, label]) => <button type="button" key={id} className="chip" aria-pressed={value.diet === id} onClick={() => set({ diet: id })}>{label}</button>)}</div></fieldset>
      <fieldset><legend className="label">Allergies</legend><div className="flex flex-wrap gap-2">{[...ALLERGENS, ...custom].map((a) => <button type="button" key={a} className="chip" aria-pressed={value.allergens.includes(a)} onClick={() => set({ allergens: value.allergens.includes(a) ? value.allergens.filter((x) => x !== a) : [...value.allergens, a] })}>{pretty(a)}</button>)}</div>
        <label className="mt-3 block"><span className="muted">Something else? Type it and press Enter. Restaurants do not report other allergens, so Genie will warn you instead of checking.</span><input className="field mt-1 sm:max-w-xs" maxLength={40} placeholder="For example, sesame" onKeyDown={(e) => { const v = e.currentTarget.value.trim().toLowerCase(); if (e.key === "Enter") { e.preventDefault(); if (v && !value.allergens.includes(v)) set({ allergens: [...value.allergens, v] }); e.currentTarget.value = ""; } }} /></label>
      </fieldset>
    </>
  );
}
