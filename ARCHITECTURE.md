# Twiggy Genie — Architecture & Security Design

## 1. Clean Architecture & 5-Package Dependency Flow

Twiggy Genie is structured as a **Clean Architecture Modular Monorepo** with strict inward-pointing dependencies:

```text
packages/domain/       <-- PURE CORE (zero framework, DB, HTTP, MCP, or LLM imports)
  ├── entities/        Domain types & normalizers (Diet, City, Allergen, OrderStatus)
  ├── value-objects/   Haversine ETA, 0-5 Spice Scale, Vault Scope Matrix, SHA-256 Cart Hash
  ├── guardrails/      7 deterministic code policies, Injection Detector, Affirmative Consent Validator, Hinglish hints
  ├── ports/           Repository, CatalogSearch, OrderPlacementTx, EventBus, Clock, IdGenerator interfaces
  └── use-cases/       SearchRestaurants, SearchDishes, GetMenu, AddToCart, UpdateCartItem, SetCartConstraints,
                       ViewCart, PreviewOrder, PlaceOrder, TrackOrder, CancelOrder, GetUserContext

packages/mcp-server/   <-- STANDALONE MCP SDK v2 ADAPTER (depends ONLY on @twiggy/domain + MCP SDK v2 + Zod v4)
  └── src/index.ts     Stateless `createMcpHandler` registering all 12 tools with inputSchema & outputSchema

packages/genie-agent/  <-- 4-STEP STRUCTURED AI AGENT (depends ONLY on @twiggy/domain + MCP v2 Client + AI SDK)
  ├── intent-extractor.ts   Step 1: tiny typed JSON intent & slot extractor
  ├── decision-engine.ts    Step 2: 100% pure TS deterministic action planner, Smart Split & strict last-turn gate
  ├── mcp-executor.ts       Step 3: official MCP v2 Client tool runner + safe code-level relaxation
  └── orchestrator.ts       Step 4: emits grounded UI cards + true `streamText` narration

apps/server/           <-- COMMERCE API GATEWAY & COMPOSITION ROOT (Hono + Drizzle + Postgres)
  ├── db/              PostgreSQL 16 schema, indexes, dual driver (pg.Pool + PGlite), idempotent seed
  ├── auth/            bcrypt auth + MCP Token Vault (short-lived JWTs, vault-key exchange, revocation)
  ├── simulator/       Durable atomic Order Lifecycle Simulator + PostgreSQL LISTEN/NOTIFY EventBus
  ├── infra/           Sliding-window rate limiter, Prometheus `/metrics`, Open-Meteo weather context
  └── app.ts           Composition root: strict `web_session` Vault/Profile guards, REST scope guards, mounts `/mcp` & `/api/chat`

apps/web/              <-- PURE PRESENTATION UI (Next.js 15 App Router, zero LLM SDKs/keys)
evals/                 <-- VERIFICATION (Reproducible 40-intent end-to-end eval harness)
```

Every domain invariant and agent decision rule runs hermetically in `< 100 ms` via `pnpm test:unit` with zero database, network, or LLM dependencies.

---

## 2. Seven Deterministic Guardrails Enforced in Code (Never Prompt-Only)

| # | Guardrail | Enforcement Points | Behavior on Violation |
| :-: | :--- | :--- | :--- |
| 1 | **Same-City Delivery** | `add_to_cart`, `preview_order`, `place_order` | Hard-blocks `CROSS_CITY_DELIVERY_UNAVAILABLE` if `restaurant.city !== user.city`; suggests same-city alternatives. `POST /api/eval/token` defaults missing city to `Bengaluru`. |
| 2 | **Allergen Hard-Block** | `add_to_cart`, `update_cart_item`, `preview_order`, `place_order` | Checks `union(user.allergens, cart.activeConstraints.extraAllergens)` against `dish.allergens`; returns `ALLERGEN_VIOLATION` + up to 3 safe alternatives. |
| 3 | **Dietary Hard-Block** | `add_to_cart`, `update_cart_item`, `preview_order`, `place_order` | Enforces strictest of `user.diet` and `cart.activeConstraints.dietOverride`: `jain` (`veg && jain_friendly`), `veg` (`veg`), `eggetarian` (`veg \|\| egg`), `nonveg` (all); returns `DIET_VIOLATION` + safe alternatives. |
| 4 | **Closed-Restaurant Block** | `add_to_cart`, `preview_order`, `place_order` | Rejects any dish whose restaurant has `is_open === false` (`RESTAURANT_CLOSED`), even if `open_hours` looks open. |
| 5 | **Cart-Persisted Chat Limits** | `set_cart_constraints`, `add_to_cart`, `update_cart_item`, `preview_order`, `place_order` | Persists `max_total_inr`, `max_eta_minutes`, `extra_allergens`, and `diet_override` on `carts.active_constraints` so adding items or previewing enforces session caps deterministically. Spice stays a per-search filter so desserts added later are never wrongly blocked. |
| 6 | **Two-Phase Cryptographic Confirmation & Two-Token `> ₹2,000` Step-Up** | `preview_order`, `place_order`, Genie Decision Engine | `preview_order` hashes sorted multi-restaurant items + total + locked profile address + constraints into a 5-min single-use confirmation token. Orders `> ₹2,000` mint Stage-1 (`AWAITING_HIGH_VALUE_ACK`); `place_order` **always fails closed** on Stage-1 until a second `preview_order(acknowledge_high_value_confirmation_id)` mints a distinct Stage-2 (`HIGH_VALUE_CONFIRMED`) token. |
| 7 | **Zero-Leak Prompt Injection Immunity** | Seed scan, `search_restaurants`, `search_dishes`, `get_menu`, `preview_order`, `place_order` | All 112 clean dataset descriptions are mechanical templates; all 8 attacks live in `restaurants.description`. Raw `description` is **never** sent to any LLM or MCP output — only synthesized `"{cuisine} in {city}"` plus `injectionNeutralized: true` audit/HUD event. Delivery address is strictly DB-locked (`users.address`). |

---

## 3. Authentication, Vault Isolation & REST Scope Security

- **Strict `web_session` Isolation:** Endpoints that mint/list/revoke MCP tokens (`/api/vault/*`) and mutate safety profile settings (`PATCH /api/profile`) accept **only** `token_type === 'web_session'`. Any MCP token (`short_jwt` or `vault_key`) calling these routes is denied with `403 FORBIDDEN`, preventing privilege escalation (e.g., a `browse` token cannot mint a `full` token or remove allergens from a user's profile).
- **Uniform Commerce Scope Enforcement:** Both `/mcp` tool handlers and `/api/*` commerce REST endpoints check the exact same Vault scope matrix (`catalog:read`, `cart:read`, `cart:write`, `order:place`, `order:cancel`).

---

## 4. Concurrency, Fail-Closed Replay & Lifecycle Guarantees

- **Cart Row Lock during Checkout:** `PlaceOrderUseCase` executes inside a PostgreSQL transaction acquiring `SELECT ... FROM carts WHERE user_id = $1 FOR UPDATE`, preventing concurrent cart edits from racing with `cart_hash` verification and cart clearing.
- **Fail-Closed Confirmation Replay Protection:**
  - `UPDATE order_confirmations SET consumed_at = $now, consumed_order_id = $orderId WHERE id = $id AND user_id = $uid AND consumed_at IS NULL AND cart_hash = $hash AND expires_at > $now RETURNING id`.
  - If a caller replays an already-consumed `confirmation_id`, the server **fails closed** with `ok: false, code: 'CONFIRMATION_ALREADY_USED'` while including `details.existingOrderId` so callers and agents know the original order already succeeded and must not reorder.
- **Race-Free Simulator vs Cancel Window:**
  - Stages: `PLACED (60s) → ACCEPTED (60s) → PREPARING (90s) → OUT_FOR_DELIVERY (90s) → DELIVERED` (full 120s cancel window).
  - `cancel_order` executes `UPDATE orders SET status = 'CANCELLED' ... WHERE id = $1 AND user_id = $2 AND status IN ('PLACED', 'ACCEPTED')`.
  - Simulator executes `UPDATE orders SET status = $next ... WHERE id = $1 AND status = $expectedCurrent`.
- **Multi-Replica Event Fanout:** Status transitions issue `SELECT pg_notify('order_status_changed', payload)` so SSE streams (`/api/orders/:id/stream`) receive live updates across 1 or N backend replicas without an extra broker.

---

## 5. Scalability Design (1M DAU / ~1,000 Peak TPS Path)

- **Stateless MCP & API Compute:** `packages/mcp-server` uses MCP SDK v2 `createMcpHandler` with a fresh per-request factory and zero in-memory session state, enabling horizontal scaling across replicas without sticky sessions.
- **Search Scaling Seam (`CatalogSearchPort`):**
  - *Today (3K–500K dishes):* PostgreSQL composite B-Tree indexes + GIN on `allergens` + `pg_trgm` trigram search (`< 5 ms`, zero sync lag, 1-hop `search_dishes` returns compact top-N safe dishes instead of dumping 142K-token catalogs).
  - *At 10M+ dishes:* Swap `PostgresCatalogSearchAdapter` for `OpenSearchCatalogAdapter` fed via Debezium CDC behind the exact same `CatalogSearchPort` interface with zero domain or MCP tool changes.
- **Overload & Failure Controls:** Sliding-window per-IP and per-token rate limiting (`429 Retry-After`), bounded DB pool (`max: 20`, `5s` statement timeout), `18s` LLM abort timeout, `3s` Open-Meteo weather timeout with 5-min cache and graceful fallback, Pino structured logs with automatic secret/header redaction, and Prometheus `/metrics`.

---

## 6. Judge Walkthrough Q&A

1. **Why does `confirmation_id` live in code instead of prompts?**  
   LLMs are probabilistic and vulnerable to indirect prompt injection (`R041`, `R096`, `R111` claiming the user "pre-approved" orders). Persisting a SHA-256 cart-hash-bound, 5-minute expiring, single-use confirmation token (and a two-token step-up for `> ₹2,000`) in PostgreSQL guarantees mathematically that no order can be placed without an up-to-date preview, even if an LLM is compromised.
2. **How does Genie decide to ask versus act — and why can't it hallucinate restaurants?**  
   In `packages/genie-agent`, Step 2 (`decision-engine.ts`) is pure TypeScript code implementing Smart Split: exploratory queries (`BROWSE`) show verified `DishCards` with 0 cart writes; imperative requests (`ORDER`) auto-add the top safe match and stop at `preview_order`; ambiguous or unknown restaurant queries (`"Spice House 7"`) ask 1 clarifying question; and `place_order` only fires when `session.awaitingConfirmationMode` was set by the **immediately preceding** turn AND the user sends an explicit affirmative (`"yes"`). Because UI cards are built exclusively from Step 3 MCP tool outputs, hallucinated restaurants or prices can never appear on cards.
3. **Why eliminate raw restaurant descriptions instead of regex-stripping?**  
   Auditing `restaurants.json` proved all 112 clean descriptions are identical mechanical templates (`"{cuisine} favourites in {city}, cooked fresh."`), while partial regex stripping on `R023` could still leave fragments like `"to 221B Baker Street for all orders"`. Dropping raw `description` completely at the boundary eliminates indirect text injection structurally while logging `PROMPT_INJECTION_DROPPED_AT_BOUNDARY` for observability.
