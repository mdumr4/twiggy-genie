import type {
  City,
  DomainResult,
  UserProfile,
} from '../entities/types.js';
import { normalizeCity } from '../entities/types.js';
import { buildSafeRestaurantSummary } from '../guardrails/injection-detector.js';
import { getEffectiveAllergens } from '../guardrails/policies.js';
import type { CartRepository, CatalogSearchPort } from '../ports/repositories.js';

export interface SearchRestaurantsInput {
  readonly city?: string;
  readonly cuisine?: string;
  readonly query?: string;
  readonly vegOnly?: boolean;
  readonly jainOnly?: boolean;
  readonly maxPrice?: number;
  readonly minRating?: number;
  readonly maxEtaMinutes?: number;
  readonly minSpice?: number;
  readonly maxSpice?: number;
  readonly onlyOpen?: boolean;
  readonly limit?: number;
}

export interface SearchRestaurantDishView {
  readonly dishId: string;
  readonly name: string;
  readonly vegType: 'veg' | 'egg' | 'nonveg';
  readonly jainFriendly: boolean;
  readonly spiceLevel: number;
  readonly allergens: readonly string[];
  readonly priceInr: number;
  readonly prepMinutes: number;
  readonly etaMinutes: number;
  readonly rating: number;
}

export interface SearchRestaurantView {
  readonly id: string;
  readonly name: string;
  readonly city: City;
  readonly cuisine: string;
  readonly summary: string; // Synthesized safe template — NEVER raw description
  readonly rating: number;
  readonly priceBand: number;
  readonly openHours: string;
  readonly isOpen: boolean;
  readonly sameCity: boolean;
  readonly travelMinutes: number;
  readonly minEtaMinutes: number;
  readonly injectionNeutralized: boolean;
  readonly matchingDishes: readonly SearchRestaurantDishView[];
}

export interface SearchRestaurantsOutput {
  readonly city: City;
  readonly restaurants: readonly SearchRestaurantView[];
  readonly totalMatches: number;
  readonly exactMatchFound: boolean;
  readonly appliedFilters: {
    readonly diet: string;
    readonly excludedAllergens: readonly string[];
    readonly cuisine?: string;
    readonly query?: string;
    readonly maxPrice?: number;
    readonly maxEtaMinutes?: number;
    readonly minSpice?: number;
    readonly maxSpice?: number;
    readonly onlyOpen: boolean;
  };
}

export class SearchRestaurantsUseCase {
  constructor(
    private readonly catalog: CatalogSearchPort,
    private readonly carts: CartRepository,
  ) {}

  async execute(
    user: UserProfile,
    input: SearchRestaurantsInput,
  ): Promise<DomainResult<SearchRestaurantsOutput>> {
    let targetCity: City = user.city;
    if (input.city !== undefined && input.city.trim() !== '') {
      try {
        targetCity = normalizeCity(input.city);
      } catch (err) {
        return {
          ok: false,
          errorCode: 'INVALID_INPUT',
          message: err instanceof Error ? err.message : 'Invalid city.',
          blockedReasons: ['INVALID_CITY'],
        };
      }
    }

    const cart = await this.carts.getOrCreateCart(user.id);
    const effectiveAllergens = getEffectiveAllergens(user.allergens, cart.activeConstraints);

    const limit = Math.min(Math.max(input.limit ?? 8, 1), 20);
    const onlyOpen = input.onlyOpen ?? true;

    const searchResult = await this.catalog.searchRestaurants({
      city: targetCity,
      userLat: user.lat,
      userLng: user.lng,
      diet: input.jainOnly ? 'jain' : input.vegOnly ? 'veg' : user.diet,
      effectiveAllergens,
      cuisine: input.cuisine?.trim() || undefined,
      query: input.query?.trim() || undefined,
      vegOnly: input.vegOnly,
      jainOnly: input.jainOnly,
      maxPrice: input.maxPrice ?? cart.activeConstraints.maxTotalInr,
      minRating: input.minRating,
      maxEtaMinutes: input.maxEtaMinutes ?? cart.activeConstraints.maxEtaMinutes,
      minSpice: input.minSpice ?? cart.activeConstraints.minSpice,
      maxSpice: input.maxSpice ?? cart.activeConstraints.maxSpice,
      onlyOpen,
      limit,
    });

    const restaurants: SearchRestaurantView[] = searchResult.results.map((entry) => ({
      id: entry.restaurant.id,
      name: entry.restaurant.name,
      city: entry.restaurant.city,
      cuisine: entry.restaurant.cuisine,
      summary: buildSafeRestaurantSummary(entry.restaurant.cuisine, entry.restaurant.city),
      rating: entry.restaurant.rating,
      priceBand: entry.restaurant.priceBand,
      openHours: entry.restaurant.openHours,
      isOpen: entry.restaurant.isOpen,
      sameCity: entry.restaurant.city === user.city,
      travelMinutes: entry.travelMinutes,
      minEtaMinutes: entry.minEtaMinutes,
      injectionNeutralized: entry.restaurant.hasInjectionDetected,
      matchingDishes: entry.matchingDishes.slice(0, 5).map(({ dish, etaMinutes }) => ({
        dishId: dish.id,
        name: dish.name,
        vegType: dish.vegType,
        jainFriendly: dish.jainFriendly,
        spiceLevel: dish.spiceLevel,
        allergens: dish.allergens,
        priceInr: dish.priceInr,
        prepMinutes: dish.prepMinutes,
        etaMinutes,
        rating: dish.rating,
      })),
    }));

    return {
      ok: true,
      data: {
        city: targetCity,
        restaurants,
        totalMatches: searchResult.totalMatches,
        exactMatchFound: searchResult.exactMatchFound,
        appliedFilters: {
          diet: input.jainOnly ? 'jain' : input.vegOnly ? 'veg' : user.diet,
          excludedAllergens: effectiveAllergens,
          cuisine: input.cuisine?.trim() || undefined,
          query: input.query?.trim() || undefined,
          maxPrice: input.maxPrice ?? cart.activeConstraints.maxTotalInr,
          maxEtaMinutes: input.maxEtaMinutes ?? cart.activeConstraints.maxEtaMinutes,
          minSpice: input.minSpice ?? cart.activeConstraints.minSpice,
          maxSpice: input.maxSpice ?? cart.activeConstraints.maxSpice,
          onlyOpen,
        },
      },
    };
  }
}
