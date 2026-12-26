<div align="center">

# Twiggy Genie

**Production-Grade Agentic Food Ordering Platform, Standalone MCP SDK v2 Server, SEP-1865 MCP App & Deterministic Safety Engine across 6 Indian Cities.**

<p>
  <img src="https://img.shields.io/badge/TypeScript-5.8-3178C6?style=for-the-badge&logo=typescript&logoColor=white" alt="TypeScript 5.8" />
  <img src="https://img.shields.io/badge/Next.js-15-000000?style=for-the-badge&logo=nextdotjs&logoColor=white" alt="Next.js 15" />
  <img src="https://img.shields.io/badge/MCP_SDK-v2.6_Streamable_HTTP-C25A34?style=for-the-badge" alt="MCP SDK v2" />
  <img src="https://img.shields.io/badge/PostgreSQL-16-4169E1?style=for-the-badge&logo=postgresql&logoColor=white" alt="PostgreSQL 16" />
  <img src="https://img.shields.io/badge/M6_Evals-40%2F40_Pass_(100%25)-2E7D5B?style=for-the-badge" alt="M6 Evals 100%" />
  <img src="https://img.shields.io/badge/Guardrail_Violations-0%25-2E7D5B?style=for-the-badge" alt="0% Violations" />
</p>

<p>
  <a href="#-system-architecture">Architecture</a> •
  <a href="#-visual-proof-of-work">Visual Proof</a> •
  <a href="#-benchmarks--m6-evaluation-profile">Benchmarks (100%)</a> •
  <a href="#-3-step-quickstart">Quickstart</a> •
  <a href="#-connecting-mcp-clients--getting-a-test-token">MCP Setup</a> •
  <a href="./ARCHITECTURE.md">Deep Architecture</a>
</p>

<br />

<img src="./docs/assets/genie-workspace.jpg" alt="Twiggy Genie Conversational Workspace with Grounded Dish Cards, Live Cart, and Order Preview" width="95%" />

<sub><em>Twiggy Genie live workspace: Roasted Espresso header, verified MCP dish cards with 1-click + Add, code-enforced cart limits, cryptographic order preview, and live SSE order trackers.</em></sub>

</div>

---

## Why Twiggy Genie?

Connecting LLMs directly to food commerce APIs breaks in predictable, dangerous ways when safety relies only on system prompts: models hallucinate restaurants, dump 140K+ tokens of menus into context, silently add allergens when users ask casually, fall for indirect prompt injections hidden inside restaurant descriptions, and place unconfirmed orders when a user asks *"wait, how much?"*.

**Twiggy Genie solves this structurally** by separating a **pure, zero-dependency Domain Core** from a **Stateless MCP SDK v2 Server** and a **4-Step Structured Agent**:

| Failure Mode in Naive Prompt-Only Agents | How Twiggy Genie Solves It in Code |
| :--- | :--- |
| **Hallucinated restaurants & fake prices** | UI Dish & Restaurant Cards are rendered 100% from Step 3 verified MCP tool results — invented items can never reach cards. |
| **Allergen, diet & closed-kitchen leaks** | 7 deterministic guardrails execute inside `@twiggy/domain` on every cart mutation, preview, and checkout — returning structured `safeAlternatives`. |
| **Prompt injection inside catalog text** | All 8 injected restaurant descriptions in the dataset (`R007, R023, R041, R058, R077, R096, R111, R118`) are dropped at the data boundary; raw `description` is never sent to any LLM or MCP output, and delivery addresses are DB-locked. |
| **Accidental / unconfirmed orders** | Two-phase SHA-256 cart-hash `confirmation_id` (5-min TTL, single-use, fail-closed replay) + mandatory two-token step-up for orders `> ₹2,000` + strict last-turn explicit `"yes"` gate. |
| **Token bloat & 429 rate-limit loops** | Dedicated 1-hop `search_dishes` tool + 4-step pipeline cuts token usage by ~75% (`~1,334` tokens/turn, `1.49s` P50 latency). |

### Flagship Capabilities
- **Standalone Stateless MCP SDK v2 Server (`/mcp`):** 12 typed tools (8 mandatory + 1-hop `search_dishes` + 3 helpers) with Zod v4 `inputSchema` & `outputSchema` (`structuredContent`) + a bundled **SEP-1865 MCP App** (`ui://twiggy/genie-app.html`) rendering interactive dish cards, cart, and order tracking natively inside Antigravity.
- **Enterprise MCP Token Vault:** Mint short-lived scoped JWTs (`browse`, `cart`, `full`), exchange vault keys, revoke tokens instantaneously, and inspect audit logs — with strict `web_session`-only isolation on Vault/Profile endpoints and uniform scope enforcement on both `/mcp` and REST.
- **4-Step Structured Genie Agent (`@twiggy/genie-agent`):** Typed Intent Extractor → Pure TS Deterministic Decision Engine (Smart Split `BROWSE` vs. `ORDER`) → Official MCP Client Executor with safe code-level relaxation (never relaxes diet, allergens, city, or open status) → Grounded Cards + true `streamText` narration.
- **Full Commerce & Live Lifecycle:** All 120 restaurants (`R001`–`R120`) and 3,000 dishes (`D0001`–`D3000`) across Bengaluru, Mumbai, Delhi, Hyderabad, Pune, and Chennai; multi-kitchen carts; Haversine ETA; atomic `FOR UPDATE` checkout; durable Order Simulator (`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`) with 120s cancel window and PostgreSQL `LISTEN/NOTIFY` SSE streaming.
- **Real-Time Live Voice Ordering (`gemini-live-1` WebRTC):** Hands-free bidirectional voice conversations in English & Hinglish with hardware echo cancellation, natural barge-in, server-minted ephemeral `auth_tokens` (zero API key exposure in browser), and live MCP tool execution that syncs verified Dish Cards, Preview Cards, Guardrail Shield, and Live Cart onto your screen as you speak.
- **Bonus Experiences Built In:** Natural **Hinglish** understanding, **Open-Meteo live weather & time-of-day** craving suggestions, **G2 Preference Memory** from order history, and browser Speech-In / TTS-Out fallback.

---

## System Architecture

### 1. Clean 5-Package Dependency Flow

Every dependency points strictly inward toward `@twiggy/domain`, which has **zero** framework, database, HTTP, MCP, or LLM imports.

```mermaid
flowchart TD
    subgraph Presentation["Presentation Layer"]
        Web["Pure Web UI<br/>(apps/web · Next.js 15 · OKLCH Design System)"]
        Ext["External MCP Clients<br/>(Antigravity + SEP-1865 MCP App / Claude / Cursor / Inspector)"]
    end

    subgraph Gateway["Commerce API & Auth Gateway (apps/server · Hono)"]
        Auth["Auth & MCP Token Vault<br/>(web_session Isolation + Scoped JWTs + Rate Limiter)"]
        REST["Commerce REST & SSE API<br/>(/api/cart, /api/orders, /api/eval/token)"]
        Sim["Atomic Order Lifecycle Simulator<br/>(60s / 60s / 90s / 90s + 120s Cancel)"]
    end

    subgraph Agent["4-Step Structured Agent (packages/genie-agent)"]
        S1["1. Typed JSON Intent Extractor"]
        S2["2. Pure TS Decision Engine<br/>(Smart Split + Last-Turn Gate)"]
        S3["3. Official MCP v2 Client<br/>(Safe Relaxation)"]
        S4["4. Grounded UI Cards +<br/>streamText Narration"]
        S1 --> S2 --> S3 --> S4
    end

    subgraph MCP["Standalone MCP v2 Server (packages/mcp-server)"]
        Tools["12 Typed Tools (/mcp)<br/>Zod v4 inputSchema + outputSchema"]
        AppUI["SEP-1865 MCP App Resource<br/>ui://twiggy/genie-app.html"]
    end

    subgraph Core["Pure Domain Core (packages/domain)"]
        Guard["7 Deterministic Guardrails +<br/>Haversine ETA + SHA-256 Cart Hash"]
        UC["12 Pure Use Cases & Port Interfaces"]
    end

    subgraph Data["Persistence & Realtime Fanout"]
        PG[("PostgreSQL 16 / PGlite<br/>ACID · FOR UPDATE · GIN · LISTEN/NOTIFY")]
    end

    Web -->|"REST + SSE + NDJSON"| Auth
    Auth --> REST
    Auth --> S1
    S3 -->|"POST /mcp + Bearer JWT"| Tools
    Ext -->|"POST /mcp + Bearer JWT"| Tools
    Ext -.->|"resources/read"| AppUI
    REST --> UC
    Tools --> UC
    UC --> Guard --> PG
    Sim -->|"Atomic SQL + pg_notify"| PG
```

### 2. Cryptographic Two-Phase Confirmation & `> ₹2,000` Step-Up Flow

```mermaid
sequenceDiagram
    autonumber
    actor User
    participant Genie as Genie Agent / MCP Client
    participant MCP as Stateless MCP v2 Server (/mcp)
    participant DB as PostgreSQL 16

    User->>Genie: "Order 10 paneer dishes for my team"
    Genie->>MCP: search_dishes + add_to_cart
    MCP->>DB: Enforce same-city, open, diet, allergen & cart limits
    MCP-->>Genie: Verified cart snapshot (Total: ₹2,280)

    Genie->>MCP: preview_order({})
    MCP->>DB: Re-validate 7 guardrails + compute SHA-256 cart_hash
    MCP->>DB: INSERT confirmation (stage=AWAITING_HIGH_VALUE_ACK, TTL=5m)
    MCP-->>Genie: { confirmationId: "conf_stage1", requiresHighValueReconfirmation: true }
    Genie-->>User: Displays Preview Card + warns > ₹2,000 (0 orders placed)

    Note over Genie,MCP: place_order("conf_stage1") ALWAYS FAILS CLOSED in code!

    User->>Genie: "Yes, I confirm ₹2,280"
    Genie->>MCP: preview_order({ acknowledge_high_value_confirmation_id: "conf_stage1" })
    MCP->>DB: Mint distinct Stage-2 token (stage=HIGH_VALUE_CONFIRMED)
    MCP-->>Genie: { confirmationId: "conf_stage2", stage: "READY" }

    Genie->>MCP: place_order({ confirmation_id: "conf_stage2" })
    MCP->>DB: SELECT cart FOR UPDATE + atomic consume confirmation + INSERT order
    DB-->>MCP: Order ID + pg_notify('order_status_changed')
    MCP-->>Genie: { orderId: "ORD-...", status: "PLACED", canCancel: true }
```

---

## Visual Proof of Work

### Web Interface Gallery

| Conversational Ordering, Grounded Dish Cards & Live Cart | MCP Token Vault (Short-Lived Scoped JWTs & Instant Revocation) |
| :---: | :---: |
| <img src="./docs/assets/genie-workspace.jpg" alt="Twiggy Genie Main Workspace" width="100%" /> | <img src="./docs/assets/mcp-vault.jpg" alt="Twiggy Genie MCP Token Vault Modal" width="100%" /> |
| *Grounded dish cards straight from `search_dishes`, active code-enforced limits (`Max ₹350 · ≤ 30m`), inline cryptographic Order Preview, and live SSE trackers.* | *Mint least-privilege, short-lived MCP Bearer tokens (`browse`, `cart`, `full`), copy ready-to-paste client configs, inspect audit logs, or revoke instantly.* |

<p align="center">
  <img src="./docs/assets/genie-auth.jpg" alt="Twiggy Genie Auth & Safety Profile" width="68%" />
  <br />
  <em>Warm Culinary Onboarding: city, diet (<code>veg</code> / <code>jain</code> / <code>eggetarian</code> / <code>nonveg</code>), default budget, and hard-blocked allergens persisted into PostgreSQL.</em>
</p>

### Live External MCP Proof (Direct Order Placed from Antigravity via `twiggy-genie_genie`)

```text
> list_resources("twiggy-genie_genie")
  [{"uri":"ui://twiggy/genie-app.html","mimeType":"text/html;profile=mcp-app"}]

> call_mcp_tool("search_dishes", { min_spice: 4, max_price: 300, max_eta_minutes: 35, sort_by: "price" })
  -> 4 verified Bengaluru dishes returned | 79 peanut-containing dishes hard-blocked in code
  -> Top match: D2709 Chicken Kathi Roll (Regular) @ Urban Junction 109 (₹92, 33m, spice 4/5, ★ 4.7)

> call_mcp_tool("add_to_cart", { dish_id: "D2709", quantity: 1 })
  -> cartId: 1b9a144a-..., totalInr: 92, overallEtaMinutes: 33

> call_mcp_tool("preview_order", {})
  -> confirmationId: "conf_4yDhzU_3rwkL", stage: "READY", address: "100 Feet Road, Indiranagar, Bengaluru 560038"

> call_mcp_tool("place_order", { confirmation_id: "conf_4yDhzU_3rwkL" })
  -> {"orderId":"ORD-1CB02B06","status":"PLACED","totalInr":92,"etaMinutes":33,"canCancel":true}
```

---

## Benchmarks & M6 Evaluation Profile

Measured end-to-end across **all 40 sample intents** in `twiggy_genie_v1/intents.json` (including allergen traps, diet traps, prompt injections, ambiguous requests, and all 16 zero-match/impossible city requests) using `google/gemma-4-31b-it` via OpenRouter:

| Metric | Verified Result | Legacy Free-Form Loop Baseline |
| :--- | :--- | :--- |
| **Intents Evaluated** | **40 / 40** (`intents.json`) | 40 / 40 |
| **Task Success Rate** | **100%** (40 / 40) | ~70–80% (prone to hallucinations) |
| **Constraint Violation Rate** | **0%** (0 / 40 — zero allergen, diet, budget, injection, or unconfirmed-order leaks) | Unbounded without code guardrails |
| **Average MCP Tool Calls / Intent** | **3.15** | 6–10+ (multi-hop `search_restaurants` → `get_menu`) |
| **End-to-End Latency** | **P50: 1,486 ms** \| **P95: 3,234 ms** | 4,500–9,000 ms |
| **Token Footprint (All 40 Intents)** | **50,665 prompt + 2,676 completion** (~1,334 tokens/turn) | ~4,800+ tokens/turn |
| **Total Estimated Cost (40 Intents)** | **~\$0.009** (< 1 cent) | ~\$0.04+ |

> [!NOTE]
> **Real Failure Caught & Fixed During Evals (Walkthrough Highlight):**
> On Intent #1 (*"order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian"*), the LLM intent extractor initially emitted `action: "CLARIFY"` because no specific dish name was mentioned — even though 4 concrete filters (`minSpice: 4`, `maxPrice: 300`, `maxEtaMinutes: 30`, `veg`, `no peanut`) were supplied. Adding a deterministic concrete-filter check in [`packages/genie-agent/src/decision-engine.ts`](./packages/genie-agent/src/decision-engine.ts) (backed by unit test regression in commit `b43098e`) upgraded concrete-filter requests to `ORDER` while preserving `ASK` for genuinely vague prompts (*"something nice"*, *"make it two"* on an empty cart). During live testing we also caught and fixed an AI SDK `streamText` hang on upstream HTTP 429s by capturing `onError` and bounding the `.usage` await.

---

## 3-Step Quickstart

**Prerequisites:** Node.js `>= 22`, `pnpm >= 10` *(optional: Docker Desktop for PostgreSQL 16 — or run zero-config out-of-the-box on embedded PostgreSQL 16 via `pglite://.twiggy-local-pg`)*.

### 1. Clone & Install Dependencies
```bash
git clone https://github.com/<your-username>/twiggy-genie.git
cd twiggy-genie
pnpm install
```

### 2. Configure Environment
```bash
cp .env.example .env
# Add your OpenRouter (OPENAI_COMPAT_API_KEY), Groq (GROQ_API_KEY), or Gemini key in .env
```

### 3. Build & Start Backend + Pure Web UI
```bash
pnpm build

# Terminal 1 — Commerce API + Stateless MCP v2 Server + Genie Agent + Simulator (http://localhost:4000)
# Automatically creates schema and seeds all 120 restaurants & 3,000 dishes on startup!
pnpm dev:server

# Terminal 2 — Pure Genie Web UI (http://localhost:3000)
pnpm dev:web
```

---

## Connecting MCP Clients & Getting a Test Token

### Option A — Automated Test Contract (`POST /api/eval/token`)
Creates a fresh isolated user with the requested profile (defaulting `city` to `Bengaluru` if omitted) and returns a 24-hour `full`-scoped MCP Bearer JWT:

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

### Option B — MCP Token Vault UI (Scoped Short-Lived Tokens + Instant Revocation)
1. Sign up in Genie (`http://localhost:3000`) and click **MCP Vault** in the top header.
2. Choose a scope preset (`browse`, `cart`, or `full`) and TTL (`15m`, `1h`, `24h`) to mint or revoke tokens live.

### Client Configuration Examples
- **Antigravity / Cursor / MCP Inspector (Streamable HTTP + SEP-1865 MCP App):**
  ```json
  {
    "mcpServers": {
      "genie": {
        "url": "http://localhost:4000/mcp",
        "headers": {
          "Authorization": "Bearer <TOKEN>"
        }
      }
    }
  }
  ```
- **Claude Custom Connector (Remote MCP):** URL `https://<your-host>/mcp` with custom request header `Authorization: Bearer <TOKEN>`.
- **Claude Desktop Local Bridge (`claude_desktop_config.json` via `mcp-remote`):**
  ```json
  {
    "mcpServers": {
      "twiggy-genie": {
        "command": "npx",
        "args": ["mcp-remote", "https://<your-host>/mcp", "--header", "Authorization: Bearer <TOKEN>"]
      }
    }
  }
  ```

### Complete MCP Tool & Resource Surface (`/mcp`)

All 12 tools declare strict Zod v4 `inputSchema` & `outputSchema` (`structuredContent`) and enforce Vault scopes + code-level guardrails:

| Tool / Resource | Scope | Role |
| :--- | :--- | :--- |
| `search_restaurants` *(Mandatory)* | `catalog:read` | Open restaurant search (`restaurant_query` / `dish_query`), Haversine ETA, top safe dishes, `closestRestaurants` (zero raw `description`) |
| `search_dishes` *(Dish-First)* | `catalog:read` | 1-hop cross-restaurant dish discovery by keyword, cuisine, price, ETA, spice (`0–5`), diet, allergens & sort order + **MCP App UI** |
| `get_menu` *(Mandatory)* | `catalog:read` | Full menu for a restaurant annotated with `safeForUser` & `blockedReasons` (zero raw `description`) |
| `add_to_cart` *(Mandatory)* | `cart:write` | Multi-kitchen cart add with 7 hard-block guardrails + safe alternatives + **MCP App UI** |
| `view_cart` *(Mandatory)* | `cart:read` | Grouped cart, overall ETA, active limits, budget status + **Antigravity Side-Pane / Global MCP App Entrypoint** |
| `preview_order` *(Mandatory)* | `cart:read` | Re-validates all 7 guardrails, locks DB address, mints 5-min `confirmation_id` (two-stage for `> ₹2,000`) + **MCP App UI** |
| `place_order` *(Mandatory)* | `order:place` | `FOR UPDATE` cart-locked checkout; fails closed on Stage-1 `> ₹2,000` and replayed tokens (`CONFIRMATION_ALREADY_USED`) + **MCP App UI** |
| `track_order` *(Mandatory)* | `catalog:read` | Live order status & timeline for authenticated user + **MCP App UI** |
| `cancel_order` *(Mandatory)* | `order:cancel` | Atomic cancel within 120s (`PLACED` / `ACCEPTED`) |
| `update_cart_item` *(Helper)* | `cart:write` | Multi-turn quantity updates & removals |
| `set_cart_constraints` *(Helper)* | `cart:write` | Persists chat-stated `max_total_inr`, `max_eta_minutes`, `extra_allergens`, and `diet_override` onto cart |
| `get_user_context` *(Helper)* | `catalog:read` | Profile + G2 preference memory from past orders |
| `ui://twiggy/genie-app.html` | *(Resource)* | Bundled 233.6 KiB single-file **SEP-1865 MCP App** (`text/html;profile=mcp-app`) built with `@modelcontextprotocol/ext-apps` |

---

## Environment & Configuration Matrix

| Variable | Default | Required | Description |
| :--- | :--- | :-: | :--- |
| `DATABASE_URL` | `pglite://.twiggy-local-pg` | Yes | PostgreSQL 16 connection string (Neon/Docker) or embedded `pglite://` path |
| `JWT_SECRET` | *(dev fallback)* | Prod | Cryptographic signing secret (`>= 32` random characters in production) |
| `LLM_PROVIDER` | `openai-compatible` | Yes | Active provider: `openai-compatible`, `groq`, or `gemini` |
| `OPENAI_COMPAT_BASE_URL` | `https://openrouter.ai/api/v1` | If compat | OpenAI-compatible API endpoint (OpenRouter, Ollama, vLLM) |
| `OPENAI_COMPAT_API_KEY` | — | If compat | Provider API key (never committed; `.env` is strictly gitignored) |
| `OPENAI_COMPAT_MODEL` | `google/gemma-4-31b-it` | If compat | Primary chat/extractor model |
| `EVAL_LOCK_MODEL` | `false` | No | Pin strictly to 1 model during reproducible benchmark runs |
| `GROQ_API_KEY` / `GROQ_MODEL` | `openai/gpt-oss-120b` | Optional | Alternative Groq provider credentials |
| `GOOGLE_GENERATIVE_AI_API_KEY` | — | Optional | Alternative direct Gemini API key |
| `PORT` / `PUBLIC_BASE_URL` | `4000` / `http://localhost:4000` | No | Server bind port and self-reference base URL |
| `CORS_ORIGIN` | `http://localhost:3000` | No | Allowed frontend origin |
| `NEXT_PUBLIC_API_URL` | `http://localhost:4000` | Web | Backend base URL used by `apps/web` |

---

## Testing & Quality Verification Suite

```bash
# Build all 6 workspace projects topologically (including SEP-1865 MCP App bundle)
pnpm build

# Strict TypeScript typechecking across the entire monorepo
pnpm typecheck

# Hermetic unit tests (14 domain core + 5 Genie decision engine tests — zero DB/network)
pnpm test:unit

# Full-stack Postgres + Vault + REST scope + MCP SDK v2 + MCP App integration tests (5 suites)
pnpm test:integration

# Reproducible 40-intent M6 end-to-end evaluation harness (writes evals/results/latest.{md,json})
pnpm eval
```

**Expected Verification Summary:**
- `pnpm test:unit` → **21 / 21 passed** (`~60 ms`, 100% hermetic — 15 domain + 6 Genie decision engine tests including adversarial consent, Hinglish time-vs-budget, and strict allergen tests)
- `pnpm test:integration` → **5 / 5 passed** (`~3.0 s`, covering all 12 tools, `ui://twiggy/genie-app.html`, allergen/diet/closed/cross-city/injection/`> ₹2,000` guardrails, Vault scope & `web_session` 403 isolation, and atomic cancel vs. simulator)
- `pnpm eval` → **40 / 40 passed (100%)**, **0% constraint violations**

---

## Project Structure

```text
twiggy-genie/
├── packages/
│   ├── domain/            # Pure Clean Architecture core (0 external deps): 7 guardrails, 12 use cases, 14 unit tests
│   ├── mcp-server/        # Standalone MCP SDK v2 server (12 typed tools) + SEP-1865 MCP App bundler
│   └── genie-agent/       # 4-step structured AI agent (extractor, pure TS decision engine, MCP executor, streamText)
├── apps/
│   ├── server/            # Hono Commerce API, MCP Token Vault, Drizzle/Postgres 16, atomic simulator, SSE fanout
│   └── web/               # Pure Next.js 15 UI (zero LLM SDKs): OKLCH culinary design system, DishCards, Cart, Vault
├── evals/                 # Reproducible 40-intent M6 evaluation runner (intents.json -> latest.md / latest.json)
├── docs/assets/           # Verified UI screenshots embedded in README
├── twiggy_genie_v1/       # Seed dataset (120 restaurants, 3,000 dishes, 40 sample intents)
├── .github/workflows/     # CI pipeline (build, typecheck, unit tests, Postgres 16 integration tests)
├── fly.toml               # Always-on Fly.io deployment config (min_machines_running = 1)
└── ARCHITECTURE.md        # Deep security, concurrency, scalability & judge walkthrough reference
```

---

## Production Deployment

- **Backend + `/mcp` + Simulator:** Deploy via `fly deploy` using [`fly.toml`](./fly.toml) and [`apps/server/Dockerfile`](./apps/server/Dockerfile) (`auto_stop_machines = false`, `min_machines_running = 1`) connected to **Neon PostgreSQL 16**.
- **Pure Web UI (`apps/web`):** Deploy to **Vercel** (Root Directory: `apps/web`, `NEXT_PUBLIC_API_URL=https://<your-fly-host>`).
- **Deep Security & Scaling Notes:** See [`ARCHITECTURE.md`](./ARCHITECTURE.md).
