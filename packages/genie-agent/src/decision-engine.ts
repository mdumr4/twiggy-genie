import { evaluateExplicitAffirmativeConsent } from '@twiggy/domain';
import type {
  AgentActionPlan,
  AwaitingConfirmationMode,
  ShownDishCard,
} from './types.js';

export interface DecisionState {
  readonly userMessage: string;
  readonly explicitUiAction?: 'CONFIRM_ORDER' | 'CONFIRM_HIGH_VALUE_ORDER';
  readonly cartItemCount: number;
  readonly cartDishIds: readonly string[];
  readonly awaitingConfirmationMode: AwaitingConfirmationMode;
  readonly pendingConfirmationId: string | null;
  readonly pendingHighValueConfirmationId: string | null;
  readonly lastShownDishes: readonly ShownDishCard[];
}

export type ResolvedDecision =
  | { readonly kind: 'ASK'; readonly reason: string; readonly suggestedQuestion?: string }
  | { readonly kind: 'CONFIRM_NORMAL'; readonly confirmationId: string }
  | { readonly kind: 'CONFIRM_HIGH_VALUE_STAGE2'; readonly stage1ConfirmationId: string }
  | { readonly kind: 'PREVIEW_ONLY'; readonly reason?: string }
  | { readonly kind: 'BROWSE'; readonly plan: AgentActionPlan }
  | { readonly kind: 'ORDER'; readonly plan: AgentActionPlan; readonly resolvedDishId?: string }
  | { readonly kind: 'EDIT_CART'; readonly plan: AgentActionPlan; readonly targetDishId: string }
  | { readonly kind: 'SWAP_ITEM'; readonly plan: AgentActionPlan; readonly removeDishId: string }
  | { readonly kind: 'TRACK_ORDER'; readonly orderId?: string }
  | { readonly kind: 'CANCEL_ORDER'; readonly orderId?: string }
  | { readonly kind: 'USUAL' };

/**
 * Step 2 — Deterministic Decision Engine (100% Pure TypeScript Code)
 *
 * Owns the exact Ask-vs-Act boundary and the strict Last-Turn Confirmation Gate.
 * Easy to unit test and auditable line-by-line in judge walkthroughs.
 */
export function decideNextAction(
  plan: AgentActionPlan,
  state: DecisionState,
): ResolvedDecision {
  const consent = evaluateExplicitAffirmativeConsent(state.userMessage, state.explicitUiAction);

  // 1. Strict Last-Turn Confirmation Gate:
  // ONLY place_order (or advance Stage-2 >₹2,000) if the IMMEDIATELY preceding assistant turn
  // showed a preview AND this user message is an explicit affirmative confirmation!
  if (
    plan.action === 'CONFIRM_ORDER' ||
    state.explicitUiAction === 'CONFIRM_ORDER' ||
    state.explicitUiAction === 'CONFIRM_HIGH_VALUE_ORDER'
  ) {
    if (!consent.approved) {
      return state.cartItemCount > 0
        ? { kind: 'PREVIEW_ONLY', reason: 'User asked a question or hesitated; do not place order.' }
        : {
            kind: 'ASK',
            reason: 'No explicit confirmation and cart is empty.',
            suggestedQuestion: 'What would you like me to find or order for you?',
          };
    }

    if (
      state.awaitingConfirmationMode === 'HIGH_VALUE' &&
      state.pendingHighValueConfirmationId
    ) {
      return {
        kind: 'CONFIRM_HIGH_VALUE_STAGE2',
        stage1ConfirmationId: state.pendingHighValueConfirmationId,
      };
    }

    if (state.awaitingConfirmationMode === 'NORMAL' && state.pendingConfirmationId) {
      return {
        kind: 'CONFIRM_NORMAL',
        confirmationId: state.pendingConfirmationId,
      };
    }

    // "yes" when NO preview was shown on the immediately preceding turn -> NEVER place a stale preview!
    if (state.cartItemCount > 0) {
      return {
        kind: 'PREVIEW_ONLY',
        reason: 'Showing a fresh cart preview first before placing.',
      };
    }
    return {
      kind: 'ASK',
      reason: 'Nothing pending to confirm.',
      suggestedQuestion: 'What dish or cuisine would you like to order today?',
    };
  }

  // 2. Track / Cancel / Usual / Preview
  if (plan.action === 'TRACK_ORDER') return { kind: 'TRACK_ORDER', orderId: plan.orderId };
  if (plan.action === 'CANCEL_ORDER') return { kind: 'CANCEL_ORDER', orderId: plan.orderId };
  if (plan.action === 'USUAL') return { kind: 'USUAL' };
  if (plan.action === 'PREVIEW_CART') return { kind: 'PREVIEW_ONLY' };

  // 3. Relative edits against an EMPTY cart -> ALWAYS ASK (0 cart writes!)
  if (plan.action === 'EDIT_CART' || plan.action === 'SWAP_ITEM') {
    if (state.cartItemCount === 0) {
      return {
        kind: 'ASK',
        reason: 'Relative cart edit requested on an empty cart.',
        suggestedQuestion:
          'Your cart is currently empty — which dish would you like to order two of?',
      };
    }
    const requestedId = plan.targetDishId;
    const targetId =
      requestedId && state.cartDishIds.includes(requestedId)
        ? requestedId
        : state.cartDishIds[state.cartDishIds.length - 1]!;
    if (plan.action === 'SWAP_ITEM') {
      return { kind: 'SWAP_ITEM', plan, removeDishId: targetId };
    }
    return { kind: 'EDIT_CART', plan, targetDishId: targetId };
  }

  // 4. Vague / underspecified prompt -> ASK (0 cart writes!)
  const hasConcreteFilterSignal = Boolean(
    plan.dishQuery ||
      plan.restaurantQuery ||
      plan.cuisine ||
      plan.targetDishId ||
      plan.targetDishIndex !== undefined ||
      plan.maxPrice !== undefined ||
      plan.maxEtaMinutes !== undefined ||
      plan.minSpice !== undefined ||
      plan.maxSpice !== undefined,
  );

  if (plan.action === 'CLARIFY') {
    // Only clarify if the user truly gave NO concrete dish, restaurant, cuisine, budget, ETA, or spice filter.
    // Prevents an overly cautious LLM from asking clarifying questions on actionable requests like
    // "order something spicy under 300 in 30 minutes".
    if (!hasConcreteFilterSignal) {
      return {
        kind: 'ASK',
        reason: 'Underspecified user request.',
        suggestedQuestion: plan.clarifyingQuestion,
      };
    }
    const looksBrowse =
      /\b(show|list|browse|find|what\s+(are|restaurants|dishes)|near\s+me|options)\b/i.test(
        state.userMessage,
      ) && !/\b(order|get\s+me|mangwa|buy|deliver|send\s+me)\b/i.test(state.userMessage);
    if (looksBrowse) {
      return { kind: 'BROWSE', plan: { ...plan, action: 'BROWSE' } };
    }
    return { kind: 'ORDER', plan: { ...plan, action: 'ORDER' } };
  }

  const hasAnySearchSignal =
    hasConcreteFilterSignal ||
    Boolean(plan.dietMentioned || (plan.allergensMentioned && plan.allergensMentioned.length > 0));

  if (!hasAnySearchSignal) {
    return {
      kind: 'ASK',
      reason: 'No dish, restaurant, cuisine, or budget/diet constraint specified.',
      suggestedQuestion:
        plan.clarifyingQuestion ??
        'What kind of food are you in the mood for, and do you have a budget or spice preference?',
    };
  }

  // 5. Smart Split: Exploratory BROWSE vs Imperative ORDER
  if (plan.action === 'BROWSE') {
    return { kind: 'BROWSE', plan };
  }

  // Resolve index reference ("option 1", "the second one") against lastShownDishes
  let resolvedDishId = plan.targetDishId;
  if (!resolvedDishId && plan.targetDishIndex !== undefined) {
    const picked = state.lastShownDishes[plan.targetDishIndex - 1];
    if (picked) resolvedDishId = picked.dishId;
  }

  return { kind: 'ORDER', plan, resolvedDishId };
}
