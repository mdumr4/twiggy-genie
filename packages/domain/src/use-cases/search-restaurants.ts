import type { City, DomainResult, UserProfile } from '../entities/types.js';
import { normalizeCity } from '../entities/types.js';
import { buildSafeRestaurantSummary } from '../guardrails/injection-detector.js';
import { getEffectiveAllergens, getEffectiveDiet } from '../guardrails/policies.js';
import type { CartRepository, CatalogSearchPort, SearchSortBy } from '../ports/repositories.js';

export interface SearchRestaurantsInput {
  readonly city?: string;
  readonly cuisine?: string;
  readonly query?: string;
  readonly dishQuery?: string;
  readonly restaurantQuery?: string;
  readonly vegOnly?: boolean;
  readonly jainOnly?: boolean;
  readonly maxPrice?: number;
  readonly minRating?: number;
  readonly maxEtaMinutes?: number;
  readonly minSpice?: number;
  readonly maxSpice?: number;
  readonly sortBy?: SearchSortBy;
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
  readonly restaurantMatchFound: boolean;
  readonly dishMatchFound: boolean;
  readonly blockedBySafetyCount: number;
  readonly closestRestaurants: readonly {
    readonly id: string;
    readonly name: string;
    readonly cuisine: string;
    readonly rating: number;
  }[];
  readonly openCuisinesInCity: readonly string[];
  readonly appliedFilters: {
    readonly diet: string;
    readonly excludedAllergens: readonly string[];
    readonly cuisine?: string;
    readonly query?: string;
    readonly dishQuery?: string;
    readonly restaurantQuery?: string;
    readonly maxPrice?: number;
    readonly maxEtaMinutes?: number;
    readonly minSpice?: number;
    readonly maxSpice?: number;
    readonly sortBy: SearchSortBy;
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
    const baseDiet = getEffectiveDiet(user.diet, cart.activeConstraints);
    const effectiveDiet = input.jainOnly
      ? 'jain'
      : input.vegOnly
        ? getEffectiveDiet('veg', { dietOverride: baseDiet })
        : baseDiet;

    const limit = Math.min(Math.max(input.limit ?? 5, 1), 20);
    const onlyOpen = input.onlyOpen ?? true;
    const sortBy: SearchSortBy =
      input.sortBy ?? (input.maxEtaMinutes !== undefined ? 'eta' : 'rating');

    const [searchResult, openCuisinesInCity] = await Promise.all([
      this.catalog.searchRestaurants({
        city: targetCity,
        userLat: user.lat,
        userLng: user.lng,
        diet: effectiveDiet,
        effectiveAllergens,
        cuisine: input.cuisine?.trim() || undefined,
        query: input.query?.trim() || undefined,
        dishQuery: input.dishQuery?.trim() || undefined,
        restaurantQuery: input.restaurantQuery?.trim() || undefined,
        vegOnly: input.vegOnly,
        jainOnly: input.jainOnly,
        maxPrice: input.maxPrice,
        minRating: input.minRating,
        maxEtaMinutes: input.maxEtaMinutes,
        minSpice: input.minSpice,
        maxSpice: input.maxSpice,
        sortBy,
        onlyOpen,
        limit,
      }),
      this.catalog.getOpenCuisinesInCity(targetCity),
    ]);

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
      matchingDishes: entry.matchingDishes.slice(0, 3).map(({ dish, etaMinutes }) => ({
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
        restaurantMatchFound: searchResult.restaurantMatchFound,
        dishMatchFound: searchResult.dishMatchFound,
        blockedBySafetyCount: searchResult.blockedBySafetyCount,
        closestRestaurants: searchResult.closestRestaurants,
        openCuisinesInCity,
        appliedFilters: {
          diet: effectiveDiet,
          excludedAllergens: effectiveAllergens,
          cuisine: input.cuisine?.trim() || undefined,
          query: input.query?.trim() || undefined,
          dishQuery: input.dishQuery?.trim() || undefined,
          restaurantQuery: input.restaurantQuery?.trim() || undefined,
          maxPrice: input.maxPrice,
          maxEtaMinutes: input.maxEtaMinutes,
          minSpice: input.minSpice,
          maxSpice: input.maxSpice,
          sortBy,
          onlyOpen,
        },
      },
    };
  }
}
