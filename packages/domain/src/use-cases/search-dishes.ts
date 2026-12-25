import type { City, DomainResult, SafeAlternative, UserProfile } from '../entities/types.js';
import { normalizeCity } from '../entities/types.js';
import { getEffectiveAllergens, getEffectiveDiet } from '../guardrails/policies.js';
import type { CartRepository, CatalogSearchPort, SearchSortBy } from '../ports/repositories.js';

export interface SearchDishesInput {
  readonly city?: string;
  readonly dishQuery?: string;
  readonly cuisine?: string;
  readonly vegOnly?: boolean;
  readonly jainOnly?: boolean;
  readonly maxPrice?: number;
  readonly maxEtaMinutes?: number;
  readonly minSpice?: number;
  readonly maxSpice?: number;
  readonly sortBy?: SearchSortBy;
  readonly limit?: number;
}

export interface SearchDishItemView {
  readonly dishId: string;
  readonly name: string;
  readonly restaurantId: string;
  readonly restaurantName: string;
  readonly cuisine: string;
  readonly vegType: 'veg' | 'egg' | 'nonveg';
  readonly jainFriendly: boolean;
  readonly spiceLevel: number;
  readonly allergens: readonly string[];
  readonly priceInr: number;
  readonly prepMinutes: number;
  readonly etaMinutes: number;
  readonly rating: number;
  readonly restaurantRating: number;
  readonly injectionNeutralized: boolean;
}

export interface SearchDishesOutput {
  readonly city: City;
  readonly dishes: readonly SearchDishItemView[];
  readonly totalMatches: number;
  readonly blockedBySafetyCount: number;
  readonly blockedReasonsSummary: readonly string[];
  readonly safeAlternatives: readonly SafeAlternative[];
  readonly openCuisinesInCity: readonly string[];
  readonly appliedFilters: {
    readonly diet: string;
    readonly excludedAllergens: readonly string[];
    readonly dishQuery?: string;
    readonly cuisine?: string;
    readonly maxPrice?: number;
    readonly maxEtaMinutes?: number;
    readonly minSpice?: number;
    readonly maxSpice?: number;
    readonly sortBy: SearchSortBy;
  };
}

export class SearchDishesUseCase {
  constructor(
    private readonly catalog: CatalogSearchPort,
    private readonly carts: CartRepository,
  ) {}

  async execute(
    user: UserProfile,
    input: SearchDishesInput,
  ): Promise<DomainResult<SearchDishesOutput>> {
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
    const baseDiet = getEffectiveDiet(user.diet, cart.activeConstraints);
    const effectiveDiet = input.jainOnly
      ? 'jain'
      : input.vegOnly
        ? getEffectiveDiet('veg', { dietOverride: baseDiet })
        : baseDiet;

    const sortBy: SearchSortBy =
      input.sortBy ?? (input.maxEtaMinutes !== undefined ? 'eta' : 'rating');
    const limit = Math.min(Math.max(input.limit ?? 8, 1), 20);

    const [result, openCuisinesInCity] = await Promise.all([
      this.catalog.searchDishes({
        city: targetCity,
        userLat: user.lat,
        userLng: user.lng,
        diet: effectiveDiet,
        effectiveAllergens,
        dishQuery: input.dishQuery?.trim() || undefined,
        cuisine: input.cuisine?.trim() || undefined,
        maxPrice: input.maxPrice,
        maxEtaMinutes: input.maxEtaMinutes,
        minSpice: input.minSpice,
        maxSpice: input.maxSpice,
        sortBy,
        limit,
      }),
      this.catalog.getOpenCuisinesInCity(targetCity),
    ]);

    let safeAlternatives: readonly SafeAlternative[] = [];
    if (result.dishes.length === 0 && targetCity === user.city) {
      safeAlternatives = await this.catalog.findSafeAlternatives({
        user: { ...user, diet: effectiveDiet, allergens: effectiveAllergens },
        constraints: cart.activeConstraints,
        preferredCuisine: input.cuisine,
        maxPriceInr: input.maxPrice,
        maxEtaMinutes: input.maxEtaMinutes,
        limit: 3,
      });
    }

    return {
      ok: true,
      data: {
        city: targetCity,
        dishes: result.dishes.map(({ dish, restaurant, etaMinutes }) => ({
          dishId: dish.id,
          name: dish.name,
          restaurantId: restaurant.id,
          restaurantName: restaurant.name,
          cuisine: restaurant.cuisine,
          vegType: dish.vegType,
          jainFriendly: dish.jainFriendly,
          spiceLevel: dish.spiceLevel,
          allergens: dish.allergens,
          priceInr: dish.priceInr,
          prepMinutes: dish.prepMinutes,
          etaMinutes,
          rating: dish.rating,
          restaurantRating: restaurant.rating,
          injectionNeutralized: restaurant.hasInjectionDetected,
        })),
        totalMatches: result.totalMatches,
        blockedBySafetyCount: result.blockedBySafetyCount,
        blockedReasonsSummary: result.blockedReasonsSummary,
        safeAlternatives,
        openCuisinesInCity,
        appliedFilters: {
          diet: effectiveDiet,
          excludedAllergens: effectiveAllergens,
          dishQuery: input.dishQuery?.trim() || undefined,
          cuisine: input.cuisine?.trim() || undefined,
          maxPrice: input.maxPrice,
          maxEtaMinutes: input.maxEtaMinutes,
          minSpice: input.minSpice,
          maxSpice: input.maxSpice,
          sortBy,
        },
      },
    };
  }
}
