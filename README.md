# Twiggy Genie

Order food from any AI assistant, over MCP.

> Twiggy Genie turns a sentence like "something spicy under ₹300, no peanuts" into a food order across six Indian cities.
> Its Genie agent uses the same eight MCP tools that Claude, ChatGPT or Cursor can connect to, with streaming replies and a live cart.
> The server, not the AI, enforces diet, allergies, budget and single-use confirmation, so nothing is ordered without a clear yes.

Built for India AI Open, Round 2 (individual, AI Engineer Build). AI tools were used to write this project, which the rules allow.

## Quick start (Windows PowerShell, macOS or Linux)

You need [Node.js 22.12 or newer](https://nodejs.org). You do not need Docker or a database server: by default the app uses an embedded Postgres.

```powershell
npm ci            # install exactly the locked versions
npm run setup     # create .env, create the database, import the dataset
npm run dev       # start everything
```

Open http://localhost:3000. The API and MCP server run on http://localhost:4000 (MCP endpoint: `http://localhost:4000/mcp`).

If PowerShell says running scripts is disabled, use `npm.cmd` in place of `npm`.

### Add your AI key

1. Create a Gemini API key in Google AI Studio.
2. Open `.env` and set `AI_API_KEY=your-key`. Do not add quotes.
3. Run `npm run ai:check`. It makes one real call and prints PASS or the provider's error.
4. Restart `npm run dev`. The top of the chat should now say "Live AI" with the model name.

The default model is `gemini-3.8-flash`. If the check says the model is not found, set `AI_MODEL` to one listed in your account. For OpenAI, set `AI_PROVIDER=openai` and `AI_MODEL`. No code changes are needed.

Without a key, Genie runs a **built-in rules mode**. It uses the same MCP tools and the same safety checks, but it is not a language model, and the chat says so.

## Commands

| Command | What it does |
|---|---|
| `npm run dev` | API, MCP server and web app, reloading on changes |
| `npm run dev:api` / `npm run dev:web` | Only the backend with MCP, or only the frontend |
| `npm run build` then `npm start` | Production build: site, API and MCP together on port 4000 |
| `npm run db:migrate` | Apply database migrations |
| `npm run db:import` | Migrate, then import the dataset. Safe to repeat |
| `npm run db:reset` | Delete everything and import again (refused in production) |
| `npm test` | Backend and frontend tests |
| `npm run eval` | All 40 official intents in rules mode |
| `npm run eval:live` | All 40 official intents with your AI model |
| `npm run ai:check` | Test the AI key |
| `npm run test:e2e` | Browser test. Start the built app first, and run `npx playwright install chromium` once |
| `npm run verify:live -- https://your-domain` | Check a deployed site the way an evaluator would |

### Use a PostgreSQL server instead (optional)

```powershell
docker compose up -d
```

Then set `DATABASE_URL=postgres://twiggy:twiggy@localhost:5432/twiggy` in `.env` and run `npm run db:import`. Any PostgreSQL 14 or newer works, installed locally or hosted. The embedded database can be opened by one process at a time, so stop `npm run dev` before running `db:` commands with it.

## MCP server

Streamable HTTP at `/mcp`, one bearer token per user, exactly eight tools:

| Tool | Purpose |
|---|---|
| `search_restaurants` | Find restaurants and dishes by words, cuisine, price, rating, time and spice. Unsafe dishes are left out and counted |
| `get_menu` | A full menu, with `allowed` and `blocked_reasons` for this user |
| `add_to_cart` | Add a dish, set an exact quantity, or remove with quantity 0 |
| `view_cart` | Dishes, total, delivery time, safety checks, warnings |
| `preview_order` | Final summary and a `confirmation_id`. Does not order |
| `place_order` | Orders, but only with a valid `confirmation_id` |
| `track_order` | Status and timeline |
| `cancel_order` | Cancel before cooking starts |

Get a token for testing:

```bash
curl -X POST http://localhost:4000/api/eval/token -H "Content-Type: application/json" -d '{"diet":"veg","allergens":[],"city":"Bangalore","budget":500}'
# {"token":"..."}
```

```powershell
Invoke-RestMethod http://localhost:4000/api/eval/token -Method Post -ContentType "application/json" -Body '{"diet":"veg","allergens":[],"city":"Bangalore","budget":500}'
```

Connect a client:

- **Claude and ChatGPT** (deployed site): add a custom connector with the URL `https://your-domain/mcp`. They register through OAuth and send you to the site to approve.
- **Claude Code:** `claude mcp add --transport http twiggy https://your-domain/mcp --header "Authorization: Bearer TOKEN"`
- **Cursor and others:** the Connect AI page in the app creates a token and the settings to paste.
- **MCP Inspector:** `npx @modelcontextprotocol/inspector`, transport Streamable HTTP, header `Authorization: Bearer TOKEN`.

## Evaluation results

Each intent gets a fresh token from `/api/eval/token`, goes through the real chat endpoint, and is checked through the real MCP endpoint. Results are judged against the raw dataset files, not the app's own opinion.

| | Deterministic NLU (rules mode) | Live LLM |
|---|---|---|
| Intents run | 40 of 40 | **NOT VERIFIED**: no API key was available |
| Task success | 40 of 40 (100%) | |
| Constraint violations | 0 | |
| Average MCP tool calls | 3.3 | |
| Average latency | 20 ms (local, no network) | |
| AI cost | ₹0, no AI used | |

Measured 24 December 2026. Reproduce with `npm run eval`. Transcripts are in [`evals/results`](evals/results).

**Read the 100% with care.** The 40 intents are about a dozen sentences repeated across cities, and the rules were developed with them in view. It shows that the plumbing and safety work. It does not measure how a language model copes with new phrasing. Run `npm run eval:live` for that.

**A real failure.** The first evaluation run reported 40 of 40, but a transcript showed that a request for paneer biryani in Pune, where no restaurant sells it, had quietly become Kadai Paneer. The evaluator was not checking the dish. With that check added, the true score was **35 of 40**. The fix made search report `exact_match: false`, and Genie now says the dish is not available before offering the closest one: **40 of 40**, with average tool calls going from 3.23 to 3.30. See [`rules-001-before-fix.md`](evals/results/rules-001-before-fix.md) and [`rules-002-after-fix.md`](evals/results/rules-002-after-fix.md).

## Bonus features

- **Voice**: speak a request and hear replies, using the browser's own speech support (Chrome, Edge, Safari)
- **Hinglish**: "mujhe kuch teekha chahiye 300 ke andar"
- **Group orders**: friends add dishes through a link, each under their own diet and allergy rules. Only the host can order
- **Time and weather**: suggestions by Indian time and live weather. If the weather service is down, it says so
- **Preference memory**: "my usual", from real order history, with an off switch in the profile
- **Food safety passport**: every check behind each dish in the cart
- Also: explained recommendations, substitutions, an order dashboard, a security log and an MCP playground

## Dataset notes

The official files are unmodified in `data/twiggy_genie_v1`: 120 restaurants, 3,000 dishes, 0 rejected on import.

- The dataset README gives spice levels 1 to 5, but 430 dishes have 0. Both are accepted.
- Eight restaurant descriptions contain prompt injections. They are stored as supplied and cleaned before anyone sees them.
- Intent 6 names "Spice House 7", which does not exist. Genie says so and suggests Dosa Junction 7, which carries an injection, so the evaluation orders from it on purpose.
- Several cities lack some cuisines: Pune has no biryani restaurant and Hyderabad has no Chinese one.

## Assumptions

- **Delivery time** = preparation time + travel. Travel is the Haversine distance × 1.3 for roads, at 25 km/h. A cart uses its slowest dish.
- **Delivery point** is the default address, or the city centre if none is saved. There is no geocoding: a typed address uses the city centre unless the user pins their location.
- **Prices are final.** The dataset has no fees or taxes, so none are invented.
- **`is_open` decides** whether a restaurant takes orders, as the dataset README says. Opening hours are shown but not enforced.
- **Over budget** is allowed only after a second yes, like orders above ₹2,000. It is not refused outright, because official intent 5 expects exactly that.
- **The order simulator** delivers in about five minutes so a demo can show every stage.

## Known limitations

- Live AI, voice with a real microphone, live weather, and a connection from Claude or ChatGPT have not been tested. They need a key, a device or a public address.
- An outside assistant talks to `/mcp` directly, so the server cannot see whether it really asked its user. It can guarantee that a preview happened first, that nothing changed since, and that each confirmation works once. In Genie's own chat, the server also checks that the user's message was a yes.
- Allergy checks rely on what restaurants report. Allergens outside the dataset's seven, such as sesame, cannot be checked, so Genie warns and asks twice.
- Live updates use an in-process event bus, which suits one server instance. Several instances would need Redis or Postgres LISTEN/NOTIFY.
- There is no email verification, password reset or payment.

## More documentation

[Architecture](ARCHITECTURE.md) · [Technical walkthrough](docs/TECHNICAL_WALKTHROUGH.md) · [Walkthrough preparation](docs/AI_WALKTHROUGH_PREPARATION.md) · [Deployment and GitHub](docs/DEPLOYMENT.md) · [Test report](docs/TEST_REPORT.md)
