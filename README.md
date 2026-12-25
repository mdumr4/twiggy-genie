# Twiggy Genie

**Agentic Food Ordering Platform, Production Commerce Backend, MCP Token Vault & Stateless MCP SDK v2 Server** across 6 Indian cities (`Bengaluru`, `Mumbai`, `Delhi`, `Hyderabad`, `Pune`, `Chennai`).

Built with **Clean Architecture** (TypeScript end-to-end), **MCP TypeScript SDK v2 (`@modelcontextprotocol/server@2.6.0` + `createMcpHandler`)**, **PostgreSQL 16 + Drizzle ORM**, **Hono**, **Vercel AI SDK**, and **Next.js 15**.

---

## System Overview

```mermaid
flowchart LR
    Web["Genie Web App (Next.js 15)"] --> API["Hono REST & SSE API"]
    Web --> Chat["Genie Agent (/api/chat)<br/>Official MCP v2 Client + Turn Gate"]
    Ext["Claude / Cursor / MCP Inspector / Judge Harness"] -->|"POST /mcp + Bearer JWT"| MCP["Stateless MCP v2 Server (/mcp)<br/>createMcpHandler + input/outputSchema"]
    Chat -->|"POST /mcp + User Bearer JWT"| MCP
    API --> Core["Pure Domain Core (@twiggy/domain)<br/>7 Deterministic Code Guardrails"]
    MCP --> Core
    Core --> PG[("PostgreSQL 16<br/>(ACID, FOR UPDATE, GIN, LISTEN/NOTIFY)")]
```

### What's Inside
1. **Pure Domain Core (`packages/domain`):** Zero framework/DB/HTTP/LLM dependencies. Implements Haversine ETA, multi-restaurant carts, explicit `0–5` spice scale, Hinglish normalizer, explicit affirmative consent validator, Vault scope matrix, and **7 deterministic guardrails in code**.
2. **Twiggy Commerce Backend & MCP Token Vault (`apps/server`):**
   - Seeded verbatim with all **120 restaurants (`R001`–`R120`)** and **3,000 dishes (`D0001`–`D3000`)**.
   - **MCP Token Vault:** Mint short-lived scoped JWTs (`browse`, `cart`, `full`), exchange vault keys (`POST /api/vault/exchange`), revoke instantly (`DELETE /api/vault/tokens/:id`), and inspect tamper-resistant MCP audit logs (`GET /api/vault/audit`).
   - **Durable Atomic Order Simulator:** `PLACED (60s) → ACCEPTED (60s) → PREPARING (90s) → OUT_FOR_DELIVERY (90s) → DELIVERED` with 120s cancel window, race-free conditional SQL updates, and PostgreSQL `LISTEN/NOTIFY` SSE fanout.
3. **Stateless Remote MCP Server (`/mcp`):** MCP SDK v2 `createMcpHandler` serving both 2026-era and 2025-era clients, with Zod **input AND output schemas (`structuredContent`)** across all 8 mandatory + 3 helper tools.
4. **Genie Web App (`apps/web`):** Streaming chat with persisted history, collapsible MCP tool-call trace, live **🛡️ Guardrail Shield HUD**, synchronized multi-restaurant cart panel, live SSE order tracker, MCP Vault drawer, Hinglish + live weather/time suggestions, and browser Voice In/Out.
5. **M6 Evaluation Suite (`evals/`):** Reproducible runner testing all **40 intents** in `twiggy_genie_v1/intents.json` end-to-end.

---

## Quick Start (Local Development)

### Prerequisites
- Node.js `>= 22` and `pnpm >= 10`
- Optional: Docker Desktop (for local PostgreSQL 16 + Redis) — or omit `DATABASE_URL` to run out-of-the-box on embedded PostgreSQL 16 (`pglite://.twiggy-local-pg`)!

### 1. Install & Configure
```bash
pnpm install
cp .env.example .env
# Add GOOGLE_GENERATIVE_AI_API_KEY (or GROQ_API_KEY) in .env for Genie chat & evals
```

### 2. Optional: Start Local PostgreSQL 16 via Docker
```bash
docker compose up -d postgres
# Set DATABASE_URL=postgresql://twiggy:twiggy_dev@localhost:5432/twiggy_genie in .env
```

### 3. Run Server & Web App
```bash
# Terminal 1: Commerce API + Remote MCP v2 Server + Simulator (http://localhost:4000)
# Automatically ensures schema and seeds R001-R120 & D0001-D3000 on startup!
pnpm dev:server

# Terminal 2: Genie Web App (http://localhost:3000)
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
- **MCP Inspector:**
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

All 11 tools declare strict Zod `inputSchema` and `outputSchema` (`structuredContent`) and enforce Vault scopes + code-level guardrails:

| Tool | Required Scope | Role |
| :--- | :--- | :--- |
| `search_restaurants` *(Mandatory)* | `catalog:read` | Filtered open search + Haversine ETA + top matching safe dishes (zero raw `description`) |
| `get_menu` *(Mandatory)* | `catalog:read` | Dishes annotated with `safeForUser` & `blockedReasons` (zero raw `description`) |
| `add_to_cart` *(Mandatory)* | `cart:write` | Multi-restaurant cart add with hard-block guardrails + safe alternatives |
| `view_cart` *(Mandatory)* | `cart:read` | Grouped multi-restaurant cart, overall ETA, active constraints, budget status |
| `preview_order` *(Mandatory)* | `cart:read` | Re-validates all 7 guardrails, locks profile address, mints 5-min `confirmation_id` (two-stage for `> ₹2,000`) |
| `place_order` *(Mandatory)* | `order:place` | Cart-locked (`FOR UPDATE`) atomic checkout; idempotent on replay; fails closed on Stage-1 `> ₹2,000` |
| `track_order` *(Mandatory)* | `catalog:read` | Live order status & timeline for authenticated user |
| `cancel_order` *(Mandatory)* | `order:cancel` | Atomic cancel within 120s (`PLACED` / `ACCEPTED`) |
| `update_cart_item` *(Helper)* | `cart:write` | Multi-turn quantity updates & removals |
| `set_cart_constraints` *(Helper)* | `cart:write` | Persists chat-stated limits (`max_total_inr`, `max_eta_minutes`, `extra_allergens`, spice) onto cart |
| `get_user_context` *(Helper)* | `catalog:read` | Profile + G2 preference memory from order history |

---

## Testing & Verification

```bash
# Typecheck all workspace packages
pnpm typecheck

# Hermetic pure domain unit & adversarial tests (13 tests, zero DB/network)
pnpm test:unit

# Full-stack PostgreSQL + Vault + MCP SDK v2 integration tests (5 comprehensive suites)
pnpm test:integration
```

---

## M6 End-to-End Evaluation Harness (`evals/`)

Run all 40 sample intents end-to-end against a running server (`GOOGLE_GENERATIVE_AI_API_KEY` or `GROQ_API_KEY` set in `.env`):

```bash
# Against local server (default http://localhost:4000)
pnpm eval

# Against a live deployed server
EVAL_BASE_URL=https://twiggy-genie-server.fly.dev pnpm eval
```

Outputs reproducible reports to `evals/results/latest.json` and `evals/results/latest.md` covering Task Success %, Constraint Violation %, Avg Tool Calls, P50/P95 Latency, Token Usage, and Estimated Cost — including explicit pass rules for both feasible intents and the 16 zero-match/impossible city requests.

---

## Production Deployment (Always-On)

- **Backend + `/mcp` + Simulator:** Deploy via `fly deploy` using [fly.toml](./fly.toml) (`auto_stop_machines = false`, `min_machines_running = 1`) with `DATABASE_URL` (Neon PostgreSQL 16), `JWT_SECRET`, and `GOOGLE_GENERATIVE_AI_API_KEY` / `GROQ_API_KEY` set via `fly secrets set`.
- **Frontend (`apps/web`):** Deploy to **Vercel** (root directory `apps/web`, `NEXT_PUBLIC_API_URL=https://<your-fly-host>`).
- **Deep Architectural Details:** See [ARCHITECTURE.md](./ARCHITECTURE.md).
