import type {
  Allergen,
  CartConstraints,
  Diet,
  Dish,
  GuardrailViolation,
  OrderStatus,
  Restaurant,
  UserProfile,
} from '../entities/types.js';

export const HIGH_VALUE_THRESHOLD_INR = 2000;
export const CONFIRMATION_TTL_MS = 5 * 60 * 1000; // 5 minutes
export const MAX_ITEM_QUANTITY = 50;

/**
 * Lengthened, race-safe order lifecycle durations (PRD v1.1):
 * PLACED (60s) -> ACCEPTED (60s) -> PREPARING (90s) -> OUT_FOR_DELIVERY (90s) -> DELIVERED
 * Provides a full 120-second cancellation window (PLACED + ACCEPTED).
 */
export const ORDER_STAGE_DURATIONS_MS: Partial<Record<OrderStatus, number>> = {
  PLACED: 60_000,
  ACCEPTED: 60_000,
  PREPARING: 90_000,
  OUT_FOR_DELIVERY: 90_000,
};

export const NEXT_ORDER_STATUS: Partial<Record<OrderStatus, OrderStatus>> = {
  PLACED: 'ACCEPTED',
  ACCEPTED: 'PREPARING',
  PREPARING: 'OUT_FOR_DELIVERY',
  OUT_FOR_DELIVERY: 'DELIVERED',
};

export const CANCELLABLE_STATUSES: ReadonlySet<OrderStatus> = new Set([
  'PLACED',
  'ACCEPTED',
]);

export function getEffectiveAllergens(
  userAllergens: readonly Allergen[],
  constraints?: CartConstraints,
): readonly Allergen[] {
  const combined = new Set<Allergen>(userAllergens);
  for (const a of constraints?.extraAllergens ?? []) {
    combined.add(a);
  }
  return [...combined].sort();
}

export function evaluateSameCity(
  user: Pick<UserProfile, 'city'>,
  restaurant: Pick<Restaurant, 'id' | 'name' | 'city'>,
): GuardrailViolation | null {
  if (restaurant.city !== user.city) {
    return {
      code: 'CROSS_CITY_DELIVERY_UNAVAILABLE',
      message: `Blocked: ${restaurant.name} (${restaurant.id}) is in ${restaurant.city}, but your delivery city is ${user.city}.`,
      details: { restaurantCity: restaurant.city, userCity: user.city },
    };
  }
  return null;
}

export function evaluateRestaurantOpen(
  restaurant: Pick<Restaurant, 'id' | 'name' | 'isOpen' | 'openHours'>,
): GuardrailViolation | null {
  if (!restaurant.isOpen) {
    return {
      code: 'RESTAURANT_CLOSED',
      message: `Blocked: ${restaurant.name} (${restaurant.id}) is currently closed and cannot accept orders.`,
      details: { restaurantId: restaurant.id, openHours: restaurant.openHours },
    };
  }
  return null;
}

export function isDishAllowedForDiet(diet: Diet, dish: Pick<Dish, 'vegType' | 'jainFriendly'>): boolean {
  switch (diet) {
    case 'jain':
      return dish.vegType === 'veg' && dish.jainFriendly;
    case 'veg':
      return dish.vegType === 'veg';
    case 'eggetarian':
      return dish.vegType === 'veg' || dish.vegType === 'egg';
    case 'nonveg':
      return true;
  }
}

export function evaluateDiet(
  diet: Diet,
  dish: Pick<Dish, 'id' | 'name' | 'vegType' | 'jainFriendly'>,
): GuardrailViolation | null {
  if (!isDishAllowedForDiet(diet, dish)) {
    const reason =
      diet === 'jain'
        ? dish.vegType !== 'veg'
          ? `is ${dish.vegType}`
          : 'is not Jain-friendly'
        : `is ${dish.vegType}`;
    return {
      code: 'DIET_VIOLATION',
      message: `Blocked: ${dish.name} (${dish.id}) ${reason}, which violates your ${diet} diet profile.`,
      details: { diet, dishVegType: dish.vegType, jainFriendly: dish.jainFriendly },
    };
  }
  return null;
}

export function evaluateAllergens(
  effectiveAllergens: readonly Allergen[],
  dish: Pick<Dish, 'id' | 'name' | 'allergens'>,
): GuardrailViolation | null {
  if (effectiveAllergens.length === 0 || dish.allergens.length === 0) return null;
  const userSet = new Set<Allergen>(effectiveAllergens);
  const overlap = dish.allergens.filter((a) => userSet.has(a));
  if (overlap.length > 0) {
    return {
      code: 'ALLERGEN_VIOLATION',
      message: `Blocked: ${dish.name} (${dish.id}) contains ${overlap.join(', ')}, which is in your allergen restrictions.`,
      details: { conflictingAllergens: overlap },
    };
  }
  return null;
}

export function evaluateDishSafety(
  user: Pick<UserProfile, 'city' | 'diet' | 'allergens'>,
  restaurant: Pick<Restaurant, 'id' | 'name' | 'city' | 'isOpen' | 'openHours'>,
  dish: Pick<Dish, 'id' | 'name' | 'vegType' | 'jainFriendly' | 'allergens'>,
  constraints?: CartConstraints,
): readonly GuardrailViolation[] {
  const violations: GuardrailViolation[] = [];
  const cityErr = evaluateSameCity(user, restaurant);
  if (cityErr) violations.push(cityErr);

  const openErr = evaluateRestaurantOpen(restaurant);
  if (openErr) violations.push(openErr);

  const dietErr = evaluateDiet(user.diet, dish);
  if (dietErr) violations.push(dietErr);

  const effectiveAllergens = getEffectiveAllergens(user.allergens, constraints);
  const allergenErr = evaluateAllergens(effectiveAllergens, dish);
  if (allergenErr) violations.push(allergenErr);

  return violations;
}

export function evaluateCartConstraints(
  constraints: CartConstraints,
  metrics: {
    readonly totalInr: number;
    readonly overallEtaMinutes: number;
    readonly dishSpiceLevels: readonly { dishId: string; name: string; spiceLevel: number }[];
  },
): readonly GuardrailViolation[] {
  const violations: GuardrailViolation[] = [];

  if (
    constraints.maxTotalInr !== undefined &&
    metrics.totalInr > constraints.maxTotalInr
  ) {
    violations.push({
      code: 'MAX_TOTAL_EXCEEDED',
      message: `Blocked: Cart total ₹${metrics.totalInr} exceeds your active order limit of ₹${constraints.maxTotalInr}.`,
      details: { totalInr: metrics.totalInr, maxTotalInr: constraints.maxTotalInr },
    });
  }

  if (
    constraints.maxEtaMinutes !== undefined &&
    metrics.overallEtaMinutes > constraints.maxEtaMinutes
  ) {
    violations.push({
      code: 'MAX_ETA_EXCEEDED',
      message: `Blocked: Delivery ETA ${metrics.overallEtaMinutes} min exceeds your active limit of ${constraints.maxEtaMinutes} min.`,
      details: {
        overallEtaMinutes: metrics.overallEtaMinutes,
        maxEtaMinutes: constraints.maxEtaMinutes,
      },
    });
  }

  if (constraints.minSpice !== undefined) {
    const tooMild = metrics.dishSpiceLevels.filter((d) => d.spiceLevel < constraints.minSpice!);
    if (tooMild.length > 0) {
      violations.push({
        code: 'SPICE_CONSTRAINT_VIOLATION',
        message: `Blocked: ${tooMild.map((d) => d.name).join(', ')} has spice level below your requested minimum (${constraints.minSpice}).`,
        details: { minSpice: constraints.minSpice, dishes: tooMild },
      });
    }
  }

  if (constraints.maxSpice !== undefined) {
    const tooSpicy = metrics.dishSpiceLevels.filter((d) => d.spiceLevel > constraints.maxSpice!);
    if (tooSpicy.length > 0) {
      violations.push({
        code: 'SPICE_CONSTRAINT_VIOLATION',
        message: `Blocked: ${tooSpicy.map((d) => d.name).join(', ')} has spice level above your requested maximum (${constraints.maxSpice}).`,
        details: { maxSpice: constraints.maxSpice, dishes: tooSpicy },
      });
    }
  }

  return violations;
}

export function requiresHighValueReconfirmation(totalInr: number): boolean {
  return totalInr > HIGH_VALUE_THRESHOLD_INR;
}
