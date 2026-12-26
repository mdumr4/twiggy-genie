import type {
  Cart,
  CartConstraints,
  CartItem,
  Dish,
  DomainResult,
  Restaurant,
  UserProfile,
} from '../entities/types.js';
import { normalizeAllergens, normalizeDiet } from '../entities/types.js';
import {
  evaluateCartConstraints,
  evaluateDishSafety,
  MAX_ITEM_QUANTITY,
  requiresHighValueReconfirmation,
} from '../guardrails/policies.js';
import type { CartRepository, CatalogSearchPort } from '../ports/repositories.js';
import { calculateDishEtaMinutes, calculateTravelMinutes } from '../value-objects/eta.js';

export interface CartRestaurantGroupView {
  readonly restaurantId: string;
  readonly restaurantName: string;
  readonly cuisine: string;
  readonly city: string;
  readonly isOpen: boolean;
  readonly etaMinutes: number;
  readonly subtotalInr: number;
  readonly items: readonly {
    readonly dishId: string;
    readonly name: string;
    readonly quantity: number;
    readonly unitPriceInr: number;
    readonly lineTotalInr: number;
    readonly spiceLevel: number;
    readonly vegType: 'veg' | 'egg' | 'nonveg';
    readonly jainFriendly: boolean;
    readonly etaMinutes: number;
  }[];
}

export interface CartView {
  readonly cartId: string;
  readonly restaurants: readonly CartRestaurantGroupView[];
  readonly itemCount: number;
  readonly subtotalInr: number;
  readonly deliveryFeeInr: number;
  readonly totalInr: number;
  readonly overallEtaMinutes: number;
  readonly deliveryAddress: string;
  readonly activeConstraints: CartConstraints;
  readonly budgetInr: number;
  readonly budgetExceeded: boolean;
  readonly requiresHighValueReconfirmation: boolean;
}

export type CatalogReadSubset = Pick<CatalogSearchPort, 'getDishesByIds' | 'getRestaurantsByIds'>;

export async function buildCartView(
  user: UserProfile,
  cart: Cart,
  catalog: CatalogReadSubset,
): Promise<{
  readonly view: CartView;
  readonly dishesById: ReadonlyMap<string, Dish>;
  readonly restaurantsById: ReadonlyMap<string, Restaurant>;
}> {
  if (cart.items.length === 0) {
    return {
      view: {
        cartId: cart.id,
        restaurants: [],
        itemCount: 0,
        subtotalInr: 0,
        deliveryFeeInr: 0,
        totalInr: 0,
        overallEtaMinutes: 0,
        deliveryAddress: user.address,
        activeConstraints: cart.activeConstraints,
        budgetInr: user.defaultBudgetInr,
        budgetExceeded: false,
        requiresHighValueReconfirmation: false,
      },
      dishesById: new Map(),
      restaurantsById: new Map(),
    };
  }

  const dishIds = [...new Set(cart.items.map((i) => i.dishId))];
  const restaurantIds = [...new Set(cart.items.map((i) => i.restaurantId))];
  const [dishesById, restaurantsById] = await Promise.all([
    catalog.getDishesByIds(dishIds),
    catalog.getRestaurantsByIds(restaurantIds),
  ]);

  const byRestaurant = new Map<string, CartItem[]>();
  for (const item of cart.items) {
    const list = byRestaurant.get(item.restaurantId) ?? [];
    list.push(item);
    byRestaurant.set(item.restaurantId, list);
  }

  const groups: CartRestaurantGroupView[] = [];
  let totalInr = 0;
  let itemCount = 0;
  let overallEtaMinutes = 0;

  for (const [restId, items] of byRestaurant.entries()) {
    const rest = restaurantsById.get(restId);
    if (!rest) continue;

    const travelMin = calculateTravelMinutes(
      { lat: rest.lat, lng: rest.lng },
      { lat: user.lat, lng: user.lng },
    );

    let subtotal = 0;
    let maxPrep = 0;
    const itemViews: CartRestaurantGroupView['items'][number][] = [];

    for (const ci of items) {
      const dish = dishesById.get(ci.dishId);
      if (!dish) continue;
      const lineTotal = dish.priceInr * ci.quantity;
      subtotal += lineTotal;
      itemCount += ci.quantity;
      if (dish.prepMinutes > maxPrep) maxPrep = dish.prepMinutes;
      itemViews.push({
        dishId: dish.id,
        name: dish.name,
        quantity: ci.quantity,
        unitPriceInr: dish.priceInr,
        lineTotalInr: lineTotal,
        spiceLevel: dish.spiceLevel,
        vegType: dish.vegType,
        jainFriendly: dish.jainFriendly,
        etaMinutes: dish.prepMinutes + travelMin,
      });
    }

    const restEta = maxPrep + travelMin;
    if (restEta > overallEtaMinutes) overallEtaMinutes = restEta;
    totalInr += subtotal;

    groups.push({
      restaurantId: rest.id,
      restaurantName: rest.name,
      cuisine: rest.cuisine,
      city: rest.city,
      isOpen: rest.isOpen,
      etaMinutes: restEta,
      subtotalInr: subtotal,
      items: itemViews,
    });
  }

  return {
    view: {
      cartId: cart.id,
      restaurants: groups,
      itemCount,
      subtotalInr: totalInr,
      deliveryFeeInr: 0,
      totalInr,
      overallEtaMinutes,
      deliveryAddress: user.address,
      activeConstraints: cart.activeConstraints,
      budgetInr: user.defaultBudgetInr,
      budgetExceeded: totalInr > user.defaultBudgetInr,
      requiresHighValueReconfirmation: requiresHighValueReconfirmation(totalInr),
    },
    dishesById,
    restaurantsById,
  };
}

export class ViewCartUseCase {
  constructor(
    private readonly carts: CartRepository,
    private readonly catalog: CatalogSearchPort,
  ) {}

  async execute(user: UserProfile): Promise<DomainResult<CartView>> {
    const cart = await this.carts.getOrCreateCart(user.id);
    const { view } = await buildCartView(user, cart, this.catalog);
    return { ok: true, data: view };
  }
}

export class AddToCartUseCase {
  constructor(
    private readonly carts: CartRepository,
    private readonly catalog: CatalogSearchPort,
  ) {}

  async execute(
    user: UserProfile,
    input: { readonly dishId: string; readonly quantity?: number },
  ): Promise<DomainResult<CartView>> {
    const quantity = input.quantity ?? 1;
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_ITEM_QUANTITY) {
      return {
        ok: false,
        errorCode: 'INVALID_INPUT',
        message: `Quantity must be an integer between 1 and ${MAX_ITEM_QUANTITY}.`,
        blockedReasons: ['INVALID_QUANTITY'],
      };
    }

    const dish = await this.catalog.getDishById(input.dishId.trim());
    if (!dish) {
      return {
        ok: false,
        errorCode: 'NOT_FOUND',
        message: `Dish "${input.dishId}" was not found.`,
        blockedReasons: ['DISH_NOT_FOUND'],
      };
    }

    const restaurant = await this.catalog.getRestaurantById(dish.restaurantId);
    if (!restaurant) {
      return {
        ok: false,
        errorCode: 'NOT_FOUND',
        message: `Restaurant "${dish.restaurantId}" for dish "${dish.id}" was not found.`,
        blockedReasons: ['RESTAURANT_NOT_FOUND'],
      };
    }

    const currentCart = await this.carts.getOrCreateCart(user.id);

    // 1. Check same-city, open status, diet, and profile + cart allergens
    const safetyViolations = evaluateDishSafety(
      user,
      restaurant,
      dish,
      currentCart.activeConstraints,
    );

    if (safetyViolations.length > 0) {
      const primary = safetyViolations[0]!;
      const alternatives = await this.catalog.findSafeAlternatives({
        user,
        constraints: currentCart.activeConstraints,
        preferredRestaurantId:
          restaurant.isOpen && restaurant.city === user.city ? restaurant.id : undefined,
        preferredCuisine: restaurant.cuisine,
        maxPriceInr: currentCart.activeConstraints.maxTotalInr,
        maxEtaMinutes: currentCart.activeConstraints.maxEtaMinutes,
        limit: 3,
      });

      return {
        ok: false,
        errorCode: primary.code,
        message: primary.message,
        blockedReasons: safetyViolations.map((v) => `${v.code}: ${v.message}`),
        safeAlternatives: alternatives,
        details: primary.details,
      };
    }

    // 2. Project resulting cart and check active session constraints (maxTotal, maxEta, spice)
    const existingItem = currentCart.items.find((i) => i.dishId === dish.id);
    const projectedQty = (existingItem?.quantity ?? 0) + quantity;
    if (projectedQty > MAX_ITEM_QUANTITY) {
      return {
        ok: false,
        errorCode: 'INVALID_INPUT',
        message: `Total quantity for ${dish.name} cannot exceed ${MAX_ITEM_QUANTITY}.`,
        blockedReasons: ['MAX_QUANTITY_EXCEEDED'],
      };
    }

    const projectedItems: CartItem[] = existingItem
      ? currentCart.items.map((i) =>
          i.dishId === dish.id ? { ...i, quantity: projectedQty } : i,
        )
      : [...currentCart.items, { dishId: dish.id, restaurantId: restaurant.id, quantity }];

    const projectedCart: Cart = { ...currentCart, items: projectedItems };
    const { view: projectedView } = await buildCartView(
      user,
      projectedCart,
      this.catalog,
    );

    const dishEta = calculateDishEtaMinutes(
      dish.prepMinutes,
      { lat: restaurant.lat, lng: restaurant.lng },
      { lat: user.lat, lng: user.lng },
    );

    const constraintViolations = evaluateCartConstraints(currentCart.activeConstraints, {
      totalInr: projectedView.totalInr,
      overallEtaMinutes: Math.max(projectedView.overallEtaMinutes, dishEta),
    });

    if (constraintViolations.length > 0) {
      const primary = constraintViolations[0]!;
      const remainingBudget =
        currentCart.activeConstraints.maxTotalInr !== undefined
          ? Math.max(0, currentCart.activeConstraints.maxTotalInr - (projectedView.totalInr - dish.priceInr * quantity))
          : undefined;
      const alternatives = await this.catalog.findSafeAlternatives({
        user,
        constraints: currentCart.activeConstraints,
        preferredCuisine: restaurant.cuisine,
        maxPriceInr: remainingBudget,
        maxEtaMinutes: currentCart.activeConstraints.maxEtaMinutes,
        limit: 3,
      });

      return {
        ok: false,
        errorCode: primary.code,
        message: primary.message,
        blockedReasons: constraintViolations.map((v) => `${v.code}: ${v.message}`),
        safeAlternatives: alternatives,
        details: primary.details,
      };
    }

    // 3. Persist mutation (multi-restaurant cart supported!)
    const updatedCart = await this.carts.upsertCartItem(
      user.id,
      restaurant.id,
      dish.id,
      projectedQty,
    );
    const { view } = await buildCartView(user, updatedCart, this.catalog);
    return { ok: true, data: view };
  }
}

export class UpdateCartItemUseCase {
  constructor(
    private readonly carts: CartRepository,
    private readonly catalog: CatalogSearchPort,
  ) {}

  async execute(
    user: UserProfile,
    input: { readonly dishId: string; readonly quantity: number },
  ): Promise<DomainResult<CartView>> {
    if (!Number.isInteger(input.quantity) || input.quantity < 0 || input.quantity > MAX_ITEM_QUANTITY) {
      return {
        ok: false,
        errorCode: 'INVALID_INPUT',
        message: `Quantity must be an integer between 0 and ${MAX_ITEM_QUANTITY}.`,
        blockedReasons: ['INVALID_QUANTITY'],
      };
    }

    const currentCart = await this.carts.getOrCreateCart(user.id);
    const existing = currentCart.items.find((i) => i.dishId === input.dishId.trim());

    if (input.quantity === 0) {
      const updated = await this.carts.setCartItemQuantity(user.id, input.dishId.trim(), 0);
      const { view } = await buildCartView(user, updated, this.catalog);
      return { ok: true, data: view };
    }

    if (!existing) {
      return {
        ok: false,
        errorCode: 'NOT_FOUND',
        message: `Dish "${input.dishId}" is not in your cart. Use add_to_cart to add a new dish.`,
        blockedReasons: ['ITEM_NOT_IN_CART'],
      };
    }

    const dish = await this.catalog.getDishById(existing.dishId);
    const restaurant = dish ? await this.catalog.getRestaurantById(dish.restaurantId) : null;
    if (!dish || !restaurant) {
      return {
        ok: false,
        errorCode: 'NOT_FOUND',
        message: `Dish "${input.dishId}" or its restaurant no longer exists.`,
        blockedReasons: ['DISH_NOT_FOUND'],
      };
    }

    const safetyViolations = evaluateDishSafety(
      user,
      restaurant,
      dish,
      currentCart.activeConstraints,
    );
    if (safetyViolations.length > 0) {
      const primary = safetyViolations[0]!;
      return {
        ok: false,
        errorCode: primary.code,
        message: primary.message,
        blockedReasons: safetyViolations.map((v) => `${v.code}: ${v.message}`),
      };
    }

    const projectedItems = currentCart.items.map((i) =>
      i.dishId === dish.id ? { ...i, quantity: input.quantity } : i,
    );
    const projectedCart: Cart = { ...currentCart, items: projectedItems };
    const { view: projectedView } = await buildCartView(
      user,
      projectedCart,
      this.catalog,
    );

    const constraintViolations = evaluateCartConstraints(currentCart.activeConstraints, {
      totalInr: projectedView.totalInr,
      overallEtaMinutes: projectedView.overallEtaMinutes,
    });

    if (constraintViolations.length > 0) {
      const primary = constraintViolations[0]!;
      return {
        ok: false,
        errorCode: primary.code,
        message: primary.message,
        blockedReasons: constraintViolations.map((v) => `${v.code}: ${v.message}`),
      };
    }

    const updated = await this.carts.setCartItemQuantity(user.id, dish.id, input.quantity);
    const { view } = await buildCartView(user, updated, this.catalog);
    return { ok: true, data: view };
  }
}

export class SetCartConstraintsUseCase {
  constructor(
    private readonly carts: CartRepository,
    private readonly catalog: CatalogSearchPort,
  ) {}

  async execute(
    user: UserProfile,
    input: {
      readonly maxTotalInr?: number;
      readonly maxEtaMinutes?: number;
      readonly extraAllergens?: readonly string[];
      readonly dietOverride?: string;
      readonly clear?: boolean;
    },
  ): Promise<DomainResult<CartView>> {
    if (input.clear) {
      const updated = await this.carts.updateCartConstraints(user.id, {}, true);
      const { view } = await buildCartView(user, updated, this.catalog);
      return { ok: true, data: view };
    }

    if (
      input.maxTotalInr !== undefined &&
      (typeof input.maxTotalInr !== 'number' || !Number.isFinite(input.maxTotalInr) || input.maxTotalInr <= 0)
    ) {
      return {
        ok: false,
        errorCode: 'INVALID_INPUT',
        message: 'max_total_inr must be a positive finite number.',
        blockedReasons: ['INVALID_MAX_TOTAL'],
      };
    }

    if (
      input.maxEtaMinutes !== undefined &&
      (typeof input.maxEtaMinutes !== 'number' ||
        !Number.isFinite(input.maxEtaMinutes) ||
        input.maxEtaMinutes <= 0)
    ) {
      return {
        ok: false,
        errorCode: 'INVALID_INPUT',
        message: 'max_eta_minutes must be a positive finite number.',
        blockedReasons: ['INVALID_MAX_ETA'],
      };
    }

    const current = await this.carts.getOrCreateCart(user.id);
    let normalizedExtra = current.activeConstraints.extraAllergens;
    if (input.extraAllergens) {
      try {
        normalizedExtra = normalizeAllergens([
          ...(current.activeConstraints.extraAllergens ?? []),
          ...input.extraAllergens,
        ]);
      } catch (err) {
        return {
          ok: false,
          errorCode: 'INVALID_INPUT',
          message: err instanceof Error ? err.message : 'Unsupported allergen specified.',
          blockedReasons: ['UNSUPPORTED_ALLERGEN'],
        };
      }
    }

    let normalizedDiet = current.activeConstraints.dietOverride;
    if (input.dietOverride !== undefined && input.dietOverride.trim() !== '') {
      try {
        normalizedDiet = normalizeDiet(input.dietOverride);
      } catch (err) {
        return {
          ok: false,
          errorCode: 'INVALID_INPUT',
          message: err instanceof Error ? err.message : 'Invalid diet_override.',
          blockedReasons: ['INVALID_DIET_OVERRIDE'],
        };
      }
    }

    const merged: CartConstraints = {
      maxTotalInr: input.maxTotalInr ?? current.activeConstraints.maxTotalInr,
      maxEtaMinutes: input.maxEtaMinutes ?? current.activeConstraints.maxEtaMinutes,
      extraAllergens: normalizedExtra,
      dietOverride: normalizedDiet,
    };

    const updated = await this.carts.updateCartConstraints(user.id, merged, true);
    const { view } = await buildCartView(user, updated, this.catalog);
    return { ok: true, data: view };
  }
}
