import { streamText } from 'ai';
import { decideNextAction } from './decision-engine.js';
import { extractActionPlan } from './intent-extractor.js';
import { buildLanguageModels } from './llm-provider.js';
import { connectMcpClient, McpAgentExecutor } from './mcp-executor.js';
import type {
  ChatSessionPort,
  GenieTurnInput,
  GenieTurnResult,
  LlmProviderConfig,
} from './types.js';

export class GenieOrchestrator {
  constructor(
    private readonly config: LlmProviderConfig,
    private readonly chats: ChatSessionPort,
    private readonly mcpFetch?: (req: Request) => Promise<Response>,
  ) {}

  async runTurn(input: GenieTurnInput): Promise<GenieTurnResult> {
    const started = Date.now();
    const emit = (ev: Record<string, unknown>) => input.onEvent?.(ev);

    // 1. Load or create persisted session
    let session = input.sessionId
      ? await this.chats.getSessionForUser(input.sessionId, input.user.id)
      : null;
    if (!session) {
      session = await this.chats.createSession(
        input.user.id,
        input.message.trim().slice(0, 60) || 'New Order Chat',
      );
    }

    const recentMessages = await this.chats.listMessages(session.id, 8);
    await this.chats.appendMessage({
      sessionId: session.id,
      role: 'user',
      content: input.message,
    });

    const models = buildLanguageModels(this.config);
    const mcpEndpoint = `${this.config.publicBaseUrl}/mcp`;
    const mcpClient = await connectMcpClient(mcpEndpoint, input.bearerToken, this.mcpFetch);

    try {
      const executor = new McpAgentExecutor(mcpClient, emit);

      // Fetch live cart snapshot via /mcp (lightweight read) so Step 1 & Step 2 have exact truth
      const cartRes = await executor.call('view_cart', {});
      const cartData = cartRes.parsed ?? { itemCount: 0, totalInr: 0, restaurants: [] };
      const cartItemsSnapshot: Array<{ dishId: string; quantity: number; spiceLevel: number }> = (
        cartData.restaurants ?? []
      ).flatMap((r: any) =>
        (r.items ?? []).map((i: any) => ({
          dishId: i.dishId,
          quantity: i.quantity ?? 1,
          spiceLevel: i.spiceLevel ?? 2,
        })),
      );
      const cartDishIds: string[] = cartItemsSnapshot.map((i) => i.dishId);
      const cartSummaryText =
        cartData.itemCount > 0
          ? `${cartData.itemCount} item(s), ₹${cartData.totalInr}: ${(cartData.restaurants ?? [])
              .flatMap((r: any) => (r.items ?? []).map((i: any) => `${i.quantity}× ${i.name} (${i.dishId})`))
              .join(', ')}`
          : 'empty';

      // =====================================================================
      // STEP 1 — Typed Intent & Action Extractor (1 tiny LLM call, ~400 tokens)
      // =====================================================================
      const { plan, usage: extractUsage } = await extractActionPlan({
        models,
        user: input.user,
        message: input.message,
        explicitUiAction: input.explicitUiAction,
        recentMessages,
        cartSummaryText,
        cartItemCount: cartData.itemCount ?? 0,
        lastShownDishes: session.lastShownDishes ?? [],
        openCuisinesInCity: input.openCuisinesInCity,
        awaitingConfirmationMode: session.awaitingConfirmationMode ?? 'NONE',
      });

      // =====================================================================
      // STEP 2 — Deterministic Decision Engine (100% Pure TypeScript Code)
      // =====================================================================
      const decision = decideNextAction(plan, {
        userMessage: input.message,
        explicitUiAction: input.explicitUiAction,
        cartItemCount: cartData.itemCount ?? 0,
        cartDishIds,
        awaitingConfirmationMode: session.awaitingConfirmationMode ?? 'NONE',
        pendingConfirmationId: session.pendingConfirmationId,
        pendingHighValueConfirmationId: session.pendingHighValueConfirmationId,
        lastShownDishes: session.lastShownDishes ?? [],
      });

      // =====================================================================
      // STEP 2.5 — Strict Pre-Execution Gate Reset (H8)
      // Always disarm previous turn's confirmation BEFORE side effects so any
      // thrown error can never leave a stale confirmation armed!
      // =====================================================================
      if (session.awaitingConfirmationMode !== 'NONE') {
        await this.chats.updateSessionState(session.id, {
          pendingConfirmationId: null,
          pendingHighValueConfirmationId: null,
          awaitingConfirmationMode: 'NONE',
        });
      }

      // =====================================================================
      // STEP 3 — Deterministic MCP Executor + Safe Code Relaxation
      // =====================================================================
      const outcome = await executor.executeDecision(decision, cartItemsSnapshot);

      // Emit 100% grounded UI cards BEFORE streaming narration (zero hallucinated dishes/restaurants!)
      if (outcome.dishCards.length > 0) {
        emit({ type: 'dish_cards', dishes: outcome.dishCards });
      }
      if (outcome.restaurantCards.length > 0) {
        emit({ type: 'restaurant_cards', restaurants: outcome.restaurantCards });
      }

      // =====================================================================
      // STEP 4 — True Token-by-Token Streamed Narration (streamText, ~250 tokens)
      // =====================================================================
      let replyText = '';
      let narrateUsage = { promptTokens: 0, completionTokens: 0 };

      const narratorSystem = `You are Genie, Twiggy's warm, concise food ordering assistant.
CRITICAL RULES:
- Write 1–3 crisp sentences ONLY based STRICTLY on the FACTUAL RESULT below.
- NEVER invent, add, or guess any restaurant name, dish name, price, or ETA not explicitly present in the FACTUAL RESULT.
- Structured dish/restaurant/preview cards are already displayed visually under your message — do NOT print raw markdown tables.
- ${plan.hinglish ? 'Respond naturally in friendly Hinglish.' : 'Respond clearly in concise English.'}`;

      const narratorPrompt = `User said: "${input.message}"
User city: ${input.user.city} | Context: ${input.weatherHeadline}
FACTUAL RESULT FROM MCP TOOLS:
${outcome.factualSummaryForNarrator}
${outcome.dishCards.length > 0 ? `GROUNDED DISH CARDS SHOWN:\n${outcome.dishCards.map((d, i) => `${i + 1}. ${d.name} (${d.restaurantName}, ₹${d.priceInr}, spice ${d.spiceLevel}/5, ${d.etaMinutes}m)`).join('\n')}` : ''}`;

      if (models.length > 0) {
        for (let i = 0; i < models.length; i += 1) {
          try {
            let streamErr: unknown = null;
            const streamed = streamText({
              model: models[i]!,
              system: narratorSystem,
              prompt: narratorPrompt,
              temperature: 0.2,
              maxTokens: 220,
              maxRetries: 0,
              abortSignal: AbortSignal.timeout(18_000),
              onError: ({ error }) => {
                streamErr = error;
              },
            });
            let chunkText = '';
            for await (const delta of streamed.textStream) {
              chunkText += delta;
              emit({ type: 'token', text: delta });
            }
            if (streamErr) {
              throw streamErr;
            }
            replyText = chunkText;
            if (replyText.length > 0) {
              const u = await Promise.race([
                streamed.usage.catch(() => null),
                new Promise<null>((resolve) => setTimeout(() => resolve(null), 1000)),
              ]);
              narrateUsage = {
                promptTokens: u?.promptTokens ?? 0,
                completionTokens: u?.completionTokens ?? 0,
              };
            }
            break;
          } catch (err: any) {
            const status = err?.statusCode ?? err?.lastError?.statusCode;
            if ((status === 429 || /429|rate_limit/i.test(String(err?.message ?? ''))) && i < models.length - 1) {
              continue;
            }
            break;
          }
        }
      }

      // Deterministic grounded fallback sentence if LLM stream wasn't available
      if (!replyText.trim()) {
        replyText = outcome.factualSummaryForNarrator
          .replace(/^[A-Z0-9_]+:\s*/, '')
          .trim() || 'Here are the verified options for you — how would you like to proceed?';
        emit({ type: 'token', text: replyText });
      }

      // Persist turn & updated state (strictly resetting awaitingConfirmationMode on non-preview turns!)
      await this.chats.appendMessage({
        sessionId: session.id,
        role: 'assistant',
        content: replyText,
        toolTrace: outcome.toolTrace,
        guardrailEvents: outcome.guardrailEvents,
      });

      const nextShownDishes =
        outcome.dishCards.length > 0 ? outcome.dishCards : session.lastShownDishes;

      await this.chats.updateSessionState(session.id, {
        pendingConfirmationId: outcome.nextPendingConfirmationId,
        pendingHighValueConfirmationId: outcome.nextPendingHighValueConfirmationId,
        awaitingConfirmationMode: outcome.nextAwaitingMode,
        lastShownDishes: nextShownDishes,
      });

      const totalUsage = {
        promptTokens: extractUsage.promptTokens + narrateUsage.promptTokens,
        completionTokens: extractUsage.completionTokens + narrateUsage.completionTokens,
        totalTokens:
          extractUsage.promptTokens +
          extractUsage.completionTokens +
          narrateUsage.promptTokens +
          narrateUsage.completionTokens,
      };

      emit({
        type: 'done',
        sessionId: session.id,
        previewCard: outcome.previewCard,
        placedOrder: outcome.placedOrder,
        dishCards: outcome.dishCards,
        restaurantCards: outcome.restaurantCards,
        usage: totalUsage,
      });

      return {
        sessionId: session.id,
        reply: replyText,
        toolTrace: outcome.toolTrace,
        guardrailEvents: outcome.guardrailEvents,
        dishCards: outcome.dishCards,
        restaurantCards: outcome.restaurantCards,
        usage: totalUsage,
        latencyMs: Date.now() - started,
        previewCard: outcome.previewCard,
        placedOrder: outcome.placedOrder,
      };
    } finally {
      await mcpClient.close().catch(() => {});
    }
  }
}
