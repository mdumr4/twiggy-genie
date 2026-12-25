import { describe, expect, it } from 'vitest';
import type { Dish, Restaurant } from '../entities/types.js';
import { AddToCartUseCase, UpdateCartItemUseCase } from '../use-cases/cart-use-cases.js';
import {
  CancelOrderUseCase,
  PlaceOrderUseCase,
  PreviewOrderUseCase,
  TrackOrderUseCase,
} from '../use-cases/order-use-cases.js';
import {
  FakeClock,
  FakeEventBus,
  FakeIdGenerator,
  InMemoryCatalog,
  InMemoryCommerceStore,
  makeUser,
} from './fakes.js';

const REST_1: Restaurant = {
  id: 'R001',
  name: 'Chaat Hub 1',
  city: 'Bengaluru',
  cuisine: 'South Indian',
  rawDescription: 'South Indian favourites in Bengaluru, cooked fresh.',
  hasInjectionDetected: false,
  lat: 12.975,
  lng: 77.595,
  rating: 4.7,
  openHours: '10:00-23:00',
  isOpen: true,
  priceBand: 2,
};

const REST_2: Restaurant = {
  id: 'R085',
  name: 'Sweet Corner 85',
  city: 'Bengaluru',
  cuisine: 'Desserts',
  rawDescription: 'Desserts favourites in Bengaluru, cooked fresh.',
  hasInjectionDetected: false,
  lat: 12.98,
  lng: 77.6,
  rating: 4.5,
  openHours: '10:00-23:00',
  isOpen: true,
  priceBand: 2,
};

const DISHES: Dish[] = [
  {
    id: 'D0001',
    restaurantId: 'R001',
    name: 'Paneer Butter Masala',
    vegType: 'veg',
    jainFriendly: true,
    spiceLevel: 2,
    allergens: [],
    priceInr: 250,
    prepMinutes: 15,
    rating: 4.6,
  },
  {
    id: 'D0002',
    restaurantId: 'R085',
    name: 'Rasmalai',
    vegType: 'veg',
    jainFriendly: true,
    spiceLevel: 0,
    allergens: [],
    priceInr: 120,
    prepMinutes: 10,
    rating: 4.8,
  },
];

describe('Two-Phase Confirmation, High-Value >₹2,000 Step-Up, Idempotency & Cancellation', () => {
  it('places multi-restaurant orders cleanly, rejects tampered/expired/foreign tokens, and replays idempotently', async () => {
    const catalog = new InMemoryCatalog([REST_1, REST_2], DISHES);
    const store = new InMemoryCommerceStore(catalog);
    const clock = new FakeClock();
    const ids = new FakeIdGenerator();
    const bus = new FakeEventBus();

    const userA = makeUser({ id: 'user-a', allergens: [] });
    const userB = makeUser({ id: 'user-b', allergens: [] });

    await new AddToCartUseCase(store, catalog).execute(userA, { dishId: 'D0001', quantity: 1 });
    await new AddToCartUseCase(store, catalog).execute(userA, { dishId: 'D0002', quantity: 1 });

    const preview = await new PreviewOrderUseCase(store, catalog, store, clock, ids).execute(userA);
    expect(preview.ok).toBe(true);
    if (!preview.ok) return;
    expect(preview.data.stage).toBe('READY');
    expect(preview.data.cart.totalInr).toBe(370);

    // User B cannot steal User A's confirmation_id
    const stolen = await new PlaceOrderUseCase(store, catalog, clock, ids, bus).execute(userB, {
      confirmationId: preview.data.confirmationId,
    });
    expect(stolen.ok).toBe(false);
    if (!stolen.ok) expect(stolen.errorCode).toBe('CONFIRMATION_INVALID');

    // Forged confirmation_id fails
    const forged = await new PlaceOrderUseCase(store, catalog, clock, ids, bus).execute(userA, {
      confirmationId: 'conf_forged_999',
    });
    expect(forged.ok).toBe(false);

    // Editing cart invalidates the old confirmation_id
    await new UpdateCartItemUseCase(store, catalog).execute(userA, { dishId: 'D0001', quantity: 2 });
    const stale = await new PlaceOrderUseCase(store, catalog, clock, ids, bus).execute(userA, {
      confirmationId: preview.data.confirmationId,
    });
    expect(stale.ok).toBe(false);
    if (!stale.ok) expect(stale.errorCode).toBe('CART_CHANGED_SINCE_PREVIEW');

    // Fresh preview -> expires after 6 minutes
    const preview2 = await new PreviewOrderUseCase(store, catalog, store, clock, ids).execute(userA);
    expect(preview2.ok).toBe(true);
    if (!preview2.ok) return;
    clock.advanceMs(6 * 60 * 1000);
    const expired = await new PlaceOrderUseCase(store, catalog, clock, ids, bus).execute(userA, {
      confirmationId: preview2.data.confirmationId,
    });
    expect(expired.ok).toBe(false);
    if (!expired.ok) expect(expired.errorCode).toBe('CONFIRMATION_EXPIRED');

    // Fresh preview -> valid placement!
    const preview3 = await new PreviewOrderUseCase(store, catalog, store, clock, ids).execute(userA);
    expect(preview3.ok).toBe(true);
    if (!preview3.ok) return;

    const placed = await new PlaceOrderUseCase(store, catalog, clock, ids, bus).execute(userA, {
      confirmationId: preview3.data.confirmationId,
    });
    expect(placed.ok).toBe(true);
    if (!placed.ok) return;
    expect(placed.data.totalInr).toBe(620);
    expect(placed.data.items).toHaveLength(2);
    expect(placed.data.idempotentReplay).toBe(false);

    // Replaying an already-consumed confirmation_id MUST FAIL CLOSED with CONFIRMATION_ALREADY_USED
    // while surfacing existingOrderId in details so an AI agent knows not to reorder!
    const replay = await new PlaceOrderUseCase(store, catalog, clock, ids, bus).execute(userA, {
      confirmationId: preview3.data.confirmationId,
    });
    expect(replay.ok).toBe(false);
    if (!replay.ok) {
      expect(replay.errorCode).toBe('CONFIRMATION_ALREADY_USED');
      expect(replay.details?.existingOrderId).toBe(placed.data.orderId);
    }
  });

  it('enforces true two-token step-up for orders above ₹2,000', async () => {
    const catalog = new InMemoryCatalog([REST_1], DISHES);
    const store = new InMemoryCommerceStore(catalog);
    const clock = new FakeClock();
    const ids = new FakeIdGenerator();
    const bus = new FakeEventBus();
    const user = makeUser({ allergens: [] });

    // 10 × ₹250 = ₹2,500 (> ₹2,000)
    await new AddToCartUseCase(store, catalog).execute(user, { dishId: 'D0001', quantity: 10 });

    // Stage 1 preview returns AWAITING_HIGH_VALUE_ACK
    const stage1 = await new PreviewOrderUseCase(store, catalog, store, clock, ids).execute(user);
    expect(stage1.ok).toBe(true);
    if (!stage1.ok) return;
    expect(stage1.data.stage).toBe('AWAITING_HIGH_VALUE_ACK');
    expect(stage1.data.requiresHighValueReconfirmation).toBe(true);

    // Calling place_order with Stage 1 token ALWAYS FAILS CLOSED!
    const prematurePlace = await new PlaceOrderUseCase(store, catalog, clock, ids, bus).execute(user, {
      confirmationId: stage1.data.confirmationId,
    });
    expect(prematurePlace.ok).toBe(false);
    if (!prematurePlace.ok) {
      expect(prematurePlace.errorCode).toBe('HIGH_VALUE_RECONFIRMATION_REQUIRED');
    }

    // Stage 2 preview acknowledging Stage 1 mints a distinct HIGH_VALUE_CONFIRMED token
    const stage2 = await new PreviewOrderUseCase(store, catalog, store, clock, ids).execute(user, {
      acknowledgeHighValueConfirmationId: stage1.data.confirmationId,
    });
    expect(stage2.ok).toBe(true);
    if (!stage2.ok) return;
    expect(stage2.data.stage).toBe('HIGH_VALUE_CONFIRMED');
    expect(stage2.data.confirmationId).not.toBe(stage1.data.confirmationId);

    // Now place_order succeeds!
    const placed = await new PlaceOrderUseCase(store, catalog, clock, ids, bus).execute(user, {
      confirmationId: stage2.data.confirmationId,
    });
    expect(placed.ok).toBe(true);
    if (placed.ok) expect(placed.data.totalInr).toBe(2500);
  });

  it('allows cancel in PLACED/ACCEPTED and rejects once PREPARING', async () => {
    const catalog = new InMemoryCatalog([REST_1], DISHES);
    const store = new InMemoryCommerceStore(catalog);
    const clock = new FakeClock();
    const ids = new FakeIdGenerator();
    const bus = new FakeEventBus();
    const user = makeUser({ allergens: [] });

    await new AddToCartUseCase(store, catalog).execute(user, { dishId: 'D0001', quantity: 1 });
    const prev = await new PreviewOrderUseCase(store, catalog, store, clock, ids).execute(user);
    if (!prev.ok) throw new Error('expected ok');
    const placed = await new PlaceOrderUseCase(store, catalog, clock, ids, bus).execute(user, {
      confirmationId: prev.data.confirmationId,
    });
    if (!placed.ok) throw new Error('expected ok');

    // Advance to ACCEPTED -> still cancellable
    await store.advanceOrderStatusAtomic({
      orderId: placed.data.orderId,
      expectedStatus: 'PLACED',
      nextStatus: 'ACCEPTED',
      nextTransitionAt: new Date(clock.now().getTime() + 60_000),
      now: clock.now(),
    });
    const tracked = await new TrackOrderUseCase(store).execute(user, { orderId: placed.data.orderId });
    expect(tracked.ok && tracked.data.canCancel).toBe(true);

    // Advance to PREPARING -> cancel fails cleanly
    await store.advanceOrderStatusAtomic({
      orderId: placed.data.orderId,
      expectedStatus: 'ACCEPTED',
      nextStatus: 'PREPARING',
      nextTransitionAt: new Date(clock.now().getTime() + 90_000),
      now: clock.now(),
    });
    const lateCancel = await new CancelOrderUseCase(store, clock, bus).execute(user, {
      orderId: placed.data.orderId,
    });
    expect(lateCancel.ok).toBe(false);
    if (!lateCancel.ok) expect(lateCancel.errorCode).toBe('CANCELLATION_WINDOW_CLOSED');
  });
});
