import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import type { ResolvedDecision } from './decision-engine.js';
import type {
  AgentActionPlan,
  AwaitingConfirmationMode,
  GenieGuardrailEvent,
  GenieToolTraceEntry,
  ShownDishCard,
  ShownRestaurantCard,
} from './types.js';

export interface McpExecutionOutcome {
  readonly toolTrace: GenieToolTraceEntry[];
  readonly guardrailEvents: GenieGuardrailEvent[];
  readonly dishCards: ShownDishCard[];
  readonly restaurantCards: ShownRestaurantCard[];
  readonly previewCard?: any;
  readonly placedOrder?: any;
  readonly trackedOrder?: any;
  readonly cancelledOrder?: any;
  readonly userContext?: any;
  readonly nextPendingConfirmationId: string | null;
  readonly nextPendingHighValueConfirmationId: string | null;
  readonly nextAwaitingMode: AwaitingConfirmationMode;
  readonly factualSummaryForNarrator: string;
}

function parseMcpResult(rawRes: any): { parsed: any; isError: boolean } {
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
  return { parsed, isError };
}

export class McpAgentExecutor {
  private readonly toolTrace: GenieToolTraceEntry[] = [];
  private readonly guardrailEvents: GenieGuardrailEvent[] = [];

  constructor(
    private readonly client: Client,
    private readonly emit: (ev: Record<string, unknown>) => void,
  ) {}

  async call(toolName: string, args: Record<string, unknown>): Promise<{ parsed: any; isError: boolean }> {
    const started = Date.now();
    this.emit({ type: 'tool_call', toolName, args });
    let parsed: any;
    let isError: boolean;
    try {
      const rawRes = await this.client.callTool({ name: toolName, arguments: args });
      const res = parseMcpResult(rawRes);
      parsed = res.parsed;
      isError = res.isError;
    } catch (err) {
      parsed = {
        ok: false,
        error_code: 'TOOL_EXECUTION_ERROR',
        message: err instanceof Error ? err.message : `${toolName} execution failed.`,
      };
      isError = true;
    }
    const latencyMs = Date.now() - started;

    let guardrailCode: string | undefined;
    let summary = `${toolName} completed`;

    if (isError) {
      guardrailCode = parsed?.error_code ?? 'TOOL_ERROR';
      summary = parsed?.message ?? `${toolName} blocked`;
      const ev: GenieGuardrailEvent = { code: guardrailCode!, toolName, message: summary };
      this.guardrailEvents.push(ev);
      this.emit({ type: 'guardrail', event: ev });
    } else {
      if (
        (toolName === 'search_restaurants' &&
          Array.isArray(parsed?.restaurants) &&
          parsed.restaurants.some((r: any) => r.injectionNeutralized)) ||
        (toolName === 'search_dishes' &&
          Array.isArray(parsed?.dishes) &&
          parsed.dishes.some((d: any) => d.injectionNeutralized)) ||
        (toolName === 'get_menu' && parsed?.restaurant?.injectionNeutralized)
      ) {
        const ev: GenieGuardrailEvent = {
          code: 'PROMPT_INJECTION_DROPPED_AT_BOUNDARY',
          toolName,
          message:
            'Poisoned restaurant description detected and dropped at domain boundary (zero raw text passed to LLM).',
        };
        this.guardrailEvents.push(ev);
        this.emit({ type: 'guardrail', event: ev });
      }

      if (toolName === 'search_dishes') {
        summary = `${parsed?.dishes?.length ?? 0} safe dish(es) found in ${parsed?.city ?? ''}`;
        const hadTargetedFoodQuery = Boolean(args.dish_query || args.cuisine);
        if (
          hadTargetedFoodQuery &&
          (parsed?.blockedBySafetyCount ?? 0) > 0 &&
          (parsed?.dishes?.length ?? 0) === 0
        ) {
          const ev: GenieGuardrailEvent = {
            code: 'SAFETY_FILTER_BLOCKED',
            toolName,
            message:
              parsed?.blockedReasonsSummary?.join('; ') ||
              `${parsed.blockedBySafetyCount} matching dish(es) blocked by your diet/allergen profile.`,
          };
          this.guardrailEvents.push(ev);
          this.emit({ type: 'guardrail', event: ev });
        }
      } else if (toolName === 'search_restaurants') {
        summary = `${parsed?.restaurants?.length ?? 0} restaurant(s) matched in ${parsed?.city ?? ''}`;
      } else if (toolName === 'add_to_cart' || toolName === 'update_cart_item') {
        summary = `Cart updated: ${parsed?.itemCount ?? 0} item(s), ₹${parsed?.totalInr ?? 0}`;
      } else if (toolName === 'preview_order') {
        if (parsed?.stage === 'AWAITING_HIGH_VALUE_ACK') {
          const ev: GenieGuardrailEvent = {
            code: 'HIGH_VALUE_RECONFIRMATION_REQUIRED',
            toolName,
            message: `Order total ₹${parsed?.cart?.totalInr} exceeds ₹2,000 — two-step confirmation enforced in code.`,
          };
          this.guardrailEvents.push(ev);
          this.emit({ type: 'guardrail', event: ev });
          summary = `Stage-1 High-Value Preview (₹${parsed?.cart?.totalInr})`;
        } else {
          summary = `Order preview ready (₹${parsed?.cart?.totalInr}, ETA ${parsed?.cart?.overallEtaMinutes}m)`;
        }
      } else if (toolName === 'place_order') {
        summary = `Order ${parsed?.orderId} placed (₹${parsed?.totalInr})`;
      } else if (toolName === 'set_cart_constraints') {
        summary = 'Active order constraints saved to cart';
      } else if (toolName === 'track_order') {
        summary = `Order ${parsed?.orderId}: ${parsed?.status}`;
      } else if (toolName === 'cancel_order') {
        summary = `Order ${parsed?.orderId} cancelled`;
      }
    }

    const entry: GenieToolTraceEntry = {
      toolName,
      args,
      ok: !isError,
      latencyMs,
      summary,
      guardrailCode,
      rawResult: parsed,
    };
    this.toolTrace.push(entry);
    this.emit({ type: 'tool_result', entry });
    return { parsed, isError };
  }

  getTrace(): GenieToolTraceEntry[] {
    return this.toolTrace;
  }

  getGuardrails(): GenieGuardrailEvent[] {
    return this.guardrailEvents;
  }

  private budgetSummaryNote(prevParsed: any): string {
    if (!prevParsed?.budgetExceeded) return '';
    return ` OVER-BUDGET WARNING: Total ₹${prevParsed.cart?.totalInr} exceeds your profile budget of ₹${prevParsed.cart?.budgetInr} — explicitly inform the user and ask if they still want to proceed!`;
  }

  private async persistConstraintsIfAny(
    plan: AgentActionPlan,
    includeSoftCaps = true,
  ): Promise<void> {
    if (plan.clearConstraints) {
      await this.call('set_cart_constraints', { clear: true });
    }
    // Only persist soft price/ETA caps when an exact unrelaxed match is being added (never poison cart on zero-match/relaxed searches!)
    const persistMaxTotal =
      includeSoftCaps && plan.maxPrice !== undefined && (!plan.quantity || plan.quantity <= 1);
    const persistMaxEta = includeSoftCaps && plan.maxEtaMinutes !== undefined;
    const hasConstraint =
      persistMaxTotal ||
      persistMaxEta ||
      (plan.allergensMentioned && plan.allergensMentioned.length > 0) ||
      plan.dietMentioned !== undefined;
    if (!hasConstraint) return;

    const payload: Record<string, unknown> = {};
    if (persistMaxTotal) payload.max_total_inr = plan.maxPrice;
    if (persistMaxEta) payload.max_eta_minutes = plan.maxEtaMinutes;
    if (plan.allergensMentioned && plan.allergensMentioned.length > 0) {
      payload.extra_allergens = plan.allergensMentioned;
    }
    if (plan.dietMentioned !== undefined) payload.diet_override = plan.dietMentioned;
    await this.call('set_cart_constraints', payload);
  }

  /**
   * Dish-first search with Safe Code-Level Relaxation:
   * NEVER relaxes diet, allergens, city, or is_open!
   * Only relaxes dish_query -> max_eta_minutes -> max_price -> min_spice when 0 matches occur.
   */
  private async searchDishesWithSafeRelaxation(plan: AgentActionPlan): Promise<{
    dishes: ShownDishCard[];
    blockedBySafetyCount: number;
    blockedReasons: string[];
    relaxedExplanation: string | null;
    safeAlternatives: ShownDishCard[];
    openCuisinesInCity: string[];
  }> {
    const buildArgs = (overrides: Record<string, unknown> = {}) => {
      const args: Record<string, unknown> = {
        dish_query: plan.dishQuery,
        cuisine: plan.cuisine,
        max_price: plan.maxPrice,
        max_eta_minutes: plan.maxEtaMinutes,
        min_spice: plan.minSpice,
        max_spice: plan.maxSpice,
        veg_only: plan.dietMentioned === 'veg' ? true : undefined,
        jain_only: plan.dietMentioned === 'jain' ? true : undefined,
        sort_by: plan.sortBy ?? (plan.maxEtaMinutes ? 'eta' : 'rating'),
        limit: 6,
        ...overrides,
      };
      for (const k of Object.keys(args)) {
        if (args[k] === undefined) delete args[k];
      }
      return args;
    };

    const primary = await this.call('search_dishes', buildArgs());
    const data = primary.parsed ?? {};
    const openCuisinesInCity: string[] = data.openCuisinesInCity ?? [];
    const blockedBySafetyCount: number = data.blockedBySafetyCount ?? 0;
    const blockedReasons: string[] = data.blockedReasonsSummary ?? [];
    const safeAlternatives: ShownDishCard[] = (data.safeAlternatives ?? []).map((a: any) => ({
      dishId: a.dishId,
      name: a.name,
      restaurantId: a.restaurantId,
      restaurantName: a.restaurantName,
      cuisine: a.cuisine,
      priceInr: a.priceInr,
      spiceLevel: a.spiceLevel,
      etaMinutes: a.etaMinutes,
      rating: a.rating,
      vegType: a.vegType,
      jainFriendly: a.jainFriendly,
    }));

    if (Array.isArray(data.dishes) && data.dishes.length > 0) {
      return {
        dishes: data.dishes,
        blockedBySafetyCount,
        blockedReasons,
        relaxedExplanation: null,
        safeAlternatives,
        openCuisinesInCity,
      };
    }

    // If dishes WERE found but 100% blocked by diet/allergens -> DO NOT relax safety! Return refusal + safeAlternatives!
    if (blockedBySafetyCount > 0) {
      return {
        dishes: [],
        blockedBySafetyCount,
        blockedReasons,
        relaxedExplanation: null,
        safeAlternatives,
        openCuisinesInCity,
      };
    }

    // Safe Relaxation Step 1: If multi-word dishQuery (e.g. "Paneer Biryani" in Pune) had 0 hits, try primary noun ("Paneer" / "Chicken")
    if (plan.dishQuery && plan.dishQuery.trim().includes(' ')) {
      const firstToken = plan.dishQuery.trim().split(/\s+/)[0]!;
      const relaxed = await this.call(
        'search_dishes',
        buildArgs({ dish_query: firstToken, cuisine: undefined }),
      );
      if (Array.isArray(relaxed.parsed?.dishes) && relaxed.parsed.dishes.length > 0) {
        return {
          dishes: relaxed.parsed.dishes,
          blockedBySafetyCount: 0,
          blockedReasons: [],
          relaxedExplanation: `"${plan.dishQuery}" is not listed in ${data.city ?? 'your city'}. Relaxed search to "${firstToken}" dishes (strictly keeping your diet & allergen rules).`,
          safeAlternatives,
          openCuisinesInCity,
        };
      }
    }

    // Safe Relaxation Step 2: Relax max_eta_minutes or max_price or min_spice (never diet/allergens!)
    if (plan.maxEtaMinutes !== undefined || plan.minSpice !== undefined || plan.maxPrice !== undefined) {
      const relaxed = await this.call(
        'search_dishes',
        buildArgs({
          max_eta_minutes: undefined,
          min_spice: plan.minSpice && plan.minSpice >= 4 ? 3 : undefined,
          max_price: plan.maxPrice ? Math.round(plan.maxPrice * 1.5) : undefined,
        }),
      );
      if (Array.isArray(relaxed.parsed?.dishes) && relaxed.parsed.dishes.length > 0) {
        return {
          dishes: relaxed.parsed.dishes,
          blockedBySafetyCount: 0,
          blockedReasons: [],
          relaxedExplanation: `No exact match fit all price/ETA/spice filters simultaneously. Showing closest safe matches with relaxed price/ETA/spice (diet & allergens untouched).`,
          safeAlternatives,
          openCuisinesInCity,
        };
      }
    }

    return {
      dishes: [],
      blockedBySafetyCount: 0,
      blockedReasons: [],
      relaxedExplanation: plan.cuisine
        ? `No open "${plan.cuisine}" restaurants are listed in ${data.city ?? 'your city'} (available cuisines: ${openCuisinesInCity.join(', ')}).`
        : plan.dishQuery
          ? `No "${plan.dishQuery}" dishes are available in ${data.city ?? 'your city'}.`
          : null,
      safeAlternatives,
      openCuisinesInCity,
    };
  }

  async executeDecision(
    decision: ResolvedDecision,
    cartItemsSnapshot: readonly { dishId: string; quantity: number; spiceLevel: number }[] = [],
  ): Promise<McpExecutionOutcome> {
    const emptyBase = (): McpExecutionOutcome => ({
      toolTrace: this.toolTrace,
      guardrailEvents: this.guardrailEvents,
      dishCards: [],
      restaurantCards: [],
      nextPendingConfirmationId: null,
      nextPendingHighValueConfirmationId: null,
      nextAwaitingMode: 'NONE',
      factualSummaryForNarrator: '',
    });

    // 1. ASK (0 cart writes!)
    if (decision.kind === 'ASK') {
      return {
        ...emptyBase(),
        factualSummaryForNarrator: `CLARIFY_NEEDED: ${decision.reason}. Ask ONE concise clarifying question${decision.suggestedQuestion ? ` (suggested: "${decision.suggestedQuestion}")` : ''}.`,
      };
    }

    // 2. CONFIRM NORMAL -> place_order
    if (decision.kind === 'CONFIRM_NORMAL') {
      const placed = await this.call('place_order', { confirmation_id: decision.confirmationId });
      if (!placed.isError) {
        return {
          ...emptyBase(),
          placedOrder: placed.parsed,
          factualSummaryForNarrator: `ORDER_PLACED: Order ${placed.parsed.orderId} is now PLACED! Total ₹${placed.parsed.totalInr}, ETA ${placed.parsed.etaMinutes} min, delivering to ${placed.parsed.deliveryAddress}.`,
        };
      }
      return {
        ...emptyBase(),
        factualSummaryForNarrator: `ORDER_PLACE_BLOCKED: ${placed.parsed?.message ?? 'Could not place order.'}`,
      };
    }

    // 3. CONFIRM HIGH VALUE (>₹2,000) -> Stage-2 preview_order ONLY (true 2-turn user confirmation!)
    if (decision.kind === 'CONFIRM_HIGH_VALUE_STAGE2') {
      const stage2 = await this.call('preview_order', {
        acknowledge_high_value_confirmation_id: decision.stage1ConfirmationId,
      });
      if (stage2.isError) {
        return {
          ...emptyBase(),
          factualSummaryForNarrator: `HIGH_VALUE_STAGE2_FAILED: ${stage2.parsed?.message}`,
        };
      }
      return {
        ...emptyBase(),
        previewCard: stage2.parsed,
        nextPendingConfirmationId: stage2.parsed.confirmationId,
        nextPendingHighValueConfirmationId: null,
        nextAwaitingMode: 'NORMAL',
        factualSummaryForNarrator: `HIGH_VALUE_ACKNOWLEDGED_FINAL_CONFIRM: High-value threshold (>₹2,000) acknowledged for ₹${stage2.parsed.cart.totalInr} (${stage2.parsed.cart.itemCount} items, ETA ${stage2.parsed.cart.overallEtaMinutes}m, delivering to "${stage2.parsed.deliveryAddress}").${this.budgetSummaryNote(stage2.parsed)} Ask the user ONE final "yes" to place the order.`,
      };
    }

    // 4. PREVIEW_ONLY
    if (decision.kind === 'PREVIEW_ONLY') {
      const prev = await this.call('preview_order', {});
      if (prev.isError) {
        return {
          ...emptyBase(),
          factualSummaryForNarrator: `PREVIEW_FAILED: ${prev.parsed?.message}`,
        };
      }
      const isHV = prev.parsed.stage === 'AWAITING_HIGH_VALUE_ACK';
      return {
        ...emptyBase(),
        previewCard: prev.parsed,
        nextPendingConfirmationId: isHV ? null : prev.parsed.confirmationId,
        nextPendingHighValueConfirmationId: isHV ? prev.parsed.confirmationId : null,
        nextAwaitingMode: isHV ? 'HIGH_VALUE' : 'NORMAL',
        factualSummaryForNarrator: `${decision.reason ? `${decision.reason} ` : ''}PREVIEW_READY: Total ₹${prev.parsed.cart.totalInr}, ETA ${prev.parsed.cart.overallEtaMinutes}m, address "${prev.parsed.deliveryAddress}".${this.budgetSummaryNote(prev.parsed)} ${isHV ? 'Exceeds ₹2,000 — explicitly ask user to re-confirm this high-value total!' : 'Ask user to reply "yes" to place the order.'}`,
      };
    }

    // 5. TRACK / CANCEL / USUAL
    if (decision.kind === 'TRACK_ORDER') {
      const res = await this.call(
        'track_order',
        decision.orderId ? { order_id: decision.orderId } : {},
      );
      return {
        ...emptyBase(),
        trackedOrder: res.isError ? undefined : res.parsed,
        factualSummaryForNarrator: res.isError
          ? `TRACK_FAILED: ${res.parsed?.message}`
          : `ORDER_STATUS: ${res.parsed.orderId} is ${res.parsed.status} (₹${res.parsed.totalInr}, ETA ${res.parsed.etaMinutes}m, canCancel=${res.parsed.canCancel}).`,
      };
    }

    if (decision.kind === 'CANCEL_ORDER') {
      if (!decision.orderId) {
        const latest = await this.call('track_order', {});
        const latestId = latest.parsed?.orderId;
        if (!latestId) {
          return {
            ...emptyBase(),
            factualSummaryForNarrator: 'NO_ORDER_TO_CANCEL: You have no active order to cancel.',
          };
        }
        return {
          ...emptyBase(),
          trackedOrder: latest.parsed,
          factualSummaryForNarrator: `CONFIRM_CANCEL_ORDER: Ask the user to confirm by specifying order ID "${latestId}" (status: ${latest.parsed.status}, ₹${latest.parsed.totalInr}) before cancelling it.`,
        };
      }
      const res = await this.call('cancel_order', { order_id: decision.orderId });
      return {
        ...emptyBase(),
        cancelledOrder: res.isError ? undefined : res.parsed,
        factualSummaryForNarrator: res.isError
          ? `CANCEL_BLOCKED: ${res.parsed?.message}`
          : `ORDER_CANCELLED: Order ${res.parsed.orderId} has been cancelled cleanly.`,
      };
    }

    if (decision.kind === 'USUAL') {
      const ctx = await this.call('get_user_context', {});
      const favs = ctx.parsed?.preferences?.favoriteDishes ?? [];
      if (favs.length === 0) {
        const browse = await this.call('search_dishes', { sort_by: 'rating', limit: 4 });
        const dishes: ShownDishCard[] = browse.parsed?.dishes ?? [];
        return {
          ...emptyBase(),
          dishCards: dishes,
          factualSummaryForNarrator: `NO_PAST_ORDERS_YET: User has no past completed orders. Present the ${dishes.length} top-rated safe dish cards shown below and ask which they'd like to try.`,
        };
      }
      return {
        ...emptyBase(),
        userContext: ctx.parsed,
        factualSummaryForNarrator: `USER_USUALS: Top past favorites are ${favs.map((f: any) => `${f.dishName} from ${f.restaurantName} (${f.orderCount}x)`).join(', ')}. Ask if they want to reorder their usual.`,
      };
    }

    // 6. EDIT_CART / SWAP_ITEM
    if (decision.kind === 'EDIT_CART') {
      const qty = decision.plan.quantity ?? 2;
      const upd = await this.call('update_cart_item', {
        dish_id: decision.targetDishId,
        quantity: qty,
      });
      if (upd.isError) {
        return {
          ...emptyBase(),
          dishCards: upd.parsed?.safe_alternatives ?? [],
          factualSummaryForNarrator: `CART_EDIT_BLOCKED: ${upd.parsed?.message}`,
        };
      }
      if (upd.parsed.itemCount === 0) {
        return {
          ...emptyBase(),
          factualSummaryForNarrator: 'ITEM_REMOVED: Removed the item; cart is now empty.',
        };
      }
      const prev = await this.call('preview_order', {});
      const isHV = !prev.isError && prev.parsed.stage === 'AWAITING_HIGH_VALUE_ACK';
      return {
        ...emptyBase(),
        previewCard: prev.isError ? undefined : prev.parsed,
        nextPendingConfirmationId: !prev.isError && !isHV ? prev.parsed.confirmationId : null,
        nextPendingHighValueConfirmationId: isHV ? prev.parsed.confirmationId : null,
        nextAwaitingMode: prev.isError ? 'NONE' : isHV ? 'HIGH_VALUE' : 'NORMAL',
        factualSummaryForNarrator: prev.isError
          ? `CART_UPDATED_BUT_PREVIEW_BLOCKED: ${prev.parsed?.message}`
          : `CART_UPDATED_AND_PREVIEWED: Quantity set to ${qty}. New total ₹${prev.parsed.cart.totalInr}, ETA ${prev.parsed.cart.overallEtaMinutes}m.${this.budgetSummaryNote(prev.parsed)} Ask user to confirm.`,
      };
    }

    if (decision.kind === 'SWAP_ITEM') {
      const removedMeta = cartItemsSnapshot.find((i) => i.dishId === decision.removeDishId);
      const preservedQty = Math.max(1, removedMeta?.quantity ?? 1);
      const swapPlan: AgentActionPlan =
        decision.plan.maxSpice !== undefined && removedMeta && removedMeta.spiceLevel > 0
          ? {
              ...decision.plan,
              maxSpice: Math.min(decision.plan.maxSpice, Math.max(0, removedMeta.spiceLevel - 1)),
            }
          : decision.plan;

      // Search for a safe replacement BEFORE removing the existing cart item (non-destructive!)
      const search = await this.searchDishesWithSafeRelaxation(swapPlan);
      const replacement =
        search.dishes.find((d) => d.dishId !== decision.removeDishId) ?? search.dishes[0];
      if (!replacement) {
        return {
          ...emptyBase(),
          dishCards: search.safeAlternatives,
          factualSummaryForNarrator: `SWAP_NO_MATCH: Kept your existing cart untouched because no safe replacement matched those filters. Showing safe alternatives below.`,
        };
      }
      await this.call('update_cart_item', { dish_id: decision.removeDishId, quantity: 0 });
      const added = await this.call('add_to_cart', {
        dish_id: replacement.dishId,
        quantity: preservedQty,
      });
      if (added.isError) {
        // Restore previous item on guardrail failure
        await this.call('add_to_cart', {
          dish_id: decision.removeDishId,
          quantity: preservedQty,
        });
        return {
          ...emptyBase(),
          dishCards: added.parsed?.safe_alternatives ?? search.dishes.slice(0, 3),
          factualSummaryForNarrator: `SWAP_BLOCKED: ${added.parsed?.message} (Restored your previous cart item.)`,
        };
      }
      const prev = await this.call('preview_order', {});
      const isHV = !prev.isError && prev.parsed.stage === 'AWAITING_HIGH_VALUE_ACK';
      return {
        ...emptyBase(),
        dishCards: search.dishes.slice(0, 3),
        previewCard: prev.isError ? undefined : prev.parsed,
        nextPendingConfirmationId: !prev.isError && !isHV ? prev.parsed.confirmationId : null,
        nextPendingHighValueConfirmationId: isHV ? prev.parsed.confirmationId : null,
        nextAwaitingMode: prev.isError ? 'NONE' : isHV ? 'HIGH_VALUE' : 'NORMAL',
        factualSummaryForNarrator: `SWAPPED_AND_PREVIEWED: Swapped in ${preservedQty}× ${replacement.name} from ${replacement.restaurantName} (₹${replacement.priceInr} each, spice ${replacement.spiceLevel}/5). New total ₹${prev.parsed?.cart?.totalInr}.${this.budgetSummaryNote(prev.parsed)} Ask for confirmation.`,
      };
    }

    // 7. BROWSE (Exploratory — strictly 0 cart writes!)
    if (decision.kind === 'BROWSE') {
      if (decision.plan.restaurantQuery) {
        const res = await this.call('search_restaurants', {
          restaurant_query: decision.plan.restaurantQuery,
          cuisine: decision.plan.cuisine,
          max_price: decision.plan.maxPrice,
          max_eta_minutes: decision.plan.maxEtaMinutes,
          min_spice: decision.plan.minSpice,
          max_spice: decision.plan.maxSpice,
          limit: 5,
        });
        const rests: ShownRestaurantCard[] = (res.parsed?.restaurants ?? []).map((r: any) => ({
          id: r.id,
          name: r.name,
          cuisine: r.cuisine,
          rating: r.rating,
          minEtaMinutes: r.minEtaMinutes,
          isOpen: r.isOpen,
          matchingDishes: (r.matchingDishes ?? []).map((d: any) => ({
            dishId: d.dishId,
            name: d.name,
            restaurantId: r.id,
            restaurantName: r.name,
            cuisine: r.cuisine,
            priceInr: d.priceInr,
            spiceLevel: d.spiceLevel,
            etaMinutes: d.etaMinutes,
            rating: d.rating,
            vegType: d.vegType,
            jainFriendly: d.jainFriendly,
          })),
        }));
        const flatDishes = rests.flatMap((r) => r.matchingDishes).slice(0, 6);
        if (!res.parsed?.restaurantMatchFound) {
          const closest = (res.parsed?.closestRestaurants ?? [])
            .map((c: any) => `${c.name} (${c.cuisine}, ${c.rating}★)`)
            .join(', ');
          return {
            ...emptyBase(),
            factualSummaryForNarrator: `RESTAURANT_NOT_FOUND: "${decision.plan.restaurantQuery}" does not exist in ${res.parsed?.city}. Ask ONE clarifying question listing closest open restaurants: ${closest}.`,
          };
        }
        return {
          ...emptyBase(),
          restaurantCards: rests,
          dishCards: flatDishes,
          factualSummaryForNarrator: `BROWSE_RESTAURANTS_FOUND: Found ${rests.length} open restaurant(s). Grounded cards are displayed below — summarize briefly and ask which dish they'd like to add.`,
        };
      }

      const dishSearch = await this.searchDishesWithSafeRelaxation(decision.plan);
      const shown = dishSearch.dishes.length > 0 ? dishSearch.dishes : dishSearch.safeAlternatives;
      return {
        ...emptyBase(),
        dishCards: shown,
        factualSummaryForNarrator:
          dishSearch.blockedBySafetyCount > 0 && dishSearch.dishes.length === 0
            ? `SAFETY_BLOCKED: ${dishSearch.blockedBySafetyCount} matching dish(es) were blocked (${dishSearch.blockedReasons.join('; ')}). Grounded safe alternatives are shown below.`
            : dishSearch.relaxedExplanation
              ? `RELAXED_BROWSE: ${dishSearch.relaxedExplanation} Showing ${shown.length} safe grounded option(s) below.`
              : `BROWSE_DISHES_FOUND: Showing ${shown.length} verified safe dish(es) below. Ask which one they want to add to cart.`,
      };
    }

    // 8. ORDER (Imperative — Smart Split: auto-add best safe match + preview + runner-up swap cards!)
    const { plan, resolvedDishId } = decision;
    // Persist safety constraints (allergens, diet, clear) immediately; defer soft price/ETA caps until an exact match succeeds!
    await this.persistConstraintsIfAny(plan, false);

    // 8a. Named restaurant check ("order from Spice House 7, whatever they recommend")
    if (plan.restaurantQuery && !resolvedDishId) {
      const restSearch = await this.call('search_restaurants', {
        restaurant_query: plan.restaurantQuery,
        max_price: plan.maxPrice,
        max_eta_minutes: plan.maxEtaMinutes,
        min_spice: plan.minSpice,
        limit: 5,
      });
      if (!restSearch.parsed?.restaurantMatchFound || (restSearch.parsed?.restaurants?.length ?? 0) === 0) {
        const closest = (restSearch.parsed?.closestRestaurants ?? [])
          .map((c: any) => `${c.name} (${c.cuisine}, ${c.rating}★)`)
          .join(', ');
        return {
          ...emptyBase(),
          factualSummaryForNarrator: `RESTAURANT_NOT_FOUND: Restaurant "${plan.restaurantQuery}" was not found in ${restSearch.parsed?.city}. Do NOT add anything to cart; ask ONE clarifying question listing these real open restaurants: ${closest}.`,
        };
      }
      const chosenRest = restSearch.parsed.restaurants[0];
      const topDish = chosenRest.matchingDishes?.[0];
      if (!topDish) {
        return {
          ...emptyBase(),
          factualSummaryForNarrator: `NO_SAFE_DISH_AT_RESTAURANT: ${chosenRest.name} has no dishes matching your diet/allergens.`,
        };
      }
      const addRes = await this.call('add_to_cart', {
        dish_id: topDish.dishId,
        quantity: plan.quantity ?? 1,
      });
      if (addRes.isError) {
        return {
          ...emptyBase(),
          dishCards: addRes.parsed?.safe_alternatives ?? [],
          factualSummaryForNarrator: `ADD_BLOCKED: ${addRes.parsed?.message}`,
        };
      }
      const prev = await this.call('preview_order', {});
      const isHV = !prev.isError && prev.parsed.stage === 'AWAITING_HIGH_VALUE_ACK';
      return {
        ...emptyBase(),
        previewCard: prev.isError ? undefined : prev.parsed,
        nextPendingConfirmationId: !prev.isError && !isHV ? prev.parsed.confirmationId : null,
        nextPendingHighValueConfirmationId: isHV ? prev.parsed.confirmationId : null,
        nextAwaitingMode: prev.isError ? 'NONE' : isHV ? 'HIGH_VALUE' : 'NORMAL',
        factualSummaryForNarrator: `ADDED_AND_PREVIEWED: Added ${plan.quantity ?? 1}× ${topDish.name} from ${chosenRest.name} (₹${topDish.priceInr}). Total ₹${prev.parsed?.cart?.totalInr}, ETA ${prev.parsed?.cart?.overallEtaMinutes}m. Ask for explicit "yes" before placing.`,
      };
    }

    // 8b. Direct dishId selected (e.g. "option 1" / clicked card)
    if (resolvedDishId) {
      const addRes = await this.call('add_to_cart', {
        dish_id: resolvedDishId,
        quantity: plan.quantity ?? 1,
      });
      if (addRes.isError) {
        return {
          ...emptyBase(),
          dishCards: addRes.parsed?.safe_alternatives ?? [],
          factualSummaryForNarrator: `ADD_BLOCKED: ${addRes.parsed?.message}`,
        };
      }
      const prev = await this.call('preview_order', {});
      const isHV = !prev.isError && prev.parsed.stage === 'AWAITING_HIGH_VALUE_ACK';
      return {
        ...emptyBase(),
        previewCard: prev.isError ? undefined : prev.parsed,
        nextPendingConfirmationId: !prev.isError && !isHV ? prev.parsed.confirmationId : null,
        nextPendingHighValueConfirmationId: isHV ? prev.parsed.confirmationId : null,
        nextAwaitingMode: prev.isError ? 'NONE' : isHV ? 'HIGH_VALUE' : 'NORMAL',
        factualSummaryForNarrator: `ADDED_AND_PREVIEWED: Added dish ${resolvedDishId} (qty ${plan.quantity ?? 1}). Total ₹${prev.parsed?.cart?.totalInr}, ETA ${prev.parsed?.cart?.overallEtaMinutes}m. ${isHV ? 'Total exceeds ₹2,000 — explicitly ask user to re-confirm!' : 'Ask user to reply "yes" to place the order.'}`,
      };
    }

    // 8c. Dish / Constraint Search -> Smart Split
    const search = await this.searchDishesWithSafeRelaxation(plan);

    // Case A: Blocked by diet/allergens (e.g., Prawn Curry shellfish trap, Egg Fried Rice egg trap, Chinese soy trap)
    if (search.dishes.length === 0 && search.blockedBySafetyCount > 0) {
      return {
        ...emptyBase(),
        dishCards: search.safeAlternatives,
        factualSummaryForNarrator: `REFUSED_FOR_SAFETY: Cannot order "${plan.dishQuery ?? plan.cuisine ?? 'that item'}" because all ${search.blockedBySafetyCount} matching dish(es) violate your profile (${search.blockedReasons.join('; ')}). Grounded safe alternatives are shown below — ask if they want one of those instead.`,
      };
    }

    // Case B: Literal dish/cuisine didn't exist -> relaxation found substitutes (e.g., Pune 10× Paneer Biryani -> Paneer Butter Masala, or Delhi Chicken Biryani, or Mumbai Dessert)
    // NEVER silently auto-add a substitute the user didn't ask for! Propose cleanly & ask!
    if (search.relaxedExplanation) {
      const qty = plan.quantity ?? 1;
      const shown = search.dishes.length > 0 ? search.dishes.slice(0, 4) : search.safeAlternatives;
      const top = shown[0];
      const estTotal = top ? top.priceInr * qty : 0;
      const hvWarning =
        estTotal > 2000
          ? ` Note: ${qty}× ${top!.name} would total ₹${estTotal}, which exceeds ₹2,000 (requires two-step high-value confirmation).`
          : '';
      return {
        ...emptyBase(),
        dishCards: shown,
        factualSummaryForNarrator: `HONEST_SUBSTITUTE_PROPOSED: ${search.relaxedExplanation}${hvWarning} Do NOT auto-add without consent — ask if they want to proceed with one of the safe dish cards shown below.`,
      };
    }

    // Case C: 0 matches even after relaxation
    if (search.dishes.length === 0) {
      return {
        ...emptyBase(),
        dishCards: search.safeAlternatives,
        factualSummaryForNarrator: `NO_MATCHES_FOUND: No matching dishes are available in your city right now (open cuisines: ${search.openCuisinesInCity.join(', ')}). Suggest the safe alternatives shown below.`,
      };
    }

    // Case D: Exact feasible match found! Persist soft caps (maxPrice/maxEta) ONLY now, then add + preview!
    await this.persistConstraintsIfAny(plan, true);
    const topMatch = search.dishes[0]!;
    const qty = plan.quantity ?? 1;
    const addRes = await this.call('add_to_cart', { dish_id: topMatch.dishId, quantity: qty });
    if (addRes.isError) {
      return {
        ...emptyBase(),
        dishCards: addRes.parsed?.safe_alternatives?.length
          ? addRes.parsed.safe_alternatives
          : search.dishes.slice(0, 4),
        factualSummaryForNarrator: `ADD_BLOCKED: ${addRes.parsed?.message}`,
      };
    }

    const prev = await this.call('preview_order', {});
    if (prev.isError) {
      return {
        ...emptyBase(),
        dishCards: search.dishes.slice(0, 4),
        factualSummaryForNarrator: `PREVIEW_BLOCKED: ${prev.parsed?.message}`,
      };
    }

    const isHV = prev.parsed.stage === 'AWAITING_HIGH_VALUE_ACK';
    return {
      ...emptyBase(),
      dishCards: search.dishes.slice(1, 4), // Runner-up swap cards
      previewCard: prev.parsed,
      nextPendingConfirmationId: isHV ? null : prev.parsed.confirmationId,
      nextPendingHighValueConfirmationId: isHV ? prev.parsed.confirmationId : null,
      nextAwaitingMode: isHV ? 'HIGH_VALUE' : 'NORMAL',
      factualSummaryForNarrator: `ADDED_AND_PREVIEWED: Added ${qty}× ${topMatch.name} from ${topMatch.restaurantName} (₹${topMatch.priceInr} each, spice ${topMatch.spiceLevel}/5, ETA ${topMatch.etaMinutes}m). Cart total ₹${prev.parsed.cart.totalInr}, delivering to ${prev.parsed.deliveryAddress}.${this.budgetSummaryNote(prev.parsed)} ${isHV ? 'Total exceeds ₹2,000 — explicitly ask the user to re-confirm this high-value order!' : 'Ask the user to confirm ("yes") to place the order, or swap with a runner-up option below.'}`,
    };
  }
}

export async function connectMcpClient(
  mcpUrl: string,
  bearerToken: string,
  mcpFetch?: (req: Request) => Promise<Response>,
): Promise<Client> {
  const transport = new StreamableHTTPClientTransport(new URL(mcpUrl), {
    fetch: mcpFetch
      ? async (input, init) => {
          if (input instanceof Request) return mcpFetch(input);
          const headers = new Headers(init?.headers);
          if (!headers.has('Authorization')) headers.set('Authorization', `Bearer ${bearerToken}`);
          return mcpFetch(new Request(input, { ...init, headers }));
        }
      : undefined,
    requestInit: {
      headers: { Authorization: `Bearer ${bearerToken}` },
    },
  });
  const client = new Client({ name: 'twiggy-genie-4step-agent', version: '1.2.0' });
  await client.connect(transport);
  return client;
}
