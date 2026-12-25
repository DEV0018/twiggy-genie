import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DishRow, Passport, VegMark } from "@/components/food";
import { api, parseSse, pretty, rupees, type CartItem, type Dish } from "@/lib/api";
import { safeNext } from "@/lib/next";

afterEach(cleanup);
const dish: Dish = { dish_id: "D1", name: "Vada Pav", price: 1200, veg_type: "veg", jain_friendly: false, spice_level: 4, allergens: ["peanut"], rating: 4.2, eta_minutes: 25, allowed: true, blocked_reasons: [], unverified: [], is_available: true };
describe("stream parser", () => {
  it("keeps an event that arrives in two pieces", () => {
    const a = parseSse('event: text\ndata: {"delta":"Hel'); expect(a.events).toEqual([]);
    expect(parseSse(`${a.rest}lo"}\n\nevent: done\ndata: {}\n\n: ping\n\n`)).toEqual({ events: [{ type: "text", data: { delta: "Hello" } }, { type: "done", data: {} }], rest: "" });
  });
});
describe("safe redirects", () => { it.each([["/genie?q=x", "/genie?q=x"], ["//evil.example", "/genie"], ["/\\evil.example", "/genie"], ["https://evil.example", "/genie"], [null, "/genie"]])("%s", (i, o) => expect(safeNext(i)).toBe(o)); });
describe("formatting", () => { it("formats", () => { expect(rupees(123456)).toBe("₹1,23,456"); expect(pretty("OUT_FOR_DELIVERY")).toBe("Out for delivery"); }); });
describe("api client", () => { it("turns server errors into messages", async () => { vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ error: { code: "X", message: "Closed" } }), { status: 409 })); await expect(api("/x")).rejects.toMatchObject({ code: "X", message: "Closed", status: 409 }); vi.stubGlobal("fetch", async () => { throw new Error(); }); await expect(api("/x")).rejects.toMatchObject({ code: "OFFLINE" }); }); });
describe("dish row", () => {
  it("lists allergens and offers Add", () => { render(<ul><DishRow dish={dish} onAdd={async () => {}} /></ul>); expect(screen.getByText("Contains peanut")).toBeTruthy(); expect(screen.getByRole("button", { name: "Add Vada Pav" })).toBeTruthy(); expect(screen.getByLabelText("Spice 4 out of 5")).toBeTruthy(); });
  it("explains a blocked dish and removes the button", () => { render(<ul><DishRow dish={{ ...dish, allowed: false, blocked_reasons: ["Contains peanut."] }} onAdd={async () => {}} /></ul>); expect(screen.getByText(/Not for you: Contains peanut/)).toBeTruthy(); expect(screen.queryByRole("button")).toBeNull(); });
  it("does not imply safety when allergen data is missing", () => { render(<ul><DishRow dish={{ ...dish, allergens: null }} onAdd={async () => {}} /></ul>); expect(screen.getByText("No allergen information provided")).toBeTruthy(); });
  it("names the veg mark for screen readers", () => { render(<VegMark type="egg" />); expect(screen.getByLabelText("Contains egg")).toBeTruthy(); });
});
describe("food safety passport", () => { it("opens itself when something is wrong", () => { const { container } = render(<Passport item={{ name: "X", safety: { verdict: "unverified", checks: [{ rule: "allergen:sesame", result: "unverified", detail: "Ask the restaurant." }] } } as unknown as CartItem} />); expect(container.querySelector("details")!.open).toBe(true); expect(screen.getByText("Unknown")).toBeTruthy(); }); });
