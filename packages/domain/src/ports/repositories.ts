import type {
  Allergen,
  Cart,
  CartConstraints,
  City,
  Diet,
  Dish,
  Order,
  OrderConfirmation,
  OrderItemSnapshot,
  OrderStatus,
  Restaurant,
  SafeAlternative,
  UserProfile,
} from '../entities/types.js';

export interface ClockPort {
  now(): Date;
}

export interface IdGeneratorPort {
  generateConfirmationId(prefix?: 'conf' | 'conf_init' | 'conf_hv'): string;
  generateOrderId(): string;
}

export type SearchSortBy = 'eta' | 'rating' | 'price';

export interface RestaurantSearchQuery {
  readonly city: City;
  readonly userLat: number;
  readonly userLng: number;
  readonly diet: Diet;
  readonly effectiveAllergens: readonly Allergen[];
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
  readonly onlyOpen: boolean;
  readonly limit: number;
}

export interface DishSearchQuery {
  readonly city: City;
  readonly userLat: number;
  readonly userLng: number;
  readonly diet: Diet;
  readonly effectiveAllergens: readonly Allergen[];
  readonly dishQuery?: string;
  readonly cuisine?: string;
  readonly maxPrice?: number;
  readonly maxEtaMinutes?: number;
  readonly minSpice?: number;
  readonly maxSpice?: number;
  readonly sortBy?: SearchSortBy;
  readonly limit: number;
}

export interface DishSearchHit {
  readonly dish: Dish;
  readonly restaurant: Restaurant;
  readonly etaMinutes: number;
}

export interface RestaurantWithMatchingDishes {
  readonly restaurant: Restaurant;
  readonly travelMinutes: number;
  readonly minEtaMinutes: number;
  readonly matchingDishes: readonly {
    readonly dish: Dish;
    readonly etaMinutes: number;
  }[];
  readonly exactNameMatch: boolean;
}

export interface CatalogSearchPort {
  searchRestaurants(query: RestaurantSearchQuery): Promise<{
    readonly results: readonly RestaurantWithMatchingDishes[];
    readonly totalMatches: number;
    readonly exactMatchFound: boolean;
    readonly restaurantMatchFound: boolean;
    readonly dishMatchFound: boolean;
    readonly blockedBySafetyCount: number;
    readonly closestRestaurants: readonly { readonly id: string; readonly name: string; readonly cuisine: string; readonly rating: number }[];
  }>;
  searchDishes(query: DishSearchQuery): Promise<{
    readonly dishes: readonly DishSearchHit[];
    readonly totalMatches: number;
    readonly blockedBySafetyCount: number;
    readonly blockedReasonsSummary: readonly string[];
  }>;
  getOpenCuisinesInCity(city: City): Promise<readonly string[]>;
  getRestaurantById(restaurantId: string): Promise<Restaurant | null>;
  getDishesByRestaurant(restaurantId: string): Promise<readonly Dish[]>;
  getDishById(dishId: string): Promise<Dish | null>;
  getDishesByIds(dishIds: readonly string[]): Promise<ReadonlyMap<string, Dish>>;
  getRestaurantsByIds(restaurantIds: readonly string[]): Promise<ReadonlyMap<string, Restaurant>>;
  findSafeAlternatives(params: {
    readonly user: Pick<UserProfile, 'city' | 'diet' | 'allergens' | 'lat' | 'lng'>;
    readonly constraints?: CartConstraints;
    readonly preferredRestaurantId?: string;
    readonly preferredCuisine?: string;
    readonly maxPriceInr?: number;
    readonly maxEtaMinutes?: number;
    readonly limit: number;
  }): Promise<readonly SafeAlternative[]>;
}

export interface CartRepository {
  getOrCreateCart(userId: string): Promise<Cart>;
  upsertCartItem(userId: string, restaurantId: string, dishId: string, quantity: number): Promise<Cart>;
  setCartItemQuantity(userId: string, dishId: string, quantity: number): Promise<Cart>;
  updateCartConstraints(userId: string, constraints: CartConstraints, replace?: boolean): Promise<Cart>;
  clearCart(userId: string): Promise<void>;
}

export interface ConfirmationRepository {
  createConfirmation(confirmation: OrderConfirmation): Promise<OrderConfirmation>;
  getConfirmationById(confirmationId: string): Promise<OrderConfirmation | null>;
}

export interface OrderPlacementTxContext {
  getLockedCart(userId: string): Promise<Cart>;
  getDishesByIds(dishIds: readonly string[]): Promise<ReadonlyMap<string, Dish>>;
  getRestaurantsByIds(restaurantIds: readonly string[]): Promise<ReadonlyMap<string, Restaurant>>;
  getConfirmationById(confirmationId: string): Promise<OrderConfirmation | null>;
  getOrderById(orderId: string): Promise<Order | null>;
  consumeConfirmationAndCreateOrder(params: {
    readonly confirmationId: string;
    readonly userId: string;
    readonly expectedCartHash: string;
    readonly order: Order;
    readonly now: Date;
  }): Promise<{ readonly consumed: boolean; readonly existingOrderId?: string }>;
  clearCart(userId: string): Promise<void>;
}

export interface OrderRepository {
  runOrderPlacementTx<T>(fn: (tx: OrderPlacementTxContext) => Promise<T>): Promise<T>;
  getOrderByIdForUser(orderId: string, userId: string): Promise<Order | null>;
  getLatestOrderForUser(userId: string): Promise<Order | null>;
  listOrdersForUser(userId: string, limit?: number): Promise<readonly Order[]>;
  cancelOrderIfCancellable(
    orderId: string,
    userId: string,
    now: Date,
  ): Promise<{ readonly cancelled: boolean; readonly order: Order | null }>;
  advanceOrderStatusAtomic(params: {
    readonly orderId: string;
    readonly expectedStatus: OrderStatus;
    readonly nextStatus: OrderStatus;
    readonly nextTransitionAt: Date | null;
    readonly now: Date;
  }): Promise<Order | null>;
  listOrdersDueForTransition(now: Date, limit?: number): Promise<readonly Order[]>;
}

export interface OrderStatusEvent {
  readonly orderId: string;
  readonly userId: string;
  readonly status: OrderStatus;
  readonly updatedAt: string;
  readonly etaMinutes: number;
}

export interface EventBusPort {
  publishOrderStatus(event: OrderStatusEvent): Promise<void>;
}

export interface UserPreferencesSummary {
  readonly totalCompletedOrders: number;
  readonly favoriteRestaurants: readonly {
    readonly restaurantId: string;
    readonly restaurantName: string;
    readonly orderCount: number;
  }[];
  readonly favoriteDishes: readonly {
    readonly dishId: string;
    readonly dishName: string;
    readonly restaurantId: string;
    readonly restaurantName: string;
    readonly orderCount: number;
  }[];
  readonly averageOrderTotalInr: number | null;
}

export interface OrderItemAggregateInput {
  readonly items: readonly OrderItemSnapshot[];
  readonly totalInr: number;
}
