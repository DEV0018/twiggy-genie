"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useApp } from "@/components/app";
import { VegMark } from "@/components/food";

const EXAMPLES = ["Something spicy under ₹300, no peanuts", "Chicken biryani for two", "Mujhe kuch halka chahiye, 200 ke andar"];
export default function Landing() {
  const { user } = useApp();
  const router = useRouter();
  const [text, setText] = useState("Order something spicy under ₹300 that arrives in 30 minutes, no peanuts, I'm vegetarian.");
  const go = (q: string) => { const next = `/genie?q=${encodeURIComponent(q)}`; router.push(user ? next : `/signup?next=${encodeURIComponent(next)}`); };
  return (
    <>
      <section className="bg-turmeric">
        <div className="mx-auto grid max-w-[1200px] items-center gap-10 px-5 py-12 lg:grid-cols-[1.35fr_1fr] lg:py-20">
          <div>
            <h1 className="text-[clamp(2.6rem,6.4vw,4.9rem)] leading-[0.98]">Say what you feel like eating.</h1>
            <p className="mt-4 max-w-[34ch] text-xl">Genie finds it, checks it against your diet and allergies, and asks before it orders.</p>
            <form className="mt-7 max-w-2xl" onSubmit={(e) => { e.preventDefault(); if (text.trim()) go(text.trim()); }}>
              <label htmlFor="ask" className="sr-only">Your food request</label>
              <textarea id="ask" rows={2} value={text} maxLength={1000} onChange={(e) => setText(e.target.value)} className="field min-h-24 border-aubergine text-lg" />
              <button className="btn btn-main mt-3 px-6 text-lg">Ask Genie</button>
            </form>
            <ul className="mt-5 flex flex-wrap gap-2">{EXAMPLES.map((x) => <li key={x}><button className="chip border-aubergine bg-transparent" onClick={() => go(x)}>{x}</button></li>)}</ul>
          </div>
          <div className="mx-auto w-full max-w-sm rotate-2" aria-label="Example order slip">
            <div className="slip text-[1.02rem]">
              <h2>An order slip from Genie</h2>
              <p className="muted">Example, for a vegetarian avoiding peanuts</p>
              <div className="slip-rule" />
              <p className="flex gap-2"><VegMark type="veg" /><span className="flex-1 font-medium">Mysore Masala Dosa</span><span className="font-bold">₹272</span></p>
              <ul className="mt-2 space-y-1 pl-6 text-[0.95rem]"><li><b className="text-leaf">Passed</b> Marked veg by the restaurant</li><li><b className="text-leaf">Passed</b> Peanut is not listed</li><li><b className="text-leaf">Passed</b> Within ₹300</li></ul>
              <div className="slip-rule" />
              <p className="flex justify-between font-display text-xl font-bold"><span>Total</span><span>₹272</span></p>
              <p className="mt-2 bg-turmeric-pale px-3 py-2 font-medium">Not ordered yet. Waiting for your yes.</p>
            </div>
          </div>
        </div>
      </section>
      <section className="page grid gap-x-14 gap-y-10 md:grid-cols-2">
        <div><h2 className="mb-2 text-[1.8rem]">Use the assistant you already have</h2><p className="max-w-[56ch]">Twiggy speaks MCP, the open standard that lets AI assistants use other services. Connect Claude, ChatGPT, Cursor or another MCP client once, then order from there. Your cart and orders are the same everywhere.</p><Link href="/connect" className="btn btn-line mt-4">Connect an assistant</Link></div>
        <div><h2 className="mb-2 text-[1.8rem]">The rules are not up to the AI</h2><p className="max-w-[56ch]">Diet, allergies, closed kitchens and order confirmation are checked by Twiggy&apos;s servers every time, whichever assistant is asking. An order above ₹2,000 needs a second yes. If a restaurant has not reported its allergens, Genie says so.</p></div>
        <p className="muted md:col-span-2">120 restaurants and 3,000 dishes in Bengaluru, Mumbai, Delhi, Hyderabad, Chennai and Pune. This is a competition project: restaurants and deliveries are simulated and nothing is charged.</p>
      </section>
    </>
  );
}
