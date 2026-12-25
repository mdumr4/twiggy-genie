import { createHash } from 'node:crypto';
import type { CartConstraints, CartItem } from '../entities/types.js';

export interface CartHashInput {
  readonly items: readonly CartItem[];
  readonly totalInr: number;
  readonly deliveryAddress: string;
  readonly activeConstraints: CartConstraints;
}

export function computeCartHash(input: CartHashInput): string {
  const canonicalItems = [...input.items]
    .map((item) => ({
      restaurantId: item.restaurantId,
      dishId: item.dishId,
      quantity: item.quantity,
    }))
    .sort((a, b) =>
      a.restaurantId === b.restaurantId
        ? a.dishId.localeCompare(b.dishId)
        : a.restaurantId.localeCompare(b.restaurantId),
    );

  const canonicalConstraints = {
    maxTotalInr: input.activeConstraints.maxTotalInr ?? null,
    maxEtaMinutes: input.activeConstraints.maxEtaMinutes ?? null,
    extraAllergens: [...(input.activeConstraints.extraAllergens ?? [])].sort(),
    minSpice: input.activeConstraints.minSpice ?? null,
    maxSpice: input.activeConstraints.maxSpice ?? null,
  };

  const payload = JSON.stringify({
    items: canonicalItems,
    totalInr: input.totalInr,
    deliveryAddress: input.deliveryAddress.trim(),
    constraints: canonicalConstraints,
  });

  return createHash('sha256').update(payload).digest('hex');
}
