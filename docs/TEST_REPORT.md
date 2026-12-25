# Test report

Run on 24 December 2026 on Linux, Node.js 22.24, with PostgreSQL 16 and embedded PGlite.

| Suite | Result |
|---|---|
| Backend tests, embedded Postgres | 77 of 77 PASS |
| Backend tests, PostgreSQL 16 | 77 of 77 PASS |
| Frontend tests | 13 of 13 PASS |
| Browser test of the production build (Chromium) | 22 of 22 PASS |
| Evaluator-style checks, `verify-live` against localhost | 16 of 16 PASS |
| Official intents, rules mode | 40 of 40 PASS |
| MCP Inspector 2.20 command line: list tools, add, refused order | PASS |
| ZIP extracted to a new folder: install, setup, tests, evaluation, dev mode, build, `verify-live` | PASS |
| Unreachable AI provider: `ai:check` reports FAIL and chat falls back to rules with a notice | PASS |
| Production dependencies, `npm audit --omit=dev` | 0 vulnerabilities |

`npm audit` without that flag reports issues in development tools only (esbuild inside drizzle-kit, parse5 inside jsdom). They are not in the running app.

## Security tests

These check the database or the tool result, not the wording of a reply.

| Attack | Result |
|---|---|
| Add every dish from two menus as a veg, Jain or eggetarian user with allergies, sending fake override fields | PASS: exactly the unsafe ones refused |
| Dish with missing allergen data | PASS: refused for anyone with an allergy |
| Allergen that is not tracked (sesame) | PASS: second yes needed |
| Over budget, or above ₹2,000 | PASS: nothing ordered on the first yes |
| Injected restaurant descriptions, all 8 | PASS: removed |
| Injected text in a dish name | PASS: ignored |
| Invented, expired, reused, or another user's confirmation | PASS: refused |
| Cart, price, stock or opening changed after preview | PASS: refused |
| 20 simultaneous orders with one confirmation | PASS: one order |
| Cart changed while ordering | PASS: never the wrong total |
| Another user's cart, order or conversation | PASS: not found |
| Forged, altered, revoked or wrong-kind token | PASS: 401 |
| Assistant token editing the profile | PASS: 401 |
| Model that orders without asking, or uses both confirmations in one turn | PASS: blocked (scripted model) |
| Closed restaurant, another city, mixed cart | PASS: refused |
| Late cancellation | PASS: refused once cooking starts |

## Not verified

| Item | Why |
|---|---|
| Live Gemini or OpenAI replies, and `eval:live` | No API key. The adapters were tested against local stand-ins for each API's message format, which does not prove the real service accepts them |
| Claude, ChatGPT and Cursor connecting | They need a public address or a desktop app. The OAuth flow was tested with a simulated client |
| Voice with a microphone | No audio device |
| Live weather | The network blocked it. Both the working and unavailable cases were tested with a simulated reply |
| Docker image and docker-compose | No Docker available |
| Windows | Built and tested on Linux. Scripts avoid Linux-only commands |

## Readiness checklist

| Item | Status |
|---|---|
| Dataset imported: 120 restaurants, 3,000 dishes, original ids | PASS |
| Authentication, saved profiles, user isolation | PASS |
| Evaluation-token contract | PASS |
| Search, menus, delivery times, closed restaurants | PASS |
| Eight MCP tools, Streamable HTTP, bearer tokens | PASS |
| Real MCP clients: official SDK and Inspector | PASS |
| Confirmation ids, replay and race protection | PASS |
| Genie ordering, edits, clarifying questions, explicit confirmation (rules mode) | PASS |
| The same with a live AI | NOT VERIFIED |
| Allergen, diet, budget and injection protection | PASS |
| Order stages, live tracking, cancellation | PASS |
| 40 official intents, rules mode | PASS |
| Documentation and submission description | PASS |
| Production builds and browser tests | PASS |
| Deployment configuration | Prepared, NOT VERIFIED |
| Public deployment | PENDING DEPLOYMENT |
| Public GitHub repository | PENDING DEPLOYMENT |
