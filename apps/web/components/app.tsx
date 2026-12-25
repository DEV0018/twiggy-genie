"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api, ApiError, type Cart, type User } from "@/lib/api";

type Toast = { id: number; text: string; bad: boolean };
type Ctx = {
  user: User | null; ready: boolean; setUser: (u: User | null) => void; cart: Cart | null; setCart: (c: Cart | null) => void;
  toast: (text: string, bad?: boolean) => void; refreshCart: () => Promise<void>;
  /** Changes one cart line. Asks before emptying a cart from another restaurant. Resolves to true if the cart changed. */
  setItem: (dishId: string, quantity: number, mode: "add" | "set", name: string) => Promise<boolean>;
};
const AppContext = createContext<Ctx>(null!);
export const useApp = () => useContext(AppContext);
const PUBLIC = new Set(["/", "/login", "/signup", "/404"]);

export function AppProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [ready, setReady] = useState(false);
  const [cart, setCart] = useState<Cart | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [conflict, setConflict] = useState<{ dishId: string; quantity: number; name: string; done: (ok: boolean) => void } | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const seq = useRef(0);

  const toast = useCallback((text: string, bad = false) => {
    const id = ++seq.current;
    setToasts((t) => [...t.slice(-2), { id, text, bad }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), bad ? 7000 : 3500);
  }, []);
  useEffect(() => { api<{ user: User }>("/me").then((r) => setUser(r.user)).catch(() => setUser(null)).finally(() => setReady(true)); }, []);
  const refreshCart = useCallback(async () => { try { setCart(await api<Cart>("/cart")); } catch { /* signed out */ } }, []);
  const userId = user?.id;
  useEffect(() => { if (userId) void refreshCart(); else setCart(null); }, [userId, refreshCart]);
  useEffect(() => { if (conflict) dialog.current?.showModal(); else dialog.current?.close(); }, [conflict]);

  const setItem = useCallback<Ctx["setItem"]>(async (dishId, quantity, mode, name) => {
    try {
      setCart(await api<Cart>("/cart/items", "POST", { dish_id: dishId, quantity, mode }));
      if (mode === "add") toast(`Added ${name}`);
      return true;
    } catch (e) {
      if (e instanceof ApiError && e.code === "CART_RESTAURANT_CONFLICT") return new Promise<boolean>((done) => setConflict({ dishId, quantity, name, done }));
      toast((e as Error).message, true);
      return false;
    }
  }, [toast]);
  const resolve = async (yes: boolean) => {
    const c = conflict; setConflict(null);
    if (!c) return;
    if (!yes) return c.done(false);
    try { setCart(await api<Cart>("/cart/items", "POST", { dish_id: c.dishId, quantity: c.quantity, replace_cart: true })); toast(`Started a new cart with ${c.name}`); c.done(true); }
    catch (e) { toast((e as Error).message, true); c.done(false); }
  };

  const value = useMemo(() => ({ user, ready, setUser, cart, setCart, toast, refreshCart, setItem }), [user, ready, cart, toast, refreshCart, setItem]);
  return (
    <AppContext.Provider value={value}>
      <Gate>{children}</Gate>
      <dialog ref={dialog} onCancel={(e) => { e.preventDefault(); void resolve(false); }} className="m-auto max-w-md rounded-lg bg-paper p-6 text-aubergine backdrop:bg-aubergine/60">
        <h2>Start a new cart?</h2>
        <p className="my-3">Your cart has dishes from {cart?.restaurant?.name ?? "another restaurant"}. One order can only come from one restaurant.</p>
        <div className="flex flex-wrap gap-3"><button className="btn btn-main" onClick={() => void resolve(true)}>Empty cart and add</button><button className="btn btn-line" onClick={() => void resolve(false)}>Keep my cart</button></div>
      </dialog>
      <div role="status" aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-20 z-50 flex flex-col items-center gap-2 px-4 lg:bottom-6">
        {toasts.map((t) => <div key={t.id} className={`max-w-lg rounded-lg px-4 py-2.5 font-medium text-white ${t.bad ? "bg-chilli" : "bg-leaf"}`}>{t.text}</div>)}
      </div>
    </AppContext.Provider>
  );
}

function Gate({ children }: { children: ReactNode }) {
  const { user, ready, cart } = useApp();
  const path = usePathname().replace(/\/$/, "") || "/";
  const router = useRouter();
  const open = PUBLIC.has(path);
  useEffect(() => { if (ready && !user && !open) router.replace(`/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`); }, [ready, user, open, router, path]);
  const links: [string, string][] = [["/genie", "Genie"], ["/discover", "Restaurants"], ["/orders", "Orders"], ["/insights", "Insights"], ["/connect", "Connect AI"]];
  return (
    <>
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:bg-paper focus:p-3">Skip to content</a>
      <header className="bg-aubergine text-white">
        <div className="mx-auto flex max-w-[1360px] flex-wrap items-center gap-x-6 px-5 py-2">
          <Link href={user ? "/genie" : "/"} className="font-display text-2xl font-bold no-underline">Twiggy <span className="text-turmeric">Genie</span></Link>
          {user ? (
            <>
              <nav aria-label="Main" className="order-3 -mx-2 flex w-full overflow-x-auto md:order-none md:w-auto">
                {links.map(([href, label]) => <Link key={href} href={href} aria-current={path === href ? "page" : undefined} className="whitespace-nowrap border-b-4 border-transparent px-2.5 py-2 font-medium no-underline hover:border-white/40 aria-[current=page]:border-turmeric">{label}</Link>)}
              </nav>
              <div className="ml-auto flex items-center gap-4">
                <Link href="/profile" className="py-2 font-medium no-underline hover:underline">{user.name.split(" ")[0]}</Link>
                <Link href="/cart" className="btn btn-hot">Cart{cart?.item_count ? ` (${cart.item_count})` : ""}</Link>
              </div>
            </>
          ) : ready && (
            <div className="ml-auto flex items-center gap-4"><Link href="/login" className="py-2 font-medium no-underline hover:underline">Log in</Link><Link href="/signup" className="btn btn-hot">Sign up</Link></div>
          )}
        </div>
      </header>
      <main id="main">{open || user ? children : <Loading label="Checking your login" />}</main>
    </>
  );
}
export const Loading = ({ label }: { label: string }) => <p role="status" className="page muted">{label}…</p>;
export function ErrorBox({ message, retry }: { message: string; retry?: () => void }) {
  return <div role="alert" className="rounded-lg bg-chilli-pale p-4 text-chilli"><p className="font-medium">{message}</p>{retry && <button className="btn-text" onClick={retry}>Try again</button>}</div>;
}
/** Loads data on mount and whenever `key` changes. */
export function useLoad<T>(key: string | null, load: () => Promise<T>) {
  const [state, set] = useState<{ data?: T; error?: string; loading: boolean }>({ loading: true });
  const [n, setN] = useState(0);
  const fn = useRef(load); fn.current = load;
  useEffect(() => {
    if (key === null) return;
    let live = true;
    set((s) => ({ ...s, loading: true, error: undefined }));
    fn.current().then((data) => live && set({ data, loading: false }), (e: Error) => live && set((s) => ({ ...s, error: e.message, loading: false })));
    return () => { live = false; };
  }, [key, n]);
  return { ...state, reload: useCallback(() => setN((x) => x + 1), []) };
}
/** Reads a query parameter on the client. Null until the page has mounted. */
export function useParam(name: string): string | null {
  const [v, set] = useState<string | null>(null);
  useEffect(() => set(new URLSearchParams(window.location.search).get(name) ?? ""), [name]);
  return v;
}
