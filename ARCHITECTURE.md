# Architecture

One Node.js server answers everything on one domain: the website, the REST API and the MCP endpoint.

```mermaid
flowchart LR
  B[Browser] -->|cookie| R[REST API and chat]
  C[Claude, ChatGPT, Cursor, evaluator] -->|bearer token| H["/mcp"]
  R --> G[Genie agent]
  G -->|MCP client, in memory| T[8 MCP tools]
  H --> T
  G -.->|optional| L[Gemini or OpenAI]
  T --> S[Commerce services and guardrails]
  R --> S
  S --> P[(PostgreSQL)]
  Z[Order simulator] --> P
```

The point of the design is that **every path meets at the same commerce services**. The web pages, Genie and outside assistants cannot reach the database any other way, so a rule written once applies to all of them.

## Modules

| Folder in `apps/api/src` | Responsibility |
|---|---|
| `auth/` | Passwords, tokens, profiles, addresses, OAuth for AI apps |
| `commerce/` | Catalogue, cart, orders, simulator, group orders, insights |
| `guardrails/` | `safety.ts` decides whether a person may eat a dish. `untrusted.ts` cleans restaurant text |
| `mcp/` | Tool definitions, typed schemas, HTTP transport |
| `genie/` | Language understanding, rules agent, language-model agent, provider adapters, chat endpoint |
| `evals/` | The 40-intent evaluation |
| `db/` | Schema, connection, dataset importer |
| `lib/` | Errors, geography, ids, events, audit log, rate limits |

`apps/web` is a Next.js app exported as static files. It has no server code and no secrets.

## Decisions

| Decision | Why | Cost |
|---|---|---|
| One server for site, API and MCP | `/mcp` and `/api/eval/token` sit on the live link's own domain. No CORS or cross-site cookies. One thing to keep running | They cannot be scaled separately |
| Drizzle ORM, not Prisma | The brief recommended Prisma but did not require it. Prisma's migration tool downloads an engine that the build environment blocked, so it could not have been tested. Drizzle is plain TypeScript and SQL files | Less common than Prisma |
| Embedded Postgres (PGlite) by default | Runs after `npm ci` with no Docker. It is real Postgres, so the same SQL and migrations work on a server | One process at a time, local use only |
| Stateless MCP | Each request is authenticated by itself. A restart never breaks a client | No server-initiated messages |
| Genie uses an in-memory MCP link | Same protocol, schemas and tools as outside clients, without a network hop to itself | None observed |
| Rules mode beside the AI | Works without a key, gives a repeatable evaluation, and covers provider outages | Two agents to maintain |
| Order status worked out from time | Correct after the server sleeps or restarts | Fixed timings |

## Data model

```mermaid
erDiagram
  users ||--o{ addresses : has
  users ||--o{ sessions : "holds tokens"
  users ||--|| carts : owns
  users ||--o{ orders : places
  users ||--o{ conversations : has
  carts ||--o{ cart_items : contains
  carts ||--o{ confirmations : "previewed as"
  carts ||--o{ group_orders : "shared as"
  confirmations ||--o| orders : "used once by"
  restaurants ||--o{ dishes : serves
  dishes ||--o{ cart_items : in
  orders ||--o{ order_items : contains
  orders ||--o{ order_events : timeline
  conversations ||--o{ messages : contains
```

Also `audit_logs`, `oauth_clients` and `oauth_codes`. The schema is in `apps/api/src/db/schema.ts`, and the SQL is in `apps/api/drizzle`.

Constraints that matter for safety:
- `orders.confirmation_id` is unique, so the database refuses a second order from one confirmation.
- `carts.user_id` is unique, so a user has one cart and one lock.
- `order_events (order_id, status)` is unique, so a stage is recorded once.

## How an order is placed

1. `preview_order` locks the cart, checks every rule, and creates a random id. It stores only the id's SHA-256 hash, with the user, cart, cart **version**, total and expiry.
2. The user says yes.
3. `place_order` runs one transaction: lock the cart, lock the confirmation, check owner, unused, not expired, same version and same total. Then it checks every rule again on fresh rows.
4. If the total is above ₹2,000 or over budget, or an allergy cannot be checked, it stops and returns a second id. Nothing is ordered yet.
5. Otherwise it marks the confirmation used, writes the order and empties the cart, all together or not at all.

## Security

| Threat | Defence | Where |
|---|---|---|
| AI orders on its own | Needs a preview id. In Genie, also needs a plain yes to a preview shown in the previous reply | `commerce/orders.ts`, `genie/session.ts` |
| Replay, double click, races | Row locks, single use, unique index | `placeOrder` |
| Cart changed after preview | Version number, checked at placement | `bumpCart`, `placeOrder` |
| Reading another user's data | No tool takes a user id. Every query filters by the token's user | `mcp/server.ts` |
| Diet or allergy bypass | Checked when adding, previewing and placing | `guardrails/safety.ts` |
| Assistant edits the profile that protects the user | Assistant tokens are refused by the profile API | `requireUser` |
| Prompt injection | Rules read typed columns, never text. Descriptions are also cleaned, and the address comes only from the profile | `guardrails/` |
| Stolen or old tokens | Signed, expiring and revocable. Refresh tokens work once | `auth/tokens.ts`, `auth/oauth.ts` |
| Password leaks | bcrypt, equal timing for unknown emails, httpOnly cookies | `auth/routes.ts` |
| Price or quantity tampering | Prices are never accepted from a client. Quantities are whole numbers from 1 to 50 | `changeItem` |
