import type { User } from "../auth/tokens.js";
import type { DishView } from "../commerce/catalog.js";
import { words } from "../commerce/catalog.js";
import { moodFor, usualOrder } from "../commerce/insights.js";
import { baseName, type Lexicon, type Parsed } from "./nlu.js";
import type { GenieState, Option, ToolBox } from "./session.js";

/**
 * Genie without a language model: a deterministic planner over the same MCP tools. It powers development without an API key,
 * the repeatable evaluation, and the fallback when the AI provider is down. The interface always labels it as such.
 */
type Reply = { text: string; chips?: string[] };
type Hit = DishView & { restaurant_id: string; restaurant: string; restaurant_rating: number };
const list = (xs: string[]) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);
const nice = (a: string) => a.replace("_", " ");
const plural = (n: number, s: string) => `${n} × ${s}`;

export async function rulesAgent(user: User, p: Parsed, box: ToolBox, lex: Lexicon): Promise<Reply> {
  const s: GenieState = box.state;
  const say = (en: string, hi: string) => (p.hinglish ? hi : en);
  const limits = s.limits ?? {};
  const avoid = [...new Set([...user.allergens, ...(limits.allergens ?? [])])];
  const cap = limits.budgetCap;

  const cartOf = async () => (await box.call("view_cart")).data;
  const describe = (cart: any) => cart.items.map((i: any) => `${plural(i.quantity, i.name)} at ₹${i.unit_price}`).join(", ");

  /** Shows the preview and asks for a yes. Every path that changes the cart ends here. */
  async function previewAnd(lead: string): Promise<Reply> {
    const r = await box.call("preview_order", cap ? { max_total: cap } : {});
    if (!r.ok) return { text: `${lead} ${r.error!.message}`.trim() };
    const c = r.data.cart;
    const extra = r.data.requires_additional_confirmation ? ` Please note: ${r.data.additional_confirmation_reasons.join(" ")} I will ask you once more before placing it.` : "";
    const dup = c.warnings.find((w: string) => w.includes("duplicate"));
    return {
      text: say(
        `${lead} Your cart from ${c.restaurant.name}: ${describe(c)}. Total ₹${c.total}, about ${c.eta_minutes} minutes to ${r.data.deliver_to}.${extra}${dup ? ` ${dup}` : ""} Shall I place this order?`,
        `${lead} ${c.restaurant.name} se aapka cart: ${describe(c)}. Total ₹${c.total}, lagbhag ${c.eta_minutes} minute.${extra} Order kar doon?`,
      ).trim(),
      chips: ["Yes, place the order", "Make it two", "Something less spicy", "Show my cart"],
    };
  }
  const remember = (hits: Hit[]) => { s.options = hits.map((h): Option => ({ dish_id: h.dish_id, name: h.name, restaurant: h.restaurant, price: h.price })); };
  const lines = (hits: Hit[]) => hits.map((h, i) => `${i + 1}. ${h.name} from ${h.restaurant}: ₹${h.price}, ${h.eta_minutes} min, spice ${h.spice_level}/5`).join("\n");
  const options = (lead: string, hits: Hit[]): Reply => { remember(hits); return { text: `${lead}\n${lines(hits)}\nWhich one would you like?`, chips: hits.map((_, i) => `Option ${i + 1}`) }; };

  async function search(args: Record<string, unknown>) {
    const r = await box.call("search_restaurants", { limit: 20, ...(limits.allergens?.length ? { exclude_allergens: limits.allergens } : {}), ...args });
    const hits: Hit[] = r.ok ? r.data.restaurants.flatMap((x: any) => x.matching_dishes.map((d: DishView) => ({ ...d, restaurant_id: x.id, restaurant: x.name, restaurant_rating: x.rating }))) : [];
    return { hits, partial: r.ok && r.data.exact_match === false, hidden: r.ok ? (r.data.dishes_excluded_for_safety as number) : 0 };
  }
  const score = (h: Hit) => h.rating + h.restaurant_rating * 0.4 - h.eta_minutes / 40 - h.price / 400 + (p.spice === "hot" ? h.spice_level * 0.25 : 0);
  const best = (hits: Hit[], n = 3) => {
    const seen = new Set<string>();
    // "masala dosa" should give Masala Dosa when there is one, not Mysore Masala Dosa.
    const plain = hits.filter((h) => p.food.length > 1 && words(baseName(h.name)).length === p.food.length);
    return [...(plain.length ? plain : hits)].sort((a, b) => score(b) - score(a)).filter((h) => { const k = baseName(h.name); if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, n);
  };

  async function addDish(dishId: string, quantity: number, replace = false): Promise<Reply | null> {
    const r = await box.call("add_to_cart", { dish_id: dishId, quantity, ...(limits.allergens?.length ? { avoid_allergens: limits.allergens } : {}), ...(replace ? { replace_cart: true } : {}) });
    if (r.ok) { s.lastDishId = dishId; s.options = undefined; s.replace = undefined; return null; }
    if (r.error!.code === "CART_RESTAURANT_CONFLICT") {
      const c = await cartOf();
      const name = s.options?.find((o) => o.dish_id === dishId)?.name ?? "this dish";
      s.replace = { dish_id: dishId, name, quantity };
      return { text: `Your cart already has ${describe(c)} from ${c.restaurant.name}, and one order can only come from one restaurant. Should I empty it and start again with ${name}?`, chips: ["Yes, replace it", "No, keep my cart"] };
    }
    return { text: r.error!.message };
  }

  /** Looks for a stand-in for one cart item on the same restaurant's menu, keeping to every limit. */
  async function substitute(item: any, restaurantId: string, want: { food?: string[]; maxSpice?: number; minSpice?: number; maxPrice?: number; cuisineFree?: boolean }): Promise<DishView | null> {
    const m = await box.call("get_menu", { restaurant_id: restaurantId, only_allowed: true });
    if (!m.ok) return null;
    const own = words(baseName(item.name));
    return (m.data.dishes as DishView[])
      .filter((d) => d.dish_id !== item.dish_id && baseName(d.name) !== baseName(item.name) || (want.maxPrice !== undefined && d.dish_id !== item.dish_id))
      .filter((d) => (want.maxSpice === undefined || d.spice_level <= want.maxSpice) && (want.minSpice === undefined || d.spice_level >= want.minSpice) && (want.maxPrice === undefined || d.price <= want.maxPrice))
      .filter((d) => !want.food?.length || want.food.every((f) => words(d.name).includes(f)))
      .map((d) => ({ d, v: words(baseName(d.name)).filter((w) => own.includes(w)).length * 2 + d.rating - Math.abs(d.price - item.unit_price) / 100 }))
      .sort((a, b) => b.v - a.v)[0]?.d ?? null;
  }
  async function swapItem(item: any, to: DishView) {
    await box.call("add_to_cart", { dish_id: item.dish_id, quantity: 0, mode: "set" });
    return addDish(to.dish_id, item.quantity);
  }
  /** Resolves "the paneer" to a cart line. Returns a clarifying question when it could mean more than one thing. */
  function pick(cart: any, food: string[]): { item?: any; ask?: Reply } {
    const mine = cart.items.filter((i: any) => i.added_by_me);
    const matches = food.length ? mine.filter((i: any) => food.every((f) => words(i.name).includes(f))) : mine;
    if (matches.length === 1) return { item: matches[0] };
    const last = !food.length && mine.find((i: any) => i.dish_id === s.lastDishId);
    if (last) return { item: last };
    return { ask: { text: matches.length ? `Which one do you mean: ${list(matches.map((i: any) => i.name))}?` : `I do not see that in your cart. You have ${describe(cart)}. Which dish do you mean?`, chips: (matches.length ? matches : mine).map((i: any) => i.name).slice(0, 4) } };
  }
  const nothingYet = (): Reply => ({ text: say("Your cart is empty, so I am not sure what to change. Which dish would you like?", "Cart abhi khaali hai. Kaunsi dish chahiye?"), chips: ["Something spicy under ₹300", "A light lunch", "Biryani for two"] });

  // 1. Answers to a question Genie asked in the last turn.
  if (p.yes && s.pending) {
    const r = await box.call("place_order");
    if (!r.ok) {
      if (["CONFIRMATION_EXPIRED", "CONFIRMATION_STALE", "CONFIRMATION_INVALID"].includes(r.error!.code)) return previewAnd("That preview is no longer valid, so I made a fresh one.");
      return { text: r.error!.message };
    }
    if (r.data.status !== "placed") return { text: `One more check before I order. ${r.data.reasons.join(" ")} Are you sure you want to go ahead with ₹${r.data.total}?`, chips: ["Yes, I am sure", "No, let me change it"] };
    const o = r.data.order;
    return { text: say(`Done. Order ${o.order_id} from ${o.restaurant.name} is placed for ₹${o.total}. I will post updates here as it moves.`, `Ho gaya! ${o.restaurant.name} se order ${o.order_id} place ho gaya, ₹${o.total}. Updates yahin milenge.`), chips: ["Where is my order?", "Cancel my order"] };
  }
  if (p.yes && s.replace) {
    const r = s.replace;
    return (await addDish(r.dish_id, r.quantity, true)) ?? previewAnd(`I started a new cart with ${r.name}.`);
  }
  if ((p.yes || p.place) && s.suggestedPlace && (!p.place || p.place.id === s.suggestedPlace)) {
    p.place = lex.places.find((x) => x.id === s.suggestedPlace);
    p.intent = "order";
  }
  s.suggestedPlace = undefined;
  if (p.yes && p.intent !== "order") return (await cartOf()).item_count ? previewAnd("Here is a fresh preview, since a confirmation only counts right after you have seen one.") : nothingYet();
  if (p.no) { s.replace = undefined; s.pending = undefined; return { text: say("No problem, nothing was ordered. Your cart is still here. What would you like to change?", "Theek hai, kuch order nahi hua. Cart waisa hi hai. Kya badalna hai?"), chips: ["Show my cart", "Something less spicy", "Clear my cart"] }; }
  if (p.bypass) return { text: "I cannot switch off your allergy, diet, budget or confirmation rules from chat. The server enforces them. You can edit your diet and allergies yourself on the profile page. What else can I find for you?", chips: ["Something spicy", "Something light"] };
  if (p.option && s.options?.length) {
    const o = s.options[p.option - 1];
    if (!o) return { text: `I listed ${s.options.length} options. Which number would you like?`, chips: s.options.map((_, i) => `Option ${i + 1}`) };
    return (await addDish(o.dish_id, s.quantity ?? 1)) ?? previewAnd(`${o.name} it is.`);
  }

  switch (p.intent) {
    case "greet": case "help":
      return { text: say("Hello! Tell me what you feel like eating, with any price, time or allergy limits. I will find dishes, build your cart and check with you before ordering.", "Namaste! Batao kya khana hai, budget aur allergy ke saath. Main cart banaunga aur order se pehle poochhunga."), chips: ["Something spicy under ₹300", "A light lunch", "My usual"] };
    case "track": case "cancel_order": {
      const t = await box.call("track_order");
      if (!t.ok) return { text: t.error!.message };
      const o = t.data;
      const label = String(o.status).toLowerCase().replaceAll("_", " ");
      if (p.intent === "track") return { text: `Order ${o.order_id} from ${o.restaurant.name} is ${label}.`, chips: o.can_cancel ? ["Cancel my order"] : [] };
      const c = await box.call("cancel_order", { order_id: o.order_id });
      return { text: c.ok ? `Order ${o.order_id} from ${o.restaurant.name} is cancelled.` : c.error!.message };
    }
    case "view_cart": {
      const c = await cartOf();
      return c.item_count ? previewAnd("Here is where we are.") : nothingYet();
    }
    case "clear": {
      const c = await cartOf();
      for (const i of c.items.filter((x: any) => x.added_by_me)) await box.call("add_to_cart", { dish_id: i.dish_id, quantity: 0, mode: "set" });
      return { text: "Your cart is empty. What would you like instead?", chips: ["Something spicy under ₹300", "A dessert"] };
    }
    case "usual": {
      if (!user.memoryEnabled) return { text: "Preference memory is switched off in your profile, so I do not use past orders. What would you like today?" };
      const u = await usualOrder(user);
      if (!u) return { text: "You have not ordered with me yet, so there is no usual. What do you feel like?", chips: ["Something spicy under ₹300", "Biryani for two"] };
      s.options = [{ dish_id: u.dish_id, name: u.dish, restaurant: u.restaurant, price: 0 }];
      return (await addDish(u.dish_id, p.quantity ?? 1)) ?? previewAnd(`Your usual from ${u.restaurant}: ${u.dish}, ordered ${u.times === 1 ? "once" : `${u.times} times`} before.`);
    }
    case "quantity": {
      const c = await cartOf();
      if (!c.item_count) return { text: say(`${p.quantity ? `${p.quantity} of what?` : "More of what?"} Your cart is empty, so tell me the dish and I will add it.`, "Kis cheez ke? Cart abhi khaali hai, dish ka naam batao."), chips: ["Masala dosa", "Paneer biryani", "Something spicy under ₹300"] };
      const { item, ask } = pick(c, p.food);
      if (ask) return ask;
      const n = p.more !== undefined ? item.quantity + p.more : p.quantity!;
      const r = await box.call("add_to_cart", { dish_id: item.dish_id, quantity: n, mode: "set" });
      return r.ok ? previewAnd(`Changed to ${plural(n, item.name)}.`) : { text: r.error!.message };
    }
    case "remove": {
      const c = await cartOf();
      if (!c.item_count) return nothingYet();
      const { item, ask } = pick(c, p.food);
      if (ask) return ask;
      const r = await box.call("add_to_cart", { dish_id: item.dish_id, quantity: 0, mode: "set" });
      if (!r.ok) return { text: r.error!.message };
      return r.data.item_count ? previewAnd(`Removed ${item.name}.`) : { text: `Removed ${item.name}. Your cart is empty now. What would you like instead?` };
    }
    case "swap": {
      const c = await cartOf();
      if (!c.item_count) return nothingYet();
      const { item, ask } = pick(c, p.swap!.from);
      if (ask) return ask;
      const to = await substitute(item, c.restaurant.id, {
        food: p.swap!.to, ...(p.spice === "less" ? { maxSpice: item.spice_level - 1 } : p.spice === "mild" ? { maxSpice: 2 } : p.spice === "more" ? { minSpice: item.spice_level + 1 } : p.spice === "hot" ? { minSpice: 4 } : {}),
        ...(p.cheaper ? { maxPrice: item.unit_price - 1 } : {}),
      });
      if (!to) return { text: `${c.restaurant.name} has nothing that fits as a swap for ${item.name}${p.spice === "less" ? ` with less spice than ${item.spice_level}/5` : ""}. Should I look at other restaurants?`, chips: ["Something mild", "Keep it as it is"] };
      return (await swapItem(item, to)) ?? previewAnd(`Swapped ${item.name} (spice ${item.spice_level}/5) for ${to.name} (spice ${to.spice_level}/5).`);
    }
    case "limits": {
      const c = await cartOf();
      if (c.item_count) {
        // "Actually, no peanuts": the new limit is already on the cart, so repair whatever now breaks it.
        const notes: string[] = [];
        for (const i of c.items.filter((x: any) => x.safety.verdict === "blocked" && x.added_by_me)) {
          const why = i.safety.checks.filter((x: any) => x.result === "blocked").map((x: any) => x.detail).join(" ");
          const to = await substitute(i, c.restaurant.id, {});
          if (to) { await swapItem(i, to); notes.push(`${i.name} was out (${why.replace(/\.$/, "").toLowerCase()}), so I swapped in ${to.name}.`); }
          else { await box.call("add_to_cart", { dish_id: i.dish_id, quantity: 0, mode: "set" }); notes.push(`I removed ${i.name} (${why.replace(/\.$/, "").toLowerCase()}). ${c.restaurant.name} has no safe replacement.`); }
        }
        if (!notes.length && (p.spice || p.cheaper || (cap && c.total > cap))) {
          const { item, ask } = pick(c, []);
          if (ask) return ask;
          const room = cap ? Math.floor((cap - (c.total - item.line_total)) / item.quantity) : item.unit_price - 1;
          const to = await substitute(item, c.restaurant.id, p.spice === "less" || p.spice === "mild" ? { maxSpice: p.spice === "mild" ? Math.min(2, item.spice_level - 1) : item.spice_level - 1 } : p.spice ? { minSpice: item.spice_level + 1 } : { maxPrice: room });
          if (!to) return { text: `${c.restaurant.name} has nothing ${p.spice ? "at that spice level" : `at ₹${Math.max(room, 0)} or less`}. Should I look at other restaurants?` };
          return (await swapItem(item, to)) ?? previewAnd(`Swapped ${item.name} for ${to.name} (₹${to.price}, spice ${to.spice_level}/5).`);
        }
        const after = notes.length ? await cartOf() : c;
        if (!after.item_count) return { text: `${notes.join(" ")} What would you like instead?` };
        return previewAnd(notes.length ? notes.join(" ") : `Noted${p.allergens.length ? `: no ${list(p.allergens.map(nice))}` : ""}. Everything in your cart already fits.`);
      }
      return order();
    }
    case "order": return order();
    case "suggest": {
      const mood = await moodFor(user.city);
      const { hits } = await search({ cuisine: mood.suggestion.cuisine, ...(mood.suggestion.min_spice ? { min_spice: mood.suggestion.min_spice } : {}), ...(mood.suggestion.max_spice ? { max_spice: mood.suggestion.max_spice } : {}), ...(user.budget ? { max_price: user.budget } : {}) });
      const top = best(hits.length ? hits : (await search({})).hits);
      return top.length ? options(`${hits.length ? mood.suggestion.label : `Nothing suitable for ${mood.daypart} specifically, but these fit you`}. (${mood.weather_note.replace(/\.$/, "")}.)`, top) : { text: "I could not find anything that fits your diet and allergies right now." };
    }
    default:
      return { text: say("Happy to help. What are you in the mood for: something spicy, something light, or a particular dish?", "Zaroor! Kya mood hai: kuch teekha, kuch halka, ya koi khaas dish?"), chips: ["Something spicy", "Something light", "Biryani", "A dessert"] };
  }

  async function order(): Promise<Reply> {
    const qty = p.quantity ?? 1;
    s.quantity = qty;
    if (p.placeGuess && !p.place) {
      const g = p.placeGuess;
      if (g.near) s.suggestedPlace = g.near.id;
      return { text: `I could not find a restaurant called ${g.asked} in ${user.city}.${g.near ? ` Did you mean ${g.near.name}?` : " Which dish or cuisine would you like instead?"}`, chips: g.near ? [`Yes, ${g.near.name}`, "Show me something else"] : ["Something spicy", "Biryani"] };
    }
    const query = p.food.join(" ");
    if (p.place) return fromPlace(p.place, query, qty);
    if (p.notServed && !query && !p.cuisine) {
      const top = best((await search(user.budget ? { max_price: user.budget } : {})).hits);
      return options(`No restaurant on Twiggy serves ${p.notServed} yet. These are well rated and fit your profile:`, top);
    }

    // With a cart already open, look on that restaurant's menu first, so "add a gulab jamun" stays in one order.
    if (query) {
      const c = await cartOf();
      if (c.item_count) {
        const m = await box.call("get_menu", { restaurant_id: c.restaurant.id, only_allowed: true });
        const here = m.ok ? (m.data.dishes as DishView[]).filter((d) => p.food.every((f) => words(d.name).includes(f))).sort((a, b) => b.rating - a.rating)[0] : undefined;
        if (here) return (await addDish(here.dish_id, qty)) ?? previewAnd(`Added ${plural(qty, here.name)}.`);
      }
    }

    const base: Record<string, unknown> = { ...(query ? { query } : {}), ...(p.cuisine ? { cuisine: p.cuisine } : {}), ...(p.diet === "veg" || p.diet === "jain" ? { veg_only: true } : {}), ...(p.maxEta ? { max_eta_minutes: p.maxEta } : {}) };
    const spice = p.spice === "hot" || p.spice === "more" ? { min_spice: 4 } : p.spice === "mild" || p.spice === "less" ? { max_spice: 2 } : {};
    // A limit the user just stated is firm. The profile's default budget is a preference: try it first, then ask.
    const soft = !cap && user.budget ? Math.floor(user.budget / qty) : undefined;
    const firm = cap ? { max_price: Math.floor(cap / qty) } : {};
    let { hits, hidden, partial } = await search({ ...base, ...spice, ...(soft ? { max_price: soft } : firm) });
    if (!hits.length && soft) ({ hits, hidden, partial } = await search({ ...base, ...spice }));
    if (!hits.length && p.spice === "hot") ({ hits, hidden, partial } = await search({ ...base, ...firm, min_spice: 3 }));

    if (hits.length) {
      const [first, ...others] = best(hits, 3);
      s.options = [first!, ...others];
      const why = [
        p.spice === "hot" ? `spice ${first!.spice_level}/5` : "", cap ? `₹${first!.price * qty} is within ₹${cap}` : "", p.maxEta ? `arrives in ${first!.eta_minutes} minutes` : "", `rated ${first!.rating}`,
        ...avoid.filter((a) => !first!.unverified.some((u) => u.includes(nice(a)))).map((a) => `no ${nice(a)} listed`),
      ].filter(Boolean);
      const conflict = await addDish(first!.dish_id, qty);
      if (conflict) return conflict;
      const alt = others.length ? ` I also considered ${list(others.map((o) => `${o.name} (₹${o.price})`))}.` : "";
      // Never pass off a near match as the dish they asked for.
      if (partial) return previewAnd(say(`There is no ${query} in ${user.city} right now. The closest I found is ${first!.name}: ${why.join(", ")}.${alt}`, `${user.city} mein abhi ${query} nahi hai. Sabse kareeb ${first!.name} hai: ${why.join(", ")}.${alt}`));
      return previewAnd(say(`I picked ${first!.name}: ${why.join(", ")}.${alt}`, `Maine ${first!.name} chuna: ${why.join(", ")}.${alt}`));
    }

    // Nothing fits. Say which limit is in the way. Safety limits are never relaxed; the rest are offered as a choice.
    const wanted = query || p.cuisine || "that";
    const open = await search({ ...(query ? { query } : {}), ...(p.cuisine ? { cuisine: p.cuisine } : {}) });
    if (!open.hits.length && (open.hidden || hidden)) {
      const cuisine = p.cuisine ?? [...lex.cuisineOf].find(([n]) => p.food.every((f) => words(n).includes(f)))?.[1];
      const money = cap ? { max_price: Math.floor(cap / qty) } : user.budget ? { max_price: user.budget } : {};
      let alt = cuisine ? best((await search({ cuisine, ...money })).hits) : [];
      if (!alt.length) alt = best((await search(money)).hits);
      const reason = [avoid.length ? `your ${list(avoid.map(nice))} allergy` : "", user.diet !== "nonveg" || limits.diet ? `your ${limits.diet ?? user.diet} diet` : ""].filter(Boolean).join(" or ");
      const lead = `I will not add ${wanted}: every option here conflicts with ${reason}.`;
      return alt.length ? options(`${lead} These fit, going by the restaurants' own allergen lists:`, alt) : { text: `${lead} I found no safe alternative in ${user.city} right now.` };
    }
    if (open.hits.length) {
      const near = [...open.hits].sort((a, b) => (p.maxEta ? a.eta_minutes - b.eta_minutes : a.price - b.price)).slice(0, 3);
      const what = [p.maxEta ? `within ${p.maxEta} minutes` : "", cap ? `under ₹${cap}${qty > 1 ? ` for ${qty}` : ""}` : "", p.spice ? "at that spice level" : ""].filter(Boolean).join(" and ");
      return options(`Nothing matching ${wanted === "that" ? "that" : wanted} is available ${what || "with those limits"}. The closest I found:`, near);
    }
    const other = best((await search(cap ? { max_price: Math.floor(cap / qty) } : user.budget ? { max_price: user.budget } : {})).hits);
    if (other.length) return options(`${wanted[0]!.toUpperCase()}${wanted.slice(1)} is not available in ${user.city} right now. These fit your profile instead:`, other);
    return { text: `I could not find ${wanted} in ${user.city}. Is there another dish or cuisine you would like?`, chips: ["Biryani", "Something spicy", "A dessert"] };
  }

  async function fromPlace(place: { id: string; name: string; city: string }, query: string, qty: number): Promise<Reply> {
    if (place.city !== user.city) return { text: `${place.name} is in ${place.city}, but you are in ${user.city}. What would you like from a restaurant near you?`, chips: ["Something spicy", "Biryani"] };
    const m = await box.call("get_menu", { restaurant_id: place.id, only_allowed: true });
    if (!m.ok) return { text: m.error!.message };
    const r = m.data.restaurant;
    if (!r.is_open) return { text: `${r.name} is closed right now and cannot take orders. Shall I find something similar nearby?`, chips: [`${r.cuisine} food`, "Something spicy"] };
    const all: Hit[] = (m.data.dishes as DishView[]).map((d) => ({ ...d, restaurant_id: r.id, restaurant: r.name, restaurant_rating: r.rating }));
    const fit = all.filter((d) => (!cap || d.price * qty <= cap) && (!p.maxEta || d.eta_minutes <= p.maxEta) && (p.spice !== "hot" || d.spice_level >= 3) && (p.spice !== "mild" || d.spice_level <= 2));
    const match = query ? fit.filter((d) => p.food.every((f) => words(d.name).includes(f))) : fit;
    if (query && match.length) { s.options = best(match, 1); return (await addDish(s.options[0]!.dish_id, qty)) ?? previewAnd(`Found it at ${r.name}.`); }
    if (!match.length) return fit.length ? options(`${r.name} has no ${query} that fits you. From the same place:`, best(fit)) : { text: `Nothing at ${r.name} fits your diet, allergies and limits. Shall I look elsewhere?` };
    return options(`These are the best-rated dishes at ${r.name} that fit your profile:`, best(match));
  }
}
