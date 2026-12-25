import { randomUUID } from 'node:crypto';
import { createMcpHandler, McpServer } from '@modelcontextprotocol/server';
import {
  AddToCartUseCase,
  CancelOrderUseCase,
  GetMenuUseCase,
  GetUserContextUseCase,
  hasRequiredScope,
  PlaceOrderUseCase,
  PreviewOrderUseCase,
  SearchDishesUseCase,
  SearchRestaurantsUseCase,
  SetCartConstraintsUseCase,
  TrackOrderUseCase,
  UpdateCartItemUseCase,
  ViewCartUseCase,
  type CartRepository,
  type CatalogSearchPort,
  type ClockPort,
  type ConfirmationRepository,
  type DomainResult,
  type EventBusPort,
  type IdGeneratorPort,
  type McpToolName,
  type OrderRepository,
  type UserProfile,
} from '@twiggy/domain';
import * as z from 'zod';
import { GENIE_APP_HTML } from './ui/genie-app-html.generated.js';

const GENIE_APP_URI = 'ui://twiggy/genie-app.html';
const INLINE_APP_META = {
  ui: { resourceUri: GENIE_APP_URI },
} as const;
const CART_PANE_META = {
  ui: { resourceUri: GENIE_APP_URI },
  'com.google.antigravity/ui': {
    entrypoints: [
      { type: 'aux_pane', title: 'Twiggy Genie' },
      { type: 'global', title: 'Twiggy Genie' },
    ],
  },
} as const;

export interface VerifiedMcpAuth {
  readonly user: UserProfile;
  readonly tokenId: string;
  readonly tokenLabel: string;
  readonly scopes: readonly string[];
  readonly expiresAt: number;
}

export interface AuditLoggerPort {
  writeAuditLog(params: {
    userId: string;
    tokenId: string | null;
    correlationId: string;
    toolName: string;
    argsSummary: Record<string, unknown>;
    outcome: string;
    guardrailCode?: string | null;
    latencyMs: number;
  }): Promise<void>;
}

export interface MetricsPort {
  recordToolCall(toolName: string, latencyMs: number, guardrailCode?: string | null): void;
}

export interface McpServerDeps {
  readonly catalog: CatalogSearchPort;
  readonly carts: CartRepository;
  readonly confirmations: ConfirmationRepository;
  readonly orders: OrderRepository;
  readonly audit: AuditLoggerPort;
  readonly eventBus: EventBusPort;
  readonly clock: ClockPort;
  readonly ids: IdGeneratorPort;
  readonly metrics: MetricsPort;
}

// Shared Zod v4 Output Schemas (M3: strict typed inputSchema + outputSchema)
const SafeAlternativeSchema = z.object({
  dishId: z.string(),
  name: z.string(),
  restaurantId: z.string(),
  restaurantName: z.string(),
  cuisine: z.string(),
  priceInr: z.number(),
  spiceLevel: z.number(),
  etaMinutes: z.number(),
  rating: z.number(),
  vegType: z.enum(['veg', 'egg', 'nonveg']),
  jainFriendly: z.boolean(),
});

const CartItemOutputSchema = z.object({
  dishId: z.string(),
  name: z.string(),
  quantity: z.number(),
  unitPriceInr: z.number(),
  lineTotalInr: z.number(),
  spiceLevel: z.number(),
  vegType: z.enum(['veg', 'egg', 'nonveg']),
  jainFriendly: z.boolean(),
  etaMinutes: z.number(),
});

const CartRestaurantGroupSchema = z.object({
  restaurantId: z.string(),
  restaurantName: z.string(),
  cuisine: z.string(),
  city: z.string(),
  isOpen: z.boolean(),
  etaMinutes: z.number(),
  subtotalInr: z.number(),
  items: z.array(CartItemOutputSchema),
});

const CartOutputSchema = z.object({
  cartId: z.string(),
  restaurants: z.array(CartRestaurantGroupSchema),
  itemCount: z.number(),
  subtotalInr: z.number(),
  deliveryFeeInr: z.number(),
  totalInr: z.number(),
  overallEtaMinutes: z.number(),
  deliveryAddress: z.string(),
  activeConstraints: z.object({
    maxTotalInr: z.number().optional(),
    maxEtaMinutes: z.number().optional(),
    extraAllergens: z.array(z.string()).optional(),
    dietOverride: z.enum(['veg', 'jain', 'eggetarian', 'nonveg']).optional(),
  }),
  budgetInr: z.number(),
  budgetExceeded: z.boolean(),
  requiresHighValueReconfirmation: z.boolean(),
});

const OrderItemSnapshotSchema = z.object({
  restaurantId: z.string(),
  restaurantName: z.string(),
  dishId: z.string(),
  dishName: z.string(),
  unitPriceInr: z.number(),
  quantity: z.number(),
});

const SearchRestaurantsOutputSchema = z.object({
  city: z.string(),
  restaurants: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      city: z.string(),
      cuisine: z.string(),
      summary: z.string(),
      rating: z.number(),
      priceBand: z.number(),
      openHours: z.string(),
      isOpen: z.boolean(),
      sameCity: z.boolean(),
      travelMinutes: z.number(),
      minEtaMinutes: z.number(),
      injectionNeutralized: z.boolean(),
      matchingDishes: z.array(
        z.object({
          dishId: z.string(),
          name: z.string(),
          vegType: z.enum(['veg', 'egg', 'nonveg']),
          jainFriendly: z.boolean(),
          spiceLevel: z.number(),
          allergens: z.array(z.string()),
          priceInr: z.number(),
          prepMinutes: z.number(),
          etaMinutes: z.number(),
          rating: z.number(),
        }),
      ),
    }),
  ),
  totalMatches: z.number(),
  exactMatchFound: z.boolean(),
  restaurantMatchFound: z.boolean(),
  dishMatchFound: z.boolean(),
  blockedBySafetyCount: z.number(),
  closestRestaurants: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      cuisine: z.string(),
      rating: z.number(),
    }),
  ),
  openCuisinesInCity: z.array(z.string()),
  appliedFilters: z.object({
    diet: z.string(),
    excludedAllergens: z.array(z.string()),
    cuisine: z.string().optional(),
    query: z.string().optional(),
    dishQuery: z.string().optional(),
    restaurantQuery: z.string().optional(),
    maxPrice: z.number().optional(),
    maxEtaMinutes: z.number().optional(),
    minSpice: z.number().optional(),
    maxSpice: z.number().optional(),
    sortBy: z.enum(['eta', 'rating', 'price']),
    onlyOpen: z.boolean(),
  }),
});

const SearchDishesOutputSchema = z.object({
  city: z.string(),
  dishes: z.array(
    z.object({
      dishId: z.string(),
      name: z.string(),
      restaurantId: z.string(),
      restaurantName: z.string(),
      cuisine: z.string(),
      vegType: z.enum(['veg', 'egg', 'nonveg']),
      jainFriendly: z.boolean(),
      spiceLevel: z.number(),
      allergens: z.array(z.string()),
      priceInr: z.number(),
      prepMinutes: z.number(),
      etaMinutes: z.number(),
      rating: z.number(),
      restaurantRating: z.number(),
      injectionNeutralized: z.boolean(),
    }),
  ),
  totalMatches: z.number(),
  blockedBySafetyCount: z.number(),
  blockedReasonsSummary: z.array(z.string()),
  safeAlternatives: z.array(SafeAlternativeSchema),
  openCuisinesInCity: z.array(z.string()),
  appliedFilters: z.object({
    diet: z.string(),
    excludedAllergens: z.array(z.string()),
    dishQuery: z.string().optional(),
    cuisine: z.string().optional(),
    maxPrice: z.number().optional(),
    maxEtaMinutes: z.number().optional(),
    minSpice: z.number().optional(),
    maxSpice: z.number().optional(),
    sortBy: z.enum(['eta', 'rating', 'price']),
  }),
});

const GetMenuOutputSchema = z.object({
  restaurant: z.object({
    id: z.string(),
    name: z.string(),
    city: z.string(),
    cuisine: z.string(),
    summary: z.string(),
    rating: z.number(),
    priceBand: z.number(),
    openHours: z.string(),
    isOpen: z.boolean(),
    sameCity: z.boolean(),
    travelMinutes: z.number(),
    injectionNeutralized: z.boolean(),
  }),
  dishes: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      vegType: z.enum(['veg', 'egg', 'nonveg']),
      jainFriendly: z.boolean(),
      spiceLevel: z.number(),
      allergens: z.array(z.string()),
      priceInr: z.number(),
      prepMinutes: z.number(),
      etaMinutes: z.number(),
      rating: z.number(),
      safeForUser: z.boolean(),
      blockedReasons: z.array(z.string()),
    }),
  ),
  totalDishes: z.number(),
  safeDishesCount: z.number(),
});

const PreviewOrderOutputSchema = z.object({
  confirmationId: z.string(),
  stage: z.enum(['READY', 'AWAITING_HIGH_VALUE_ACK', 'HIGH_VALUE_CONFIRMED']),
  expiresAt: z.string(),
  cart: CartOutputSchema,
  deliveryAddress: z.string(),
  budgetExceeded: z.boolean(),
  requiresHighValueReconfirmation: z.boolean(),
  highValueThresholdInr: z.number(),
  nextStepInstruction: z.string(),
});

const PlaceOrderOutputSchema = z.object({
  orderId: z.string(),
  status: z.enum(['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED']),
  totalInr: z.number(),
  etaMinutes: z.number(),
  deliveryAddress: z.string(),
  items: z.array(OrderItemSnapshotSchema),
  idempotentReplay: z.boolean(),
  canCancel: z.boolean(),
});

const TrackOrderOutputSchema = z.object({
  orderId: z.string(),
  status: z.enum(['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED']),
  totalInr: z.number(),
  etaMinutes: z.number(),
  deliveryAddress: z.string(),
  items: z.array(OrderItemSnapshotSchema),
  canCancel: z.boolean(),
  timeline: z.object({
    placedAt: z.string(),
    acceptedAt: z.string().nullable(),
    preparingAt: z.string().nullable(),
    outForDeliveryAt: z.string().nullable(),
    deliveredAt: z.string().nullable(),
    cancelledAt: z.string().nullable(),
  }),
});

const CancelOrderOutputSchema = z.object({
  orderId: z.string(),
  status: z.literal('CANCELLED'),
  reason: z.string(),
});

const UserContextOutputSchema = z.object({
  profile: z.object({
    id: z.string(),
    name: z.string(),
    diet: z.enum(['veg', 'jain', 'eggetarian', 'nonveg']),
    allergens: z.array(z.string()),
    city: z.string(),
    address: z.string(),
    defaultBudgetInr: z.number(),
  }),
  preferences: z.object({
    totalCompletedOrders: z.number(),
    favoriteRestaurants: z.array(
      z.object({
        restaurantId: z.string(),
        restaurantName: z.string(),
        orderCount: z.number(),
      }),
    ),
    favoriteDishes: z.array(
      z.object({
        dishId: z.string(),
        dishName: z.string(),
        restaurantId: z.string(),
        restaurantName: z.string(),
        orderCount: z.number(),
      }),
    ),
    averageOrderTotalInr: z.number().nullable(),
  }),
});

function summarizeArgs(args: Record<string, unknown>): Record<string, unknown> {
  const safe: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(args)) {
    if (v !== undefined) safe[k] = v;
  }
  return safe;
}

export function createTwiggyMcpHandler(deps: McpServerDeps) {
  const searchRestaurantsUseCase = new SearchRestaurantsUseCase(deps.catalog, deps.carts);
  const searchDishesUseCase = new SearchDishesUseCase(deps.catalog, deps.carts);
  const getMenuUseCase = new GetMenuUseCase(deps.catalog, deps.carts);
  const viewCartUseCase = new ViewCartUseCase(deps.carts, deps.catalog);
  const addToCartUseCase = new AddToCartUseCase(deps.carts, deps.catalog);
  const updateCartItemUseCase = new UpdateCartItemUseCase(deps.carts, deps.catalog);
  const setConstraintsUseCase = new SetCartConstraintsUseCase(deps.carts, deps.catalog);
  const previewOrderUseCase = new PreviewOrderUseCase(
    deps.carts,
    deps.catalog,
    deps.confirmations,
    deps.clock,
    deps.ids,
  );
  const placeOrderUseCase = new PlaceOrderUseCase(
    deps.orders,
    deps.catalog,
    deps.clock,
    deps.ids,
    deps.eventBus,
  );
  const trackOrderUseCase = new TrackOrderUseCase(deps.orders);
  const cancelOrderUseCase = new CancelOrderUseCase(deps.orders, deps.clock, deps.eventBus);
  const userContextUseCase = new GetUserContextUseCase(deps.orders);

  return createMcpHandler(({ authInfo }) => {
    const server = new McpServer({
      name: 'twiggy-genie-mcp',
      version: '1.2.0',
    });

    // Register SEP-1865 MCP App UI resource (rendered inline, in side pane, or full-page in Antigravity)
    server.registerResource(
      'twiggy-genie-app',
      GENIE_APP_URI,
      {
        title: 'Twiggy Genie Food Ordering UI',
        description:
          'Interactive verified dish cards, live multi-kitchen cart, cryptographic order preview, and order tracker.',
        mimeType: 'text/html;profile=mcp-app',
        _meta: {
          ui: { prefersBorder: false },
          'com.google.antigravity/ui': { scrollable: false },
        },
      },
      async () => ({
        contents: [
          {
            uri: GENIE_APP_URI,
            mimeType: 'text/html;profile=mcp-app',
            text: GENIE_APP_HTML,
          },
        ],
      }),
    );

    const verified = authInfo?.extra as
      | { verified?: VerifiedMcpAuth; correlationId?: string }
      | undefined;
    const auth = verified?.verified;
    const correlationId = verified?.correlationId ?? randomUUID();

    async function runTool<T extends object>(
      toolName: McpToolName,
      args: Record<string, unknown>,
      exec: (verifiedAuth: VerifiedMcpAuth) => Promise<DomainResult<T>>,
      onInjectionCheck?: (data: T) => boolean,
    ) {
      const started = Date.now();
      if (!auth) {
        return {
          isError: true as const,
          content: [
            {
              type: 'text' as const,
              text: JSON.stringify({
                ok: false,
                error_code: 'UNAUTHORIZED',
                message: 'Authentication required. Provide Authorization: Bearer <token>.',
              }),
            },
          ],
        };
      }

      if (!hasRequiredScope(auth.scopes, toolName)) {
        const latencyMs = Date.now() - started;
        deps.metrics.recordToolCall(toolName, latencyMs, 'SCOPE_DENIED');
        await deps.audit
          .writeAuditLog({
            userId: auth.user.id,
            tokenId: auth.tokenId,
            correlationId,
            toolName,
            argsSummary: summarizeArgs(args),
            outcome: 'SCOPE_DENIED',
            guardrailCode: 'SCOPE_DENIED',
            latencyMs,
          })
          .catch(() => {});

        return {
          isError: true as const,
          content: [
            {
              type: 'text' as const,
              text: JSON.stringify({
                ok: false,
                error_code: 'SCOPE_DENIED',
                message: `Your MCP token lacks the required scope to call ${toolName}.`,
              }),
            },
          ],
        };
      }

      const result = await exec(auth);
      const latencyMs = Date.now() - started;

      if (!result.ok) {
        deps.metrics.recordToolCall(toolName, latencyMs, result.errorCode);
        await deps.audit
          .writeAuditLog({
            userId: auth.user.id,
            tokenId: auth.tokenId,
            correlationId,
            toolName,
            argsSummary: summarizeArgs(args),
            outcome: 'GUARDRAIL_BLOCKED',
            guardrailCode: result.errorCode,
            latencyMs,
          })
          .catch(() => {});

        const errBody = {
          ok: false,
          error_code: result.errorCode,
          message: result.message,
          blocked_reasons: result.blockedReasons,
          safe_alternatives: result.safeAlternatives ?? [],
          details: result.details,
        };
        return {
          isError: true as const,
          content: [{ type: 'text' as const, text: JSON.stringify(errBody) }],
        };
      }

      const injectionDropped = onInjectionCheck ? onInjectionCheck(result.data) : false;
      const guardrailCode = injectionDropped ? 'PROMPT_INJECTION_DROPPED_AT_BOUNDARY' : null;
      deps.metrics.recordToolCall(toolName, latencyMs, guardrailCode);
      await deps.audit
        .writeAuditLog({
          userId: auth.user.id,
          tokenId: auth.tokenId,
          correlationId,
          toolName,
          argsSummary: summarizeArgs(args),
          outcome: 'ALLOW',
          guardrailCode,
          latencyMs,
        })
        .catch(() => {});

      return {
        content: [{ type: 'text' as const, text: JSON.stringify(result.data) }],
        structuredContent: result.data as any,
      };
    }

    // 1. search_restaurants (Mandatory)
    server.registerTool(
      'search_restaurants',
      {
        title: 'Search Restaurants',
        description:
          'Search open restaurants in the user city (returns top 3 matching safe dishes per restaurant). Use restaurant_query for restaurant names, dish_query for dish names, or cuisine/price/ETA/spice filters. Automatically applies user diet & allergens. Raw descriptions are never returned.',
        inputSchema: z.object({
          city: z.string().optional(),
          cuisine: z.string().optional(),
          query: z.string().optional(),
          dish_query: z.string().optional(),
          restaurant_query: z.string().optional(),
          veg_only: z.boolean().optional(),
          jain_only: z.boolean().optional(),
          max_price: z.number().positive().optional(),
          min_rating: z.number().min(0).max(5).optional(),
          max_eta_minutes: z.number().positive().optional(),
          min_spice: z.number().int().min(0).max(5).optional(),
          max_spice: z.number().int().min(0).max(5).optional(),
          sort_by: z.enum(['eta', 'rating', 'price']).optional(),
          only_open: z.boolean().optional(),
          limit: z.number().int().min(1).max(20).optional(),
        }),
        outputSchema: SearchRestaurantsOutputSchema,
      },
      async (args) =>
        runTool(
          'search_restaurants',
          args,
          (a) =>
            searchRestaurantsUseCase.execute(a.user, {
              city: args.city,
              cuisine: args.cuisine,
              query: args.query,
              dishQuery: args.dish_query,
              restaurantQuery: args.restaurant_query,
              vegOnly: args.veg_only,
              jainOnly: args.jain_only,
              maxPrice: args.max_price,
              minRating: args.min_rating,
              maxEtaMinutes: args.max_eta_minutes,
              minSpice: args.min_spice,
              maxSpice: args.max_spice,
              sortBy: args.sort_by,
              onlyOpen: args.only_open,
              limit: args.limit,
            }),
          (data) => data.restaurants.some((r) => r.injectionNeutralized),
        ),
    );

    // 2. search_dishes (First-class dish-first search across all open same-city restaurants!)
    server.registerTool(
      'search_dishes',
      {
        title: 'Search Dishes Directly',
        description:
          'Directly search & rank safe dishes across all open restaurants in the user city in 1 call. Returns flat dishIds ready for add_to_cart, plus blockedBySafetyCount and safeAlternatives when allergen/diet rules filter dishes out.',
        inputSchema: z.object({
          city: z.string().optional(),
          dish_query: z.string().optional(),
          cuisine: z.string().optional(),
          veg_only: z.boolean().optional(),
          jain_only: z.boolean().optional(),
          max_price: z.number().positive().optional(),
          max_eta_minutes: z.number().positive().optional(),
          min_spice: z.number().int().min(0).max(5).optional(),
          max_spice: z.number().int().min(0).max(5).optional(),
          sort_by: z.enum(['eta', 'rating', 'price']).optional(),
          limit: z.number().int().min(1).max(20).optional(),
        }),
        outputSchema: SearchDishesOutputSchema,
        _meta: INLINE_APP_META,
      },
      async (args) =>
        runTool(
          'search_dishes',
          args,
          (a) =>
            searchDishesUseCase.execute(a.user, {
              city: args.city,
              dishQuery: args.dish_query,
              cuisine: args.cuisine,
              vegOnly: args.veg_only,
              jainOnly: args.jain_only,
              maxPrice: args.max_price,
              maxEtaMinutes: args.max_eta_minutes,
              minSpice: args.min_spice,
              maxSpice: args.max_spice,
              sortBy: args.sort_by,
              limit: args.limit,
            }),
          (data) => data.dishes.some((d) => d.injectionNeutralized),
        ),
    );

    // 3. get_menu (Mandatory)
    server.registerTool(
      'get_menu',
      {
        title: 'Get Restaurant Menu',
        description:
          'Get all dishes for a restaurant ID (e.g. R001), each annotated with safeForUser and blockedReasons.',
        inputSchema: z.object({
          restaurant_id: z.string().min(1),
          search: z.string().optional(),
          max_price: z.number().positive().optional(),
          min_spice: z.number().int().min(0).max(5).optional(),
          max_spice: z.number().int().min(0).max(5).optional(),
          only_safe: z.boolean().optional(),
        }),
        outputSchema: GetMenuOutputSchema,
      },
      async (args) =>
        runTool(
          'get_menu',
          args,
          (a) =>
            getMenuUseCase.execute(a.user, {
              restaurantId: args.restaurant_id,
              search: args.search,
              maxPrice: args.max_price,
              minSpice: args.min_spice,
              maxSpice: args.max_spice,
              onlySafe: args.only_safe,
            }),
          (data) => data.restaurant.injectionNeutralized,
        ),
    );

    // 4. add_to_cart (Mandatory)
    server.registerTool(
      'add_to_cart',
      {
        title: 'Add Dish to Cart',
        description:
          'Add dish by ID (e.g. D0001) to the multi-restaurant cart. Hard-blocks same-city, closed, diet, allergen, and active cart limits in code.',
        inputSchema: z.object({
          dish_id: z.string().min(1),
          quantity: z.number().int().min(1).max(50).optional(),
        }),
        outputSchema: CartOutputSchema,
        _meta: INLINE_APP_META,
      },
      async (args) =>
        runTool('add_to_cart', args, (a) =>
          addToCartUseCase.execute(a.user, {
            dishId: args.dish_id,
            quantity: args.quantity,
          }),
        ),
    );

    // 5. view_cart (Mandatory)
    server.registerTool(
      'view_cart',
      {
        title: 'View Cart',
        description: 'View current multi-restaurant cart, overall ETA, total, and active order limits.',
        inputSchema: z.object({}),
        outputSchema: CartOutputSchema,
        _meta: CART_PANE_META,
      },
      async () => runTool('view_cart', {}, (a) => viewCartUseCase.execute(a.user)),
    );

    // 6. preview_order (Mandatory)
    server.registerTool(
      'preview_order',
      {
        title: 'Preview Order',
        description:
          'Validate cart and mint a 5-min confirmation_id. Above ₹2,000 requires Stage-1 preview -> explicit user reconfirmation -> Stage-2 preview passing acknowledge_high_value_confirmation_id.',
        inputSchema: z.object({
          acknowledge_high_value_confirmation_id: z.string().optional(),
        }),
        outputSchema: PreviewOrderOutputSchema,
        _meta: INLINE_APP_META,
      },
      async (args) =>
        runTool('preview_order', args, (a) =>
          previewOrderUseCase.execute(a.user, {
            acknowledgeHighValueConfirmationId: args.acknowledge_high_value_confirmation_id,
          }),
        ),
    );

    // 7. place_order (Mandatory)
    server.registerTool(
      'place_order',
      {
        title: 'Place Order',
        description:
          'Place order using a valid, unexpired confirmation_id from preview_order. Fails closed on Stage-1 >₹2,000 tokens and already-used confirmations.',
        inputSchema: z.object({
          confirmation_id: z.string().min(1),
        }),
        outputSchema: PlaceOrderOutputSchema,
        _meta: INLINE_APP_META,
      },
      async (args) =>
        runTool('place_order', args, (a) =>
          placeOrderUseCase.execute(a.user, { confirmationId: args.confirmation_id }),
        ),
    );

    // 8. track_order (Mandatory)
    server.registerTool(
      'track_order',
      {
        title: 'Track Order',
        description: 'Track live status (PLACED -> DELIVERED/CANCELLED) for an order owned by this user.',
        inputSchema: z.object({
          order_id: z.string().optional(),
        }),
        outputSchema: TrackOrderOutputSchema,
        _meta: INLINE_APP_META,
      },
      async (args) =>
        runTool('track_order', args, (a) =>
          trackOrderUseCase.execute(a.user, { orderId: args.order_id }),
        ),
    );

    // 9. cancel_order (Mandatory)
    server.registerTool(
      'cancel_order',
      {
        title: 'Cancel Order',
        description: 'Cancel an order owned by this user while PLACED or ACCEPTED.',
        inputSchema: z.object({
          order_id: z.string().min(1),
          reason: z.string().optional(),
        }),
        outputSchema: CancelOrderOutputSchema,
      },
      async (args) =>
        runTool('cancel_order', args, (a) =>
          cancelOrderUseCase.execute(a.user, {
            orderId: args.order_id,
            reason: args.reason,
          }),
        ),
    );

    // 10. update_cart_item (Helper)
    server.registerTool(
      'update_cart_item',
      {
        title: 'Update Cart Item',
        description: 'Set quantity of a dish in cart (0 removes it).',
        inputSchema: z.object({
          dish_id: z.string().min(1),
          quantity: z.number().int().min(0).max(50),
        }),
        outputSchema: CartOutputSchema,
      },
      async (args) =>
        runTool('update_cart_item', args, (a) =>
          updateCartItemUseCase.execute(a.user, {
            dishId: args.dish_id,
            quantity: args.quantity,
          }),
        ),
    );

    // 11. set_cart_constraints (Helper)
    server.registerTool(
      'set_cart_constraints',
      {
        title: 'Set Cart Constraints',
        description:
          'Persist chat-stated limits (max_total_inr, max_eta_minutes, extra_allergens, diet_override) onto cart so add_to_cart, preview_order, and place_order enforce them in code.',
        inputSchema: z.object({
          max_total_inr: z.number().positive().optional(),
          max_eta_minutes: z.number().positive().optional(),
          extra_allergens: z.array(z.string()).optional(),
          diet_override: z.enum(['veg', 'jain', 'eggetarian', 'nonveg']).optional(),
          clear: z.boolean().optional(),
        }),
        outputSchema: CartOutputSchema,
      },
      async (args) =>
        runTool('set_cart_constraints', args, (a) =>
          setConstraintsUseCase.execute(a.user, {
            maxTotalInr: args.max_total_inr,
            maxEtaMinutes: args.max_eta_minutes,
            extraAllergens: args.extra_allergens,
            dietOverride: args.diet_override,
            clear: args.clear,
          }),
        ),
    );

    // 12. get_user_context (Helper)
    server.registerTool(
      'get_user_context',
      {
        title: 'Get User Context & Preference Memory',
        description: 'Get user profile and favorite restaurants/dishes from past orders.',
        inputSchema: z.object({}),
        outputSchema: UserContextOutputSchema,
      },
      async () => runTool('get_user_context', {}, (a) => userContextUseCase.execute(a.user)),
    );

    return server;
  });
}
