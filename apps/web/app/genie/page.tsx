"use client";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { useApp, useLoad } from "@/components/app";
import { Slip } from "@/components/food";
import { api, rupees, streamChat, type Cart, type Order } from "@/lib/api";
import { stageLabel, useOrderEvents } from "@/lib/orders";
import { useVoice } from "@/lib/voice";

type Tool = { id?: number; name: string; ok?: boolean; ms?: number; summary?: string };
type Preview = { cart: Cart; deliver_to: string; additional: boolean; reasons: string[] };
type Msg = { role: "user" | "assistant" | "update"; content: string; tools?: Tool[]; chips?: string[]; preview?: Preview; order?: Order; mode?: string; notice?: string; error?: boolean };
const LABEL: Record<string, string> = { search_restaurants: "Searched restaurants", get_menu: "Read a menu", add_to_cart: "Changed the cart", view_cart: "Checked the cart", preview_order: "Prepared the order summary", place_order: "Asked to place the order", track_order: "Checked the order", cancel_order: "Asked to cancel" };

function Trace({ tools, live }: { tools: Tool[]; live: boolean }) {
  if (!tools.length) return null;
  const now = live && tools.find((t) => t.ok === undefined);
  return <details className="mb-1.5 text-[0.94rem]"><summary className="muted cursor-pointer">{now ? `${LABEL[now.name] ?? now.name}…` : `${tools.length} ${tools.length === 1 ? "step" : "steps"} taken`}</summary><ol className="my-1 space-y-1 border-l-4 border-steel-dark pl-3">{tools.map((t, i) => <li key={i}><b>{LABEL[t.name] ?? t.name}</b>{t.ok === false && <span className="font-bold text-chilli"> (refused)</span>} <span className="muted">{t.summary}{t.ms !== undefined && `, ${t.ms} ms`}, tool <code>{t.name}</code></span></li>)}</ol></details>;
}
export default function Genie() {
  const { user, cart, setCart, refreshCart, toast } = useApp();
  const [msgs, setMsgs] = useState<Msg[]>([]); const [conv, setConv] = useState<string>(); const [text, setText] = useState(""); const [busy, setBusy] = useState(false); const [hindi, setHindi] = useState(false); const [showHistory, setShowHistory] = useState(false); const [showSlip, setShowSlip] = useState(false);
  const status = useLoad("s", () => api<{ mode: string; model: string | null }>("/genie/status")); const ideas = useLoad(user?.city ?? null, () => api<{ usual: { dish: string; restaurant: string } | null; mood: { weather_note: string; suggestion: { label: string; cuisine: string } } }>("/suggestions"));
  const history = useLoad("h", () => api<{ conversations: { id: string; title: string }[] }>("/genie/conversations"));
  const end = useRef<HTMLDivElement>(null); const abort = useRef<AbortController | null>(null); const working = useRef(false); const input = useRef<HTMLTextAreaElement>(null); const convRef = useRef<string>(undefined);
  const patch = useCallback((f: (m: Msg) => Msg) => setMsgs((all) => { const i = all.findLastIndex((m) => m.role === "assistant"); return all.map((m, j) => (j === i ? f(m) : m)); }), []);

  const send = useCallback(async (raw: string) => {
    const message = raw.trim(); if (!message || working.current) return;
    working.current = true; setBusy(true); setText(""); setMsgs((m) => [...m, { role: "user", content: message }, { role: "assistant", content: "", tools: [] }]);
    const ac = new AbortController(); abort.current = ac; let full = "";
    try {
      await streamChat({ message, ...(convRef.current ? { conversation_id: convRef.current } : {}) }, ({ type, data }) => {
        if (type === "text") { full += data.delta; patch((m) => ({ ...m, content: m.content + data.delta })); }
        else if (type === "tool_start") patch((m) => ({ ...m, tools: [...(m.tools ?? []), { id: data.id, name: data.name }] }));
        else if (type === "tool_end") patch((m) => ({ ...m, tools: m.tools!.map((t) => (t.id === data.id ? { ...t, ok: data.ok, ms: data.ms, summary: data.summary } : t)) }));
        else if (type === "cart") setCart(data.cart);
        else if (type === "preview") patch((m) => ({ ...m, preview: data.preview }));
        else if (type === "order") patch((m) => ({ ...m, order: data.order }));
        else if (type === "chips") patch((m) => ({ ...m, chips: data.chips }));
        else if (type === "error") patch((m) => ({ ...m, content: `${m.content}${m.content ? "\n" : ""}${data.message}`, error: true }));
        else if (type === "done") { convRef.current = data.conversation_id; setConv(data.conversation_id); patch((m) => ({ ...m, mode: data.mode, notice: data.notice ?? undefined })); }
      }, ac.signal);
      if (voice.current.speakOn) voice.current.speak(full, hindi ? "hi-IN" : "en-IN");
    } catch (e) { patch((m) => ({ ...m, error: !ac.signal.aborted, content: ac.signal.aborted ? `${m.content} (stopped)` : (e as Error).message })); }
    working.current = false; setBusy(false); void refreshCart(); history.reload(); input.current?.focus();
  }, [patch, setCart, refreshCart, hindi, history.reload]); // eslint-disable-line react-hooks/exhaustive-deps
  const v = useVoice(send, (m) => toast(m, true)); const voice = useRef(v); voice.current = v;

  const started = useRef(false);
  useEffect(() => { if (!user || started.current) return; started.current = true; const q = new URLSearchParams(location.search).get("q"); if (q) { window.history.replaceState(null, "", "/genie"); void send(q); } }, [user, send]);
  useEffect(() => { end.current?.scrollIntoView({ block: "end", behavior: "instant" }); }, [msgs]); useEffect(() => () => abort.current?.abort(), []);
  useOrderEvents((e) => { if (e.status !== "PLACED") setMsgs((m) => (m.length ? [...m, { role: "update", content: `${e.restaurant}: ${stageLabel(e.status).toLowerCase()} (${e.order_id})` }] : m)); });
  const open = async (id: string) => { try { const r = await api<{ messages: { role: "user" | "assistant"; content: string; meta: Partial<Msg> }[] }>(`/genie/conversations/${id}`); setMsgs(r.messages.map((m) => ({ ...m.meta, role: m.role, content: m.content }))); convRef.current = id; setConv(id); setShowHistory(false); } catch (e) { toast((e as Error).message, true); } };
  const fresh = () => { abort.current?.abort(); setMsgs([]); convRef.current = undefined; setConv(undefined); setShowHistory(false); };
  const lastTalk = msgs.findLastIndex((m) => m.role !== "update");
  const starters = [ideas.data?.usual && "My usual", "Something spicy under ₹300", "Chicken biryani for two", ideas.data && `${ideas.data.mood.suggestion.cuisine} food`, "Mujhe kuch meetha chahiye"].filter((x): x is string => Boolean(x) && !(x === "Chicken biryani for two" && user?.diet !== "nonveg"));

  return (
    <div className="mx-auto grid h-[calc(100dvh-104px)] max-w-[1360px] md:h-[calc(100dvh-60px)] lg:grid-cols-[minmax(0,1fr)_370px]">
      <section className="flex min-h-0 flex-col px-4 pt-3 lg:px-8" aria-label="Chat with Genie">
        <div className="flex flex-wrap items-center gap-x-5 border-b-2 border-steel-dark pb-1"><button className="btn-text" onClick={fresh}>New chat</button><button className="btn-text" aria-expanded={showHistory} onClick={() => setShowHistory(!showHistory)}>Past chats</button><span className="muted ml-auto text-[0.92rem]">{status.data ? (status.data.mode === "live-ai" ? `Live AI: ${status.data.model}` : "Built-in rules, no live AI connected") : ""}</span></div>
        {showHistory && <ul className="max-h-60 overflow-y-auto border-b-2 border-steel-dark bg-paper p-2">{history.data?.conversations.map((c) => <li key={c.id} className="flex"><button className={`min-h-11 flex-1 truncate px-3 text-left hover:bg-turmeric-pale ${c.id === conv ? "font-bold" : ""}`} onClick={() => void open(c.id)}>{c.title}</button><button className="px-3 underline" aria-label={`Delete chat: ${c.title}`} onClick={async () => { await api(`/genie/conversations/${c.id}`, "DELETE").catch(() => {}); if (c.id === conv) fresh(); history.reload(); }}>Delete</button></li>)}{!history.data?.conversations.length && <li className="p-3">No past chats yet.</li>}</ul>}
        <div className="min-h-0 flex-1 overflow-y-auto py-5" role="log" aria-live="polite" aria-busy={busy}>
          {!msgs.length && <div className="max-w-xl pt-[6vh]"><h1 className="text-[2.6rem]">What are you hungry for, {user?.name.split(" ")[0]}?</h1><p className="my-3 text-lg">Say it your way, in English or Hinglish, with any price, time or allergy limits.</p><div className="flex flex-wrap gap-2">{starters.map((s) => <button key={s} className="chip" onClick={() => void send(s)}>{s}</button>)}</div>{ideas.data?.usual && <p className="mt-4">Your usual is {ideas.data.usual.dish} from {ideas.data.usual.restaurant}.</p>}{ideas.data && <p className="muted mt-4">{ideas.data.mood.suggestion.label}. {ideas.data.mood.weather_note}</p>}</div>}
          <div className="max-w-2xl space-y-5">{msgs.map((m, i) => m.role === "user" ? <p key={i} className="ml-auto w-fit max-w-[85%] whitespace-pre-wrap rounded-xl rounded-br-none bg-aubergine px-4 py-2 text-white">{m.content}</p> : m.role === "update" ? <p key={i} className="w-fit border-l-4 border-leaf bg-leaf-pale px-3 py-1.5 font-medium">{m.content}</p> : (
            <div key={i}><Trace tools={m.tools ?? []} live={busy && i === lastTalk} />{m.content ? <p className={`whitespace-pre-wrap text-[1.06rem] ${m.error ? "font-medium text-chilli" : ""}`}>{m.content}</p> : busy && <p className="typing text-2xl leading-none" role="status" aria-label="Genie is working"><span>•</span><span>•</span><span>•</span></p>}{m.notice && <p className="muted mt-1">{m.notice}</p>}
              {m.preview && !busy && i === lastTalk && !m.order && <div className="mt-3 border-l-4 border-turmeric bg-paper p-4"><p className="font-bold">{m.preview.cart.items.map((x) => `${x.quantity} × ${x.name}`).join(", ")}</p><p>{rupees(m.preview.cart.total)} from {m.preview.cart.restaurant?.name}, to {m.preview.deliver_to}</p><div className="mt-3 flex flex-wrap gap-3"><button className="btn btn-main" onClick={() => void send("Yes, place the order")}>Yes, place the order</button><button className="btn btn-line" onClick={() => void send("No, let me change it")}>Not yet</button></div></div>}
              {m.order && <Link href={`/order?id=${m.order.order_id}`} className="btn btn-line mt-3">Track order {m.order.order_id}</Link>}
              {!!m.chips?.length && !busy && i === lastTalk && <div className="mt-3 flex flex-wrap gap-2">{m.chips.filter((c) => !(m.preview && c.startsWith("Yes"))).map((c) => <button key={c} className="chip" onClick={() => void send(c)}>{c}</button>)}</div>}</div>))}</div>
          <div ref={end} /></div>
        <form className="border-t-2 border-steel-dark py-3" onSubmit={(e) => { e.preventDefault(); void send(text); }}>
          <div className="flex items-end gap-2"><label htmlFor="msg" className="sr-only">Message Genie</label><textarea ref={input} id="msg" rows={1} maxLength={1000} className="field max-h-32 resize-none" placeholder={v.listening ? "Listening…" : "Ask for food"} value={v.listening ? v.interim : text} readOnly={v.listening} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(text); } }} />
            {v.supported && <button type="button" className={`btn ${v.listening ? "bg-chilli text-white" : "btn-line"}`} aria-pressed={v.listening} disabled={busy} onClick={() => v.listen(hindi ? "hi-IN" : "en-IN")}>{v.listening ? "Stop" : "Speak"}</button>}{busy ? <button type="button" className="btn btn-line" onClick={() => abort.current?.abort()}>Stop</button> : <button className="btn btn-main" disabled={!text.trim()}>Send</button>}</div>
          <div className="mt-1 flex flex-wrap gap-x-5 text-[0.94rem]"><label className="flex min-h-9 items-center gap-2"><input type="checkbox" className="size-4" checked={v.speakOn} onChange={(e) => { v.setSpeakOn(e.target.checked); if (!e.target.checked) window.speechSynthesis?.cancel(); }} />Read replies aloud</label>{v.supported ? <label className="flex min-h-9 items-center gap-2"><input type="checkbox" className="size-4" checked={hindi} onChange={(e) => setHindi(e.target.checked)} />I speak Hindi</label> : <span className="muted py-1.5">Voice input needs Chrome, Edge or Safari.</span>}</div></form>
        <button className="btn btn-hot mb-3 w-full lg:hidden" aria-expanded={showSlip} onClick={() => setShowSlip(!showSlip)}>{showSlip ? "Hide order slip" : cart?.item_count ? `Order slip: ${cart.item_count} for ${rupees(cart.total)}` : "Order slip"}</button></section>
      <aside aria-label="Live cart" className={`${showSlip ? "fixed inset-x-0 bottom-[60px] top-[104px] z-20 bg-steel-dark p-4" : "hidden"} overflow-y-auto lg:static lg:block lg:bg-steel-dark lg:p-6`}><Slip cart={cart}>{!!cart?.item_count && <Link href="/cart" className="btn btn-main mt-4 w-full">Review and order</Link>}</Slip></aside>
    </div>
  );
}
