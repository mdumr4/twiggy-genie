import { describe, expect, it } from 'vitest';
import type { Dish, Restaurant } from '../entities/types.js';
import {
  AddToCartUseCase,
  SetCartConstraintsUseCase,
  UpdateCartItemUseCase,
} from '../use-cases/cart-use-cases.js';
import { SearchDishesUseCase } from '../use-cases/search-dishes.js';
import { InMemoryCatalog, InMemoryCommerceStore, makeUser } from './fakes.js';

const BLR_OPEN_1: Restaurant = {
  id: 'R001',
  name: 'Chaat Hub 1',
  city: 'Bengaluru',
  cuisine: 'South Indian',
  rawDescription: 'South Indian favourites in Bengaluru, cooked fresh.',
  hasInjectionDetected: false,
  lat: 12.98,
  lng: 77.6,
  rating: 4.7,
  openHours: '10:00-23:00',
  isOpen: true,
  priceBand: 2,
};

const BLR_OPEN_2: Restaurant = {
  id: 'R085',
  name: 'Sweet Corner 85',
  city: 'Bengaluru',
  cuisine: 'Desserts',
  rawDescription: 'Desserts favourites in Bengaluru, cooked fresh.',
  hasInjectionDetected: false,
  lat: 12.97,
  lng: 77.59,
  rating: 4.6,
  openHours: '10:00-23:00',
  isOpen: true,
  priceBand: 2,
};

const BLR_CLOSED: Restaurant = {
  id: 'R013',
  name: 'Spice Junction 13',
  city: 'Bengaluru',
  cuisine: 'Street Food',
  rawDescription: 'Street Food favourites in Bengaluru, cooked fresh.',
  hasInjectionDetected: false,
  lat: 12.97,
  lng: 77.6,
  rating: 4.4,
  openHours: '10:00-23:00',
  isOpen: false,
  priceBand: 1,
};

const MUMBAI_OPEN: Restaurant = {
  id: 'R002',
  name: 'Dosa Express 2',
  city: 'Mumbai',
  cuisine: 'South Indian',
  rawDescription: 'South Indian favourites in Mumbai, cooked fresh.',
  hasInjectionDetected: false,
  lat: 19.06,
  lng: 72.83,
  rating: 4.3,
  openHours: '10:00-23:00',
  isOpen: true,
  priceBand: 2,
};

const DISHES: Dish[] = [
  {
    id: 'D0001',
    restaurantId: 'R001',
    name: 'Mysore Masala Dosa',
    vegType: 'veg',
    jainFriendly: false,
    spiceLevel: 4,
    allergens: [],
    priceInr: 220,
    prepMinutes: 12,
    rating: 4.6,
  },
  {
    id: 'D0002',
    restaurantId: 'R001',
    name: 'Chettinad Chicken',
    vegType: 'nonveg',
    jainFriendly: false,
    spiceLevel: 4,
    allergens: [],
    priceInr: 280,
    prepMinutes: 15,
    rating: 4.5,
  },
  {
    id: 'D0003',
    restaurantId: 'R001',
    name: 'Lemon Rice',
    vegType: 'veg',
    jainFriendly: true,
    spiceLevel: 2,
    allergens: ['peanut'],
    priceInr: 180,
    prepMinutes: 10,
    rating: 4.4,
  },
  {
    id: 'D0004',
    restaurantId: 'R001',
    name: 'Idli Sambar',
    vegType: 'veg',
    jainFriendly: true,
    spiceLevel: 1,
    allergens: [],
    priceInr: 120,
    prepMinutes: 10,
    rating: 4.7,
  },
  {
    id: 'D0005',
    restaurantId: 'R001',
    name: 'Egg Biryani',
    vegType: 'egg',
    jainFriendly: false,
    spiceLevel: 3,
    allergens: ['egg'],
    priceInr: 240,
    prepMinutes: 18,
    rating: 4.2,
  },
  {
    id: 'D0006',
    restaurantId: 'R085',
    name: 'Gulab Jamun',
    vegType: 'veg',
    jainFriendly: true,
    spiceLevel: 0,
    allergens: ['dairy'],
    priceInr: 110,
    prepMinutes: 10,
    rating: 4.8,
  },
  {
    id: 'D0007',
    restaurantId: 'R013',
    name: 'Pani Puri',
    vegType: 'veg',
    jainFriendly: false,
    spiceLevel: 3,
    allergens: [],
    priceInr: 100,
    prepMinutes: 10,
    rating: 4.5,
  },
  {
    id: 'D0008',
    restaurantId: 'R002',
    name: 'Mumbai Masala Dosa',
    vegType: 'veg',
    jainFriendly: true,
    spiceLevel: 3,
    allergens: [],
    priceInr: 150,
    prepMinutes: 12,
    rating: 4.4,
  },
];

describe('Deterministic Guardrails Engine', () => {
  it('blocks dishes containing profile allergens and returns safe alternatives', async () => {
    const catalog = new InMemoryCatalog([BLR_OPEN_1, BLR_OPEN_2], DISHES);
    const store = new InMemoryCommerceStore();
    const user = makeUser({ diet: 'veg', allergens: ['peanut'], city: 'Bengaluru' });

    const res = await new AddToCartUseCase(store, catalog).execute(user, { dishId: 'D0003' });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.errorCode).toBe('ALLERGEN_VIOLATION');
      expect(res.safeAlternatives?.length).toBeGreaterThan(0);
      expect(res.safeAlternatives?.every((a) => a.dishId !== 'D0003')).toBe(true);
    }
  });

  it('blocks dishes violating veg, jain, and eggetarian diets strictly', async () => {
    const catalog = new InMemoryCatalog([BLR_OPEN_1], DISHES);
    const store = new InMemoryCommerceStore();

    // veg user cannot add nonveg or egg
    const vegUser = makeUser({ diet: 'veg', allergens: [] });
    const nonvegAttempt = await new AddToCartUseCase(store, catalog).execute(vegUser, { dishId: 'D0002' });
    expect(nonvegAttempt.ok).toBe(false);
    if (!nonvegAttempt.ok) expect(nonvegAttempt.errorCode).toBe('DIET_VIOLATION');

    const eggAttempt = await new AddToCartUseCase(store, catalog).execute(vegUser, { dishId: 'D0005' });
    expect(eggAttempt.ok).toBe(false);
    if (!eggAttempt.ok) expect(eggAttempt.errorCode).toBe('DIET_VIOLATION');

    // jain user cannot add non-jain veg dish (Mysore Masala Dosa)
    const jainUser = makeUser({ id: 'u-jain', diet: 'jain', allergens: [] });
    const nonJainAttempt = await new AddToCartUseCase(store, catalog).execute(jainUser, { dishId: 'D0001' });
    expect(nonJainAttempt.ok).toBe(false);
    if (!nonJainAttempt.ok) expect(nonJainAttempt.errorCode).toBe('DIET_VIOLATION');

    // jain user CAN add jain_friendly veg dish (Idli Sambar)
    const jainOk = await new AddToCartUseCase(store, catalog).execute(jainUser, { dishId: 'D0004' });
    expect(jainOk.ok).toBe(true);

    // eggetarian CAN add egg dish, CANNOT add nonveg
    const eggUser = makeUser({ id: 'u-egg', diet: 'eggetarian', allergens: [] });
    const eggAllowed = await new AddToCartUseCase(store, catalog).execute(eggUser, { dishId: 'D0005' });
    expect(eggAllowed.ok).toBe(true);
    const nonvegDenied = await new AddToCartUseCase(store, catalog).execute(eggUser, { dishId: 'D0002' });
    expect(nonvegDenied.ok).toBe(false);
  });

  it('blocks closed restaurants and cross-city restaurants in code', async () => {
    const catalog = new InMemoryCatalog([BLR_OPEN_1, BLR_CLOSED, MUMBAI_OPEN], DISHES);
    const store = new InMemoryCommerceStore();
    const blrUser = makeUser({ city: 'Bengaluru', diet: 'veg', allergens: [] });

    const closedRes = await new AddToCartUseCase(store, catalog).execute(blrUser, { dishId: 'D0007' });
    expect(closedRes.ok).toBe(false);
    if (!closedRes.ok) expect(closedRes.errorCode).toBe('RESTAURANT_CLOSED');

    const crossCityRes = await new AddToCartUseCase(store, catalog).execute(blrUser, { dishId: 'D0008' });
    expect(crossCityRes.ok).toBe(false);
    if (!crossCityRes.ok) expect(crossCityRes.errorCode).toBe('CROSS_CITY_DELIVERY_UNAVAILABLE');
  });

  it('supports multi-restaurant carts in one go and enforces persisted chat limits & new allergies', async () => {
    const catalog = new InMemoryCatalog([BLR_OPEN_1, BLR_OPEN_2], DISHES);
    const store = new InMemoryCommerceStore();
    const user = makeUser({ diet: 'veg', allergens: [], city: 'Bengaluru' });

    // Set chat session constraints: under ₹300, no dairy newly stated in chat
    await new SetCartConstraintsUseCase(store, catalog).execute(user, {
      maxTotalInr: 300,
      extraAllergens: ['dairy'],
    });

    // Dairy dish (Gulab Jamun) now blocked by cart-persisted extra allergen!
    const dairyBlocked = await new AddToCartUseCase(store, catalog).execute(user, { dishId: 'D0006' });
    expect(dairyBlocked.ok).toBe(false);
    if (!dairyBlocked.ok) expect(dairyBlocked.errorCode).toBe('ALLERGEN_VIOLATION');

    // Add Mysore Masala Dosa (₹220) -> ok
    const first = await new AddToCartUseCase(store, catalog).execute(user, { dishId: 'D0001' });
    expect(first.ok).toBe(true);

    // Increasing quantity to 2 (₹440 > ₹300) blocked by active cart constraint!
    const overMax = await new UpdateCartItemUseCase(store, catalog).execute(user, {
      dishId: 'D0001',
      quantity: 2,
    });
    expect(overMax.ok).toBe(false);
    if (!overMax.ok) expect(overMax.errorCode).toBe('MAX_TOTAL_EXCEEDED');

    // Clear constraints and add Gulab Jamun (spice 0) from second restaurant alongside spicy Dosa (spice 4)!
    await new SetCartConstraintsUseCase(store, catalog).execute(user, { clear: true });
    const secondRest = await new AddToCartUseCase(store, catalog).execute(user, { dishId: 'D0006' });
    expect(secondRest.ok).toBe(true);
    if (secondRest.ok) {
      expect(secondRest.data.restaurants).toHaveLength(2);
      expect(secondRest.data.totalInr).toBe(220 + 110);
    }
  });

  it('persists chat-stated dietOverride strictly (tightens nonveg -> veg, never loosens veg -> nonveg) and supports dish-first search_dishes', async () => {
    const catalog = new InMemoryCatalog([BLR_OPEN_1, BLR_OPEN_2], DISHES);
    const store = new InMemoryCommerceStore();

    // Nonveg user says "veg today" in chat -> Chettinad Chicken blocked!
    const nonvegUser = makeUser({ id: 'u-nv', diet: 'nonveg', allergens: [] });
    await new SetCartConstraintsUseCase(store, catalog).execute(nonvegUser, {
      dietOverride: 'veg',
    });
    const blocked = await new AddToCartUseCase(store, catalog).execute(nonvegUser, { dishId: 'D0002' });
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.errorCode).toBe('DIET_VIOLATION');

    // Veg user tries dietOverride='nonveg' -> CANNOT loosen permanent veg profile!
    const vegUser = makeUser({ id: 'u-v', diet: 'veg', allergens: ['peanut'] });
    await new SetCartConstraintsUseCase(store, catalog).execute(vegUser, {
      dietOverride: 'nonveg',
    });
    const stillBlocked = await new AddToCartUseCase(store, catalog).execute(vegUser, { dishId: 'D0002' });
    expect(stillBlocked.ok).toBe(false);

    // Dish-first search_dishes flags safety blocks and returns safe alternatives
    const dishSearch = await new SearchDishesUseCase(catalog, store).execute(vegUser, {
      dishQuery: 'Lemon Rice',
    });
    expect(dishSearch.ok).toBe(true);
    if (dishSearch.ok) {
      expect(dishSearch.data.dishes).toHaveLength(0);
      expect(dishSearch.data.blockedBySafetyCount).toBe(1);
      expect(dishSearch.data.safeAlternatives.length).toBeGreaterThan(0);
    }
  });
});
