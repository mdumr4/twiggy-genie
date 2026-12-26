import { describe, expect, it } from 'vitest';
import { decideNextAction } from '../decision-engine.js';

describe('Step 2 Deterministic Decision Engine (Ask vs Act & Strict Last-Turn Gate)', () => {
  it('blocks "yes" when no preview was shown on the immediately preceding turn', () => {
    const decision = decideNextAction(
      { action: 'CONFIRM_ORDER', hinglish: false },
      {
        userMessage: 'yes',
        cartItemCount: 1,
        cartDishIds: ['D0001'],
        awaitingConfirmationMode: 'NONE', // Unrelated turn intervened!
        pendingConfirmationId: 'conf_old_unexpired',
        pendingHighValueConfirmationId: null,
        lastShownDishes: [],
      },
    );
    expect(decision.kind).toBe('PREVIEW_ONLY');
  });

  it('blocks "wait, how much?" even when a preview WAS shown on the last turn', () => {
    const decision = decideNextAction(
      { action: 'CONFIRM_ORDER', hinglish: false },
      {
        userMessage: 'wait, how much?',
        cartItemCount: 1,
        cartDishIds: ['D0001'],
        awaitingConfirmationMode: 'NORMAL',
        pendingConfirmationId: 'conf_123',
        pendingHighValueConfirmationId: null,
        lastShownDishes: [],
      },
    );
    expect(decision.kind).toBe('PREVIEW_ONLY');
  });

  it('allows CONFIRM_NORMAL and CONFIRM_HIGH_VALUE_STAGE2 ONLY on explicit affirmative consent after immediate preview', () => {
    const normal = decideNextAction(
      { action: 'CONFIRM_ORDER', hinglish: false },
      {
        userMessage: 'Yes, go ahead',
        cartItemCount: 1,
        cartDishIds: ['D0001'],
        awaitingConfirmationMode: 'NORMAL',
        pendingConfirmationId: 'conf_ready',
        pendingHighValueConfirmationId: null,
        lastShownDishes: [],
      },
    );
    expect(normal).toEqual({ kind: 'CONFIRM_NORMAL', confirmationId: 'conf_ready' });

    const hv = decideNextAction(
      { action: 'CONFIRM_ORDER', hinglish: false },
      {
        userMessage: 'Yes, confirm ₹2500',
        cartItemCount: 10,
        cartDishIds: ['D0001'],
        awaitingConfirmationMode: 'HIGH_VALUE',
        pendingConfirmationId: null,
        pendingHighValueConfirmationId: 'conf_init_1',
        lastShownDishes: [],
      },
    );
    expect(hv).toEqual({ kind: 'CONFIRM_HIGH_VALUE_STAGE2', stage1ConfirmationId: 'conf_init_1' });
  });

  it('forces ASK on relative edits against an empty cart and splits BROWSE vs ORDER cleanly', () => {
    const emptyEdit = decideNextAction(
      { action: 'EDIT_CART', quantity: 2, hinglish: false },
      {
        userMessage: 'make it two',
        cartItemCount: 0,
        cartDishIds: [],
        awaitingConfirmationMode: 'NONE',
        pendingConfirmationId: null,
        pendingHighValueConfirmationId: null,
        lastShownDishes: [],
      },
    );
    expect(emptyEdit.kind).toBe('ASK');

    const browse = decideNextAction(
      { action: 'BROWSE', minSpice: 4, hinglish: false },
      {
        userMessage: 'show me spicy food near me',
        cartItemCount: 0,
        cartDishIds: [],
        awaitingConfirmationMode: 'NONE',
        pendingConfirmationId: null,
        pendingHighValueConfirmationId: null,
        lastShownDishes: [],
      },
    );
    expect(browse.kind).toBe('BROWSE');

    const pickByIndex = decideNextAction(
      { action: 'ORDER', targetDishIndex: 2, hinglish: false },
      {
        userMessage: 'order option 2',
        cartItemCount: 0,
        cartDishIds: [],
        awaitingConfirmationMode: 'NONE',
        pendingConfirmationId: null,
        pendingHighValueConfirmationId: null,
        lastShownDishes: [
          {
            dishId: 'D1',
            name: 'Dish One',
            restaurantId: 'R1',
            restaurantName: 'Rest 1',
            cuisine: 'South Indian',
            priceInr: 200,
            spiceLevel: 3,
            etaMinutes: 20,
            rating: 4.5,
            vegType: 'veg',
            jainFriendly: true,
          },
          {
            dishId: 'D2',
            name: 'Dish Two',
            restaurantId: 'R2',
            restaurantName: 'Rest 2',
            cuisine: 'North Indian',
            priceInr: 250,
            spiceLevel: 4,
            etaMinutes: 25,
            rating: 4.7,
            vegType: 'veg',
            jainFriendly: false,
          },
        ],
      },
    );
    expect(pickByIndex.kind).toBe('ORDER');
    if (pickByIndex.kind === 'ORDER') {
      expect(pickByIndex.resolvedDishId).toBe('D2');
    }
  });

  it('upgrades overly cautious CLARIFY to ORDER when concrete price/ETA/spice filters are present', () => {
    const decision = decideNextAction(
      {
        action: 'CLARIFY',
        minSpice: 4,
        maxPrice: 300,
        maxEtaMinutes: 30,
        dietMentioned: 'veg',
        allergensMentioned: ['peanut'],
        hinglish: false,
      },
      {
        userMessage: 'order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian',
        cartItemCount: 0,
        cartDishIds: [],
        awaitingConfirmationMode: 'NONE',
        pendingConfirmationId: null,
        pendingHighValueConfirmationId: null,
        lastShownDishes: [],
      },
    );
    expect(decision.kind).toBe('ORDER');

    const trulyVague = decideNextAction(
      { action: 'CLARIFY', clarifyingQuestion: 'What are you in the mood for?', hinglish: false },
      {
        userMessage: 'order something nice',
        cartItemCount: 0,
        cartDishIds: [],
        awaitingConfirmationMode: 'NONE',
        pendingConfirmationId: null,
        pendingHighValueConfirmationId: null,
        lastShownDishes: [],
      },
    );
    expect(trulyVague.kind).toBe('ASK');
  });

  it('validates targetDishId against actual cart items on EDIT_CART/SWAP_ITEM', () => {
    const decision = decideNextAction(
      { action: 'EDIT_CART', targetDishId: 'D_HALLUCINATED', quantity: 2, hinglish: false },
      {
        userMessage: 'make it two',
        cartItemCount: 1,
        cartDishIds: ['D2114'],
        awaitingConfirmationMode: 'NONE',
        pendingConfirmationId: null,
        pendingHighValueConfirmationId: null,
        lastShownDishes: [],
      },
    );
    expect(decision.kind).toBe('EDIT_CART');
    if (decision.kind === 'EDIT_CART') {
      expect(decision.targetDishId).toBe('D2114');
    }
  });
});
