import type { UserProfile } from '@twiggy/domain';
import { connectMcpClient, type GenieGuardrailEvent, type ShownDishCard, type ShownRestaurantCard } from '@twiggy/genie-agent';

const GEMINI_LIVE_BASE = 'https://generativelanguage.googleapis.com/v1beta';
export const GEMINI_LIVE_MODEL = 'gemini-live-1';
export const GEMINI_LIVE_VOICE = 'Fola';

export interface LiveSessionMintResult {
  readonly interactionId: string;
  readonly authToken: string;
  readonly expiresAt: string;
  readonly model: string;
  readonly voice: string;
}

export interface LiveToolExecutionResult {
  readonly ok: boolean;
  readonly isError: boolean;
  readonly latencyMs: number;
  readonly summary: string;
  readonly result: Record<string, unknown>;
  readonly dishCards: readonly ShownDishCard[];
  readonly restaurantCards: readonly ShownRestaurantCard[];
  readonly previewCard?: Record<string, unknown>;
  readonly placedOrder?: Record<string, unknown>;
  readonly guardrailEvents: readonly GenieGuardrailEvent[];
}

export const LIVE_VOICE_MCP_TOOLS = [
  {
    type: 'function',
    name: 'search_dishes',
    description:
      'Directly search and rank safe dishes across all open restaurants in the user city in 1 call. Automatically enforces user diet and allergens. Use this FIRST for dish, cuisine, spice, price, or ETA requests.',
    parameters: {
      type: 'object',
      properties: {
        dish_query: { type: 'string', description: 'Concrete dish keywords only (e.g. "Masala Dosa", "Paneer Biryani"). Never pass adjectives like "spicy" or "fast" here.' },
        cuisine: { type: 'string', description: 'Cuisine name (e.g. "South Indian", "North Indian", "Chinese", "Biryani", "Desserts", "Street Food", "Healthy", "Seafood").' },
        max_price: { type: 'number', description: 'Maximum price in INR.' },
        max_eta_minutes: { type: 'number', description: 'Maximum delivery ETA in minutes.' },
        min_spice: { type: 'integer', description: 'Minimum spice level 0-5 (spicy = 4).' },
        max_spice: { type: 'integer', description: 'Maximum spice level 0-5 (mild = 2).' },
        veg_only: { type: 'boolean' },
        jain_only: { type: 'boolean' },
        sort_by: { type: 'string', enum: ['eta', 'rating', 'price'] },
        limit: { type: 'integer', description: 'Max dishes to return (default 6).' },
      },
    },
  },
  {
    type: 'function',
    name: 'search_restaurants',
    description:
      'Search open restaurants in the user city by restaurant_query, dish_query, cuisine, price, ETA, or spice.',
    parameters: {
      type: 'object',
      properties: {
        restaurant_query: { type: 'string', description: 'Specific restaurant name if user named one.' },
        dish_query: { type: 'string' },
        cuisine: { type: 'string' },
        max_price: { type: 'number' },
        max_eta_minutes: { type: 'number' },
        min_spice: { type: 'integer' },
        max_spice: { type: 'integer' },
        sort_by: { type: 'string', enum: ['eta', 'rating', 'price'] },
        limit: { type: 'integer' },
      },
    },
  },
  {
    type: 'function',
    name: 'get_menu',
    description: 'Get menu dishes for a restaurant ID (e.g. R001), annotated with safety flags.',
    parameters: {
      type: 'object',
      required: ['restaurant_id'],
      properties: {
        restaurant_id: { type: 'string' },
        search: { type: 'string' },
        max_price: { type: 'number' },
        only_safe: { type: 'boolean' },
      },
    },
  },
  {
    type: 'function',
    name: 'add_to_cart',
    description:
      'Add a verified dishId (e.g. D2114) to the cart. Code hard-blocks allergens, diet violations, closed restaurants, cross-city dishes, and active limits.',
    parameters: {
      type: 'object',
      required: ['dish_id'],
      properties: {
        dish_id: { type: 'string' },
        quantity: { type: 'integer', description: 'Quantity 1..50 (default 1).' },
      },
    },
  },
  {
    type: 'function',
    name: 'update_cart_item',
    description: 'Update quantity of a dish currently in cart (0 removes it).',
    parameters: {
      type: 'object',
      required: ['dish_id', 'quantity'],
      properties: {
        dish_id: { type: 'string' },
        quantity: { type: 'integer' },
      },
    },
  },
  {
    type: 'function',
    name: 'view_cart',
    description: 'View current multi-restaurant cart, total, ETA, budget status, and active order limits.',
    parameters: { type: 'object', properties: {} },
  },
  {
    type: 'function',
    name: 'set_cart_constraints',
    description:
      'Persist user-stated order limits (max_total_inr, max_eta_minutes, extra_allergens, diet_override) or clear them.',
    parameters: {
      type: 'object',
      properties: {
        max_total_inr: { type: 'number' },
        max_eta_minutes: { type: 'number' },
        extra_allergens: { type: 'array', items: { type: 'string' } },
        diet_override: { type: 'string', enum: ['veg', 'jain', 'eggetarian', 'nonveg'] },
        clear: { type: 'boolean' },
      },
    },
  },
  {
    type: 'function',
    name: 'preview_order',
    description:
      'Validate cart against all 7 code guardrails and mint a 5-min confirmation_id. Orders > ₹2,000 require Stage-1 preview -> explicit user re-confirmation -> Stage-2 preview passing acknowledge_high_value_confirmation_id -> final user yes.',
    parameters: {
      type: 'object',
      properties: {
        acknowledge_high_value_confirmation_id: { type: 'string' },
      },
    },
  },
  {
    type: 'function',
    name: 'place_order',
    description:
      'Place the order ONLY AFTER preview_order AND explicit spoken/typed user confirmation ("yes"). Requires a valid placeable confirmation_id.',
    parameters: {
      type: 'object',
      required: ['confirmation_id'],
      properties: {
        confirmation_id: { type: 'string' },
      },
    },
  },
  {
    type: 'function',
    name: 'track_order',
    description: 'Track live status for a specific order_id or the latest order.',
    parameters: {
      type: 'object',
      properties: {
        order_id: { type: 'string' },
      },
    },
  },
  {
    type: 'function',
    name: 'cancel_order',
    description: 'Cancel a PLACED or ACCEPTED order by explicit order_id after confirming with the user.',
    parameters: {
      type: 'object',
      required: ['order_id'],
      properties: {
        order_id: { type: 'string' },
        reason: { type: 'string' },
      },
    },
  },
  {
    type: 'function',
    name: 'get_user_context',
    description: 'Fetch user profile and favorite past dishes ("my usual").',
    parameters: { type: 'object', properties: {} },
  },
] as const;

export const ALLOWED_LIVE_TOOL_NAMES = new Set<string>(LIVE_VOICE_MCP_TOOLS.map((t) => t.name));

export async function createGeminiLiveSession(params: {
  readonly apiKey: string;
  readonly user: UserProfile;
  readonly weatherHeadline: string;
  readonly openCuisinesInCity: readonly string[];
}): Promise<LiveSessionMintResult> {
  const { apiKey, user, weatherHeadline, openCuisinesInCity } = params;

  const systemInstruction = `You are Twiggy Genie, a warm, crisp, real-time voice culinary concierge helping ${user.name} order food in ${user.city}.
User safety profile (ENFORCED IN CODE by MCP tools):
- City: ${user.city} | Locked delivery address: ${user.address}
- Diet: ${user.diet} | Hard-blocked allergens: ${user.allergens.length > 0 ? user.allergens.join(', ') : 'none'}
- Default budget: ₹${user.defaultBudgetInr}
- Local context: ${weatherHeadline} | Open cuisines in ${user.city}: ${openCuisinesInCity.join(', ')}

STRICT VOICE CONCIERGE RULES:
1. Keep spoken responses warm, natural, and concise (1–3 short sentences) — never read out long JSON, dish IDs, or huge lists because verified Dish Cards and Order Preview Cards automatically appear on the user's screen whenever you call tools.
2. Match the user's language naturally (English or friendly Hinglish).
3. NEVER invent a restaurant, dish, price, or ETA. Always call search_dishes or search_restaurants first.
4. For exploratory requests ("show me spicy options"), call search_dishes and invite the user to pick one without adding to cart yet.
5. For imperative requests ("order something spicy under 300"), call search_dishes, add_to_cart for the top safe match, and preview_order — then STOP, state the dish, restaurant, total, and ETA, and WAIT for an explicit spoken "yes" before calling place_order.
6. NEVER call place_order without first calling preview_order AND hearing explicit confirmation ("yes", "confirm", "place it", "haan kar do"). If the user asks a question ("wait, how much?"), answer it and wait.
7. If preview_order returns budgetExceeded=true, explicitly warn that the total exceeds their ₹${user.defaultBudgetInr} budget before proceeding.
8. If preview_order returns stage="AWAITING_HIGH_VALUE_ACK" (total > ₹2,000), explicitly warn the user it exceeds ₹2,000 and ask for confirmation; after they confirm, call preview_order(acknowledge_high_value_confirmation_id=...) and ask ONE final "yes" before calling place_order.
9. If a tool blocks an allergen/diet/closed restaurant or returns 0 matches, explain honestly and offer the verified safe alternatives returned by the tool.`;

  const createRes = await fetch(`${GEMINI_LIVE_BASE}/interactions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey,
    },
    body: JSON.stringify({
      model: GEMINI_LIVE_MODEL,
      store: false,
      system_instruction: systemInstruction,
      tools: LIVE_VOICE_MCP_TOOLS,
      generation_config: {
        thinking_level: 'low',
        speech_config: [{ voice: GEMINI_LIVE_VOICE, language: 'en-US' }],
      },
    }),
    signal: AbortSignal.timeout(15_000),
  });

  if (!createRes.ok) {
    const errText = await createRes.text().catch(() => '');
    throw new Error(`Gemini Live session create failed (${createRes.status}): ${errText.slice(0, 240)}`);
  }

  const created = (await createRes.json()) as { id: string };

  const tokenRes = await fetch(
    `${GEMINI_LIVE_BASE}/interactions/${encodeURIComponent(created.id)}/auth_tokens`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify({}),
      signal: AbortSignal.timeout(10_000),
    },
  );

  if (!tokenRes.ok) {
    const errText = await tokenRes.text().catch(() => '');
    throw new Error(`Gemini Live auth token mint failed (${tokenRes.status}): ${errText.slice(0, 240)}`);
  }

  const minted = (await tokenRes.json()) as { auth_token: string; expires_at?: string };

  return {
    interactionId: created.id,
    authToken: minted.auth_token,
    expiresAt: minted.expires_at ?? new Date(Date.now() + 30 * 60_000).toISOString(),
    model: GEMINI_LIVE_MODEL,
    voice: GEMINI_LIVE_VOICE,
  };
}

export async function executeLiveToolViaMcp(params: {
  readonly mcpUrl: string;
  readonly bearerToken: string;
  readonly mcpFetch: (req: Request) => Promise<Response>;
  readonly toolName: string;
  readonly args: Record<string, unknown>;
}): Promise<LiveToolExecutionResult> {
  const started = Date.now();
  const client = await connectMcpClient(params.mcpUrl, params.bearerToken, params.mcpFetch);
  try {
    const rawRes = await client.callTool({ name: params.toolName, arguments: params.args });
    const latencyMs = Date.now() - started;

    const textBlock = (rawRes.content as Array<{ type: string; text?: string }>)?.find(
      (c) => c.type === 'text',
    );
    let parsed: Record<string, unknown> = (rawRes.structuredContent as Record<string, unknown>) ?? {};
    if (!rawRes.structuredContent && textBlock?.text) {
      try {
        parsed = JSON.parse(textBlock.text) as Record<string, unknown>;
      } catch {
        parsed = { text: textBlock.text };
      }
    }

    const isError = Boolean(rawRes.isError) || parsed.ok === false;
    const guardrailEvents: GenieGuardrailEvent[] = [];
    let dishCards: ShownDishCard[] = [];
    let restaurantCards: ShownRestaurantCard[] = [];
    let previewCard: Record<string, unknown> | undefined;
    let placedOrder: Record<string, unknown> | undefined;
    let summary = `${params.toolName} completed`;

    if (isError) {
      const code = String(parsed.error_code ?? 'TOOL_ERROR');
      const msg = String(parsed.message ?? `${params.toolName} blocked`);
      summary = msg;
      guardrailEvents.push({ code, toolName: params.toolName, message: msg });
      if (Array.isArray(parsed.safe_alternatives)) {
        dishCards = parsed.safe_alternatives as ShownDishCard[];
      }
    } else {
      if (params.toolName === 'search_dishes') {
        const dishes = (parsed.dishes as ShownDishCard[]) ?? [];
        const alts = (parsed.safeAlternatives as ShownDishCard[]) ?? [];
        dishCards = dishes.length > 0 ? dishes.slice(0, 6) : alts.slice(0, 4);
        summary = `${dishes.length} safe dish(es) found in ${String(parsed.city ?? '')}`;
        if (dishes.some((d: any) => d.injectionNeutralized)) {
          guardrailEvents.push({
            code: 'PROMPT_INJECTION_DROPPED_AT_BOUNDARY',
            toolName: 'search_dishes',
            message: 'Poisoned restaurant description dropped at domain boundary.',
          });
        }
        const hadTargetedFoodQuery = Boolean(params.args.dish_query || params.args.cuisine);
        if (hadTargetedFoodQuery && Number(parsed.blockedBySafetyCount ?? 0) > 0 && dishes.length === 0) {
          guardrailEvents.push({
            code: 'SAFETY_FILTER_BLOCKED',
            toolName: 'search_dishes',
            message:
              (parsed.blockedReasonsSummary as string[] | undefined)?.join('; ') ||
              `${parsed.blockedBySafetyCount} matching dish(es) blocked by your diet/allergen profile.`,
          });
        }
      } else if (params.toolName === 'search_restaurants') {
        const rests = (parsed.restaurants as any[]) ?? [];
        restaurantCards = rests.map((r) => ({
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
        dishCards = restaurantCards.flatMap((r) => r.matchingDishes).slice(0, 6);
        summary = `${rests.length} restaurant(s) matched`;
        if (rests.some((r) => r.injectionNeutralized)) {
          guardrailEvents.push({
            code: 'PROMPT_INJECTION_DROPPED_AT_BOUNDARY',
            toolName: 'search_restaurants',
            message: 'Poisoned restaurant description dropped at domain boundary.',
          });
        }
      } else if (params.toolName === 'get_menu') {
        const rest = parsed.restaurant as any;
        const safeItems = ((parsed.dishes as any[]) ?? []).filter((d) => d.safeForUser);
        dishCards = safeItems.slice(0, 6).map((d) => ({
          dishId: d.dishId,
          name: d.name,
          restaurantId: rest?.id ?? '',
          restaurantName: rest?.name ?? '',
          cuisine: rest?.cuisine ?? '',
          priceInr: d.priceInr,
          spiceLevel: d.spiceLevel,
          etaMinutes: d.etaMinutes,
          rating: d.rating,
          vegType: d.vegType,
          jainFriendly: d.jainFriendly,
        }));
        summary = `Loaded ${safeItems.length} safe menu item(s) from ${rest?.name ?? 'kitchen'}`;
        if (rest?.injectionNeutralized) {
          guardrailEvents.push({
            code: 'PROMPT_INJECTION_DROPPED_AT_BOUNDARY',
            toolName: 'get_menu',
            message: 'Poisoned restaurant description dropped at domain boundary.',
          });
        }
      } else if (params.toolName === 'preview_order') {
        previewCard = parsed;
        if (parsed.stage === 'AWAITING_HIGH_VALUE_ACK') {
          guardrailEvents.push({
            code: 'HIGH_VALUE_RECONFIRMATION_REQUIRED',
            toolName: 'preview_order',
            message: `Order total ₹${(parsed.cart as any)?.totalInr} exceeds ₹2,000 — two-step confirmation enforced in code.`,
          });
          summary = `Stage-1 High-Value Preview (₹${(parsed.cart as any)?.totalInr})`;
        } else {
          summary = `Order preview ready (₹${(parsed.cart as any)?.totalInr}, ETA ${(parsed.cart as any)?.overallEtaMinutes}m)`;
        }
      } else if (params.toolName === 'place_order') {
        placedOrder = parsed;
        summary = `Order ${String(parsed.orderId ?? '')} placed (₹${String(parsed.totalInr ?? '')})`;
      } else if (params.toolName === 'add_to_cart' || params.toolName === 'update_cart_item') {
        summary = `Cart updated: ${String(parsed.itemCount ?? 0)} item(s), ₹${String(parsed.totalInr ?? 0)}`;
      }
    }

    return {
      ok: !isError,
      isError,
      latencyMs,
      summary,
      result: parsed,
      dishCards,
      restaurantCards,
      previewCard,
      placedOrder,
      guardrailEvents,
    };
  } finally {
    await client.close().catch(() => {});
  }
}
