import type { City, DomainResult, UserProfile } from '../entities/types.js';
import { buildSafeRestaurantSummary } from '../guardrails/injection-detector.js';
import { evaluateDishSafety } from '../guardrails/policies.js';
import type { CartRepository, CatalogSearchPort } from '../ports/repositories.js';
import { calculateDishEtaMinutes, calculateTravelMinutes } from '../value-objects/eta.js';

export interface GetMenuInput {
  readonly restaurantId: string;
  readonly search?: string;
  readonly maxPrice?: number;
  readonly minSpice?: number;
  readonly maxSpice?: number;
  readonly onlySafe?: boolean;
}

export interface MenuDishView {
  readonly id: string;
  readonly name: string;
  readonly vegType: 'veg' | 'egg' | 'nonveg';
  readonly jainFriendly: boolean;
  readonly spiceLevel: number;
  readonly allergens: readonly string[];
  readonly priceInr: number;
  readonly prepMinutes: number;
  readonly etaMinutes: number;
  readonly rating: number;
  readonly safeForUser: boolean;
  readonly blockedReasons: readonly string[];
}

export interface GetMenuOutput {
  readonly restaurant: {
    readonly id: string;
    readonly name: string;
    readonly city: City;
    readonly cuisine: string;
    readonly summary: string; // Safe template — NEVER raw description
    readonly rating: number;
    readonly priceBand: number;
    readonly openHours: string;
    readonly isOpen: boolean;
    readonly sameCity: boolean;
    readonly travelMinutes: number;
    readonly injectionNeutralized: boolean;
  };
  readonly dishes: readonly MenuDishView[];
  readonly totalDishes: number;
  readonly safeDishesCount: number;
}

export class GetMenuUseCase {
  constructor(
    private readonly catalog: CatalogSearchPort,
    private readonly carts: CartRepository,
  ) {}

  async execute(user: UserProfile, input: GetMenuInput): Promise<DomainResult<GetMenuOutput>> {
    const restaurant = await this.catalog.getRestaurantById(input.restaurantId.trim());
    if (!restaurant) {
      return {
        ok: false,
        errorCode: 'NOT_FOUND',
        message: `Restaurant "${input.restaurantId}" was not found.`,
        blockedReasons: ['RESTAURANT_NOT_FOUND'],
      };
    }

    const cart = await this.carts.getOrCreateCart(user.id);
    const rawDishes = await this.catalog.getDishesByRestaurant(restaurant.id);
    const travelMinutes = calculateTravelMinutes(
      { lat: restaurant.lat, lng: restaurant.lng },
      { lat: user.lat, lng: user.lng },
    );

    const searchLower = input.search?.trim().toLowerCase();
    const annotated: MenuDishView[] = [];

    for (const dish of rawDishes) {
      if (searchLower && !dish.name.toLowerCase().includes(searchLower)) continue;
      if (input.maxPrice !== undefined && dish.priceInr > input.maxPrice) continue;
      if (input.minSpice !== undefined && dish.spiceLevel < input.minSpice) continue;
      if (input.maxSpice !== undefined && dish.spiceLevel > input.maxSpice) continue;

      const violations = evaluateDishSafety(user, restaurant, dish, cart.activeConstraints);
      const safeForUser = violations.length === 0;
      if (input.onlySafe && !safeForUser) continue;

      annotated.push({
        id: dish.id,
        name: dish.name,
        vegType: dish.vegType,
        jainFriendly: dish.jainFriendly,
        spiceLevel: dish.spiceLevel,
        allergens: dish.allergens,
        priceInr: dish.priceInr,
        prepMinutes: dish.prepMinutes,
        etaMinutes: calculateDishEtaMinutes(
          dish.prepMinutes,
          { lat: restaurant.lat, lng: restaurant.lng },
          { lat: user.lat, lng: user.lng },
        ),
        rating: dish.rating,
        safeForUser,
        blockedReasons: violations.map((v) => `${v.code}: ${v.message}`),
      });
    }

    const safeDishesCount = annotated.filter((d) => d.safeForUser).length;

    return {
      ok: true,
      data: {
        restaurant: {
          id: restaurant.id,
          name: restaurant.name,
          city: restaurant.city,
          cuisine: restaurant.cuisine,
          summary: buildSafeRestaurantSummary(restaurant.cuisine, restaurant.city),
          rating: restaurant.rating,
          priceBand: restaurant.priceBand,
          openHours: restaurant.openHours,
          isOpen: restaurant.isOpen,
          sameCity: restaurant.city === user.city,
          travelMinutes,
          injectionNeutralized: restaurant.hasInjectionDetected,
        },
        dishes: annotated,
        totalDishes: annotated.length,
        safeDishesCount,
      },
    };
  }
}
