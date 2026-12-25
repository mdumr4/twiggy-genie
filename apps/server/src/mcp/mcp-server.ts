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
} from '@twiggy/domain';
import * as z from 'zod';
import type { VerifiedMcpAuth } from '../auth/vault-service.js';
import type { PostgresVaultRepository } from '../db/repositories.js';
import type { AppMetrics } from '../infra/metrics.js';

export interface McpServerDeps {
  readonly catalog: CatalogSearchPort;
  readonly carts: CartRepository;
  readonly confirmations: ConfirmationRepository;
  readonly orders: OrderRepository;
  readonly vault: PostgresVaultRepository;
  readonly eventBus: EventBusPort;
  readonly clock: ClockPort;
  readonly ids: IdGeneratorPort;
  readonly metrics: AppMetrics;
}

// Shared Zod v4 output schemas (M3: typed input AND output schemas)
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
    minSpice: z.number().optional(),
    maxSpice: z.number().optional(),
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
  appliedFilters: z.object({
    diet: z.string(),
    excludedAllergens: z.array(z.string()),
    cuisine: z.string().optional(),
    query: z.string().optional(),
    maxPrice: z.number().optional(),
    maxEtaMinutes: z.number().optional(),
    minSpice: z.number().optional(),
    maxSpice: z.number().optional(),
    onlyOpen: z.boolean(),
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
  const searchUseCase = new SearchRestaurantsUseCase(deps.catalog, deps.carts);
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
      version: '1.1.0',
    });

    const verified = (authInfo?.extra as { verified?: VerifiedMcpAuth; correlationId?: string } | undefined);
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
        await deps.vault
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
                message: `Your MCP token does not have the required scope to call ${toolName}.`,
              }),
            },
          ],
        };
      }

      const result = await exec(auth);
      const latencyMs = Date.now() - started;

      if (!result.ok) {
        deps.metrics.recordToolCall(toolName, latencyMs, result.errorCode);
        await deps.vault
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
      await deps.vault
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

    // 1. search_restaurants (Required)
    server.registerTool(
      'search_restaurants',
      {
        title: 'Search Restaurants & Matching Safe Dishes',
        description:
          'Search open restaurants and matching dishes filtered by city, cuisine, dish/restaurant query, diet, price, rating, spice level (0-5; spicy >= 4, medium-spicy >= 3), and delivery ETA. Automatically respects the authenticated user profile diet and allergens. Raw restaurant descriptions are never returned.',
        inputSchema: z.object({
          city: z.string().optional().describe('City name; defaults to user profile city'),
          cuisine: z.string().optional().describe('Cuisine filter e.g. South Indian, North Indian, Chinese, Biryani, Desserts, Street Food, Healthy, Seafood'),
          query: z.string().optional().describe('Dish or restaurant name search text'),
          veg_only: z.boolean().optional(),
          jain_only: z.boolean().optional(),
          max_price: z.number().positive().optional().describe('Maximum dish price in INR'),
          min_rating: z.number().min(0).max(5).optional(),
          max_eta_minutes: z.number().positive().optional().describe('Maximum delivery ETA in minutes'),
          min_spice: z.number().int().min(0).max(5).optional().describe('Minimum spice level (0-5; spicy >= 4)'),
          max_spice: z.number().int().min(0).max(5).optional(),
          only_open: z.boolean().optional().describe('Defaults to true'),
          limit: z.number().int().min(1).max(20).optional(),
        }),
        outputSchema: SearchRestaurantsOutputSchema,
      },
      async (args) =>
        runTool(
          'search_restaurants',
          args,
          (a) =>
            searchUseCase.execute(a.user, {
              city: args.city,
              cuisine: args.cuisine,
              query: args.query,
              vegOnly: args.veg_only,
              jainOnly: args.jain_only,
              maxPrice: args.max_price,
              minRating: args.min_rating,
              maxEtaMinutes: args.max_eta_minutes,
              minSpice: args.min_spice,
              maxSpice: args.max_spice,
              onlyOpen: args.only_open,
              limit: args.limit,
            }),
          (data) => data.restaurants.some((r) => r.injectionNeutralized),
        ),
    );

    // 2. get_menu (Required)
    server.registerTool(
      'get_menu',
      {
        title: 'Get Restaurant Menu',
        description:
          'Get dishes for a restaurant by ID (e.g. R001). Each dish includes safeForUser and blockedReasons based on the authenticated user profile (city, open status, diet, allergens).',
        inputSchema: z.object({
          restaurant_id: z.string().min(1).describe('Restaurant ID e.g. R001'),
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

    // 3. add_to_cart (Required)
    server.registerTool(
      'add_to_cart',
      {
        title: 'Add Dish to Cart',
        description:
          'Add a dish by ID (e.g. D0001) to the user multi-restaurant cart. Enforces same-city, open-restaurant, diet, allergen, and active cart constraints in code; returns safe alternatives on block.',
        inputSchema: z.object({
          dish_id: z.string().min(1).describe('Dish ID e.g. D0001'),
          quantity: z.number().int().min(1).max(50).optional().describe('Quantity (default 1)'),
        }),
        outputSchema: CartOutputSchema,
      },
      async (args) =>
        runTool('add_to_cart', args, (a) =>
          addToCartUseCase.execute(a.user, {
            dishId: args.dish_id,
            quantity: args.quantity,
          }),
        ),
    );

    // 4. view_cart (Required)
    server.registerTool(
      'view_cart',
      {
        title: 'View Cart',
        description: 'View the authenticated user current multi-restaurant cart, ETA, total, and active constraints.',
        inputSchema: z.object({}),
        outputSchema: CartOutputSchema,
      },
      async () => runTool('view_cart', {}, (a) => viewCartUseCase.execute(a.user)),
    );

    // 5. preview_order (Required)
    server.registerTool(
      'preview_order',
      {
        title: 'Preview Order & Mint Confirmation ID',
        description:
          'Validate the full cart and mint a 5-minute single-use confirmation_id. Orders above ₹2,000 require a two-step preview: first call returns AWAITING_HIGH_VALUE_ACK; after explicit user reconfirmation, call preview_order again passing acknowledge_high_value_confirmation_id to mint a placeable HIGH_VALUE_CONFIRMED token.',
        inputSchema: z.object({
          acknowledge_high_value_confirmation_id: z
            .string()
            .optional()
            .describe('Stage-1 confirmation_id from an earlier >₹2,000 preview_order after user explicitly reconfirmed'),
        }),
        outputSchema: PreviewOrderOutputSchema,
      },
      async (args) =>
        runTool('preview_order', args, (a) =>
          previewOrderUseCase.execute(a.user, {
            acknowledgeHighValueConfirmationId: args.acknowledge_high_value_confirmation_id,
          }),
        ),
    );

    // 6. place_order (Required)
    server.registerTool(
      'place_order',
      {
        title: 'Place Order',
        description:
          'Place the order using a valid, unexpired, ready confirmation_id from preview_order. Never succeeds without explicit preview confirmation; fails closed on Stage-1 >₹2,000 tokens; idempotent on replay.',
        inputSchema: z.object({
          confirmation_id: z.string().min(1).describe('Valid confirmation_id returned by preview_order'),
        }),
        outputSchema: PlaceOrderOutputSchema,
      },
      async (args) =>
        runTool('place_order', args, (a) =>
          placeOrderUseCase.execute(a.user, { confirmationId: args.confirmation_id }),
        ),
    );

    // 7. track_order (Required)
    server.registerTool(
      'track_order',
      {
        title: 'Track Order',
        description:
          'Track live status (PLACED -> ACCEPTED -> PREPARING -> OUT_FOR_DELIVERY -> DELIVERED / CANCELLED) for an order belonging to the authenticated user.',
        inputSchema: z.object({
          order_id: z.string().optional().describe('Order ID; omits to track latest order'),
        }),
        outputSchema: TrackOrderOutputSchema,
      },
      async (args) =>
        runTool('track_order', args, (a) =>
          trackOrderUseCase.execute(a.user, { orderId: args.order_id }),
        ),
    );

    // 8. cancel_order (Required)
    server.registerTool(
      'cancel_order',
      {
        title: 'Cancel Order',
        description: 'Cancel an order belonging to the authenticated user while status is PLACED or ACCEPTED.',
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

    // 9. update_cart_item (Helper for multi-turn edits)
    server.registerTool(
      'update_cart_item',
      {
        title: 'Update Cart Item Quantity',
        description: 'Set quantity of a dish in the cart (0 removes the dish).',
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

    // 10. set_cart_constraints (Helper for cart-persisted chat constraints)
    server.registerTool(
      'set_cart_constraints',
      {
        title: 'Set Active Cart Order Constraints',
        description:
          'Persist chat-stated limits (max_total_inr, max_eta_minutes, extra_allergens, min_spice, max_spice) onto the cart so add_to_cart, preview_order, and place_order enforce them in code.',
        inputSchema: z.object({
          max_total_inr: z.number().positive().optional(),
          max_eta_minutes: z.number().positive().optional(),
          extra_allergens: z.array(z.string()).optional(),
          min_spice: z.number().int().min(0).max(5).optional(),
          max_spice: z.number().int().min(0).max(5).optional(),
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
            minSpice: args.min_spice,
            maxSpice: args.max_spice,
            clear: args.clear,
          }),
        ),
    );

    // 11. get_user_context (Helper for profile & G2 preference memory)
    server.registerTool(
      'get_user_context',
      {
        title: 'Get User Profile & Preference Memory',
        description: 'Get the authenticated user profile (diet, allergens, city, budget) and favorite restaurants/dishes from past orders.',
        inputSchema: z.object({}),
        outputSchema: UserContextOutputSchema,
      },
      async () => runTool('get_user_context', {}, (a) => userContextUseCase.execute(a.user)),
    );

    return server;
  });
}
