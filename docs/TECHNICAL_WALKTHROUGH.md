# Technical walkthrough

Read this with the code open. It follows one order from start to finish. Paths are inside `apps/api/src`.

Example: Asha is vegetarian, allergic to peanuts, and in Bengaluru. She types: *"Order something spicy under ₹300 that arrives in 30 minutes."*

## 1. The message arrives: `genie/routes.ts`

`POST /api/genie/chat` first runs `requireUser` (`auth/middleware.ts`), which checks the cookie's JWT and looks up its row in `sessions`. The handler then opens a Server-Sent Events stream and calls `runTurn`.

`runTurn`:
1. Loads the conversation and its saved `state`.
2. Calls `parseMessage` to read limits out of the text.
3. Saves those limits on the cart with `setOrderLimits`, **before any AI runs**. If the user says "no peanuts" and a model forgets, the cart still refuses peanuts.
4. Opens a `ToolBox` and runs one of the two agents.
5. Stores the reply, the tool trace and the new state.

## 2. Understanding the text: `genie/nlu.ts`

`parseMessage` turns text into a `Parsed` object. For this message it is `{ spice: "hot", maxPrice: 300, maxEta: 30, intent: "order" }`. Three details are worth knowing:

- **Order matters.** Restaurant names are removed first, so the 7 in "Dosa Junction 7" is not read as a quantity. Allergies are removed before food words are read, so "no peanuts" is not a search for peanuts.
- **A yes must be the whole message.** `yes` is true only if nothing is left after removing confirmation words. "Yes but make it two" is a change.
- **Menu words come from the database** (`lexicon`), so they are not hard-coded.

## 3. Choosing what to do

**Rules mode**, `genie/rules-agent.ts`: first handles answers to a question Genie just asked, then switches on `intent`. `order()` searches, ranks with `score()`, adds the best dish and shows a preview. If nothing fits, it finds out which limit is in the way. It offers to relax price or time, never diet or allergies.

**Live AI**, `genie/llm-agent.ts`: a loop. Send the conversation and tool list to the model, run the tools it asks for, send the results back, and repeat until it answers in words (at most 10 rounds). `genie/providers.ts` hides the differences between Gemini and OpenAI.

If the provider fails before anything has changed, the rules agent answers and the chat says so. If something has already changed, Genie stops and says that instead, so nothing is added twice.

## 4. Calling tools: `genie/session.ts`

`ToolBox` is a real MCP client, joined to our MCP server through memory. `call()` sends the visible trace to the browser and hides confirmation ids.

Look closely at `place()`. The model asks for `place_order`, but this method decides. It needs a preview from an **earlier** turn, no cart change in this turn, and a user message that was a plain yes. The ids come from saved state, and whatever id the model sends is ignored.

## 5. The MCP server: `mcp/server.ts` and `mcp/http.ts`

`createMcpServer(user)` builds a server bound to one user. No tool has a user id field, so there is nothing to tamper with. `run()` turns errors into MCP results with `isError: true` and a readable code.

`http.ts` checks the bearer token on every request and creates a fresh server for it.

## 6. The search: `commerce/catalog.ts`

`searchRestaurants` loads the city's restaurants and dishes, applies the filters, and calls `checkDish` on every match. Unsafe dishes are dropped and counted, so an assistant can explain why something is missing. If only part of the query matches, it returns `exact_match: false`.

Delivery time is `prepMinutes + travelMinutes(haversineKm(...))` from `lib/geo.ts`.

## 7. The safety decision: `guardrails/safety.ts`

`checkDish(dish, profile)` is the one function that decides whether a person may eat a dish. It returns `ok`, `blocked` or `unverified`:

- **Diet**: veg needs `veg_type = veg`, Jain also needs `jain_friendly`, and eggetarian allows egg.
- **Allergens**: blocked if listed. Also blocked if the dish's *name* gives it away (Peanut Chikki), or if the restaurant gave no allergen data at all.
- **Unknown allergens** such as sesame: `unverified`. Genie warns and asks twice, because the data cannot prove anything.

## 8. The cart: `commerce/cart.ts`

Everything that changes a cart goes through `changeItem`. It locks the cart row (`SELECT ... FOR UPDATE`), then checks the quantity, safety, opening status, availability, distance and single restaurant. Then it calls `bumpCart`, which adds 1 to `version` and voids any confirmation.

## 9. Preview and order: `commerce/orders.ts`

Read `previewOrder` and `placeOrder` until you can explain them without looking. ARCHITECTURE.md has the five steps. Notice that `assertOrderable` runs in both, because a restaurant can close between them.

## 10. Tracking

`advanceOrders` compares the time since placement with `STAGE_SECONDS` and moves each order one stage at a time. The update says "set ACCEPTED *where the status is still PLACED*", so two simulators cannot both do it and a cancelled order cannot come back. Each change goes to `lib/events.ts`, and `/api/orders/stream` pushes it to that user's browser.

## The frontend: `apps/web`

- `components/app.tsx`: login state, cart, notifications, and the "start a new cart?" dialog
- `lib/api.ts`: requests, and `parseSse`, which joins streamed events that arrive in pieces
- `app/genie/page.tsx`: the chat. `components/food.tsx`: the order slip and safety passport
- `app/connect/page.tsx`: tokens and the MCP playground

## Try these to learn it

1. Set `CONFIRMATION_TTL_SECONDS=10`, preview an order, wait, then confirm.
2. In `changeItem`, comment out the `checkDish` block and run `npm test`. See which tests fail, then restore it.
3. In the playground, call `preview_order`, change the cart, and use the old id.
4. Remove `.for("update")` from `lockCart` and run the tests against a PostgreSQL server (`TEST_DATABASE_URL`). Can you explain what happens?
