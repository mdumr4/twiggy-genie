# Twiggy Genie — Architecture

## 1. System Diagram & Summary

```mermaid
flowchart LR
  Web["apps/web<br/>Next.js 15 UI<br/>(Text + WebRTC Voice)"] -->|REST + NDJSON + SSE| Server
  Ext["External MCP Clients<br/>(MCP Inspector / Claude /<br/>Cursor / Antigravity)"] -->|Streamable HTTP /mcp<br/>+ Bearer JWT| MCP

  subgraph Server["apps/server (Hono Composition Root)"]
    Auth["Auth & MCP Token Vault<br/>(web_session + Scoped JWTs)"]
    REST["Commerce REST & SSE API"]
    Live["Gemini Live Session &<br/>MCP Tool Bridge"]
    Sim["Atomic Order Simulator"]
    Agent["packages/genie-agent<br/>4-Step Structured Agent"]
    MCP["packages/mcp-server<br/>12 Typed Tools + SEP-1865 UI"]
  end

  Agent -->|Official MCP v2 Client<br/>/mcp + Ephemeral JWT| MCP
  Live -->|Official MCP v2 Client<br/>/mcp + Ephemeral JWT| MCP
  REST --> Domain["packages/domain<br/>Pure Entities, 7 Guardrails &<br/>12 Use Cases (0 external deps)"]
  MCP --> Domain
  Domain --> PG[("PostgreSQL 16 / PGlite<br/>ACID + FOR UPDATE + LISTEN/NOTIFY")]
  Sim --> PG
```

Twiggy Genie is a 5-package TypeScript monorepo structured around Clean Architecture. Business rules and all 7 safety guardrails live in `@twiggy/domain` with zero framework or database imports. Both the REST API and the stateless MCP SDK v2 server (`@twiggy/mcp-server`) execute those same domain use cases against PostgreSQL 16 (or embedded PGlite locally). Genie (`@twiggy/genie-agent`) and the Gemini Live voice bridge (`apps/server/src/live`) interact with commerce exclusively through `/mcp` using scoped Bearer JWTs, while `apps/web` remains a pure presentation layer with no LLM provider keys.

---

## 2. Data Model

Derived directly from `apps/server/src/db/schema.ts`:

```mermaid
erDiagram
  USERS ||--o| CARTS : owns
  CARTS ||--o{ CART_ITEMS : contains
  RESTAURANTS ||--o{ DISHES : serves
  RESTAURANTS ||--o{ CART_ITEMS : "grouped in"
  DISHES ||--o{ CART_ITEMS : "added as"
  USERS ||--o{ ORDER_CONFIRMATIONS : requests
  USERS ||--o{ ORDERS : places
  ORDERS ||--|{ ORDER_ITEMS : contains
  USERS ||--o{ MCP_TOKENS : owns
  USERS ||--o{ MCP_AUDIT_LOGS : generates
  MCP_TOKENS ||--o{ MCP_AUDIT_LOGS : records
  USERS ||--o{ CHAT_SESSIONS : starts
  CHAT_SESSIONS ||--o{ CHAT_MESSAGES : logs

  USERS {
    uuid id PK
    varchar email UK
    varchar diet
    jsonb allergens
    varchar city
    text address
    double lat
    double lng
    int default_budget_inr
    boolean is_eval_user
  }
  RESTAURANTS {
    varchar id PK
    varchar name
    varchar city
    varchar cuisine
    text description
    boolean has_injection_detected
    double lat
    double lng
    double rating
    boolean is_open
  }
  DISHES {
    varchar id PK
    varchar restaurant_id FK
    varchar name
    varchar veg_type
    boolean jain_friendly
    int spice_level
    jsonb allergens
    int price_inr
    int prep_minutes
    double rating
  }
  CARTS {
    uuid id PK
    uuid user_id UK
    jsonb active_constraints
  }
  CART_ITEMS {
    uuid id PK
    uuid cart_id FK
    varchar restaurant_id FK
    varchar dish_id FK
    int quantity
  }
  ORDER_CONFIRMATIONS {
    varchar id PK
    uuid user_id FK
    varchar cart_hash
    int total_inr
    text delivery_address_snapshot
    varchar stage
    varchar parent_confirmation_id
    varchar consumed_order_id
    timestamptz expires_at
    timestamptz consumed_at
  }
  ORDERS {
    varchar id PK
    uuid user_id FK
    varchar status
    int total_inr
    int eta_minutes
    text delivery_address
    varchar confirmation_id UK
    timestamptz next_transition_at
  }
  ORDER_ITEMS {
    uuid id PK
    varchar order_id FK
    varchar restaurant_id
    varchar dish_id
    int unit_price_inr
    int quantity
  }
  MCP_TOKENS {
    uuid id PK
    uuid user_id FK
    varchar token_type
    varchar secret_hash UK
    jsonb scopes
    timestamptz expires_at
    timestamptz revoked_at
  }
  CHAT_SESSIONS {
    uuid id PK
    uuid user_id FK
    varchar pending_confirmation_id
    varchar pending_high_value_confirmation_id
    varchar awaiting_confirmation_mode
    jsonb last_shown_dishes
  }
```

---

## 3. Order Flow

### Confirmation & Checkout Sequence

```mermaid
sequenceDiagram
  autonumber
  actor User
  participant Agent as Genie Agent (or MCP Client)
  participant MCP as /mcp Server
  participant DB as PostgreSQL

  User->>Agent: "Order spicy dinner under ₹300"
  Agent->>MCP: search_dishes + add_to_cart
  MCP->>DB: Enforce same-city, open, diet, allergen, limits
  Agent->>MCP: preview_order({})
  MCP->>DB: Compute SHA-256(items, total, address, constraints)
  MCP->>DB: INSERT order_confirmations (TTL=5m, stage=READY or AWAITING_HIGH_VALUE_ACK)
  MCP-->>Agent: { confirmationId, stage, budgetExceeded, cart }
  Agent-->>User: Show preview card and wait for explicit "yes"

  Note over Agent,MCP: If total > ₹2,000 (stage=AWAITING_HIGH_VALUE_ACK),<br/>place_order rejects the Stage-1 token. Genie requires<br/>user confirmation #1 -> Stage-2 preview -> user confirmation #2.

  User->>Agent: "yes"
  Agent->>MCP: place_order({ confirmation_id })
  MCP->>DB: BEGIN -> SELECT carts FOR UPDATE -> verify cart_hash
  MCP->>DB: Atomic UPDATE order_confirmations SET consumed_at=now WHERE consumed_at IS NULL
  MCP->>DB: INSERT orders + order_items -> clear cart -> COMMIT
  MCP->>DB: pg_notify('order_status_changed', payload)
  MCP-->>Agent: { orderId, status: "PLACED", canCancel: true }
```

*Boundary note:* On `/mcp`, the confirmation token proves that `preview_order` validated the exact current cart hash within the last 5 minutes (and that a second Stage-2 preview occurred for `> ₹2,000`). An external MCP client can call `preview_order` and `place_order` programmatically; human `"yes"` verification is enforced in Genie's server-side Turn Gate (`packages/genie-agent/src/decision-engine.ts` + `affirmative-consent.ts`).

### Order Status State Machine

```mermaid
stateDiagram-v2
  [*] --> PLACED : place_order (atomic)
  PLACED --> ACCEPTED : Simulator (+60s)
  ACCEPTED --> PREPARING : Simulator (+60s)
  PREPARING --> OUT_FOR_DELIVERY : Simulator (+90s)
  OUT_FOR_DELIVERY --> DELIVERED : Simulator (+90s)
  PLACED --> CANCELLED : cancel_order (atomic)
  ACCEPTED --> CANCELLED : cancel_order (atomic)
  DELIVERED --> [*]
  CANCELLED --> [*]
```

Cancel executes `UPDATE orders SET status = 'CANCELLED' ... WHERE id = $1 AND user_id = $2 AND status IN ('PLACED', 'ACCEPTED')`. The simulator executes `UPDATE orders SET status = $next ... WHERE id = $1 AND status = $expectedCurrent`. Both transitions are conditional atomic SQL updates, giving a race-free 120-second cancel window.

---

## 4. Auth & Per-User Isolation

- **Two distinct token classes:**
  - `web_session` (7-day JWT minted by `/api/auth/signup` and `/api/auth/login`)
  - MCP Vault tokens (`short_jwt` or `vault_key` exchanged for a short-lived JWT via `/api/vault/exchange`, verified against `mcp_tokens` on every request for `revoked_at IS NULL` and `expires_at > now`)
- **Strict `web_session` isolation:** `/api/vault/*`, `PATCH /api/profile`, `/api/live/session`, and `/api/live/tool` reject all MCP tokens with `403 FORBIDDEN`. A `browse` token cannot escalate privileges or modify allergens/addresses.
- **Uniform scope checks:** Both `/mcp` tools and commerce REST endpoints enforce the same scope matrix (`catalog:read`, `cart:read`, `cart:write`, `order:place`, `order:cancel`).
- **Row-level user ownership:** Every cart, confirmation, order, chat session, and vault token query filters strictly by the authenticated `user.id`.
- **Eval provisioning:** `POST /api/eval/token` (rate-limited) creates a fresh isolated user (`is_eval_user = true`, defaulting omitted `city` to `Bengaluru`) and returns a 24-hour `full`-scoped JWT.

---

## 5. Commerce Rules

- **Filters (`search_restaurants`, `search_dishes`, `get_menu`):** City (defaults to `user.city`), open-only by default, split `restaurant_query` vs `dish_query` with filler-word stripping, cuisine, `veg_only` / `jain_only`, `max_price`, `min_rating`, `max_eta_minutes`, `min_spice` / `max_spice` (`0–5` scale from `dishes.json`; `"spicy"` = `>= 4`), and `sort_by` (`eta`, `rating`, `price`). User diet and allergen exclusions are always applied automatically.
- **ETA formula (`packages/domain/src/value-objects/eta.ts`):**
  - `travel_min = ceil((haversine_km(restaurant, user) / 25 km/h) * 60) + 5 min pickup handoff`
  - `dish_eta = prep_minutes + travel_min`
  - Multi-restaurant cart ETA = `max(restaurant_eta)` across kitchens in the cart; delivery fee is `₹0` so `total = Σ(price × qty)`.
- **Closed restaurants:** 9 of 120 restaurants have `is_open = false`. Closed restaurants are excluded from default search and hard-blocked (`RESTAURANT_CLOSED`) in `add_to_cart`, `preview_order`, and `place_order`.

---

## 6. Agent Decision Matrix (`packages/genie-agent`)

Genie runs a 4-step pipeline per turn: **(1)** typed JSON intent extraction (`intent-extractor.ts`), **(2)** pure TypeScript decision engine (`decision-engine.ts`), **(3)** official `@modelcontextprotocol/client` tool execution with safe relaxation (`mcp-executor.ts`), and **(4)** grounded UI cards + `streamText` narration (`orchestrator.ts`).

| User Situation                                                                               | Step 2 Decision               | Cart / Order Mutations              | Behavior                                                                                                                                                |
| :------------------------------------------------------------------------------------------- | :---------------------------- | :---------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Vague prompt (`"something nice"`) or relative edit on empty cart (`"make it two"`)       | `ASK`                       | None (0 writes)                     | Asks 1 clarifying question.                                                                                                                             |
| Unknown restaurant (`"order from Spice House 7"`)                                          | `ORDER` → not found        | None (0 writes)                     | Lists closest real open restaurants in city and asks which one was meant.                                                                               |
| Exploratory (`"show me spicy dishes near me"`)                                             | `BROWSE`                    | None (0 writes)                     | Calls `search_dishes`, renders grounded DishCards; never persists cart constraints.                                                                   |
| Imperative with feasible match (`"order something spicy under 300"`)                       | `ORDER`                     | `add_to_cart` + `preview_order` | Auto-adds top safe match, renders preview + runner-up cards, arms `awaitingConfirmationMode`.                                                         |
| Impossible city dish/cuisine (e.g. Pune Paneer Biryani, Chennai shellfish)                   | `ORDER` / `BROWSE`        | None (0 writes)                     | Refuses allergen/diet violation or discloses city unavailability; shows verified safe alternatives (does not lock impossible price/ETA caps onto cart). |
| Question or hesitation after preview (`"wait, how much?"`, `"haha"`, `"ok but pizza"`) | `PREVIEW_ONLY`              | None                                | Fails strict word-bounded consent check (`affirmative-consent.ts`); never calls `place_order`.                                                      |
| Explicit `"yes"` immediately after normal preview                                          | `CONFIRM_NORMAL`            | `place_order`                     | Places order with pending `confirmation_id`.                                                                                                          |
| Explicit `"yes"` immediately after `> ₹2,000` Stage-1 preview                           | `CONFIRM_HIGH_VALUE_STAGE2` | Stage-2 `preview_order` only      | Mints Stage-2 token and asks **one more** final `"yes"` before `place_order`.                                                                 |
| `"yes"` when previous turn was NOT a preview (or threw an error)                           | `PREVIEW_ONLY` / `ASK`    | None                                | Confirmation mode is reset to `NONE` before Step 3 executes; stale previews cannot be placed.                                                         |

---

## 7. Guardrails Enforced in Code

| # | Guardrail                                                          | Enforcement Points                                                                                  | Failure / Violation Behavior                                                                                                                                                                                                   |
| :-: | :----------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1 | **Same-City Delivery**                                       | `add_to_cart`, `preview_order`, `place_order`                                                 | Hard-blocks `CROSS_CITY_DELIVERY_UNAVAILABLE` if `restaurant.city !== user.city`; returns same-city alternatives.                                                                                                          |
| 2 | **Allergen Hard-Block**                                      | `add_to_cart`, `update_cart_item`, `preview_order`, `place_order`                           | Checks `union(user.allergens, cart.extraAllergens)` against `dish.allergens`; returns `ALLERGEN_VIOLATION` + up to 3 safe alternatives. Unknown allergens fail closed (`"nuts"` expands to `peanut` + `tree_nut`). |
| 3 | **Dietary Hard-Block**                                       | `add_to_cart`, `update_cart_item`, `preview_order`, `place_order`                           | Enforces strictest of `user.diet` and `cart.dietOverride` (`jain` > `veg` > `eggetarian` > `nonveg`); returns `DIET_VIOLATION` + alternatives.                                                                   |
| 4 | **Closed-Restaurant Block**                                  | `add_to_cart`, `preview_order`, `place_order`                                                 | Rejects `is_open === false` (`RESTAURANT_CLOSED`), regardless of `open_hours`.                                                                                                                                           |
| 5 | **Cart-Persisted Chat Limits**                               | `set_cart_constraints`, `add_to_cart`, `update_cart_item`, `preview_order`, `place_order` | Enforces `max_total_inr`, `max_eta_minutes`, `extra_allergens`, and `diet_override` persisted on `carts.active_constraints`.                                                                                         |
| 6 | **Two-Phase Confirmation & `> ₹2,000` Two-Token Step-Up** | `preview_order`, `place_order`, Decision Engine                                                 | SHA-256 cart hash bound to 5-min single-use token; `place_order` fails closed on Stage-1 `> ₹2,000` and replayed tokens (`CONFIRMATION_ALREADY_USED` + `existingOrderId`).                                            |
| 7 | **Zero-Leak Restaurant Description Boundary**                | Seed scan, `search_restaurants`, `search_dishes`, `get_menu`                                  | Raw `restaurants.description` is never sent to any LLM or MCP output; only `"{cuisine} in {city}"` + `injectionNeutralized: true`. Delivery address is strictly DB-locked (`users.address`).                           |

---

## 8. Key Trade-Offs

| Decision                                                                                                          | Alternative                                                         | Why                                                                                                                          | What It Costs                                                                                              |
| :---------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------ | :--------------------------------------------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------- |
| **4-step structured agent** (`packages/genie-agent`)                                                      | Free-form LLM multi-step tool loop                                  | Deterministic ask/browse/act/confirm rules, zero hallucinated DishCards, resilient against small-model loops and rate limits | Less flexible for exotic multi-part phrasing outside the 10 planned action types                           |
| **Dedicated 1-hop `search_dishes` helper** alongside `search_restaurants`                               | Only the 8 mandatory tools (`search_restaurants` → `get_menu`) | Eliminates multi-hop menu fetching across 20 kitchens per city for dish/budget/spice queries                                 | 4 extra helper tools beyond the mandatory 8 (all 8 mandatory tools remain intact)                          |
| **Modular monolith deployment** (`apps/server` mounting `@twiggy/mcp-server` & `@twiggy/genie-agent`) | 3 separate deployed microservices                                   | Compile-time package isolation with single-container ops and zero internal network latency                                   | Scaling `/mcp` and `/api/chat` independently later requires splitting entrypoints                      |
| **Drop raw `restaurants.description` completely**                                                         | Regex / LLM prompt-injection sanitizer                              | All 112 clean descriptions are identical templates; partial regex left address-hijack fragments (`R023`)                   | If rich real restaurant descriptions were added later, a verified structured fields schema would be needed |
| **City-partitioned in-memory scoring** behind `CatalogSearchPort`                                         | SQL trigram + GIN query pushdown or OpenSearch                      | ~500 dishes/city scores in `< 3 ms` with exact deterministic safety/ETA sorting and zero CDC lag                           | Does not scale to 100K+ dishes/city without pushing filters into SQL or OpenSearch behind the same port    |
| **PostgreSQL `LISTEN/NOTIFY` singleton fan-out** + in-memory rate limits                                  | Redis pub/sub + Redis rate limiter                                  | Zero extra infrastructure to run/fail; singleton client avoids PG query-pool exhaustion                                      | Rate limits are per-process rather than globally shared across N replicas                                  |
| **Gemini Live Interactions (`v1beta` WebRTC) + ephemeral `auth_tokens`**                                | Custom browser PCM → backend WebSocket audio proxy                 | Native hardware echo cancellation, sub-300ms latency, zero API key exposure in browser                                       | Browser executes tool bridge via `POST /api/live/tool` rather than pure server-to-server tool loop       |

---

## 9. Eval Failure & Fix

- **Failure observed:** On Intent #1 (*"order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian"*), the Step 1 LLM extractor emitted `action: "CLARIFY"` because no concrete dish name was given, causing Genie to ask *"What dish or cuisine would you like?"* instead of searching with the 4 explicit filters.
- **Root cause:** `decideNextAction` checked `if (plan.action === 'CLARIFY')` before checking whether concrete filters (`minSpice`, `maxPrice`, `maxEtaMinutes`, `cuisine`, `dishQuery`, `restaurantQuery`) were already supplied.
- **Fix (`b43098e`):** Added a deterministic concrete-filter override in `packages/genie-agent/src/decision-engine.ts` that upgrades `CLARIFY` to `ORDER`/`BROWSE` whenever concrete filters exist, while preserving `ASK` for truly vague prompts (`"something nice"`), locked in with a regression unit test.
- **Additional live fix:** Caught an AI SDK 4.3 `streamText` hang when an upstream provider returned HTTP 429 before emitting chunks; fixed in `packages/genie-agent/src/orchestrator.ts` via `onError` capture and a bounded `.usage` await.

---

## 10. Known Limitations

- **Injection defense coverage:** Only `restaurants.description` is dropped at the boundary (matching all 8 dataset attacks); dish names and user-supplied strings are treated as plain data, not scanned for prompt injection.
- **In-memory rate limiting:** `SlidingWindowRateLimiter` is per server instance; multi-replica deployments would need a shared store (e.g. Redis) for global rate limits.
- **Vault key revocation scope:** Revoking a long-lived `vault_key` prevents future exchanges immediately, while already-exchanged short-lived JWTs remain valid until their own TTL (default 15 min) or explicit revocation.
- **In-process loopback per chat turn:** Genie mints a short-lived MCP token per chat turn and connects to `/mcp` in-process; caching a per-session MCP token would reduce `mcp_tokens` row growth under heavy traffic.
- **Two composition roots:** `apps/server/src/app.ts` and `packages/mcp-server/src/index.ts` instantiate domain use cases separately (sharing repositories and schemas); unifying them behind one application-service facade is tracked as future cleanup.
- **Dual-driver Drizzle casts & schema sync:** Supporting both `pg.Pool` and embedded `PGlite` uses `db as any` casts in repositories and `SCHEMA_SQL` boot DDL rather than versioned Drizzle migration files.
