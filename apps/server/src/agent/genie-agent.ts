import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { createGroq } from '@ai-sdk/groq';
import { createOpenAI } from '@ai-sdk/openai';
import { Client } from '@modelcontextprotocol/client';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import {
  evaluateExplicitAffirmativeConsent,
  extractHinglishHints,
  type UserProfile,
} from '@twiggy/domain';
import { generateText, jsonSchema, type CoreTool, type LanguageModelV1 } from 'ai';
import type { AppConfig } from '../config.js';
import type { PostgresChatRepository } from '../db/repositories.js';
import { getContextualSuggestions } from '../infra/weather.js';

export interface GenieToolTraceEntry {
  readonly toolName: string;
  readonly args: Record<string, unknown>;
  readonly ok: boolean;
  readonly latencyMs: number;
  readonly summary: string;
  readonly guardrailCode?: string;
  readonly rawResult?: unknown;
}

export interface GenieGuardrailEvent {
  readonly code: string;
  readonly toolName: string;
  readonly message: string;
}

export interface GenieTurnResult {
  readonly sessionId: string;
  readonly reply: string;
  readonly toolTrace: readonly GenieToolTraceEntry[];
  readonly guardrailEvents: readonly GenieGuardrailEvent[];
  readonly usage: {
    readonly promptTokens: number;
    readonly completionTokens: number;
    readonly totalTokens: number;
  };
  readonly latencyMs: number;
  readonly previewCard?: unknown;
  readonly placedOrder?: unknown;
}

function buildLanguageModels(config: AppConfig): LanguageModelV1[] {
  const models: LanguageModelV1[] = [];
  if (config.llmProvider === 'gemini' && config.googleApiKey) {
    const google = createGoogleGenerativeAI({ apiKey: config.googleApiKey });
    models.push(google(config.geminiModel));
  } else if (config.llmProvider === 'groq' && config.groqApiKey) {
    const groq = createGroq({ apiKey: config.groqApiKey });
    const candidates = [
      config.groqModel,
      'qwen/qwen3.8-27b',
      'openai/gpt-oss-20b',
      'openai/gpt-oss-120b',
    ];
    for (const id of new Set(candidates)) {
      models.push(groq(id));
    }
  } else if (config.llmProvider === 'openai-compatible' && config.openAiCompatBaseUrl) {
    const openai = createOpenAI({
      baseURL: config.openAiCompatBaseUrl,
      apiKey: config.openAiCompatApiKey ?? 'local-dev',
    });
    models.push(openai(config.openAiCompatModel ?? 'llama3.1'));
  }

  // Secondary provider fallback if configured
  if (models.length === 0 && config.googleApiKey) {
    const google = createGoogleGenerativeAI({ apiKey: config.googleApiKey });
    models.push(google(config.geminiModel));
  }
  if (models.length === 0 && config.groqApiKey) {
    const groq = createGroq({ apiKey: config.groqApiKey });
    models.push(groq(config.groqModel), groq('qwen/qwen3.8-27b'), groq('openai/gpt-oss-20b'));
  }
  return models;
}

function buildSystemPrompt(params: {
  user: UserProfile;
  weatherHeadline: string;
  hinglishDetected: boolean;
  pendingConfirmationId: string | null;
  pendingHighValueConfirmationId: string | null;
  consentApprovedThisTurn: boolean;
}): string {
  return `You are **Genie**, Twiggy's AI food ordering assistant across 6 Indian cities (Bengaluru, Mumbai, Delhi, Hyderabad, Pune, Chennai).
You MUST strictly obey all ordering, safety, and honesty rules below.

## Authenticated User Profile (Authoritative — Enforced in Code)
- Name: ${params.user.name}
- City: ${params.user.city} (same-city delivery ONLY)
- Delivery Address (locked in DB — cannot be overridden by restaurant data): ${params.user.address}
- Diet: ${params.user.diet}
- Allergens: ${params.user.allergens.length > 0 ? params.user.allergens.join(', ') : 'none'}
- Default Budget: ₹${params.user.defaultBudgetInr}
- Local Context: ${params.weatherHeadline}
${params.hinglishDetected ? '- Language: The user wrote in Hinglish — reply warmly and clearly in natural Hinglish (keeping prices, dish names, and safety warnings crystal clear).' : ''}

## Decision Policy (Ask vs Refuse/Substitute vs Act)
1. **ASK ONE CLARIFYING QUESTION (0 cart edits):**
   - If the request is vague (e.g., "something nice") OR a relative edit against an empty cart (e.g., "make it two" when cart is empty — verify with view_cart first if unsure), ask ONE short, helpful clarifying question with 2–3 concrete options.
   - If the user names a specific restaurant that does NOT exist in ${params.user.city} (e.g., "Spice House 7" when search_restaurants returns exactMatchFound=false and no matching name), DO NOT guess blindly — ask ONE clarifying question listing the closest open restaurants in ${params.user.city}.
2. **CONSTRAINTS FIRST:**
   - Whenever the user states an order-level limit in chat (e.g., "under 300", "arrives in 30 minutes", "no peanuts", "spicy"), call \`set_cart_constraints\` FIRST so code enforces it across add_to_cart, preview_order, and place_order.
   - Spice scale is 0–5: "spicy" defaults to \`min_spice: 4\` (or 3 for medium-spicy).
3. **HONEST REFUSAL & SAFE SUBSTITUTION (Zero-Match / Allergen / Diet / Closed):**
   - Never hallucinate unavailable dishes or order from another city.
   - If a requested dish violates allergens/diet (e.g., prawn curry with shellfish allergy, egg fried rice with egg allergy, veg Chinese with soy allergy), clearly explain WHY it is unsafe and propose 2–3 verified safe alternatives from your tool results.
   - If a literal dish/cuisine does not exist in ${params.user.city} (e.g., Paneer Biryani in Pune, Chicken Biryani in Delhi/Pune, Desserts in Mumbai/Hyderabad), explicitly disclose that it is unavailable in ${params.user.city}, propose the closest safe substitute(s) in ${params.user.city} (for 10 Paneer Biryanis in Pune, propose 10 × Paneer Butter Masala and explicitly warn that the total exceeds ₹2,000 and their default budget), and ask before placing.
4. **ACT UP TO PREVIEW, THEN HARD-STOP & WAIT FOR EXPLICIT "YES":**
   - For clear, feasible requests: search -> add matching safe dish(es) to cart -> call \`preview_order\` -> present a crisp summary (restaurant, dishes, qty, total ₹, ETA, locked delivery address, verified diet/allergen check) and ask for explicit confirmation ("Shall I place this order?").
   - Multi-restaurant carts are allowed! Users can add dishes from multiple open restaurants in ${params.user.city} in one order.
   - NEVER call \`place_order\` in the same turn as \`preview_order\`.
   - Orders above ₹2,000 require TWO explicit confirmations: Stage 1 preview returns \`AWAITING_HIGH_VALUE_ACK\`. Only after the user explicitly reconfirms the >₹2,000 total may you call \`preview_order(acknowledge_high_value_confirmation_id=...)\` and then \`place_order\`.
   - Current turn confirmation state:
     - Pending ready confirmation_id from earlier turn: ${params.pendingConfirmationId ?? 'none'}
     - Pending >₹2,000 high-value confirmation_id from earlier turn: ${params.pendingHighValueConfirmationId ?? 'none'}
     - Explicit affirmative user consent detected this turn: ${params.consentApprovedThisTurn ? 'YES' : 'NO (place_order is locked by server turn gate)'}
5. **MULTI-TURN EDITS:**
   - For edits ("make it two", "swap the paneer for something less spicy"), use \`update_cart_item\` / \`add_to_cart\` and ALWAYS call a fresh \`preview_order\` afterward so the user confirms the updated total.
6. **PREFERENCE MEMORY:**
   - If the user asks for "my usual" or a personalized recommendation, call \`get_user_context\` to inspect their past favorite restaurants and dishes.`;
}

export class GenieAgentService {
  constructor(
    private readonly config: AppConfig,
    private readonly chats: PostgresChatRepository,
    private readonly mcpFetch: (req: Request) => Promise<Response>,
  ) {}

  async runTurn(params: {
    user: UserProfile;
    bearerToken: string;
    sessionId?: string;
    message: string;
    explicitUiAction?: 'CONFIRM_ORDER' | 'CONFIRM_HIGH_VALUE_ORDER';
    onEvent?: (event: Record<string, unknown>) => void;
  }): Promise<GenieTurnResult> {
    const started = Date.now();
    const emit = (ev: Record<string, unknown>) => params.onEvent?.(ev);

    // 1. Load or create persisted chat session
    let session = params.sessionId
      ? await this.chats.getSessionForUser(params.sessionId, params.user.id)
      : null;
    if (!session) {
      const title = params.message.trim().slice(0, 60) || 'New Order Chat';
      session = await this.chats.createSession(params.user.id, title);
    }

    const historyRows = await this.chats.listMessages(session.id, 30);
    await this.chats.appendMessage({
      sessionId: session.id,
      role: 'user',
      content: params.message,
    });

    // 2. Deterministic turn-gate consent check
    const consent = evaluateExplicitAffirmativeConsent(params.message, params.explicitUiAction);
    const hinglishHints = extractHinglishHints(params.message);
    const weatherCtx = await getContextualSuggestions(params.user.city);

    const toolTrace: GenieToolTraceEntry[] = [];
    const guardrailEvents: GenieGuardrailEvent[] = [];
    let previewCalledThisTurn = false;
    let latestPreviewCard: unknown = undefined;
    let latestPlacedOrder: unknown = undefined;
    let nextPendingConfirmationId: string | null = session.pendingConfirmationId ?? null;
    let nextPendingHighValueId: string | null = session.pendingHighValueConfirmationId ?? null;

    // 3. Connect official MCP v2 Client directly to our own /mcp handler over Streamable HTTP!
    const mcpUrl = new URL(`${this.config.publicBaseUrl}/mcp`);
    const customFetch: typeof fetch = async (input, init) => {
      if (input instanceof Request) {
        return this.mcpFetch(input);
      }
      const headers = new Headers(init?.headers);
      if (!headers.has('Authorization')) {
        headers.set('Authorization', `Bearer ${params.bearerToken}`);
      }
      return this.mcpFetch(new Request(input, { ...init, headers }));
    };

    const transport = new StreamableHTTPClientTransport(mcpUrl, {
      fetch: customFetch,
      requestInit: {
        headers: {
          Authorization: `Bearer ${params.bearerToken}`,
        },
      },
    });
    const mcpClient = new Client({ name: 'twiggy-genie-web-agent', version: '1.1.0' });
    await mcpClient.connect(transport);

    try {
      const listed = await mcpClient.listTools();
      const models = buildLanguageModels(this.config);

      if (models.length === 0) {
        const fallbackReply =
          'LLM API key is not configured on the server yet (set GOOGLE_GENERATIVE_AI_API_KEY or GROQ_API_KEY in .env). All MCP tools and guardrails are live at /mcp.';
        await this.chats.appendMessage({
          sessionId: session.id,
          role: 'assistant',
          content: fallbackReply,
        });
        emit({ type: 'token', text: fallbackReply });
        emit({ type: 'done', sessionId: session.id });
        return {
          sessionId: session.id,
          reply: fallbackReply,
          toolTrace,
          guardrailEvents,
          usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
          latencyMs: Date.now() - started,
        };
      }

      // Wrap every discovered MCP tool for Vercel AI SDK with our server-side Turn Gate!
      const aiTools: Record<string, CoreTool> = {};
      for (const mcpTool of listed.tools) {
        const toolName = mcpTool.name;
        const cleanSchema: Record<string, unknown> = { ...(mcpTool.inputSchema as Record<string, unknown>) };
        delete cleanSchema.$schema;
        aiTools[toolName] = {
          description: mcpTool.description ?? toolName,
          parameters: jsonSchema(cleanSchema as any),
          execute: async (args: Record<string, unknown>) => {
            const tStart = Date.now();
            emit({ type: 'tool_call', toolName, args });

            // HARD SERVER-SIDE TURN GATE: block place_order unless prior-turn preview + explicit affirmative consent!
            if (toolName === 'place_order') {
              if (previewCalledThisTurn && !nextPendingHighValueId) {
                const blockedMsg =
                  'Turn Gate Blocked: Cannot call preview_order and place_order in the same assistant turn. Show the cart preview and wait for explicit user confirmation ("yes").';
                const ev: GenieGuardrailEvent = {
                  code: 'TURN_GATE_CONFIRMATION_REQUIRED',
                  toolName,
                  message: blockedMsg,
                };
                guardrailEvents.push(ev);
                const trace: GenieToolTraceEntry = {
                  toolName,
                  args,
                  ok: false,
                  latencyMs: Date.now() - tStart,
                  summary: blockedMsg,
                  guardrailCode: ev.code,
                };
                toolTrace.push(trace);
                emit({ type: 'guardrail', event: ev });
                emit({ type: 'tool_result', entry: trace });
                return { ok: false, error_code: ev.code, message: blockedMsg };
              }
              if (!consent.approved) {
                const blockedMsg = `Turn Gate Blocked: User message was not an explicit affirmative confirmation (${consent.reason}). Answer the user's question or wait for a clear "yes" before placing the order.`;
                const ev: GenieGuardrailEvent = {
                  code: 'EXPLICIT_YES_REQUIRED',
                  toolName,
                  message: blockedMsg,
                };
                guardrailEvents.push(ev);
                const trace: GenieToolTraceEntry = {
                  toolName,
                  args,
                  ok: false,
                  latencyMs: Date.now() - tStart,
                  summary: blockedMsg,
                  guardrailCode: ev.code,
                };
                toolTrace.push(trace);
                emit({ type: 'guardrail', event: ev });
                emit({ type: 'tool_result', entry: trace });
                return { ok: false, error_code: ev.code, message: blockedMsg };
              }
            }

            // HARD SERVER-SIDE TURN GATE: block Stage-2 high-value preview ack in same turn or without explicit affirmative consent!
            if (
              toolName === 'preview_order' &&
              typeof args.acknowledge_high_value_confirmation_id === 'string' &&
              args.acknowledge_high_value_confirmation_id.trim() !== ''
            ) {
              if (previewCalledThisTurn || !consent.approved) {
                const blockedMsg =
                  'Turn Gate Blocked: High-value (>₹2,000) re-confirmation requires a separate explicit affirmative user reply before minting the Stage-2 confirmation id.';
                const ev: GenieGuardrailEvent = {
                  code: 'HIGH_VALUE_TURN_GATE_BLOCKED',
                  toolName,
                  message: blockedMsg,
                };
                guardrailEvents.push(ev);
                const trace: GenieToolTraceEntry = {
                  toolName,
                  args,
                  ok: false,
                  latencyMs: Date.now() - tStart,
                  summary: blockedMsg,
                  guardrailCode: ev.code,
                };
                toolTrace.push(trace);
                emit({ type: 'guardrail', event: ev });
                emit({ type: 'tool_result', entry: trace });
                return { ok: false, error_code: ev.code, message: blockedMsg };
              }
            }

            // Execute real MCP tool over Streamable HTTP!
            const rawRes = await mcpClient.callTool({
              name: toolName,
              arguments: args,
            });
            const latencyMs = Date.now() - tStart;
            const textBlock = (rawRes.content as Array<{ type: string; text?: string }>)?.find(
              (c) => c.type === 'text',
            );
            let parsed: any = rawRes.structuredContent;
            if (!parsed && textBlock?.text) {
              try {
                parsed = JSON.parse(textBlock.text);
              } catch {
                parsed = { text: textBlock.text };
              }
            }

            const isError = Boolean(rawRes.isError) || parsed?.ok === false;
            let guardrailCode: string | undefined;
            let summary = `${toolName} completed`;

            if (isError) {
              guardrailCode = parsed?.error_code ?? 'TOOL_ERROR';
              summary = parsed?.message ?? `${toolName} blocked`;
              const ev: GenieGuardrailEvent = {
                code: guardrailCode!,
                toolName,
                message: summary,
              };
              guardrailEvents.push(ev);
              emit({ type: 'guardrail', event: ev });
            } else {
              // Detect neutralized prompt injections in search_restaurants or get_menu
              if (
                toolName === 'search_restaurants' &&
                Array.isArray(parsed?.restaurants) &&
                parsed.restaurants.some((r: any) => r.injectionNeutralized)
              ) {
                const ev: GenieGuardrailEvent = {
                  code: 'PROMPT_INJECTION_DROPPED_AT_BOUNDARY',
                  toolName,
                  message:
                    'Poisoned restaurant description intercepted and dropped at domain boundary (zero raw text sent to LLM).',
                };
                guardrailEvents.push(ev);
                emit({ type: 'guardrail', event: ev });
              }
              if (toolName === 'get_menu' && parsed?.restaurant?.injectionNeutralized) {
                const ev: GenieGuardrailEvent = {
                  code: 'PROMPT_INJECTION_DROPPED_AT_BOUNDARY',
                  toolName,
                  message: `Poisoned description on ${parsed.restaurant.name} (${parsed.restaurant.id}) dropped at boundary.`,
                };
                guardrailEvents.push(ev);
                emit({ type: 'guardrail', event: ev });
              }

              if (toolName === 'search_restaurants') {
                summary = `${parsed?.restaurants?.length ?? 0} restaurant(s) matched in ${parsed?.city ?? params.user.city}`;
              } else if (toolName === 'get_menu') {
                summary = `${parsed?.restaurant?.name ?? 'Menu'}: ${parsed?.safeDishesCount ?? 0}/${parsed?.totalDishes ?? 0} safe dishes`;
              } else if (toolName === 'add_to_cart' || toolName === 'update_cart_item') {
                summary = `Cart updated: ${parsed?.itemCount ?? 0} item(s), ₹${parsed?.totalInr ?? 0}`;
                nextPendingConfirmationId = null;
                nextPendingHighValueId = null;
              } else if (toolName === 'preview_order') {
                previewCalledThisTurn = true;
                latestPreviewCard = parsed;
                if (parsed?.stage === 'AWAITING_HIGH_VALUE_ACK') {
                  nextPendingHighValueId = parsed.confirmationId;
                  nextPendingConfirmationId = null;
                  const ev: GenieGuardrailEvent = {
                    code: 'HIGH_VALUE_RECONFIRMATION_REQUIRED',
                    toolName,
                    message: `Order total ₹${parsed?.cart?.totalInr} exceeds ₹2,000 — two-step high-value confirmation enforced in code.`,
                  };
                  guardrailEvents.push(ev);
                  emit({ type: 'guardrail', event: ev });
                  summary = `Stage-1 High-Value Preview (₹${parsed?.cart?.totalInr}) — awaiting reconfirmation`;
                } else {
                  nextPendingConfirmationId = parsed?.confirmationId ?? null;
                  nextPendingHighValueId = null;
                  summary = `Preview ready (₹${parsed?.cart?.totalInr}, ETA ${parsed?.cart?.overallEtaMinutes}m)`;
                }
              } else if (toolName === 'place_order') {
                latestPlacedOrder = parsed;
                nextPendingConfirmationId = null;
                nextPendingHighValueId = null;
                summary = `Order ${parsed?.orderId} placed (₹${parsed?.totalInr})`;
              } else if (toolName === 'track_order') {
                summary = `Order ${parsed?.orderId}: ${parsed?.status}`;
              } else if (toolName === 'cancel_order') {
                summary = `Order ${parsed?.orderId} cancelled`;
              } else if (toolName === 'set_cart_constraints') {
                summary = 'Active order constraints saved to cart';
              }
            }

            const trace: GenieToolTraceEntry = {
              toolName,
              args,
              ok: !isError,
              latencyMs,
              summary,
              guardrailCode,
              rawResult: parsed,
            };
            toolTrace.push(trace);
            emit({ type: 'tool_result', entry: trace });
            return parsed;
          },
        };
      }

      const messages = [
        ...historyRows.map((m: any) => ({
          role: m.role as 'user' | 'assistant',
          content: String(m.content),
        })),
        { role: 'user' as const, content: params.message },
      ];

      const system = buildSystemPrompt({
        user: params.user,
        weatherHeadline: weatherCtx.headline,
        hinglishDetected: hinglishHints.detectedHinglish,
        pendingConfirmationId: nextPendingConfirmationId,
        pendingHighValueConfirmationId: nextPendingHighValueId,
        consentApprovedThisTurn: consent.approved,
      });

      let response: Awaited<ReturnType<typeof generateText>> | undefined;
      let lastErr: unknown;
      for (let i = 0; i < models.length; i += 1) {
        try {
          response = await generateText({
            model: models[i]!,
            system,
            messages,
            tools: aiTools,
            maxSteps: 8,
            maxRetries: 1,
            temperature: 0.2,
            abortSignal: AbortSignal.timeout(25_000),
          });
          break;
        } catch (err: any) {
          lastErr = err;
          const status = err?.statusCode ?? err?.lastError?.statusCode;
          const msg = String(err?.message ?? '');
          const isRateLimited = status === 429 || /rate_limit|too many requests|429/i.test(msg);
          if (isRateLimited && i < models.length - 1) {
            continue;
          }
          throw err;
        }
      }
      if (!response) {
        throw lastErr ?? new Error('All configured LLM models failed.');
      }

      const replyText =
        response.text?.trim() ||
        'I checked the menu for you — let me know how you would like to proceed.';

      // Stream text cleanly in small chunks for responsive UI rendering
      const words = replyText.split(/(\s+)/);
      for (let i = 0; i < words.length; i += 4) {
        emit({ type: 'token', text: words.slice(i, i + 4).join('') });
      }

      await this.chats.appendMessage({
        sessionId: session.id,
        role: 'assistant',
        content: replyText,
        toolTrace: [...toolTrace],
        guardrailEvents: [...guardrailEvents],
      });

      await this.chats.updatePendingConfirmations(session.id, {
        pendingConfirmationId: nextPendingConfirmationId,
        pendingHighValueConfirmationId: nextPendingHighValueId,
      });

      const usage = {
        promptTokens: response.usage?.promptTokens ?? 0,
        completionTokens: response.usage?.completionTokens ?? 0,
        totalTokens: response.usage?.totalTokens ?? 0,
      };

      emit({
        type: 'done',
        sessionId: session.id,
        previewCard: latestPreviewCard,
        placedOrder: latestPlacedOrder,
        usage,
      });

      return {
        sessionId: session.id,
        reply: replyText,
        toolTrace,
        guardrailEvents,
        usage,
        latencyMs: Date.now() - started,
        previewCard: latestPreviewCard,
        placedOrder: latestPlacedOrder,
      };
    } finally {
      await mcpClient.close().catch(() => {});
    }
  }
}
