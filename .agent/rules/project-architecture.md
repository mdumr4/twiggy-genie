# Twiggy Genie — Living Project Architecture Contract

This workspace follows a strict **Clean Architecture 5-Package Modular Monorepo** governed by inward-pointing dependencies, deterministic code-enforced safety guardrails, and hermetic verification gates.

---

## 1. Package Boundaries & Allowed File Placement

Dependencies MUST ONLY point inward toward `packages/domain`. Never violate these boundaries:

| Package | Responsibility | Allowed Dependencies | Strictly Forbidden |
| :--- | :--- | :--- | :--- |
| `packages/domain` | Pure entities, value objects, 7 deterministic guardrails, port interfaces, 12 use cases | Node built-ins (`node:crypto`) only | Hono, Drizzle, `pg`, Next.js, MCP SDK, AI SDK, `fetch` |
| `packages/mcp-server` | Stateless MCP SDK v2 `createMcpHandler` (12 typed tools) + SEP-1865 MCP App (`ui://twiggy/genie-app.html`) | `@twiggy/domain`, `@modelcontextprotocol/server`, `zod@^4.2.0`, `@modelcontextprotocol/ext-apps` (build-time UI) | Drizzle, `pg`, Hono, LLM SDKs |
| `packages/genie-agent` | 4-Step Structured AI Agent (Extractor → Pure TS Decision Engine → Official MCP v2 Client → Grounded Cards + `streamText`) | `@twiggy/domain`, `@modelcontextprotocol/client`, `ai`, `@ai-sdk/*`, `zod@^4.2.0` | Direct DB/repository imports (MUST talk to commerce via `/mcp` only) |
| `apps/server` | Composition root: Hono REST/SSE API, Auth & MCP Token Vault, Drizzle + Postgres 16/PGlite adapters, atomic Order Simulator | `@twiggy/domain`, `@twiggy/mcp-server`, `@twiggy/genie-agent`, Hono, Drizzle, `pg`, `jose`, `bcryptjs`, `pino` | Hard-coded secrets, bypassing `requireWebSession` on `/api/vault/*` or `PATCH /api/profile` |
| `apps/web` | Pure Next.js 15 App Router UI (OKLCH culinary design system, DishCards, CartPanel, OrderTracker, VaultModal) | React 19, Next.js 15, Tailwind v4, `lucide-react` | LLM SDKs, API keys, business/guardrail logic |
| `evals` | Reproducible 40-intent M6 end-to-end benchmark runner (`intents.json` → `evals/results/latest.{md,json}`) | `dotenv`, `tsx`, Node `fetch` | Committing `evals/results/` artifacts |

---

## 2. Non-Negotiable Architectural & Security Invariants

1. **Zero Raw Restaurant Descriptions at Boundaries:** Never expose raw `restaurants.description` in any MCP tool response, REST catalog endpoint, or LLM prompt (eliminates all 8 dataset prompt injections structurally).
2. **All 7 Guardrails Enforced in Code:** Same-city, allergen hard-block, diet hard-block, closed-restaurant block, cart-persisted chat limits (`max_total_inr`, `max_eta_minutes`, `extra_allergens`, `diet_override` — never cart-level `minSpice`), two-phase SHA-256 confirmation + two-token `> ₹2,000` step-up, and DB-locked delivery address (`users.address`).
3. **Auth & Scope Symmetry:** `/api/vault/*` and `PATCH /api/profile` MUST require `token_type === 'web_session'` (`403` for MCP tokens). Commerce REST endpoints and `/mcp` tools MUST enforce the same Vault scope matrix.
4. **Fail-Closed Confirmation Replay:** Consumed `confirmation_id`s MUST return `ok: false` (`CONFIRMATION_ALREADY_USED`) with `details.existingOrderId`.
5. **Strict Last-Turn Confirmation Gate:** `place_order` in `packages/genie-agent` may only execute when `awaitingConfirmationMode` was set on the immediately preceding turn AND explicit affirmative consent is present.

---

## 3. Tooling, Storage & Git Hygiene Rules

- **Package Manager:** `pnpm` (`pnpm.cmd` on Windows PowerShell). Always run `pnpm build` before `pnpm typecheck` on cold checkouts so `@twiggy/domain` types and `genie-app-html.generated.ts` are built.
- **Git & Secret Hygiene (Strict):**
  - **NEVER commit:** `.env`, `.env.local`, `*.pem`, `*.key`, `.twiggy-local-pg/`, `evals/results/`, `*.generated.ts`, or any file `> 10 MB`.
  - **NEVER put Windows `file:///` paths** inside repository markdown (`README.md`, `ARCHITECTURE.md`).
- **Testing Gate:** No feature, bugfix, or refactor is complete until:
  - `pnpm build` exits `0`
  - `pnpm test:unit` passes 100% (`@twiggy/domain` + `@twiggy/genie-agent`)
  - `pnpm test:integration` passes 100% hermetically (`pglite://memory` locally, PostgreSQL 16 in CI)
