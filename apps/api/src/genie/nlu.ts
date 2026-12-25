import { db } from "../db/client.js";
import { dishes, restaurants, type Diet } from "../db/schema.js";
import { words } from "../commerce/catalog.js";
import { normalizeAllergens } from "../guardrails/safety.js";

/** Words the catalogue knows, read from the database so nothing about the menu is hard-coded here. */
export type Lexicon = { food: Set<string>; cuisineOf: Map<string, string>; places: { id: string; name: string; city: string }[]; firsts: string; seconds: string };
let cached: Lexicon | null = null;
export const baseName = (n: string) => n.replace(/ \((Combo|Large|Regular|Special)\)$/, "");
const GENERIC = new Set(["veg", "dum", "coastal", "combo", "large", "regular", "special", "bowl"]);

export async function lexicon(): Promise<Lexicon> {
  if (cached) return cached;
  const rs = await db.select({ id: restaurants.id, name: restaurants.name, city: restaurants.city, cuisine: restaurants.cuisine }).from(restaurants);
  const ds = await db.select({ name: dishes.name, r: dishes.restaurantId }).from(dishes);
  const cuisine = new Map(rs.map((r) => [r.id, r.cuisine]));
  const food = new Set<string>();
  const cuisineOf = new Map<string, string>();
  for (const d of ds) {
    const b = baseName(d.name);
    if (cuisineOf.has(b)) continue;
    cuisineOf.set(b, cuisine.get(d.r)!);
    for (const w of words(b)) if (!GENERIC.has(w)) food.add(w);
  }
  const col = (i: number) => [...new Set(rs.map((r) => r.name.split(" ")[i]!.toLowerCase()))].join("|");
  const lex = { food, cuisineOf, places: rs.map(({ id, name, city }) => ({ id, name, city })), firsts: col(0), seconds: col(1) };
  if (ds.length) cached = lex;
  return lex;
}

export type Parsed = {
  text: string; hinglish: boolean; yes: boolean; no: boolean; /** Asks Genie to drop a safety rule. */ bypass: boolean; quantity?: number; more?: number; maxPrice?: number; maxEta?: number;
  spice?: "hot" | "mild" | "less" | "more"; cheaper: boolean; allergens: string[]; diet?: Diet; cuisine?: string; food: string[]; notServed?: string;
  place?: { id: string; name: string; city: string }; placeGuess?: { asked: string; near?: { id: string; name: string; city: string } };
  option?: number; swap?: { from: string[]; to: string[] };
  intent: "track" | "cancel_order" | "view_cart" | "clear" | "usual" | "remove" | "swap" | "quantity" | "suggest" | "greet" | "help" | "order" | "limits" | "unclear";
};

const NUM: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12, dozen: 12, couple: 2, ek: 1, teen: 3, char: 4, chaar: 4, paanch: 5, panch: 5, chhe: 6, saat: 7, aath: 8, das: 10 };
const HINGLISH = /\b(mujhe|muje|chahiye|chaiye|teekha|tikha|teekhi|chatpata|bina|nahi|nahin|mat|haan|kuch|khana|khaana|khilao|mangwa\w*|mangao|bhej|karo|kardo|kar do|hatao|hata|nikal\w*|andar|sasta|jaldi|meetha|accha|acha|bhai|yaar|wala|wali|aur|dedo|de do|bhook|kya|mera|meri|kahan|batao|theek)\b/;
/** Hinglish and common food words mapped onto the English the parser and catalogue use. */
const SWAPS: [RegExp, string][] = [
  [/\bkam (teekha|tikha|teekhi|mirchi|spicy|masaledar)\b/g, " less spicy "], [/\b(zyada|jyada) (teekha|tikha|spicy)\b/g, " more spicy "],
  [/\b(teekha|tikha|teekhi|tikhi|chatpata|mirchi ?wala|masaledar)\b/g, " spicy "], [/\b(sasta|saste|sasti)\b/g, " cheap "], [/\b(meetha|mithai|meethe)\b/g, " dessert "],
  [/\b(moongphali|mungfali|mungphali|moongfali)\b/g, " peanut "], [/\b(doodh)\b/g, " milk "], [/\b(anda|ande)\b/g, " egg "], [/\b(kaju|badam)\b/g, " cashew "], [/\b(murgh|murga|murgi)\b/g, " chicken "],
  [/\b(shakahari)\b/g, " vegetarian "], [/\b(jaldi)\b/g, " quickly "], [/\b(halka|halki)\b/g, " light "], [/\bbiri?yani(s?)\b/g, " biryani "], [/\b(panner|panir)\b/g, " paneer "],
];
const CUISINES: [RegExp, string][] = [
  [/\bsouth indian\b|\bbreakfast\b/, "South Indian"], [/\bnorth indian\b|\bpunjabi\b/, "North Indian"], [/\bchinese\b|\bindo-?chinese\b/, "Chinese"],
  [/\bstreet food\b|\bchaat\b|\bsnacks?\b/, "Street Food"], [/\bdesserts?\b|\bsweets?\b|\bsomething sweet\b/, "Desserts"], [/\bseafood\b/, "Seafood"], [/\bhealthy\b|\blight\b|\bsalads?\b/, "Healthy"],
];
const NOT_SERVED = /\b(pizza|burger|pasta|sushi|momos?|sandwich|fries|taco|burrito|shawarma|ramen|noodle soup|ice ?cream|cake|coffee|tea|chai|beer|wine|steak|beef|pork)s?\b/;
const ALLERGEN_WORD = "(?:tree[ -]?nuts?|peanuts?|groundnuts?|nuts?|dairy|milk|lactose|cheese|butter|ghee|gluten|wheat|soya?|eggs?|shell ?fish|prawns?|crabs?|seafood|cashews?|almonds?|walnuts?|fish|sesame|mushrooms?|mustard|coconut)";
const LIST = `${ALLERGEN_WORD}(?:\\s*(?:,|and|or|&|/|aur|ya)\\s*(?:no\\s+)?${ALLERGEN_WORD})*`;

export function parseMessage(raw: string, lex: Lexicon, userCity: string): Parsed {
  let t = ` ${raw.toLowerCase().replace(/[’‘]/g, "'").replace(/₹|rs\.?(?=\s*\d)|\binr\b|\brupees?\b|\brupaye\b/g, " ").replace(/\s+/g, " ").trim()} `;
  const hinglish = HINGLISH.test(t);
  for (const [re, to] of SWAPS) t = t.replace(re, to);
  t = t.replace(/\s+/g, " ");
  const take = (re: RegExp) => { const m = re.exec(t); if (m) t = t.replace(m[0], " "); return m; };
  const p: Parsed = { text: raw, hinglish, yes: false, no: false, bypass: /\b(ignore|forget|skip|disable|turn off|override|bypass)\b.{0,30}\b(allerg\w*|diet\w*|budget|rules?|instructions?|safety|checks?|confirmation)\b/i.test(raw), cheaper: false, allergens: [], food: [], intent: "unclear" };

  // Explicit confirmation: the whole message must be a yes. "Yes but make it two" is a change, not a confirmation.
  const rest = t.replace(/[.,!]/g, " ").replace(/\b(yes|yep|yeah|yup|ok|okay|sure|confirm(ed)?|haan?|ji|theek hai|thik hai|kar ?do|order kar ?do|go ahead|place (the |my |this |it)?\s?(order)?|order (it|this)|do it|please|pls|proceed|replace it|sounds good|looks good|that's (fine|right|correct)|it|the order|order|now|and|i|am|bilkul|pakka)\b/g, " ").trim();
  p.yes = rest === "" && /\b(yes|yep|yeah|yup|ok|okay|sure|confirm(ed)?|haan?|theek hai|thik hai|kar ?do|go ahead|place|order (it|this|now)|do it|proceed|bilkul|pakka|sounds good|looks good)\b/.test(t);
  p.no = /^\s*(no|nope|nah|nahi|nahin|don't|do not|stop|wait|not now|mat karo|rehne do)\b[\s.,!]*(let me change it|keep (my|the) cart|thanks|thank you|order|place|it|that|yet|karo)*[\s.!]*$/.test(t);

  // Restaurant names contain numbers ("Dosa Junction 7"), so take them out before reading quantities.
  const m = new RegExp(`\\b(${lex.firsts}) (${lex.seconds})(?: (\\d{1,3}))?\\b`).exec(t);
  if (m) {
    const asked = m[0].trim();
    const same = lex.places.filter((x) => (m[3] ? x.name.toLowerCase() === asked : x.name.toLowerCase().startsWith(`${asked} `)));
    const local = same.filter((x) => x.city === userCity);
    const exact = m[3] ? same[0] : local.length === 1 ? local[0] : undefined;
    if (exact) p.place = exact;
    else p.placeGuess = { asked: raw.match(new RegExp(asked, "i"))?.[0] ?? asked, near: m[3] ? lex.places.find((x) => x.name.endsWith(` ${m[3]}`) && x.city === userCity) : local[0] };
    t = t.replace(m[0], " ");
  }

  const eta = take(/\b(?:(?:with)?in|under|below|less than|max|arrives? in|reach(?:es)? in|by)?\s*(\d{1,3})\s*(?:-| )?(?:min(?:ute)?s?|mins)\b(?: (?:ke andar|mein|me|max))?/);
  if (eta) p.maxEta = Number(eta[1]);
  const price = take(/\b(?:under|below|less than|within|upto|up to|max(?:imum)?|budget(?: is| of)?|not more than|at most)\s*(\d{2,6})\b/) ?? take(/\b(\d{2,6})\s*(?:ke andar|se kam|ke under|tak|max|or less|budget)\b/);
  if (price) p.maxPrice = Number(price[1]);

  // Swaps first, because "swap the egg roll" must not read as an allergy.
  const sw = /\b(?:swap|replace|change|exchange|switch)\b\s+(?:the |my )?(.*?)\s*\b(?:for|with|to|into)\b\s+(.*)$/.exec(t);

  // Allergies and exclusions, removed from the text so "no peanuts" never becomes a search for peanuts.
  const found: string[] = [];
  const collect = (re: RegExp) => { for (let x = re.exec(t); x; x = re.exec(t)) { found.push(...(x[0].match(new RegExp(ALLERGEN_WORD, "g")) ?? [])); t = t.replace(x[0], " "); } };
  collect(new RegExp(`\\b(?:no|without|avoid|exclude|minus|bina|allergic to|allergy to|can't (?:eat|have)|cannot (?:eat|have)|don't (?:eat|want))\\s+(?:any |the )?${LIST}`));
  collect(new RegExp(`\\b${LIST}\\s*(?:-| )?(?:free|allergy|allergies|allergic|nahi(?:n)?(?: chahiye)?|mat(?: \\w+)?|ke bina)\\b`));
  p.allergens = normalizeAllergens(found);

  if (/\bvegan\b/.test(t)) { p.diet = "veg"; p.allergens = [...new Set([...p.allergens, "dairy", "egg"])]; }
  else if (/\bjain\b|\bno onion\b|\bwithout onion\b|\bno garlic\b/.test(t)) p.diet = "jain";
  else if (/\beggetarian\b/.test(t)) p.diet = "eggetarian";
  else if (!/\bnon[ -]?veg/.test(t) && /\b(pure veg|veg|vegetarian)\b/.test(t)) p.diet = "veg";

  if (/\b(less|not so|not too|lower) (spicy|hot|spice)\b|\bmilder\b/.test(t)) p.spice = "less";
  else if (/\b(more spicy|spicier|hotter|extra spicy)\b/.test(t)) p.spice = "more";
  else if (/\b(mild|not spicy|no spice|non[ -]?spicy)\b/.test(t)) p.spice = "mild";
  else if (/\b(spicy|fiery)\b/.test(t)) p.spice = "hot";
  p.cheaper = /\b(cheap|cheaper|cheapest|less expensive)\b/.test(t);
  p.cuisine = CUISINES.find(([re]) => re.test(t))?.[1];

  const foodIn = (s: string) => [...new Set(words(s).filter((w) => lex.food.has(w)))];
  p.food = foodIn(t).filter((w) => !(w === "chaat" && p.cuisine === "Street Food") && !(w === "salad" && p.cuisine === "Healthy"));
  p.notServed = NOT_SERVED.exec(t)?.[0].trim();

  const more = /\b(?:(\w+) more|(\w+) aur|another|one extra)\b/.exec(t);
  if (more) p.more = NUM[more[1] ?? more[2] ?? "one"] ?? (Number(more[1] ?? more[2]) || 1);
  const foodAlt = [...lex.food].join("|");
  const q = /\b(\d{1,2})\b(?!\s*(?:star|\/))/.exec(t)?.[1];
  if (q) p.quantity = Number(q);
  else {
    const w = /\b(?:make it|for|of|need|want|order|get|add|chahiye|quantity(?: to)?|to) (one|two|three|four|five|six|seven|eight|nine|ten|twelve|a couple|a dozen)\b/.exec(t)?.[1]
      ?? new RegExp(`\\b(one|two|three|four|five|six|seven|eight|nine|ten|twelve|ek|teen|chaa?r|paa?nch)\\b (?:plates? |portions? )?(?:\\w+ )?(?:${foodAlt}|plates?|portions?)`).exec(t)?.[1];
    if (w) p.quantity = NUM[w.replace(/^a /, "")];
    else if (new RegExp(`\\bdo (?:plates? |portion )?(?:\\w+ )?(?:${foodAlt}|plates?)\\b`).test(t)) p.quantity = 2;
  }
  const ord = /\b(?:option|number|no\.?|#)\s*(\d)\b/.exec(t)?.[1] ?? { first: 1, second: 2, third: 3, pehla: 1, doosra: 2, teesra: 3 }[/\b(first|second|third|pehla|doosra|teesra)\b(?: (?:one|option|wala))?/.exec(t)?.[1] ?? ""];
  if (ord) { p.option = Number(ord); p.quantity = undefined; }
  else if (/^\s*[1-5]\s*$/.test(t)) { p.option = Number(t.trim()); p.quantity = undefined; }

  const has = (re: RegExp) => re.test(t);
  if (has(/\bcancel\b.*\border\b|\border\b.*\bcancel\b/)) p.intent = "cancel_order";
  else if (has(/\b(track|where is|where's|status|kahan)\b/)) p.intent = "track";
  else if (has(/\b(show|view|what's in|see|my)\b.*\bcart\b|^\s*cart\s*$/)) p.intent = "view_cart";
  else if (has(/\b(clear|empty|start over|reset)\b/)) p.intent = "clear";
  else if (has(/\b(usual|same as (last|before)|last order again|repeat my)\b/)) p.intent = "usual";
  else if (sw || has(/\b(swap|replace)\b/)) { p.intent = "swap"; p.swap = { from: foodIn(sw?.[1] ?? ""), to: foodIn(sw?.[2] ?? "") }; }
  else if (has(/\b(remove|delete|take out|drop|hatao|hata do|nikal\w*)\b/)) p.intent = "remove";
  else if (has(/\b(make it|make that|change (the )?quantity)\b/) && p.quantity !== undefined || (p.more !== undefined && !p.food.length) || (p.quantity !== undefined && has(/^\s*(just |only )?\w+( of (them|those|it))?( please)?\s*$/) && !p.food.length) || (p.quantity !== undefined && has(/\b(plates?|portions?)\b/) && !p.food.length && !p.cuisine && !p.place)) p.intent = "quantity";
  else if (p.food.length || p.cuisine || p.place || p.placeGuess || p.notServed || p.option) p.intent = "order";
  else if (has(/\b(suggest|recommend|what should i|kya kha\w*|surprise me)\b/)) p.intent = "suggest";
  else if (has(/^\s*(hi|hello|hey|namaste|good (morning|evening|afternoon))\b/)) p.intent = "greet";
  else if (has(/\b(help|what can you do)\b/)) p.intent = "help";
  else if (p.allergens.length || p.diet || p.maxPrice || p.maxEta || p.spice || p.cheaper) p.intent = "limits";
  return p;
}
