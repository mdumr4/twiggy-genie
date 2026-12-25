import type {
  Cart,
  CartConstraints,
  CartItem,
  City,
  Dish,
  Order,
  OrderConfirmation,
  OrderStatus,
  Restaurant,
  SafeAlternative,
  UserProfile,
} from '../entities/types.js';
import {
  CANCELLABLE_STATUSES,
  evaluateDishSafety,
  getEffectiveAllergens,
  isDishAllowedForDiet,
} from '../guardrails/policies.js';
import type {
  CartRepository,
  CatalogSearchPort,
  ClockPort,
  ConfirmationRepository,
  DishSearchHit,
  DishSearchQuery,
  EventBusPort,
  IdGeneratorPort,
  OrderPlacementTxContext,
  OrderRepository,
  OrderStatusEvent,
  RestaurantSearchQuery,
  RestaurantWithMatchingDishes,
} from '../ports/repositories.js';
import { calculateDishEtaMinutes, calculateTravelMinutes, CITY_DEFAULTS } from '../value-objects/eta.js';

export class FakeClock implements ClockPort {
  constructor(private current: Date = new Date('2026-12-25T10:00:00.000Z')) {}
  now(): Date {
    return new Date(this.current.getTime());
  }
  advanceMs(ms: number): void {
    this.current = new Date(this.current.getTime() + ms);
  }
}

export class FakeIdGenerator implements IdGeneratorPort {
  private seq = 0;
  generateConfirmationId(prefix: 'conf' | 'conf_init' | 'conf_hv' = 'conf'): string {
    this.seq += 1;
    return `${prefix}_${this.seq}`;
  }
  generateOrderId(): string {
    this.seq += 1;
    return `ORD-${this.seq}`;
  }
}

export class FakeEventBus implements EventBusPort {
  public events: OrderStatusEvent[] = [];
  async publishOrderStatus(event: OrderStatusEvent): Promise<void> {
    this.events.push(event);
  }
}

export class InMemoryCatalog implements CatalogSearchPort {
  private readonly restaurants = new Map<string, Restaurant>();
  private readonly dishes = new Map<string, Dish>();

  constructor(restaurants: readonly Restaurant[], dishes: readonly Dish[]) {
    for (const r of restaurants) this.restaurants.set(r.id, r);
    for (const d of dishes) this.dishes.set(d.id, d);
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
    const qLower = query.query?.toLowerCase();
    const dLower = query.dishQuery?.toLowerCase();
    const rLower = query.restaurantQuery?.toLowerCase();
    const cLower = query.cuisine?.toLowerCase();
    const matched: RestaurantWithMatchingDishes[] = [];
    let exactMatchFound = false;
    let restaurantMatchFound = false;
    let dishMatchFound = false;
    let blockedBySafetyCount = 0;

    const cityOpenRests = [...this.restaurants.values()].filter(
      (r) => r.city === query.city && (!query.onlyOpen || r.isOpen),
    );

    for (const r of cityOpenRests) {
      if (cLower && !r.cuisine.toLowerCase().includes(cLower)) continue;
      if (query.minRating !== undefined && r.rating < query.minRating) continue;
      if (rLower && !r.name.toLowerCase().includes(rLower)) continue;
      if (rLower && r.name.toLowerCase().includes(rLower)) restaurantMatchFound = true;

      const travelMinutes = calculateTravelMinutes(
        { lat: r.lat, lng: r.lng },
        { lat: query.userLat, lng: query.userLng },
      );

      const restDishes = [...this.dishes.values()].filter((d) => d.restaurantId === r.id);
      const nameExact = qLower ? r.name.toLowerCase() === qLower : false;
      const nameMatches = qLower ? r.name.toLowerCase().includes(qLower) : true;
      if (nameExact) exactMatchFound = true;

      const matchingDishes = restDishes
        .filter((d) => {
          const textMatches = dLower
            ? d.name.toLowerCase().includes(dLower)
            : qLower && !nameMatches
              ? d.name.toLowerCase().includes(qLower) || r.cuisine.toLowerCase().includes(qLower)
              : true;
          if (!textMatches) return false;
          if (!isDishAllowedForDiet(query.diet, d) || query.effectiveAllergens.some((a) => d.allergens.includes(a))) {
            blockedBySafetyCount += 1;
            return false;
          }
          if (query.maxPrice !== undefined && d.priceInr > query.maxPrice) return false;
          if (query.minSpice !== undefined && d.spiceLevel < query.minSpice) return false;
          if (query.maxSpice !== undefined && d.spiceLevel > query.maxSpice) return false;
          const eta = d.prepMinutes + travelMinutes;
          if (query.maxEtaMinutes !== undefined && eta > query.maxEtaMinutes) return false;
          if (dLower) dishMatchFound = true;
          return true;
        })
        .map((d) => ({ dish: d, etaMinutes: d.prepMinutes + travelMinutes }))
        .sort((a, b) => a.etaMinutes - b.etaMinutes || a.dish.priceInr - b.dish.priceInr);

      if (matchingDishes.length === 0) continue;

      matched.push({
        restaurant: r,
        travelMinutes,
        minEtaMinutes: matchingDishes[0]!.etaMinutes,
        matchingDishes,
        exactNameMatch: nameExact,
      });
    }

    return {
      results: matched.slice(0, query.limit),
      totalMatches: matched.length,
      exactMatchFound,
      restaurantMatchFound: rLower ? restaurantMatchFound : matched.length > 0,
      dishMatchFound: dLower ? dishMatchFound : matched.length > 0,
      blockedBySafetyCount,
      closestRestaurants: cityOpenRests.slice(0, 5).map((r) => ({
        id: r.id,
        name: r.name,
        cuisine: r.cuisine,
        rating: r.rating,
      })),
    };
  }

  async searchDishes(query: DishSearchQuery): Promise<{
    readonly dishes: readonly DishSearchHit[];
    readonly totalMatches: number;
    readonly blockedBySafetyCount: number;
    readonly blockedReasonsSummary: readonly string[];
  }> {
    const dLower = query.dishQuery?.toLowerCase();
    const cLower = query.cuisine?.toLowerCase();
    const hits: DishSearchHit[] = [];
    let blockedBySafetyCount = 0;
    const reasons = new Set<string>();

    for (const d of this.dishes.values()) {
      const r = this.restaurants.get(d.restaurantId);
      if (!r || r.city !== query.city || !r.isOpen) continue;
      if (cLower && !r.cuisine.toLowerCase().includes(cLower)) continue;
      if (dLower && !d.name.toLowerCase().includes(dLower)) continue;

      if (!isDishAllowedForDiet(query.diet, d)) {
        blockedBySafetyCount += 1;
        reasons.add(`Blocked by ${query.diet} diet`);
        continue;
      }
      const badAllergens = d.allergens.filter((a) => query.effectiveAllergens.includes(a));
      if (badAllergens.length > 0) {
        blockedBySafetyCount += 1;
        reasons.add(`Blocked by allergen: ${badAllergens.join(', ')}`);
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

    hits.sort((a, b) =>
      query.sortBy === 'price'
        ? a.dish.priceInr - b.dish.priceInr
        : query.sortBy === 'rating'
          ? b.dish.rating - a.dish.rating
          : a.etaMinutes - b.etaMinutes,
    );

    return {
      dishes: hits.slice(0, query.limit),
      totalMatches: hits.length,
      blockedBySafetyCount,
      blockedReasonsSummary: [...reasons],
    };
  }

  async getOpenCuisinesInCity(city: City): Promise<readonly string[]> {
    return [
      ...new Set(
        [...this.restaurants.values()]
          .filter((r) => r.city === city && r.isOpen)
          .map((r) => r.cuisine),
      ),
    ].sort();
  }

  async getRestaurantById(restaurantId: string): Promise<Restaurant | null> {
    return this.restaurants.get(restaurantId) ?? null;
  }

  async getDishesByRestaurant(restaurantId: string): Promise<readonly Dish[]> {
    return [...this.dishes.values()].filter((d) => d.restaurantId === restaurantId);
  }

  async getDishById(dishId: string): Promise<Dish | null> {
    return this.dishes.get(dishId) ?? null;
  }

  async getDishesByIds(dishIds: readonly string[]): Promise<ReadonlyMap<string, Dish>> {
    const map = new Map<string, Dish>();
    for (const id of dishIds) {
      const d = this.dishes.get(id);
      if (d) map.set(id, d);
    }
    return map;
  }

  async getRestaurantsByIds(restaurantIds: readonly string[]): Promise<ReadonlyMap<string, Restaurant>> {
    const map = new Map<string, Restaurant>();
    for (const id of restaurantIds) {
      const r = this.restaurants.get(id);
      if (r) map.set(id, r);
    }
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
    const effectiveAllergens = getEffectiveAllergens(params.user.allergens, params.constraints);
    const out: SafeAlternative[] = [];
    for (const d of this.dishes.values()) {
      const r = this.restaurants.get(d.restaurantId);
      if (!r) continue;
      if (evaluateDishSafety(params.user, r, d, { ...params.constraints, extraAllergens: effectiveAllergens }).length > 0) {
        continue;
      }
      if (params.maxPriceInr !== undefined && d.priceInr > params.maxPriceInr) continue;
      const eta = calculateDishEtaMinutes(d.prepMinutes, { lat: r.lat, lng: r.lng }, { lat: params.user.lat, lng: params.user.lng });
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
      const aPref = a.restaurantId === params.preferredRestaurantId ? 0 : 1;
      const bPref = b.restaurantId === params.preferredRestaurantId ? 0 : 1;
      if (aPref !== bPref) return aPref - bPref;
      return b.rating - a.rating || a.priceInr - b.priceInr;
    });
    return out.slice(0, params.limit);
  }
}

export class InMemoryCommerceStore
  implements CartRepository, ConfirmationRepository, OrderRepository
{
  private readonly carts = new Map<string, Cart>();
  private readonly confirmations = new Map<string, OrderConfirmation>();
  private readonly orders = new Map<string, Order>();

  constructor(private readonly catalogRef?: CatalogSearchPort) {}

  async getOrCreateCart(userId: string): Promise<Cart> {
    let cart = this.carts.get(userId);
    if (!cart) {
      cart = {
        id: `cart_${userId}`,
        userId,
        items: [],
        activeConstraints: {},
        updatedAt: new Date(),
      };
      this.carts.set(userId, cart);
    }
    return cart;
  }

  async upsertCartItem(
    userId: string,
    restaurantId: string,
    dishId: string,
    quantity: number,
  ): Promise<Cart> {
    const cart = await this.getOrCreateCart(userId);
    const exists = cart.items.some((i) => i.dishId === dishId);
    const items: CartItem[] = exists
      ? cart.items.map((i) => (i.dishId === dishId ? { ...i, quantity } : i))
      : [...cart.items, { restaurantId, dishId, quantity }];
    const updated: Cart = { ...cart, items, updatedAt: new Date() };
    this.carts.set(userId, updated);
    return updated;
  }

  async setCartItemQuantity(userId: string, dishId: string, quantity: number): Promise<Cart> {
    const cart = await this.getOrCreateCart(userId);
    const items =
      quantity === 0
        ? cart.items.filter((i) => i.dishId !== dishId)
        : cart.items.map((i) => (i.dishId === dishId ? { ...i, quantity } : i));
    const updated: Cart = { ...cart, items, updatedAt: new Date() };
    this.carts.set(userId, updated);
    return updated;
  }

  async updateCartConstraints(
    userId: string,
    constraints: CartConstraints,
    replace = false,
  ): Promise<Cart> {
    const cart = await this.getOrCreateCart(userId);
    const updated: Cart = {
      ...cart,
      activeConstraints: replace ? constraints : { ...cart.activeConstraints, ...constraints },
      updatedAt: new Date(),
    };
    this.carts.set(userId, updated);
    return updated;
  }

  async clearCart(userId: string): Promise<void> {
    const cart = await this.getOrCreateCart(userId);
    this.carts.set(userId, { ...cart, items: [], activeConstraints: {}, updatedAt: new Date() });
  }

  async createConfirmation(confirmation: OrderConfirmation): Promise<OrderConfirmation> {
    this.confirmations.set(confirmation.id, confirmation);
    return confirmation;
  }

  async getConfirmationById(confirmationId: string): Promise<OrderConfirmation | null> {
    return this.confirmations.get(confirmationId) ?? null;
  }

  async runOrderPlacementTx<T>(fn: (tx: OrderPlacementTxContext) => Promise<T>): Promise<T> {
    const tx: OrderPlacementTxContext = {
      getLockedCart: (userId) => this.getOrCreateCart(userId),
      getDishesByIds: (ids) =>
        this.catalogRef ? this.catalogRef.getDishesByIds(ids) : Promise.resolve(new Map()),
      getRestaurantsByIds: (ids) =>
        this.catalogRef ? this.catalogRef.getRestaurantsByIds(ids) : Promise.resolve(new Map()),
      getConfirmationById: (id) => this.getConfirmationById(id),
      getOrderById: async (id) => this.orders.get(id) ?? null,
      consumeConfirmationAndCreateOrder: async ({
        confirmationId,
        userId,
        expectedCartHash,
        order,
        now,
      }) => {
        const cur = this.confirmations.get(confirmationId);
        if (!cur || cur.userId !== userId) return { consumed: false };
        if (cur.consumedAt !== null) {
          return { consumed: false, existingOrderId: cur.consumedOrderId ?? undefined };
        }
        if (cur.expiresAt.getTime() <= now.getTime() || cur.cartHash !== expectedCartHash) {
          return { consumed: false };
        }
        this.confirmations.set(confirmationId, {
          ...cur,
          consumedAt: now,
          consumedOrderId: order.id,
        });
        this.orders.set(order.id, order);
        return { consumed: true };
      },
      clearCart: (userId) => this.clearCart(userId),
    };
    return fn(tx);
  }

  async getOrderByIdForUser(orderId: string, userId: string): Promise<Order | null> {
    const order = this.orders.get(orderId);
    return order && order.userId === userId ? order : null;
  }

  async getLatestOrderForUser(userId: string): Promise<Order | null> {
    const list = await this.listOrdersForUser(userId, 1);
    return list[0] ?? null;
  }

  async listOrdersForUser(userId: string, limit = 20): Promise<readonly Order[]> {
    return [...this.orders.values()]
      .filter((o) => o.userId === userId)
      .sort((a, b) => b.timeline.placedAt.getTime() - a.timeline.placedAt.getTime())
      .slice(0, limit);
  }

  async cancelOrderIfCancellable(
    orderId: string,
    userId: string,
    now: Date,
  ): Promise<{ readonly cancelled: boolean; readonly order: Order | null }> {
    const order = await this.getOrderByIdForUser(orderId, userId);
    if (!order) return { cancelled: false, order: null };
    if (!CANCELLABLE_STATUSES.has(order.status)) {
      return { cancelled: false, order };
    }
    const updated: Order = {
      ...order,
      status: 'CANCELLED',
      nextTransitionAt: null,
      timeline: { ...order.timeline, cancelledAt: now },
    };
    this.orders.set(order.id, updated);
    return { cancelled: true, order: updated };
  }

  async advanceOrderStatusAtomic(params: {
    readonly orderId: string;
    readonly expectedStatus: OrderStatus;
    readonly nextStatus: OrderStatus;
    readonly nextTransitionAt: Date | null;
    readonly now: Date;
  }): Promise<Order | null> {
    const cur = this.orders.get(params.orderId);
    if (!cur || cur.status !== params.expectedStatus) return null;
    const timeline = { ...cur.timeline };
    if (params.nextStatus === 'ACCEPTED') timeline.acceptedAt = params.now;
    if (params.nextStatus === 'PREPARING') timeline.preparingAt = params.now;
    if (params.nextStatus === 'OUT_FOR_DELIVERY') timeline.outForDeliveryAt = params.now;
    if (params.nextStatus === 'DELIVERED') timeline.deliveredAt = params.now;
    const updated: Order = {
      ...cur,
      status: params.nextStatus,
      nextTransitionAt: params.nextTransitionAt,
      timeline,
    };
    this.orders.set(cur.id, updated);
    return updated;
  }

  async listOrdersDueForTransition(now: Date, limit = 50): Promise<readonly Order[]> {
    return [...this.orders.values()]
      .filter(
        (o) =>
          o.nextTransitionAt !== null &&
          o.nextTransitionAt.getTime() <= now.getTime() &&
          o.status !== 'DELIVERED' &&
          o.status !== 'CANCELLED',
      )
      .slice(0, limit);
  }
}

export function makeUser(overrides: Partial<UserProfile> = {}): UserProfile {
  const city: City = overrides.city ?? 'Bengaluru';
  const def = CITY_DEFAULTS[city];
  return {
    id: 'user-1',
    email: 'user1@twiggy.test',
    name: 'Test User',
    diet: 'veg',
    allergens: ['peanut'],
    city,
    address: def.address,
    lat: def.lat,
    lng: def.lng,
    defaultBudgetInr: 500,
    isEvalUser: false,
    createdAt: new Date('2026-12-25T00:00:00.000Z'),
    ...overrides,
  };
}
