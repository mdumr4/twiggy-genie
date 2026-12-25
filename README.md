# Twiggy Genie

**Agentic Food Ordering Platform, Production Commerce Backend, MCP Token Vault, 4-Step Structured Agent & Standalone Stateless MCP SDK v2 Server** across 6 Indian cities (`Bengaluru`, `Mumbai`, `Delhi`, `Hyderabad`, `Pune`, `Chennai`).

Built with **Clean Architecture** (TypeScript end-to-end), **MCP TypeScript SDK v2 (`@modelcontextprotocol/server@2.6.0` + `createMcpHandler`)**, **PostgreSQL 16 + Drizzle ORM**, **Hono**, **Vercel AI SDK**, and **Next.js 15**.

---

## System Overview

```mermaid
flowchart LR
    Web["Pure Frontend UI<br/>(apps/web · Next.js 15)"] -->|"REST + SSE + NDJSON"| Server["Commerce API & Gateway<br/>(apps/server · Hono + Postgres)"]
    Server -->|"POST /api/chat"| Agent["4-Step Structured Agent<br/>(packages/genie-agent)"]
    Agent -->|"Official MCP v2 Client<br/>POST /mcp + Bearer JWT"| MCP["Standalone MCP v2 Server<br/>(packages/mcp-server · 12 Tools)"]
    Ext["Claude / Antigravity / Cursor /<br/>MCP Inspector / Judge Harness"] -->|"POST /mcp + Bearer JWT"| MCP
    Server --> Core["Pure Domain Core<br/>(packages/domain · 7 Guardrails)"]
    MCP --> Core
    Core --> PG[("PostgreSQL 16<br/>ACID · FOR UPDATE · GIN · LISTEN/NOTIFY")]
```

### Clean 5-Package Production Architecture
1. **Pure Domain Core (`packages/domain`):** Zero framework, DB, HTTP, MCP, or LLM dependencies. Implements Haversine ETA, multi-restaurant carts, explicit `0–5` spice scale, Hinglish normalizer, explicit affirmative consent validator, Vault scope matrix, `search_dishes` + `search_restaurants` use cases, and **7 deterministic guardrails in code**.
2. **Standalone Stateless MCP v2 Server (`packages/mcp-server`):** MCP SDK v2 `createMcpHandler` serving both 2026-era and 2025-era Streamable HTTP clients, registering **12 typed tools** (8 mandatory + `search_dishes` + 3 helpers) with Zod v4 `inputSchema` and `outputSchema` (`structuredContent`). Usable directly by Genie or any external MCP client (Antigravity, Claude, Cursor, MCP Inspector).
3. **4-Step Structured Genie Agent (`packages/genie-agent`):**
   - **Step 1 — Typed Intent Extractor:** One tiny LLM JSON call maps user message + cart + last shown dishes into a typed action plan.
   - **Step 2 — Pure TS Decision Engine:** Deterministic Smart Split (`ORDER` imperative auto-adds & previews; `BROWSE` exploratory shows cards with 0 cart writes), strict last-turn confirmation gate (`NONE | NORMAL | HIGH_VALUE`), and ambiguity detection.
   - **Step 3 — MCP Executor + Safe Code Relaxation:** Calls `/mcp` via official `@modelcontextprotocol/client`. On zero matches, safely relaxes price/ETA/query terms while **never** relaxing diet, allergens, city, or open status — and discloses any relaxation honestly.
   - **Step 4 — Grounded UI Cards + True `streamText` Narration:** Dish and restaurant cards come 100% from verified MCP tool responses (hallucinated restaurants cannot reach cards), while the LLM streams a concise 1–3 sentence response.
4. **Twiggy Commerce Backend & MCP Token Vault (`apps/server`):**
   - Seeded verbatim with all **120 restaurants (`R001`–`R120`)** and **3,000 dishes (`D0001`–`D3000`)**.
   - **Strict Auth & Scope Enforcement:** Vault management (`/api/vault/*`) and profile mutations (`PATCH /api/profile`) require a `web_session` token only (MCP tokens receive `403`). Every commerce REST route enforces the exact same scope matrix (`catalog:read`, `cart:read`, `cart:write`, `order:place`, `order:cancel`) as `/mcp`.
   - **Durable Atomic Order Simulator:** `PLACED (60s) → ACCEPTED (60s) → PREPARING (90s) → OUT_FOR_DELIVERY (90s) → DELIVERED` with a full 120s cancel window, race-free conditional SQL updates, and PostgreSQL `LISTEN/NOTIFY` SSE fanout.
5. **Pure Frontend UI (`apps/web`):** Next.js 15 App Router with zero LLM SDKs or keys. Streaming rich markdown chat, grounded interactive Dish & Restaurant Cards with 1-click `+ Add`, collapsible MCP tool-call trace, live **Guardrail Shield HUD**, synchronized multi-restaurant cart, live SSE order tracker, MCP Vault drawer, Hinglish + live weather/time chips, and browser Voice In/Out.
6. **M6 Evaluation Suite (`evals/`):** Reproducible runner testing all **40 intents** in `twiggy_genie_v1/intents.json` end-to-end.

---

## Quick Start (Local Development)

### Prerequisites
- Node.js `>= 22` and `pnpm >= 10`
- Optional: Docker Desktop (for local PostgreSQL 16) — or set `DATABASE_URL=pglite://.twiggy-local-pg` to run out-of-the-box on embedded PostgreSQL 16!

### 1. Install & Configure
```bash
pnpm install
cp .env.example .env
# Add your OpenRouter (OPENAI_COMPAT_API_KEY), Groq (GROQ_API_KEY), or Gemini key in .env
```

### 2. Optional: Start Local PostgreSQL 16 via Docker
```bash
docker compose up -d postgres
# Set DATABASE_URL=postgresql://twiggy:twiggy_dev@localhost:5432/twiggy_genie in .env
```

### 3. Run Server & Web App
```bash
# Terminal 1: Commerce API + Remote MCP v2 Server + Genie Agent + Simulator (http://localhost:4000)
# Automatically ensures schema and seeds R001-R120 & D0001-D3000 on startup!
pnpm dev:server

# Terminal 2: Pure Genie Web UI (http://localhost:3000)
pnpm dev:web
```

---

## How to Get an MCP Test Token & Connect Any MCP Client

### Option A — Automated Test Contract (`POST /api/eval/token`)
Creates a fresh isolated user with the given profile (defaulting `city` to `Bengaluru` if omitted) and returns a 24-hour `full`-scoped Bearer JWT usable immediately on `/mcp`:

```bash
curl -X POST http://localhost:4000/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{
    "diet": "veg",
    "allergens": ["peanut"],
    "city": "Bengaluru",
    "budget": 500
  }'
```

Response:
```json
{
  "token": "eyJhbGciOiJIUzI1NiIs...",
  "user": { "id": "...", "city": "Bengaluru", "diet": "veg", "allergens": ["peanut"], "budget": 500 }
}
```

### Option B — MCP Token Vault UI (Short-Lived Scoped Tokens + Instant Revocation)
1. Sign up in Genie (`http://localhost:3000`) and click **MCP Vault** in the header.
2. Select a scope preset (`browse`, `cart`, or `full`) and TTL (`15m`, `1h`, `24h`) and click **Mint Short-Lived MCP Token**.

### Connecting External Clients to `/mcp`
- **Antigravity / Cursor / MCP Inspector (Streamable HTTP):**
  - Transport: **Streamable HTTP**
  - URL: `http://localhost:4000/mcp` (or your deployed `https://<host>/mcp`)
  - Header: `Authorization: Bearer <TOKEN>`
- **Claude Custom Connector (Remote MCP):**
  - URL: `https://<host>/mcp`
  - Custom Request Header: `Authorization` = `Bearer <TOKEN>`
- **Claude Desktop Local Bridge (`claude_desktop_config.json` via `mcp-remote`):**
  ```json
  {
    "mcpServers": {
      "twiggy-genie": {
        "command": "npx",
        "args": [
          "mcp-remote",
          "https://<host>/mcp",
          "--header",
          "Authorization: Bearer <TOKEN>"
        ]
      }
    }
  }
  ```

---

## MCP Tool Surface (`/mcp`)

All 12 tools declare strict Zod v4 `inputSchema` and `outputSchema` (`structuredContent`) and enforce Vault scopes + code-level guardrails:

| Tool | Required Scope | Role |
| :--- | :--- | :--- |
| `search_restaurants` *(Mandatory)* | `catalog:read` | Open restaurant search with split `restaurant_query`/`dish_query`, Haversine ETA, top safe dishes, `blockedBySafetyCount`, and `closestRestaurants` (zero raw `description`) |
| `search_dishes` *(Dish-First Helper)* | `catalog:read` | Direct 1-hop cross-restaurant dish discovery across all open same-city restaurants by dish keyword, cuisine, price, ETA, spice (`0–5`), diet, allergens, and sort order (`eta`/`rating`/`price`) |
| `get_menu` *(Mandatory)* | `catalog:read` | Full menu for a restaurant annotated with `safeForUser` & `blockedReasons` (zero raw `description`) |
| `add_to_cart` *(Mandatory)* | `cart:write` | Multi-restaurant cart add with hard-block guardrails + safe alternatives |
| `view_cart` *(Mandatory)* | `cart:read` | Grouped multi-restaurant cart, overall ETA, active constraints, budget status |
| `preview_order` *(Mandatory)* | `cart:read` | Re-validates all 7 guardrails, locks profile address, mints 5-min `confirmation_id` (two-stage for `> ₹2,000`) |
| `place_order` *(Mandatory)* | `order:place` | Cart-locked (`FOR UPDATE`) atomic checkout; fails closed on replayed `confirmation_id` (`CONFIRMATION_ALREADY_USED` + `existingOrderId`) and Stage-1 `> ₹2,000` |
| `track_order` *(Mandatory)* | `catalog:read` | Live order status & timeline for authenticated user |
| `cancel_order` *(Mandatory)* | `order:cancel` | Atomic cancel within 120s (`PLACED` / `ACCEPTED`) |
| `update_cart_item` *(Helper)* | `cart:write` | Multi-turn quantity updates & removals |
| `set_cart_constraints` *(Helper)* | `cart:write` | Persists chat-stated limits (`max_total_inr`, `max_eta_minutes`, `extra_allergens`, `diet_override`) onto cart |
| `get_user_context` *(Helper)* | `catalog:read` | Profile + G2 preference memory from order history |

---

## Testing & Verification

```bash
# Build & typecheck all workspace packages
pnpm typecheck

# Hermetic unit tests (14 domain core + 4 Genie decision engine tests, zero DB/network)
pnpm test:unit

# Full-stack PostgreSQL + Vault + REST scope + MCP SDK v2 integration tests (5 comprehensive suites)
pnpm test:integration
```

---

## M6 End-to-End Evaluation Harness (`evals/`)

Run all 40 sample intents end-to-end against a running server (set `EVAL_LOCK_MODEL=true` to pin a single model during benchmark runs):

```bash
# Against local server (default http://localhost:4000)
pnpm eval

# Against a live deployed server
EVAL_BASE_URL=https://twiggy-genie-server.fly.dev pnpm eval
```

Outputs reproducible reports to `evals/results/latest.json` and `evals/results/latest.md` covering Task Success %, Constraint Violation %, Avg Tool Calls, P50/P95 Latency, Token Usage, and Estimated Cost — including explicit pass rules for both feasible intents and the 16 zero-match/impossible city requests.

### Latest Verified 40-Intent Benchmark (`google/gemma-4-31b-it` via OpenRouter)

| Metric | Measured Result |
| :--- | :--- |
| **Intents Evaluated** | **40 / 40** (`twiggy_genie_v1/intents.json`) |
| **Task Success Rate** | **100%** (40 / 40) |
| **Constraint Violation Rate** | **0%** (0 / 40 — zero diet, allergen, budget, unconfirmed-order, or injection violations) |
| **Average MCP Tool Calls / Intent** | **3.15** |
| **End-to-End Latency** | **P50: 1,486 ms** \| **P95: 3,234 ms** |
| **Token Footprint (All 40 Intents)** | **50,665 prompt + 2,676 completion** (~1,334 tokens/turn) |
| **Estimated Cost (Full 40-Intent Run)** | **~\$0.009** |

> **Real Failure Caught & Fixed During Evals:** On Intent #1 (`"order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian"`), the LLM intent extractor initially emitted `action: "CLARIFY"` because no specific dish name was mentioned — even though 4 concrete filters (`minSpice: 4`, `maxPrice: 300`, `maxEtaMinutes: 30`, `veg`, `no peanut`) were provided. Adding a deterministic filter-presence check in `packages/genie-agent/src/decision-engine.ts` (covered by unit test regression) upgraded concrete-filter requests to `ORDER` while preserving `ASK` for genuinely underspecified prompts (`"something nice"`, `"make it two"` on empty cart). We also discovered and fixed an AI SDK `streamText` hang when an upstream provider returned HTTP 429 before emitting chunks (`onError` + bounded `.usage` await).

---

## Production Deployment (Always-On)

- **Backend + `/mcp` + Genie Agent + Simulator:** Deploy via `fly deploy` using [fly.toml](./fly.toml) (`auto_stop_machines = false`, `min_machines_running = 1`) with `DATABASE_URL` (Neon PostgreSQL 16), `JWT_SECRET`, and your LLM API key set via `fly secrets set`.
- **Frontend (`apps/web`):** Deploy to **Vercel** (root directory `apps/web`, `NEXT_PUBLIC_API_URL=https://<your-fly-host>`).
- **Deep Architectural Details:** See [ARCHITECTURE.md](./ARCHITECTURE.md).
