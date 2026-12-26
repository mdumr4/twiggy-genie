import type {
  Cart,
  ConfirmationStage,
  DomainResult,
  GuardrailViolation,
  Order,
  OrderConfirmation,
  OrderItemSnapshot,
  UserProfile,
} from '../entities/types.js';
import {
  CANCELLABLE_STATUSES,
  CONFIRMATION_TTL_MS,
  evaluateCartConstraints,
  evaluateDishSafety,
  HIGH_VALUE_THRESHOLD_INR,
  ORDER_STAGE_DURATIONS_MS,
  requiresHighValueReconfirmation,
} from '../guardrails/policies.js';
import type {
  CartRepository,
  CatalogSearchPort,
  ClockPort,
  ConfirmationRepository,
  EventBusPort,
  IdGeneratorPort,
  OrderRepository,
} from '../ports/repositories.js';
import { computeCartHash } from '../value-objects/cart-hash.js';
import { buildCartView, type CatalogReadSubset, type CartView } from './cart-use-cases.js';

export interface PreviewOrderOutput {
  readonly confirmationId: string;
  readonly stage: ConfirmationStage;
  readonly expiresAt: string;
  readonly cart: CartView;
  readonly deliveryAddress: string;
  readonly budgetExceeded: boolean;
  readonly requiresHighValueReconfirmation: boolean;
  readonly highValueThresholdInr: number;
  readonly nextStepInstruction: string;
}

export interface PlaceOrderOutput {
  readonly orderId: string;
  readonly status: Order['status'];
  readonly totalInr: number;
  readonly etaMinutes: number;
  readonly deliveryAddress: string;
  readonly items: readonly OrderItemSnapshot[];
  readonly idempotentReplay: boolean;
  readonly canCancel: boolean;
}

export interface TrackOrderOutput {
  readonly orderId: string;
  readonly status: Order['status'];
  readonly totalInr: number;
  readonly etaMinutes: number;
  readonly deliveryAddress: string;
  readonly items: readonly OrderItemSnapshot[];
  readonly canCancel: boolean;
  readonly timeline: {
    readonly placedAt: string;
    readonly acceptedAt: string | null;
    readonly preparingAt: string | null;
    readonly outForDeliveryAt: string | null;
    readonly deliveredAt: string | null;
    readonly cancelledAt: string | null;
  };
}

async function validateFullCartForCheckout(
  user: UserProfile,
  cart: Cart,
  catalog: CatalogReadSubset,
): Promise<
  | { readonly ok: true; readonly view: CartView; readonly items: readonly OrderItemSnapshot[]; readonly cartHash: string }
  | { readonly ok: false; readonly violations: readonly GuardrailViolation[] }
> {
  if (cart.items.length === 0) {
    return {
      ok: false,
      violations: [
        {
          code: 'CART_EMPTY',
          message: 'Your cart is empty. Add at least one dish before previewing or placing an order.',
        },
      ],
    };
  }

  const { view, dishesById, restaurantsById } = await buildCartView(user, cart, catalog);
  const violations: GuardrailViolation[] = [];
  const snapshots: OrderItemSnapshot[] = [];

  for (const ci of cart.items) {
    const dish = dishesById.get(ci.dishId);
    const restaurant = restaurantsById.get(ci.restaurantId);
    if (!dish || !restaurant) {
      violations.push({
        code: 'NOT_FOUND',
        message: `Cart item "${ci.dishId}" or restaurant "${ci.restaurantId}" is no longer available.`,
      });
      continue;
    }

    violations.push(...evaluateDishSafety(user, restaurant, dish, cart.activeConstraints));
    snapshots.push({
      restaurantId: restaurant.id,
      restaurantName: restaurant.name,
      dishId: dish.id,
      dishName: dish.name,
      unitPriceInr: dish.priceInr,
      quantity: ci.quantity,
    });
  }

  violations.push(
    ...evaluateCartConstraints(cart.activeConstraints, {
      totalInr: view.totalInr,
      overallEtaMinutes: view.overallEtaMinutes,
    }),
  );

  if (violations.length > 0) {
    return { ok: false, violations };
  }

  const cartHash = computeCartHash({
    items: cart.items,
    totalInr: view.totalInr,
    deliveryAddress: user.address,
    activeConstraints: cart.activeConstraints,
  });

  return { ok: true, view, items: snapshots, cartHash };
}

export class PreviewOrderUseCase {
  constructor(
    private readonly carts: CartRepository,
    private readonly catalog: CatalogSearchPort,
    private readonly confirmations: ConfirmationRepository,
    private readonly clock: ClockPort,
    private readonly ids: IdGeneratorPort,
  ) {}

  async execute(
    user: UserProfile,
    input: { readonly acknowledgeHighValueConfirmationId?: string } = {},
  ): Promise<DomainResult<PreviewOrderOutput>> {
    const cart = await this.carts.getOrCreateCart(user.id);
    const validation = await validateFullCartForCheckout(user, cart, this.catalog);
    if (!validation.ok) {
      const primary = validation.violations[0]!;
      return {
        ok: false,
        errorCode: primary.code,
        message: primary.message,
        blockedReasons: validation.violations.map((v) => `${v.code}: ${v.message}`),
        details: primary.details,
      };
    }

    const now = this.clock.now();
    const expiresAt = new Date(now.getTime() + CONFIRMATION_TTL_MS);
    const isHighValue = requiresHighValueReconfirmation(validation.view.totalInr);

    let stage: ConfirmationStage = 'READY';
    let parentConfirmationId: string | null = null;
    let idPrefix: 'conf' | 'conf_init' | 'conf_hv' = 'conf';

    if (isHighValue) {
      const ackId = input.acknowledgeHighValueConfirmationId?.trim();
      if (!ackId) {
        // Stage 1: ALWAYS requires explicit second step — cannot be bypassed in one call
        stage = 'AWAITING_HIGH_VALUE_ACK';
        idPrefix = 'conf_init';
      } else {
        const prior = await this.confirmations.getConfirmationById(ackId);
        if (
          !prior ||
          prior.userId !== user.id ||
          prior.stage !== 'AWAITING_HIGH_VALUE_ACK'
        ) {
          return {
            ok: false,
            errorCode: 'CONFIRMATION_INVALID',
            message:
              'Invalid high-value preview reference. Please call preview_order first to get an initial high-value confirmation id.',
            blockedReasons: ['INVALID_HIGH_VALUE_PARENT_CONFIRMATION'],
          };
        }
        if (prior.expiresAt.getTime() <= now.getTime()) {
          return {
            ok: false,
            errorCode: 'CONFIRMATION_EXPIRED',
            message: 'Initial high-value preview expired. Please preview the order again.',
            blockedReasons: ['HIGH_VALUE_PREVIEW_EXPIRED'],
          };
        }
        if (prior.cartHash !== validation.cartHash) {
          return {
            ok: false,
            errorCode: 'CART_CHANGED_SINCE_PREVIEW',
            message: 'Cart changed since the initial preview. Please preview again before reconfirming.',
            blockedReasons: ['CART_CHANGED'],
          };
        }

        // Stage 2: Mint distinct placeable confirmation token linked to Stage 1
        stage = 'HIGH_VALUE_CONFIRMED';
        parentConfirmationId = prior.id;
        idPrefix = 'conf_hv';
      }
    }

    const confirmation: OrderConfirmation = {
      id: this.ids.generateConfirmationId(idPrefix),
      userId: user.id,
      cartHash: validation.cartHash,
      totalInr: validation.view.totalInr,
      deliveryAddressSnapshot: user.address,
      stage,
      parentConfirmationId,
      consumedOrderId: null,
      expiresAt,
      consumedAt: null,
      createdAt: now,
    };

    await this.confirmations.createConfirmation(confirmation);

    const budgetWarning = validation.view.budgetExceeded
      ? ` NOTE: Total ₹${validation.view.totalInr} exceeds your profile budget of ₹${user.defaultBudgetInr} — explicitly warn the user and ask if they still want to proceed.`
      : '';

    const nextStepInstruction =
      stage === 'AWAITING_HIGH_VALUE_ACK'
        ? `Order total ₹${validation.view.totalInr} exceeds ₹${HIGH_VALUE_THRESHOLD_INR}.${budgetWarning} Show this preview, explicitly ask the user to confirm this high-value order, then call preview_order(acknowledge_high_value_confirmation_id="${confirmation.id}") to obtain a placeable confirmation id.`
        : `Show this preview to the user${budgetWarning ? ` (including the over-budget warning above)` : ''} and wait for explicit confirmation ("yes") before calling place_order(confirmation_id="${confirmation.id}").${budgetWarning}`;

    return {
      ok: true,
      data: {
        confirmationId: confirmation.id,
        stage,
        expiresAt: expiresAt.toISOString(),
        cart: validation.view,
        deliveryAddress: user.address,
        budgetExceeded: validation.view.budgetExceeded,
        requiresHighValueReconfirmation: stage === 'AWAITING_HIGH_VALUE_ACK',
        highValueThresholdInr: HIGH_VALUE_THRESHOLD_INR,
        nextStepInstruction,
      },
    };
  }
}

export class PlaceOrderUseCase {
  constructor(
    private readonly orders: OrderRepository,
    private readonly catalog: CatalogSearchPort,
    private readonly clock: ClockPort,
    private readonly ids: IdGeneratorPort,
    private readonly eventBus: EventBusPort,
  ) {}

  async execute(
    user: UserProfile,
    input: { readonly confirmationId: string },
  ): Promise<DomainResult<PlaceOrderOutput>> {
    const confirmationId = input.confirmationId.trim();
    if (!confirmationId) {
      return {
        ok: false,
        errorCode: 'CONFIRMATION_INVALID',
        message: 'A valid confirmation_id from preview_order is required.',
        blockedReasons: ['MISSING_CONFIRMATION_ID'],
      };
    }

    const now = this.clock.now();

    const txResult = await this.orders.runOrderPlacementTx(async (tx): Promise<DomainResult<PlaceOrderOutput>> => {
      // Lock cart row for duration of order placement transaction to prevent concurrent cart mutation races
      const lockedCart = await tx.getLockedCart(user.id);
      const confirmation = await tx.getConfirmationById(confirmationId);

      if (!confirmation || confirmation.userId !== user.id) {
        return {
          ok: false,
          errorCode: 'CONFIRMATION_INVALID',
          message: 'Confirmation id is invalid or does not belong to your account.',
          blockedReasons: ['CONFIRMATION_NOT_FOUND_OR_FOREIGN'],
        };
      }

      // Single-use confirmation enforcement: fail closed with CONFIRMATION_ALREADY_USED
      // while returning existingOrderId in details so an AI agent knows not to reorder!
      if (confirmation.consumedAt !== null && confirmation.consumedOrderId !== null) {
        const existingOrder = await tx.getOrderById(confirmation.consumedOrderId);
        return {
          ok: false,
          errorCode: 'CONFIRMATION_ALREADY_USED',
          message: existingOrder
            ? `Confirmation id was already used to place order ${existingOrder.id} (status: ${existingOrder.status}). Do not reorder — track ${existingOrder.id} instead.`
            : 'Confirmation id has already been used. Please preview again if you want to place a new order.',
          blockedReasons: ['CONFIRMATION_ALREADY_USED'],
          details: existingOrder
            ? { existingOrderId: existingOrder.id, existingOrderStatus: existingOrder.status }
            : undefined,
        };
      }

      // Hard-block Stage 1 high-value previews — cannot be bypassed on first call!
      if (confirmation.stage === 'AWAITING_HIGH_VALUE_ACK') {
        return {
          ok: false,
          errorCode: 'HIGH_VALUE_RECONFIRMATION_REQUIRED',
          message: `Order total ₹${confirmation.totalInr} exceeds ₹${HIGH_VALUE_THRESHOLD_INR} and requires explicit high-value re-confirmation. Ask the user again and call preview_order(acknowledge_high_value_confirmation_id="${confirmation.id}") to get the final confirmation id.`,
          blockedReasons: ['HIGH_VALUE_RECONFIRMATION_REQUIRED'],
          details: {
            totalInr: confirmation.totalInr,
            thresholdInr: HIGH_VALUE_THRESHOLD_INR,
            acknowledgeWithId: confirmation.id,
          },
        };
      }

      if (confirmation.expiresAt.getTime() <= now.getTime()) {
        return {
          ok: false,
          errorCode: 'CONFIRMATION_EXPIRED',
          message: 'Confirmation id has expired (5-minute limit). Please call preview_order again.',
          blockedReasons: ['CONFIRMATION_EXPIRED'],
        };
      }

      // Re-validate full cart & all 7 guardrails inside the SAME transaction connection
      const validation = await validateFullCartForCheckout(user, lockedCart, {
        getDishesByIds: (ids) => tx.getDishesByIds(ids),
        getRestaurantsByIds: (ids) => tx.getRestaurantsByIds(ids),
      });
      if (!validation.ok) {
        const primary = validation.violations[0]!;
        return {
          ok: false,
          errorCode: primary.code,
          message: primary.message,
          blockedReasons: validation.violations.map((v) => `${v.code}: ${v.message}`),
          details: primary.details,
        };
      }

      if (validation.cartHash !== confirmation.cartHash) {
        return {
          ok: false,
          errorCode: 'CART_CHANGED_SINCE_PREVIEW',
          message: 'Your cart or delivery address changed after preview_order. Please preview the order again.',
          blockedReasons: ['CART_HASH_MISMATCH'],
        };
      }

      const orderId = this.ids.generateOrderId();
      const firstStageMs = ORDER_STAGE_DURATIONS_MS.PLACED ?? 60_000;
      const newOrder: Order = {
        id: orderId,
        userId: user.id,
        status: 'PLACED',
        totalInr: validation.view.totalInr,
        etaMinutes: validation.view.overallEtaMinutes,
        deliveryAddress: user.address,
        confirmationId: confirmation.id,
        items: validation.items,
        timeline: {
          placedAt: now,
          acceptedAt: null,
          preparingAt: null,
          outForDeliveryAt: null,
          deliveredAt: null,
          cancelledAt: null,
        },
        nextTransitionAt: new Date(now.getTime() + firstStageMs),
      };

      const consumeResult = await tx.consumeConfirmationAndCreateOrder({
        confirmationId: confirmation.id,
        userId: user.id,
        expectedCartHash: validation.cartHash,
        order: newOrder,
        now,
      });

      if (!consumeResult.consumed) {
        if (consumeResult.existingOrderId) {
          return {
            ok: false,
            errorCode: 'CONFIRMATION_ALREADY_USED',
            message: `Confirmation id was already used to place order ${consumeResult.existingOrderId}. Do not reorder.`,
            blockedReasons: ['CONFIRMATION_ALREADY_USED'],
            details: { existingOrderId: consumeResult.existingOrderId },
          };
        }
        return {
          ok: false,
          errorCode: 'CONFIRMATION_INVALID',
          message: 'Confirmation could not be consumed. Please call preview_order again.',
          blockedReasons: ['CONFIRMATION_CONSUME_FAILED'],
        };
      }

      await tx.clearCart(user.id);

      return {
        ok: true,
        data: {
          orderId: newOrder.id,
          status: newOrder.status,
          totalInr: newOrder.totalInr,
          etaMinutes: newOrder.etaMinutes,
          deliveryAddress: newOrder.deliveryAddress,
          items: newOrder.items,
          idempotentReplay: false,
          canCancel: true,
        },
      };
    });

    if (txResult.ok && !txResult.data.idempotentReplay) {
      try {
        await this.eventBus.publishOrderStatus({
          orderId: txResult.data.orderId,
          userId: user.id,
          status: txResult.data.status,
          updatedAt: now.toISOString(),
          etaMinutes: txResult.data.etaMinutes,
        });
      } catch {
        // Order is already durably committed; notification failure must not fail checkout.
      }
    }

    return txResult;
  }
}

export class TrackOrderUseCase {
  constructor(private readonly orders: OrderRepository) {}

  async execute(
    user: UserProfile,
    input: { readonly orderId?: string } = {},
  ): Promise<DomainResult<TrackOrderOutput>> {
    const order = input.orderId?.trim()
      ? await this.orders.getOrderByIdForUser(input.orderId.trim(), user.id)
      : await this.orders.getLatestOrderForUser(user.id);

    if (!order) {
      return {
        ok: false,
        errorCode: 'NOT_FOUND',
        message: input.orderId
          ? `Order "${input.orderId}" was not found for your account.`
          : 'You have no orders yet.',
        blockedReasons: ['ORDER_NOT_FOUND'],
      };
    }

    return {
      ok: true,
      data: {
        orderId: order.id,
        status: order.status,
        totalInr: order.totalInr,
        etaMinutes: order.etaMinutes,
        deliveryAddress: order.deliveryAddress,
        items: order.items,
        canCancel: CANCELLABLE_STATUSES.has(order.status),
        timeline: {
          placedAt: order.timeline.placedAt.toISOString(),
          acceptedAt: order.timeline.acceptedAt?.toISOString() ?? null,
          preparingAt: order.timeline.preparingAt?.toISOString() ?? null,
          outForDeliveryAt: order.timeline.outForDeliveryAt?.toISOString() ?? null,
          deliveredAt: order.timeline.deliveredAt?.toISOString() ?? null,
          cancelledAt: order.timeline.cancelledAt?.toISOString() ?? null,
        },
      },
    };
  }
}

export class CancelOrderUseCase {
  constructor(
    private readonly orders: OrderRepository,
    private readonly clock: ClockPort,
    private readonly eventBus: EventBusPort,
  ) {}

  async execute(
    user: UserProfile,
    input: { readonly orderId: string; readonly reason?: string },
  ): Promise<DomainResult<{ readonly orderId: string; readonly status: 'CANCELLED'; readonly reason: string }>> {
    const now = this.clock.now();
    const { cancelled, order } = await this.orders.cancelOrderIfCancellable(
      input.orderId.trim(),
      user.id,
      now,
    );

    if (!order) {
      return {
        ok: false,
        errorCode: 'NOT_FOUND',
        message: `Order "${input.orderId}" was not found for your account.`,
        blockedReasons: ['ORDER_NOT_FOUND'],
      };
    }

    if (!cancelled) {
      return {
        ok: false,
        errorCode: 'CANCELLATION_WINDOW_CLOSED',
        message: `Order "${order.id}" cannot be cancelled because its status is already ${order.status}. Orders can only be cancelled while PLACED or ACCEPTED.`,
        blockedReasons: [`ORDER_STATUS_${order.status}`],
      };
    }

    try {
      await this.eventBus.publishOrderStatus({
        orderId: order.id,
        userId: user.id,
        status: 'CANCELLED',
        updatedAt: now.toISOString(),
        etaMinutes: 0,
      });
    } catch {
      // Cancellation is already durably committed; notification failure must not fail cancel.
    }

    return {
      ok: true,
      data: {
        orderId: order.id,
        status: 'CANCELLED',
        reason: input.reason?.trim() || 'Cancelled by user',
      },
    };
  }
}
