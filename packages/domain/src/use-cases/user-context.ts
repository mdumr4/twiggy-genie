import type { DomainResult, Order, UserProfile } from '../entities/types.js';
import type { OrderRepository, UserPreferencesSummary } from '../ports/repositories.js';

export interface UserContextOutput {
  readonly profile: {
    readonly id: string;
    readonly name: string;
    readonly diet: UserProfile['diet'];
    readonly allergens: readonly string[];
    readonly city: UserProfile['city'];
    readonly address: string;
    readonly defaultBudgetInr: number;
  };
  readonly preferences: UserPreferencesSummary;
}

export function computeUserPreferences(orders: readonly Order[]): UserPreferencesSummary {
  const validOrders = orders.filter((o) => o.status !== 'CANCELLED');
  if (validOrders.length === 0) {
    return {
      totalCompletedOrders: 0,
      favoriteRestaurants: [],
      favoriteDishes: [],
      averageOrderTotalInr: null,
    };
  }

  const restCounts = new Map<string, { name: string; count: number }>();
  const dishCounts = new Map<
    string,
    { name: string; restaurantId: string; restaurantName: string; count: number }
  >();
  let totalSpend = 0;

  for (const order of validOrders) {
    totalSpend += order.totalInr;
    const seenRestsInOrder = new Set<string>();
    for (const item of order.items) {
      if (!seenRestsInOrder.has(item.restaurantId)) {
        seenRestsInOrder.add(item.restaurantId);
        const curR = restCounts.get(item.restaurantId) ?? {
          name: item.restaurantName,
          count: 0,
        };
        curR.count += 1;
        restCounts.set(item.restaurantId, curR);
      }

      const curD = dishCounts.get(item.dishId) ?? {
        name: item.dishName,
        restaurantId: item.restaurantId,
        restaurantName: item.restaurantName,
        count: 0,
      };
      curD.count += item.quantity;
      dishCounts.set(item.dishId, curD);
    }
  }

  const favoriteRestaurants = [...restCounts.entries()]
    .sort((a, b) => b[1].count - a[1].count)
    .slice(0, 3)
    .map(([restaurantId, v]) => ({
      restaurantId,
      restaurantName: v.name,
      orderCount: v.count,
    }));

  const favoriteDishes = [...dishCounts.entries()]
    .sort((a, b) => b[1].count - a[1].count)
    .slice(0, 5)
    .map(([dishId, v]) => ({
      dishId,
      dishName: v.name,
      restaurantId: v.restaurantId,
      restaurantName: v.restaurantName,
      orderCount: v.count,
    }));

  return {
    totalCompletedOrders: validOrders.length,
    favoriteRestaurants,
    favoriteDishes,
    averageOrderTotalInr: Math.round(totalSpend / validOrders.length),
  };
}

export class GetUserContextUseCase {
  constructor(private readonly orders: OrderRepository) {}

  async execute(user: UserProfile): Promise<DomainResult<UserContextOutput>> {
    const recentOrders = await this.orders.listOrdersForUser(user.id, 30);
    return {
      ok: true,
      data: {
        profile: {
          id: user.id,
          name: user.name,
          diet: user.diet,
          allergens: user.allergens,
          city: user.city,
          address: user.address,
          defaultBudgetInr: user.defaultBudgetInr,
        },
        preferences: computeUserPreferences(recentOrders),
      },
    };
  }
}
