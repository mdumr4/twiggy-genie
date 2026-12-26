import { randomUUID } from 'node:crypto';
import {
  calculateDishEtaMinutes,
  calculateTravelMinutes,
  evaluateDishSafety,
  getEffectiveAllergens,
  isDishAllowedForDiet,
  type Allergen,
  type Cart,
  type CartConstraints,
  type CartRepository,
  type CatalogSearchPort,
  type City,
  type ConfirmationRepository,
  type ConfirmationStage,
  type Diet,
  type Dish,
  type DishSearchHit,
  type DishSearchQuery,
  type Order,
  type OrderConfirmation,
  type OrderItemSnapshot,
  type OrderPlacementTxContext,
  type OrderRepository,
  type OrderStatus,
  type Restaurant,
  type RestaurantSearchQuery,
  type RestaurantWithMatchingDishes,
  type SafeAlternative,
  type UserProfile,
  type VegType,
} from '@twiggy/domain';
import { and, desc, eq, inArray, isNull, lte, notInArray, sql } from 'drizzle-orm';
import type { DatabaseHandle } from './client.js';
import {
  cartItems,
  carts,
  chatMessages,
  chatSessions,
  dishes,
  mcpAuditLogs,
  mcpTokens,
  orderConfirmations,
  orderItems,
  orders,
  restaurants,
  users,
} from './schema.js';

function mapUserRow(row: typeof users.$inferSelect): UserProfile {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    diet: row.diet as Diet,
    allergens: (row.allergens ?? []) as Allergen[],
    city: row.city as City,
    address: row.address,
    lat: row.lat,
    lng: row.lng,
    defaultBudgetInr: row.defaultBudgetInr,
    isEvalUser: row.isEvalUser,
    createdAt: row.createdAt,
  };
}

function mapRestaurantRow(row: typeof restaurants.$inferSelect): Restaurant {
  return {
    id: row.id,
    name: row.name,
    city: row.city as City,
    cuisine: row.cuisine,
    rawDescription: row.description,
    hasInjectionDetected: row.hasInjectionDetected,
    lat: row.lat,
    lng: row.lng,
    rating: row.rating,
    openHours: row.openHours,
    isOpen: row.isOpen,
    priceBand: row.priceBand,
  };
}

function mapDishRow(row: typeof dishes.$inferSelect): Dish {
  return {
    id: row.id,
    restaurantId: row.restaurantId,
    name: row.name,
    vegType: row.vegType as VegType,
    jainFriendly: row.jainFriendly,
    spiceLevel: row.spiceLevel,
    allergens: (row.allergens ?? []) as Allergen[],
    priceInr: row.priceInr,
    prepMinutes: row.prepMinutes,
    rating: row.rating,
  };
}

function mapConfirmationRow(row: typeof orderConfirmations.$inferSelect): OrderConfirmation {
  return {
    id: row.id,
    userId: row.userId,
    cartHash: row.cartHash,
    totalInr: row.totalInr,
    deliveryAddressSnapshot: row.deliveryAddressSnapshot,
    stage: row.stage as ConfirmationStage,
    parentConfirmationId: row.parentConfirmationId ?? null,
    consumedOrderId: row.consumedOrderId ?? null,
    expiresAt: row.expiresAt,
    consumedAt: row.consumedAt ?? null,
    createdAt: row.createdAt,
  };
}

function mapOrderRow(
  row: typeof orders.$inferSelect,
  items: (typeof orderItems.$inferSelect)[],
): Order {
  return {
    id: row.id,
    userId: row.userId,
    status: row.status as OrderStatus,
    totalInr: row.totalInr,
    etaMinutes: row.etaMinutes,
    deliveryAddress: row.deliveryAddress,
    confirmationId: row.confirmationId,
    items: items.map<OrderItemSnapshot>((i) => ({
      restaurantId: i.restaurantId,
      restaurantName: i.restaurantNameSnapshot,
      dishId: i.dishId,
      dishName: i.dishNameSnapshot,
      unitPriceInr: i.unitPriceInr,
      quantity: i.quantity,
    })),
    timeline: {
      placedAt: row.placedAt,
      acceptedAt: row.acceptedAt ?? null,
      preparingAt: row.preparingAt ?? null,
      outForDeliveryAt: row.outForDeliveryAt ?? null,
      deliveredAt: row.deliveredAt ?? null,
      cancelledAt: row.cancelledAt ?? null,
    },
    nextTransitionAt: row.nextTransitionAt ?? null,
  };
}

export class PostgresUserRepository {
  constructor(private readonly handle: DatabaseHandle) {}

  async createUser(params: {
    id?: string;
    email: string;
    passwordHash: string;
    name: string;
    diet: Diet;
    allergens: readonly Allergen[];
    city: City;
    address: string;
    lat: number;
    lng: number;
    defaultBudgetInr: number;
    isEvalUser?: boolean;
  }): Promise<UserProfile> {
    const db = this.handle.db as any;
    const id = params.id ?? randomUUID();
    const [row] = await db
      .insert(users)
      .values({
        id,
        email: params.email.toLowerCase().trim(),
        passwordHash: params.passwordHash,
        name: params.name.trim(),
        diet: params.diet,
        allergens: [...params.allergens],
        city: params.city,
        address: params.address.trim(),
        lat: params.lat,
        lng: params.lng,
        defaultBudgetInr: params.defaultBudgetInr,
        isEvalUser: params.isEvalUser ?? false,
      })
      .returning();
    return mapUserRow(row);
  }

  async findByEmailWithPassword(
    email: string,
  ): Promise<{ user: UserProfile; passwordHash: string } | null> {
    const db = this.handle.db as any;
    const [row] = await db
      .select()
      .from(users)
      .where(eq(users.email, email.toLowerCase().trim()))
      .limit(1);
    if (!row) return null;
    return { user: mapUserRow(row), passwordHash: row.passwordHash };
  }

  async findById(userId: string): Promise<UserProfile | null> {
    const db = this.handle.db as any;
    const [row] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
    return row ? mapUserRow(row) : null;
  }

  async updateProfile(
    userId: string,
    patch: Partial<{
      name: string;
      diet: Diet;
      allergens: Allergen[];
      city: City;
      address: string;
      lat: number;
      lng: number;
      defaultBudgetInr: number;
    }>,
  ): Promise<UserProfile | null> {
    const db = this.handle.db as any;
    const [row] = await db
      .update(users)
      .set({ ...patch, updatedAt: new Date() })
      .where(eq(users.id, userId))
      .returning();
    return row ? mapUserRow(row) : null;
  }
}

const FILLER_QUERY_WORDS = new Set([
  'crispy',
  'crunchy',
  'hot',
  'fresh',
  'light',
  'heavy',
  'tasty',
  'yummy',
  'delicious',
  'good',
  'best',
  'nice',
  'fast',
  'quick',
  'spicy',
  'mild',
  'food',
  'dish',
  'dishes',
  'meal',
  'lunch',
  'dinner',
  'breakfast',
  'snack',
  'snacks',
  'starter',
  'starters',
  'something',
  'anything',
  'veg',
  'vegetarian',
  'nonveg',
  'jain',
  'near',
  'me',
]);

function extractMeaningfulTokens(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .toLowerCase()
    .trim()
    .split(/\s+/)
    .filter((t) => (t.length >= 2 || /^\d+$/.test(t)) && !FILLER_QUERY_WORDS.has(t));
}

export class PostgresCatalogSearchAdapter implements CatalogSearchPort {
  constructor(private readonly handle: DatabaseHandle) {}

  async getOpenCuisinesInCity(city: City): Promise<readonly string[]> {
    const db = this.handle.db as any;
    const rows: Array<{ cuisine: string }> = await db
      .select({ cuisine: restaurants.cuisine })
      .from(restaurants)
      .where(and(eq(restaurants.city, city), eq(restaurants.isOpen, true)));
    return [...new Set(rows.map((r) => r.cuisine))].sort();
  }

  async searchDishes(query: DishSearchQuery): Promise<{
    readonly dishes: readonly DishSearchHit[];
    readonly totalMatches: number;
    readonly blockedBySafetyCount: number;
    readonly blockedReasonsSummary: readonly string[];
  }> {
    const db = this.handle.db as any;
    const restRows: (typeof restaurants.$inferSelect)[] = await db
      .select()
      .from(restaurants)
      .where(and(eq(restaurants.city, query.city), eq(restaurants.isOpen, true)));

    const cuisineLower = query.cuisine?.toLowerCase();
    const restMap = new Map<string, Restaurant>();
    for (const row of restRows) {
      const r = mapRestaurantRow(row);
      if (cuisineLower && !r.cuisine.toLowerCase().includes(cuisineLower)) continue;
      restMap.set(r.id, r);
    }

    if (restMap.size === 0) {
      return {
        dishes: [],
        totalMatches: 0,
        blockedBySafetyCount: 0,
        blockedReasonsSummary: [],
      };
    }

    const dishRows: (typeof dishes.$inferSelect)[] = await db
      .select()
      .from(dishes)
      .where(inArray(dishes.restaurantId, [...restMap.keys()]));

    const dishTokens = extractMeaningfulTokens(query.dishQuery);
    const hits: DishSearchHit[] = [];
    let blockedBySafetyCount = 0;
    const reasonSet = new Set<string>();

    for (const row of dishRows) {
      const d = mapDishRow(row);
      const r = restMap.get(d.restaurantId);
      if (!r) continue;

      if (dishTokens.length > 0) {
        const hay = `${d.name.toLowerCase()} ${r.cuisine.toLowerCase()}`;
        if (!dishTokens.every((t) => hay.includes(t))) continue;
      }

      // Track safety blocks specifically on matching dishes so the agent can explain exact refusals!
      if (!isDishAllowedForDiet(query.diet, d)) {
        blockedBySafetyCount += 1;
        reasonSet.add(`Blocked by your ${query.diet} diet`);
        continue;
      }
      const badAllergens = d.allergens.filter((a) => query.effectiveAllergens.includes(a));
      if (badAllergens.length > 0) {
        blockedBySafetyCount += 1;
        reasonSet.add(`Blocked by allergen: ${badAllergens.join(', ')}`);
        continue;
      }

      if (query.maxPrice !== undefined && d.priceInr > query.maxPrice) continue;
      if (query.minSpice !== undefined && d.spiceLevel < query.minSpice) continue;
      if (query.maxSpice !== undefined && d.spiceLevel > query.maxSpice) continue;

      const etaMinutes = calculateDishEtaMinutes(
        d.prepMinutes,
        { lat: r.lat, lng: r.lng },
        { lat: query.userLat, lng: query.userLng },
      );
      if (query.maxEtaMinutes !== undefined && etaMinutes > query.maxEtaMinutes) continue;

      hits.push({ dish: d, restaurant: r, etaMinutes });
    }

    hits.sort((a, b) => {
      if (query.sortBy === 'price') {
        return a.dish.priceInr - b.dish.priceInr || a.etaMinutes - b.etaMinutes;
      }
      if (query.sortBy === 'rating') {
        return b.dish.rating - a.dish.rating || a.etaMinutes - b.etaMinutes || a.dish.priceInr - b.dish.priceInr;
      }
      return a.etaMinutes - b.etaMinutes || b.dish.rating - a.dish.rating || a.dish.priceInr - b.dish.priceInr;
    });

    return {
      dishes: hits.slice(0, query.limit),
      totalMatches: hits.length,
      blockedBySafetyCount,
      blockedReasonsSummary: [...reasonSet],
    };
  }

  async searchRestaurants(query: RestaurantSearchQuery): Promise<{
    readonly results: readonly RestaurantWithMatchingDishes[];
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
  }> {
    const db = this.handle.db as any;
    const restConditions = [eq(restaurants.city, query.city)];
    if (query.onlyOpen) {
      restConditions.push(eq(restaurants.isOpen, true));
    }

    const restRows: (typeof restaurants.$inferSelect)[] = await db
      .select()
      .from(restaurants)
      .where(and(...restConditions));

    const allOpenInCity = restRows.map(mapRestaurantRow);
    const cuisineLower = query.cuisine?.toLowerCase();
    const restQueryLower = query.restaurantQuery?.toLowerCase().trim();
    const restQueryTokens = restQueryLower
      ? restQueryLower.split(/\s+/).filter((t) => t.length >= 2 || /^\d+$/.test(t))
      : [];

    const closestRestaurants = [...allOpenInCity]
      .sort((a, b) => {
        if (restQueryTokens.length > 0) {
          const aScore = restQueryTokens.filter((t) => a.name.toLowerCase().includes(t)).length;
          const bScore = restQueryTokens.filter((t) => b.name.toLowerCase().includes(t)).length;
          if (aScore !== bScore) return bScore - aScore;
        }
        return b.rating - a.rating;
      })
      .slice(0, 5)
      .map((r) => ({ id: r.id, name: r.name, cuisine: r.cuisine, rating: r.rating }));

    const filteredRests = allOpenInCity.filter((r) => {
      if (cuisineLower && !r.cuisine.toLowerCase().includes(cuisineLower)) return false;
      if (query.minRating !== undefined && r.rating < query.minRating) return false;
      if (restQueryLower) {
        const nameLower = r.name.toLowerCase();
        return (
          nameLower.includes(restQueryLower) ||
          (restQueryTokens.length > 0 && restQueryTokens.every((t) => nameLower.includes(t)))
        );
      }
      return true;
    });

    if (filteredRests.length === 0) {
      return {
        results: [],
        totalMatches: 0,
        exactMatchFound: false,
        restaurantMatchFound: false,
        dishMatchFound: false,
        blockedBySafetyCount: 0,
        closestRestaurants,
      };
    }

    const restIds = filteredRests.map((r) => r.id);
    const dishRows: (typeof dishes.$inferSelect)[] = await db
      .select()
      .from(dishes)
      .where(inArray(dishes.restaurantId, restIds));

    const dishesByRest = new Map<string, Dish[]>();
    for (const row of dishRows) {
      const d = mapDishRow(row);
      const list = dishesByRest.get(d.restaurantId) ?? [];
      list.push(d);
      dishesByRest.set(d.restaurantId, list);
    }

    const dishTokens = extractMeaningfulTokens(query.dishQuery);
    const genericTokens = extractMeaningfulTokens(query.query);
    const qLower = genericTokens.length > 0 ? genericTokens.join(' ') : undefined;

    const matched: RestaurantWithMatchingDishes[] = [];
    let exactMatchFound = false;
    let restaurantMatchFound = Boolean(restQueryLower && filteredRests.length > 0);
    let dishMatchFound = false;
    let blockedBySafetyCount = 0;

    for (const r of filteredRests) {
      const travelMinutes = calculateTravelMinutes(
        { lat: r.lat, lng: r.lng },
        { lat: query.userLat, lng: query.userLng },
      );

      const restNameLower = r.name.toLowerCase();
      const restCuisineLower = r.cuisine.toLowerCase();
      const nameExact =
        (restQueryLower ? restNameLower === restQueryLower : false) ||
        (qLower ? restNameLower === qLower : false);
      const nameContainsQuery = qLower
        ? restNameLower.includes(qLower) || restCuisineLower.includes(qLower)
        : true;
      if (nameExact) exactMatchFound = true;

      const restDishes = dishesByRest.get(r.id) ?? [];
      const matchingDishes = restDishes
        .filter((d) => {
          const dishLower = d.name.toLowerCase();
          if (dishTokens.length > 0) {
            const hay = `${dishLower} ${restCuisineLower}`;
            if (!dishTokens.every((t) => hay.includes(t))) return false;
          } else if (qLower && !nameContainsQuery) {
            const combined = `${dishLower} ${restCuisineLower} ${restNameLower}`;
            if (!genericTokens.every((t) => combined.includes(t))) return false;
          }

          if (
            !isDishAllowedForDiet(query.diet, d) ||
            query.effectiveAllergens.some((a) => d.allergens.includes(a))
          ) {
            blockedBySafetyCount += 1;
            return false;
          }

          if (query.maxPrice !== undefined && d.priceInr > query.maxPrice) return false;
          if (query.minSpice !== undefined && d.spiceLevel < query.minSpice) return false;
          if (query.maxSpice !== undefined && d.spiceLevel > query.maxSpice) return false;
          const eta = d.prepMinutes + travelMinutes;
          if (query.maxEtaMinutes !== undefined && eta > query.maxEtaMinutes) return false;
          if (dishTokens.length > 0) dishMatchFound = true;
          return true;
        })
        .map((d) => ({ dish: d, etaMinutes: d.prepMinutes + travelMinutes }))
        .sort((a, b) =>
          query.sortBy === 'price'
            ? a.dish.priceInr - b.dish.priceInr
            : query.sortBy === 'rating'
              ? b.dish.rating - a.dish.rating
              : a.etaMinutes - b.etaMinutes || b.dish.rating - a.dish.rating,
        );

      if (matchingDishes.length === 0) continue;

      if (qLower && (nameExact || matchingDishes.some((md) => md.dish.name.toLowerCase().includes(qLower)))) {
        exactMatchFound = true;
      }

      matched.push({
        restaurant: r,
        travelMinutes,
        minEtaMinutes: matchingDishes[0]!.etaMinutes,
        matchingDishes,
        exactNameMatch: nameExact,
      });
    }

    matched.sort((a, b) => {
      if (a.exactNameMatch !== b.exactNameMatch) return a.exactNameMatch ? -1 : 1;
      if (query.sortBy === 'rating') return b.restaurant.rating - a.restaurant.rating;
      return a.minEtaMinutes - b.minEtaMinutes || b.restaurant.rating - a.restaurant.rating;
    });

    if (!restQueryLower && matched.length > 0) restaurantMatchFound = true;
    if (dishTokens.length === 0 && matched.length > 0) dishMatchFound = true;

    return {
      results: matched.slice(0, query.limit),
      totalMatches: matched.length,
      exactMatchFound,
      restaurantMatchFound,
      dishMatchFound,
      blockedBySafetyCount,
      closestRestaurants,
    };
  }

  async getRestaurantById(restaurantId: string): Promise<Restaurant | null> {
    const db = this.handle.db as any;
    const [row] = await db
      .select()
      .from(restaurants)
      .where(eq(restaurants.id, restaurantId))
      .limit(1);
    return row ? mapRestaurantRow(row) : null;
  }

  async getDishesByRestaurant(restaurantId: string): Promise<readonly Dish[]> {
    const db = this.handle.db as any;
    const rows = await db
      .select()
      .from(dishes)
      .where(eq(dishes.restaurantId, restaurantId));
    return rows.map(mapDishRow);
  }

  async getDishById(dishId: string): Promise<Dish | null> {
    const db = this.handle.db as any;
    const [row] = await db.select().from(dishes).where(eq(dishes.id, dishId)).limit(1);
    return row ? mapDishRow(row) : null;
  }

  async getDishesByIds(dishIds: readonly string[]): Promise<ReadonlyMap<string, Dish>> {
    const map = new Map<string, Dish>();
    if (dishIds.length === 0) return map;
    const db = this.handle.db as any;
    const rows = await db.select().from(dishes).where(inArray(dishes.id, [...dishIds]));
    for (const row of rows) map.set(row.id, mapDishRow(row));
    return map;
  }

  async getRestaurantsByIds(restaurantIds: readonly string[]): Promise<ReadonlyMap<string, Restaurant>> {
    const map = new Map<string, Restaurant>();
    if (restaurantIds.length === 0) return map;
    const db = this.handle.db as any;
    const rows = await db
      .select()
      .from(restaurants)
      .where(inArray(restaurants.id, [...restaurantIds]));
    for (const row of rows) map.set(row.id, mapRestaurantRow(row));
    return map;
  }

  async findSafeAlternatives(params: {
    readonly user: Pick<UserProfile, 'city' | 'diet' | 'allergens' | 'lat' | 'lng'>;
    readonly constraints?: CartConstraints;
    readonly preferredRestaurantId?: string;
    readonly preferredCuisine?: string;
    readonly maxPriceInr?: number;
    readonly maxEtaMinutes?: number;
    readonly limit: number;
  }): Promise<readonly SafeAlternative[]> {
    const db = this.handle.db as any;
    const openRests: (typeof restaurants.$inferSelect)[] = await db
      .select()
      .from(restaurants)
      .where(and(eq(restaurants.city, params.user.city), eq(restaurants.isOpen, true)));

    if (openRests.length === 0) return [];
    const restMap = new Map<string, Restaurant>(openRests.map((r) => [r.id, mapRestaurantRow(r)]));

    const dishRows: (typeof dishes.$inferSelect)[] = await db
      .select()
      .from(dishes)
      .where(inArray(dishes.restaurantId, [...restMap.keys()]));

    const effectiveAllergens = getEffectiveAllergens(params.user.allergens, params.constraints);
    const out: SafeAlternative[] = [];

    for (const row of dishRows) {
      const d = mapDishRow(row);
      const r = restMap.get(d.restaurantId);
      if (!r) continue;
      if (
        evaluateDishSafety(params.user, r, d, {
          ...params.constraints,
          extraAllergens: effectiveAllergens,
        }).length > 0
      ) {
        continue;
      }
      if (params.maxPriceInr !== undefined && d.priceInr > params.maxPriceInr) continue;
      const eta = calculateDishEtaMinutes(
        d.prepMinutes,
        { lat: r.lat, lng: r.lng },
        { lat: params.user.lat, lng: params.user.lng },
      );
      if (params.maxEtaMinutes !== undefined && eta > params.maxEtaMinutes) continue;

      out.push({
        dishId: d.id,
        name: d.name,
        restaurantId: r.id,
        restaurantName: r.name,
        cuisine: r.cuisine,
        priceInr: d.priceInr,
        spiceLevel: d.spiceLevel,
        etaMinutes: eta,
        rating: d.rating,
        vegType: d.vegType,
        jainFriendly: d.jainFriendly,
      });
    }

    out.sort((a, b) => {
      const aRestPref = a.restaurantId === params.preferredRestaurantId ? 0 : 1;
      const bRestPref = b.restaurantId === params.preferredRestaurantId ? 0 : 1;
      if (aRestPref !== bRestPref) return aRestPref - bRestPref;
      const aCuisinePref =
        params.preferredCuisine && a.cuisine.toLowerCase() === params.preferredCuisine.toLowerCase()
          ? 0
          : 1;
      const bCuisinePref =
        params.preferredCuisine && b.cuisine.toLowerCase() === params.preferredCuisine.toLowerCase()
          ? 0
          : 1;
      if (aCuisinePref !== bCuisinePref) return aCuisinePref - bCuisinePref;
      return b.rating - a.rating || a.priceInr - b.priceInr;
    });

    return out.slice(0, params.limit);
  }
}

export class PostgresCartRepository implements CartRepository {
  constructor(private readonly handle: DatabaseHandle) {}

  async getOrCreateCart(userId: string): Promise<Cart> {
    const db = this.handle.db as any;
    let [cartRow] = await db.select().from(carts).where(eq(carts.userId, userId)).limit(1);
    if (!cartRow) {
      const [inserted] = await db
        .insert(carts)
        .values({ id: randomUUID(), userId, activeConstraints: {} })
        .onConflictDoNothing()
        .returning();
      cartRow =
        inserted ?? (await db.select().from(carts).where(eq(carts.userId, userId)).limit(1))[0];
    }
    const items = await db
      .select()
      .from(cartItems)
      .where(eq(cartItems.cartId, cartRow.id))
      .orderBy(cartItems.createdAt, cartItems.dishId);
    return {
      id: cartRow.id,
      userId: cartRow.userId,
      items: items.map((i: typeof cartItems.$inferSelect) => ({
        dishId: i.dishId,
        restaurantId: i.restaurantId,
        quantity: i.quantity,
      })),
      activeConstraints: (cartRow.activeConstraints ?? {}) as CartConstraints,
      updatedAt: cartRow.updatedAt,
    };
  }

  async upsertCartItem(
    userId: string,
    restaurantId: string,
    dishId: string,
    quantity: number,
  ): Promise<Cart> {
    const db = this.handle.db as any;
    const cart = await this.getOrCreateCart(userId);
    await db
      .insert(cartItems)
      .values({
        id: randomUUID(),
        cartId: cart.id,
        restaurantId,
        dishId,
        quantity,
      })
      .onConflictDoUpdate({
        target: [cartItems.cartId, cartItems.dishId],
        set: { quantity, updatedAt: new Date() },
      });
    await db.update(carts).set({ updatedAt: new Date() }).where(eq(carts.id, cart.id));
    return this.getOrCreateCart(userId);
  }

  async setCartItemQuantity(userId: string, dishId: string, quantity: number): Promise<Cart> {
    const db = this.handle.db as any;
    const cart = await this.getOrCreateCart(userId);
    if (quantity === 0) {
      await db
        .delete(cartItems)
        .where(and(eq(cartItems.cartId, cart.id), eq(cartItems.dishId, dishId)));
    } else {
      await db
        .update(cartItems)
        .set({ quantity, updatedAt: new Date() })
        .where(and(eq(cartItems.cartId, cart.id), eq(cartItems.dishId, dishId)));
    }
    await db.update(carts).set({ updatedAt: new Date() }).where(eq(carts.id, cart.id));
    return this.getOrCreateCart(userId);
  }

  async updateCartConstraints(
    userId: string,
    constraints: CartConstraints,
    replace = false,
  ): Promise<Cart> {
    const db = this.handle.db as any;
    const cart = await this.getOrCreateCart(userId);
    const next = replace ? constraints : { ...cart.activeConstraints, ...constraints };
    await db
      .update(carts)
      .set({ activeConstraints: next, updatedAt: new Date() })
      .where(eq(carts.id, cart.id));
    return this.getOrCreateCart(userId);
  }

  async clearCart(userId: string): Promise<void> {
    const db = this.handle.db as any;
    const cart = await this.getOrCreateCart(userId);
    await db.delete(cartItems).where(eq(cartItems.cartId, cart.id));
    await db
      .update(carts)
      .set({ activeConstraints: {}, updatedAt: new Date() })
      .where(eq(carts.id, cart.id));
  }
}

export class PostgresConfirmationRepository implements ConfirmationRepository {
  constructor(private readonly handle: DatabaseHandle) {}

  async createConfirmation(confirmation: OrderConfirmation): Promise<OrderConfirmation> {
    const db = this.handle.db as any;
    const [row] = await db
      .insert(orderConfirmations)
      .values({
        id: confirmation.id,
        userId: confirmation.userId,
        cartHash: confirmation.cartHash,
        totalInr: confirmation.totalInr,
        deliveryAddressSnapshot: confirmation.deliveryAddressSnapshot,
        stage: confirmation.stage,
        parentConfirmationId: confirmation.parentConfirmationId,
        consumedOrderId: confirmation.consumedOrderId,
        expiresAt: confirmation.expiresAt,
        consumedAt: confirmation.consumedAt,
        createdAt: confirmation.createdAt,
      })
      .returning();
    return mapConfirmationRow(row);
  }

  async getConfirmationById(confirmationId: string): Promise<OrderConfirmation | null> {
    const db = this.handle.db as any;
    const [row] = await db
      .select()
      .from(orderConfirmations)
      .where(eq(orderConfirmations.id, confirmationId))
      .limit(1);
    return row ? mapConfirmationRow(row) : null;
  }
}

export class PostgresOrderRepository implements OrderRepository {
  constructor(private readonly handle: DatabaseHandle) {}

  async runOrderPlacementTx<T>(fn: (tx: OrderPlacementTxContext) => Promise<T>): Promise<T> {
    const db = this.handle.db as any;
    return db.transaction(async (trx: any) => {
      const ctx: OrderPlacementTxContext = {
        getLockedCart: async (userId) => {
          // Ensure cart row exists, then lock it FOR UPDATE to prevent concurrent cart mutation races
          await trx
            .insert(carts)
            .values({ id: randomUUID(), userId, activeConstraints: {} })
            .onConflictDoNothing();
          const [cartRow] = await trx
            .select()
            .from(carts)
            .where(eq(carts.userId, userId))
            .for('update');
          const items = await trx.select().from(cartItems).where(eq(cartItems.cartId, cartRow.id));
          return {
            id: cartRow.id,
            userId: cartRow.userId,
            items: items.map((i: typeof cartItems.$inferSelect) => ({
              dishId: i.dishId,
              restaurantId: i.restaurantId,
              quantity: i.quantity,
            })),
            activeConstraints: (cartRow.activeConstraints ?? {}) as CartConstraints,
            updatedAt: cartRow.updatedAt,
          };
        },
        getDishesByIds: async (dishIds) => {
          const map = new Map<string, Dish>();
          if (dishIds.length === 0) return map;
          const rows = await trx.select().from(dishes).where(inArray(dishes.id, [...dishIds]));
          for (const row of rows) map.set(row.id, mapDishRow(row));
          return map;
        },
        getRestaurantsByIds: async (restaurantIds) => {
          const map = new Map<string, Restaurant>();
          if (restaurantIds.length === 0) return map;
          const rows = await trx
            .select()
            .from(restaurants)
            .where(inArray(restaurants.id, [...restaurantIds]));
          for (const row of rows) map.set(row.id, mapRestaurantRow(row));
          return map;
        },
        getConfirmationById: async (id) => {
          const [row] = await trx
            .select()
            .from(orderConfirmations)
            .where(eq(orderConfirmations.id, id))
            .for('update');
          return row ? mapConfirmationRow(row) : null;
        },
        getOrderById: async (orderId) => {
          const [row] = await trx.select().from(orders).where(eq(orders.id, orderId)).limit(1);
          if (!row) return null;
          const items = await trx.select().from(orderItems).where(eq(orderItems.orderId, row.id));
          return mapOrderRow(row, items);
        },
        consumeConfirmationAndCreateOrder: async ({
          confirmationId,
          userId,
          expectedCartHash,
          order,
          now,
        }) => {
          // Atomic conditional consume
          const updated = await trx
            .update(orderConfirmations)
            .set({ consumedAt: now, consumedOrderId: order.id })
            .where(
              and(
                eq(orderConfirmations.id, confirmationId),
                eq(orderConfirmations.userId, userId),
                isNull(orderConfirmations.consumedAt),
                eq(orderConfirmations.cartHash, expectedCartHash),
                sql`${orderConfirmations.expiresAt} > ${now}`,
              ),
            )
            .returning();

          if (updated.length === 0) {
            const [existing] = await trx
              .select()
              .from(orderConfirmations)
              .where(
                and(
                  eq(orderConfirmations.id, confirmationId),
                  eq(orderConfirmations.userId, userId),
                ),
              )
              .limit(1);
            return {
              consumed: false,
              existingOrderId: existing?.consumedOrderId ?? undefined,
            };
          }

          await trx.insert(orders).values({
            id: order.id,
            userId: order.userId,
            status: order.status,
            totalInr: order.totalInr,
            etaMinutes: order.etaMinutes,
            deliveryAddress: order.deliveryAddress,
            confirmationId: order.confirmationId,
            nextTransitionAt: order.nextTransitionAt,
            placedAt: order.timeline.placedAt,
          });

          if (order.items.length > 0) {
            await trx.insert(orderItems).values(
              order.items.map((item) => ({
                id: randomUUID(),
                orderId: order.id,
                restaurantId: item.restaurantId,
                restaurantNameSnapshot: item.restaurantName,
                dishId: item.dishId,
                dishNameSnapshot: item.dishName,
                unitPriceInr: item.unitPriceInr,
                quantity: item.quantity,
              })),
            );
          }

          return { consumed: true };
        },
        clearCart: async (userId) => {
          const [cartRow] = await trx.select().from(carts).where(eq(carts.userId, userId)).limit(1);
          if (cartRow) {
            await trx.delete(cartItems).where(eq(cartItems.cartId, cartRow.id));
            await trx
              .update(carts)
              .set({ activeConstraints: {}, updatedAt: new Date() })
              .where(eq(carts.id, cartRow.id));
          }
        },
      };
      return fn(ctx);
    });
  }

  async getOrderByIdForUser(orderId: string, userId: string): Promise<Order | null> {
    const db = this.handle.db as any;
    const [row] = await db
      .select()
      .from(orders)
      .where(and(eq(orders.id, orderId), eq(orders.userId, userId)))
      .limit(1);
    if (!row) return null;
    const items = await db.select().from(orderItems).where(eq(orderItems.orderId, row.id));
    return mapOrderRow(row, items);
  }

  async getLatestOrderForUser(userId: string): Promise<Order | null> {
    const list = await this.listOrdersForUser(userId, 1);
    return list[0] ?? null;
  }

  async listOrdersForUser(userId: string, limit = 20): Promise<readonly Order[]> {
    const db = this.handle.db as any;
    const orderRows: (typeof orders.$inferSelect)[] = await db
      .select()
      .from(orders)
      .where(eq(orders.userId, userId))
      .orderBy(desc(orders.placedAt))
      .limit(limit);
    if (orderRows.length === 0) return [];
    const orderIds = orderRows.map((o) => o.id);
    const allItems: (typeof orderItems.$inferSelect)[] = await db
      .select()
      .from(orderItems)
      .where(inArray(orderItems.orderId, orderIds));
    const itemsByOrder = new Map<string, (typeof orderItems.$inferSelect)[]>();
    for (const item of allItems) {
      const list = itemsByOrder.get(item.orderId) ?? [];
      list.push(item);
      itemsByOrder.set(item.orderId, list);
    }
    return orderRows.map((o) => mapOrderRow(o, itemsByOrder.get(o.id) ?? []));
  }

  async cancelOrderIfCancellable(
    orderId: string,
    userId: string,
    now: Date,
  ): Promise<{ readonly cancelled: boolean; readonly order: Order | null }> {
    const db = this.handle.db as any;
    // Race-free atomic conditional cancel
    const updated = await db
      .update(orders)
      .set({ status: 'CANCELLED', cancelledAt: now, nextTransitionAt: null })
      .where(
        and(
          eq(orders.id, orderId),
          eq(orders.userId, userId),
          inArray(orders.status, ['PLACED', 'ACCEPTED']),
        ),
      )
      .returning();

    if (updated.length > 0) {
      const items = await db.select().from(orderItems).where(eq(orderItems.orderId, orderId));
      return { cancelled: true, order: mapOrderRow(updated[0], items) };
    }

    const existing = await this.getOrderByIdForUser(orderId, userId);
    return { cancelled: false, order: existing };
  }

  async advanceOrderStatusAtomic(params: {
    readonly orderId: string;
    readonly expectedStatus: OrderStatus;
    readonly nextStatus: OrderStatus;
    readonly nextTransitionAt: Date | null;
    readonly now: Date;
  }): Promise<Order | null> {
    const db = this.handle.db as any;
    const stagePatch: Record<string, unknown> = {
      status: params.nextStatus,
      nextTransitionAt: params.nextTransitionAt,
    };
    if (params.nextStatus === 'ACCEPTED') stagePatch.acceptedAt = params.now;
    if (params.nextStatus === 'PREPARING') stagePatch.preparingAt = params.now;
    if (params.nextStatus === 'OUT_FOR_DELIVERY') stagePatch.outForDeliveryAt = params.now;
    if (params.nextStatus === 'DELIVERED') stagePatch.deliveredAt = params.now;

    // Race-free atomic conditional transition
    const updated = await db
      .update(orders)
      .set(stagePatch)
      .where(and(eq(orders.id, params.orderId), eq(orders.status, params.expectedStatus)))
      .returning();

    if (updated.length === 0) return null;
    const items = await db.select().from(orderItems).where(eq(orderItems.orderId, params.orderId));
    return mapOrderRow(updated[0], items);
  }

  async listOrdersDueForTransition(now: Date, limit = 50): Promise<readonly Order[]> {
    const db = this.handle.db as any;
    const rows: (typeof orders.$inferSelect)[] = await db
      .select()
      .from(orders)
      .where(
        and(
          lte(orders.nextTransitionAt, now),
          notInArray(orders.status, ['DELIVERED', 'CANCELLED']),
        ),
      )
      .limit(limit);
    return rows.map((r) => mapOrderRow(r, []));
  }
}

export class PostgresVaultRepository {
  constructor(private readonly handle: DatabaseHandle) {}

  async createTokenRecord(params: {
    id: string;
    userId: string;
    label: string;
    tokenType: 'short_jwt' | 'vault_key';
    secretHash: string;
    scopes: readonly string[];
    expiresAt: Date;
  }) {
    const db = this.handle.db as any;
    const [row] = await db
      .insert(mcpTokens)
      .values({
        id: params.id,
        userId: params.userId,
        label: params.label,
        tokenType: params.tokenType,
        secretHash: params.secretHash,
        scopes: [...params.scopes],
        expiresAt: params.expiresAt,
      })
      .returning();
    return row;
  }

  async findById(tokenId: string) {
    const db = this.handle.db as any;
    const [row] = await db.select().from(mcpTokens).where(eq(mcpTokens.id, tokenId)).limit(1);
    return row ?? null;
  }

  async findBySecretHash(secretHash: string) {
    const db = this.handle.db as any;
    const [row] = await db
      .select()
      .from(mcpTokens)
      .where(eq(mcpTokens.secretHash, secretHash))
      .limit(1);
    return row ?? null;
  }

  async touchLastUsed(tokenId: string): Promise<void> {
    const db = this.handle.db as any;
    await db.update(mcpTokens).set({ lastUsedAt: new Date() }).where(eq(mcpTokens.id, tokenId));
  }

  async listForUser(userId: string) {
    const db = this.handle.db as any;
    return db
      .select({
        id: mcpTokens.id,
        label: mcpTokens.label,
        tokenType: mcpTokens.tokenType,
        scopes: mcpTokens.scopes,
        expiresAt: mcpTokens.expiresAt,
        revokedAt: mcpTokens.revokedAt,
        lastUsedAt: mcpTokens.lastUsedAt,
        createdAt: mcpTokens.createdAt,
      })
      .from(mcpTokens)
      .where(eq(mcpTokens.userId, userId))
      .orderBy(desc(mcpTokens.createdAt));
  }

  async revokeToken(tokenId: string, userId: string): Promise<boolean> {
    const db = this.handle.db as any;
    const updated = await db
      .update(mcpTokens)
      .set({ revokedAt: new Date() })
      .where(
        and(eq(mcpTokens.id, tokenId), eq(mcpTokens.userId, userId), isNull(mcpTokens.revokedAt)),
      )
      .returning();
    return updated.length > 0;
  }

  async writeAuditLog(params: {
    userId: string;
    tokenId: string | null;
    correlationId: string;
    toolName: string;
    argsSummary: Record<string, unknown>;
    outcome: string;
    guardrailCode?: string | null;
    latencyMs: number;
  }): Promise<void> {
    const db = this.handle.db as any;
    await db.insert(mcpAuditLogs).values({
      id: randomUUID(),
      userId: params.userId,
      tokenId: params.tokenId,
      correlationId: params.correlationId,
      toolName: params.toolName,
      argsSummary: params.argsSummary,
      outcome: params.outcome,
      guardrailCode: params.guardrailCode ?? null,
      latencyMs: params.latencyMs,
    });
  }

  async listAuditLogs(userId: string, limit = 50) {
    const db = this.handle.db as any;
    return db
      .select()
      .from(mcpAuditLogs)
      .where(eq(mcpAuditLogs.userId, userId))
      .orderBy(desc(mcpAuditLogs.createdAt))
      .limit(limit);
  }
}

export class PostgresChatRepository {
  constructor(private readonly handle: DatabaseHandle) {}

  private mapSession(row: any) {
    return {
      id: row.id,
      userId: row.userId,
      title: row.title,
      pendingConfirmationId: row.pendingConfirmationId ?? null,
      pendingHighValueConfirmationId: row.pendingHighValueConfirmationId ?? null,
      awaitingConfirmationMode: (row.awaitingConfirmationMode ?? 'NONE') as
        | 'NONE'
        | 'NORMAL'
        | 'HIGH_VALUE',
      lastShownDishes: Array.isArray(row.lastShownDishes) ? row.lastShownDishes : [],
      updatedAt: row.updatedAt,
    };
  }

  async createSession(userId: string, title = 'New Order Chat') {
    const db = this.handle.db as any;
    const [row] = await db
      .insert(chatSessions)
      .values({ id: randomUUID(), userId, title })
      .returning();
    return this.mapSession(row);
  }

  async getSessionForUser(sessionId: string, userId: string) {
    const db = this.handle.db as any;
    const [row] = await db
      .select()
      .from(chatSessions)
      .where(and(eq(chatSessions.id, sessionId), eq(chatSessions.userId, userId)))
      .limit(1);
    return row ? this.mapSession(row) : null;
  }

  async listSessionsForUser(userId: string, limit = 20) {
    const db = this.handle.db as any;
    const rows = await db
      .select()
      .from(chatSessions)
      .where(eq(chatSessions.userId, userId))
      .orderBy(desc(chatSessions.updatedAt))
      .limit(limit);
    return rows.map((r: any) => this.mapSession(r));
  }

  async updateSessionState(
    sessionId: string,
    patch: Partial<{
      title: string;
      pendingConfirmationId: string | null;
      pendingHighValueConfirmationId: string | null;
      awaitingConfirmationMode: 'NONE' | 'NORMAL' | 'HIGH_VALUE';
      lastShownDishes: readonly unknown[];
    }>,
  ) {
    const db = this.handle.db as any;
    await db
      .update(chatSessions)
      .set({ ...patch, updatedAt: new Date() })
      .where(eq(chatSessions.id, sessionId));
  }

  async appendMessage(params: {
    sessionId: string;
    role: 'user' | 'assistant';
    content: string;
    toolTrace?: readonly unknown[];
    guardrailEvents?: readonly unknown[];
  }) {
    const db = this.handle.db as any;
    await db.insert(chatMessages).values({
      id: randomUUID(),
      sessionId: params.sessionId,
      role: params.role,
      content: params.content,
      toolTrace: [...(params.toolTrace ?? [])],
      guardrailEvents: [...(params.guardrailEvents ?? [])],
    });
    await db
      .update(chatSessions)
      .set({ updatedAt: new Date() })
      .where(eq(chatSessions.id, params.sessionId));
  }

  async listMessages(sessionId: string, limit = 100) {
    const db = this.handle.db as any;
    const rows = await db
      .select()
      .from(chatMessages)
      .where(eq(chatMessages.sessionId, sessionId))
      .orderBy(desc(chatMessages.createdAt))
      .limit(limit);
    return rows.reverse();
  }
}
