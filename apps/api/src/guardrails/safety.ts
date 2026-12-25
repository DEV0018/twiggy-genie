import type { Diet } from "../db/schema.js";
import { AppError } from "../lib/errors.js";

/** The seven allergens the catalogue records. Anything else a user declares cannot be verified from the data. */
export const ALLERGENS = ["dairy", "gluten", "soy", "peanut", "tree_nut", "egg", "shellfish"] as const;
export type Allergen = (typeof ALLERGENS)[number];

const ALLERGEN_ALIASES: Record<string, string[]> = {
  dairy: ["dairy"], milk: ["dairy"], lactose: ["dairy"], cheese: ["dairy"], paneer: ["dairy"], butter: ["dairy"], ghee: ["dairy"], curd: ["dairy"], cream: ["dairy"],
  gluten: ["gluten"], wheat: ["gluten"], maida: ["gluten"], soy: ["soy"], soya: ["soy"], soybean: ["soy"],
  peanut: ["peanut"], groundnut: ["peanut"], tree_nut: ["tree_nut"], treenut: ["tree_nut"], cashew: ["tree_nut"], almond: ["tree_nut"], walnut: ["tree_nut"], pistachio: ["tree_nut"],
  nut: ["peanut", "tree_nut"], egg: ["egg"], shellfish: ["shellfish"], prawn: ["shellfish"], shrimp: ["shellfish"], crab: ["shellfish"], lobster: ["shellfish"], seafood: ["shellfish", "fish"],
};

/** Maps free text ("Peanuts", "tree nuts", "milk") onto catalogue allergens. Unknown entries are kept, so they can be flagged as unverifiable. */
export function normalizeAllergens(input: string[]): string[] {
  const out = new Set<string>();
  for (const raw of input) {
    const key = raw.trim().toLowerCase().replace(/[\s-]+/g, "_").replace(/_(allergy|free|products?)$/, "");
    if (!key || key === "none") continue;
    const hit = ALLERGEN_ALIASES[key] ?? ALLERGEN_ALIASES[key.replace(/e?s$/, "")] ?? ALLERGEN_ALIASES[key.replace(/s$/, "")];
    for (const a of hit ?? [key.slice(0, 40)]) out.add(a);
  }
  return [...out];
}

const DIET_ALIASES: Record<string, Diet> = {
  veg: "veg", vegetarian: "veg", jain: "jain", eggetarian: "eggetarian", egg: "eggetarian", nonveg: "nonveg", nonvegetarian: "nonveg",
};
export function normalizeDiet(input: string): Diet {
  const diet = DIET_ALIASES[input.trim().toLowerCase().replace(/[\s_-]+/g, "")];
  if (!diet) throw new AppError("INVALID_DIET", "diet must be one of: veg, jain, eggetarian, nonveg.", 400);
  return diet;
}

export type DishFacts = { id: string; name: string; vegType: "veg" | "egg" | "nonveg"; jainFriendly: boolean; allergens: string[] | null };
export type SafetyProfile = { diets: Diet[]; allergens: string[] };
export type SafetyCheck = { rule: string; result: "pass" | "blocked" | "unverified"; detail: string };
export type SafetyReport = { verdict: "ok" | "blocked" | "unverified"; checks: SafetyCheck[]; blockedReasons: string[] };

/** Second line of defence: a dish whose name plainly contains an allergen is treated as containing it even if the restaurant forgot to list it. */
const NAME_HINTS: [RegExp, Allergen][] = [
  [/paneer|butter|makhani|rasmalai|custard|cheese|lassi|kheer/i, "dairy"],
  [/peanut|groundnut/i, "peanut"],
  [/\begg|omelette/i, "egg"],
  [/prawn|shrimp|crab|lobster/i, "shellfish"],
  [/cashew|kaju|almond|badam|pista/i, "tree_nut"],
  [/paratha|naan|roti|bhature|noodle|\bpav\b/i, "gluten"],
];
const CUSTOM_HINTS: Record<string, RegExp> = { fish: /fish/i, chicken: /chicken/i, mutton: /mutton|rogan/i, mushroom: /mushroom/i };

function dietCheck(dish: DishFacts, diet: Diet): SafetyCheck {
  const rule = `diet:${diet}`;
  const pass = (detail: string): SafetyCheck => ({ rule, result: "pass", detail });
  const block = (detail: string): SafetyCheck => ({ rule, result: "blocked", detail });
  if (diet === "nonveg") return pass("No dietary restriction.");
  const contradiction = dish.vegType === "veg" && dish.allergens?.find((a) => a === "shellfish" || (a === "egg" && diet !== "eggetarian"));
  if (contradiction) return block(`Listed as veg but contains ${contradiction}.`);
  if (dish.vegType === "nonveg") return block("Contains meat or seafood.");
  if (dish.vegType === "egg" && diet !== "eggetarian") return block("Contains egg.");
  if (diet === "jain" && !dish.jainFriendly) return block("Not marked Jain-friendly by the restaurant.");
  return pass(diet === "jain" ? "Marked Jain-friendly by the restaurant." : `Marked ${dish.vegType} by the restaurant.`);
}

function allergenCheck(dish: DishFacts, allergen: string): SafetyCheck {
  const rule = `allergen:${allergen}`;
  const label = allergen.replace("_", " ");
  if (!(ALLERGENS as readonly string[]).includes(allergen)) {
    if (CUSTOM_HINTS[allergen.replace(/s$/, "")]?.test(dish.name)) return { rule, result: "blocked", detail: `The dish name suggests it contains ${label}.` };
    return { rule, result: "unverified", detail: `Restaurants do not report ${label}, so this cannot be checked. Ask the restaurant.` };
  }
  if (dish.allergens?.includes(allergen)) return { rule, result: "blocked", detail: `Contains ${label}.` };
  if (NAME_HINTS.some(([re, a]) => a === allergen && re.test(dish.name))) return { rule, result: "blocked", detail: `The dish name suggests it contains ${label}.` };
  if (dish.allergens === null) return { rule, result: "blocked", detail: `No allergen information was provided, so ${label} cannot be ruled out.` };
  return { rule, result: "pass", detail: `${label[0]!.toUpperCase()}${label.slice(1)} is not listed by the restaurant. Kitchens may still have traces.` };
}

/** The one place that decides whether a person may eat a dish. Cart, preview, order placement and search all call it. */
export function checkDish(dish: DishFacts, profile: SafetyProfile): SafetyReport {
  const checks = [...new Set(profile.diets)].map((d) => dietCheck(dish, d)).concat(profile.allergens.map((a) => allergenCheck(dish, a)));
  const blockedReasons = checks.filter((c) => c.result === "blocked").map((c) => c.detail);
  const verdict = blockedReasons.length ? "blocked" : checks.some((c) => c.result === "unverified") ? "unverified" : "ok";
  return { verdict, checks, blockedReasons };
}
