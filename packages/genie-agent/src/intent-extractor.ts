import {
  evaluateExplicitAffirmativeConsent,
  extractHinglishHints,
  type UserProfile,
} from '@twiggy/domain';
import { generateText, type LanguageModelV1 } from 'ai';
import * as z from 'zod';
import type {
  AgentActionPlan,
  AwaitingConfirmationMode,
  ChatMessageRecord,
  ShownDishCard,
} from './types.js';

const ActionPlanSchema = z.object({
  action: z
    .enum([
      'CLARIFY',
      'BROWSE',
      'ORDER',
      'EDIT_CART',
      'SWAP_ITEM',
      'PREVIEW_CART',
      'CONFIRM_ORDER',
      'TRACK_ORDER',
      'CANCEL_ORDER',
      'USUAL',
    ])
    .default('BROWSE'),
  dishQuery: z.string().nullable().optional(),
  restaurantQuery: z.string().nullable().optional(),
  cuisine: z.string().nullable().optional(),
  targetDishId: z.string().nullable().optional(),
  targetDishIndex: z.number().int().min(1).max(20).nullable().optional(),
  quantity: z.number().int().min(0).max(50).nullable().optional(),
  maxPrice: z.number().positive().nullable().optional(),
  maxEtaMinutes: z.number().positive().nullable().optional(),
  minSpice: z.number().int().min(0).max(5).nullable().optional(),
  maxSpice: z.number().int().min(0).max(5).nullable().optional(),
  dietMentioned: z.enum(['veg', 'jain', 'eggetarian', 'nonveg']).nullable().optional(),
  allergensMentioned: z.array(z.string()).nullable().optional(),
  sortBy: z.enum(['eta', 'rating', 'price']).nullable().optional(),
  orderId: z.string().nullable().optional(),
  clearConstraints: z.boolean().nullable().optional(),
  clarifyingQuestion: z.string().nullable().optional(),
  hinglish: z.boolean().optional(),
});

function extractJsonObject(raw: string): Record<string, unknown> | null {
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    return JSON.parse(cleaned.slice(start, end + 1)) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function heuristicFallbackPlan(
  message: string,
  awaitingConfirmation: AwaitingConfirmationMode,
  cartItemCount: number,
  explicitUiAction?: 'CONFIRM_ORDER' | 'CONFIRM_HIGH_VALUE_ORDER',
): AgentActionPlan {
  const lower = message.toLowerCase().trim();
  const hints = extractHinglishHints(message);
  const consent = evaluateExplicitAffirmativeConsent(message, explicitUiAction);

  if (explicitUiAction || (awaitingConfirmation !== 'NONE' && consent.approved)) {
    return { action: 'CONFIRM_ORDER', hinglish: hints.detectedHinglish };
  }
  if (/\b(cancel\s+(my\s+)?order|cancel\s+ord-)\b/i.test(lower)) {
    const idMatch = message.match(/ORD-[A-Z0-9]+/i);
    return { action: 'CANCEL_ORDER', orderId: idMatch?.[0], hinglish: hints.detectedHinglish };
  }
  if (/\b(track|where\s+is\s+my\s+order|order\s+status)\b/i.test(lower)) {
    const idMatch = message.match(/ORD-[A-Z0-9]+/i);
    return { action: 'TRACK_ORDER', orderId: idMatch?.[0], hinglish: hints.detectedHinglish };
  }
  if (/\b(my\s+usual|usual|reorder)\b/i.test(lower)) {
    return { action: 'USUAL', hinglish: hints.detectedHinglish };
  }
  if (/\b(preview|view\s+cart|show\s+cart|checkout)\b/i.test(lower)) {
    return { action: 'PREVIEW_CART', hinglish: hints.detectedHinglish };
  }
  if (/^(make\s+it\s+(two|2|three|3)|something\s+nice|anything|hi|hello|hey)[\s!.]*$/i.test(lower)) {
    if (lower.startsWith('make it') && cartItemCount > 0) {
      const qty = /\b(three|3)\b/.test(lower) ? 3 : 2;
      return { action: 'EDIT_CART', quantity: qty, hinglish: hints.detectedHinglish };
    }
    return { action: 'CLARIFY', hinglish: hints.detectedHinglish };
  }

  const isBrowse = /\b(show|list|browse|what\s+(are|restaurants|dishes)|near\s+me|find\s+restaurants|options)\b/i.test(
    lower,
  );
  const qtyMatch = lower.match(/\b(\d{1,2})\s+[a-z]/);
  const quantity = qtyMatch?.[1]
    ? Number.parseInt(qtyMatch[1], 10)
    : /\bfor\s+two\b|\b2\s+plates\b/i.test(lower)
      ? 2
      : undefined;

  return {
    action: isBrowse ? 'BROWSE' : 'ORDER',
    quantity,
    maxPrice: hints.suggestedMaxTotalInr,
    maxEtaMinutes: hints.suggestedMaxEtaMinutes,
    minSpice: hints.suggestedMinSpice,
    maxSpice: hints.suggestedMaxSpice,
    dietMentioned: hints.suggestedDiet,
    allergensMentioned: hints.suggestedAllergens.length ? hints.suggestedAllergens : undefined,
    cuisine: hints.normalizedQueryTerms[0],
    hinglish: hints.detectedHinglish,
  };
}

export async function extractActionPlan(params: {
  models: readonly LanguageModelV1[];
  user: UserProfile;
  message: string;
  explicitUiAction?: 'CONFIRM_ORDER' | 'CONFIRM_HIGH_VALUE_ORDER';
  recentMessages: readonly ChatMessageRecord[];
  cartSummaryText: string;
  cartItemCount: number;
  lastShownDishes: readonly ShownDishCard[];
  openCuisinesInCity: readonly string[];
  awaitingConfirmationMode: AwaitingConfirmationMode;
}): Promise<{
  plan: AgentActionPlan;
  usage: { promptTokens: number; completionTokens: number };
}> {
  const hints = extractHinglishHints(params.message);

  // Instant deterministic bypass for explicit UI confirm buttons (0 LLM latency!)
  if (
    params.explicitUiAction === 'CONFIRM_ORDER' ||
    params.explicitUiAction === 'CONFIRM_HIGH_VALUE_ORDER'
  ) {
    return {
      plan: { action: 'CONFIRM_ORDER', hinglish: hints.detectedHinglish },
      usage: { promptTokens: 0, completionTokens: 0 },
    };
  }

  if (params.models.length === 0) {
    return {
      plan: heuristicFallbackPlan(
        params.message,
        params.awaitingConfirmationMode,
        params.cartItemCount,
      ),
      usage: { promptTokens: 0, completionTokens: 0 },
    };
  }

  const shownList =
    params.lastShownDishes.length > 0
      ? params.lastShownDishes
          .slice(0, 6)
          .map((d, i) => `${i + 1}) ${d.dishId} ${d.name} (${d.restaurantName}, ₹${d.priceInr}, spice ${d.spiceLevel}, ${d.etaMinutes}m)`)
          .join('\n')
      : 'none';

  const recentSnippet = params.recentMessages
    .slice(-4)
    .map((m) => `${m.role.toUpperCase()}: ${m.content.slice(0, 160)}`)
    .join('\n');

  const system = `You convert a food-ordering message into ONE strict JSON object. Output JSON ONLY (no markdown, no explanation).
User city: ${params.user.city} | Open cuisines: ${params.openCuisinesInCity.join(', ')}
User profile: diet=${params.user.diet}, allergens=${params.user.allergens.join(',') || 'none'}, budget=₹${params.user.defaultBudgetInr}
Cart: ${params.cartSummaryText}
Awaiting order confirmation from LAST turn: ${params.awaitingConfirmationMode}
Last shown dishes:
${shownList}

Valid JSON fields:
- action: "CLARIFY" | "BROWSE" | "ORDER" | "EDIT_CART" | "SWAP_ITEM" | "PREVIEW_CART" | "CONFIRM_ORDER" | "TRACK_ORDER" | "CANCEL_ORDER" | "USUAL"
- dishQuery: concrete dish words ONLY (e.g. "Paneer Biryani", "Prawn Curry", "Egg Fried Rice", "Chicken Biryani", "Masala Dosa"). NEVER put adjectives like "crispy", "spicy", "hot", "light", "fast", "dinner", "lunch", "nice", "starter" here! Omit if user only gave constraints/cuisine.
- restaurantQuery: specific restaurant name ONLY if user named a restaurant (e.g. "Spice House 7", "Chaat Hub 1").
- cuisine: one of ["South Indian","North Indian","Chinese","Biryani","Desserts","Street Food","Healthy","Seafood"] if mentioned (e.g. "dessert"->"Desserts", "chinese"->"Chinese").
- targetDishId: exact dishId (e.g. "D0001") if user picked one of Last shown dishes or cart items.
- targetDishIndex: 1-based number if user said "option 1", "the second one", "option a" (a=1, b=2).
- quantity: integer (e.g. "for two"->2, "10 paneer biryanis"->10, "make it two"->2, "remove"->0).
- maxPrice: number in INR if mentioned ("under 300"->300, "raise price to 500"->500).
- maxEtaMinutes: number if mentioned ("in 30 minutes"->30, "fast"/"jaldi"->30).
- minSpice: 0..5 ("spicy"/"teekha"->4, "medium spicy"->3).
- maxSpice: 0..5 ("mild"/"less spicy"->2, "light"->2).
- dietMentioned: "veg" | "jain" | "eggetarian" | "nonveg" if stated in message.
- allergensMentioned: array from ["dairy","egg","gluten","peanut","shellfish","soy","tree_nut"] if user states an allergy/exclusion.
- sortBy: "eta" | "rating" | "price".
- clearConstraints: true if user explicitly raises/relaxes previous budget/time limits.
- clarifyingQuestion: 1 short question if action="CLARIFY".
- hinglish: true if message is Hinglish.

Rules:
- "something nice" (with NO price, time, spice, cuisine, or dish) or "make it two" (when Cart is empty) -> action="CLARIFY".
- "order something spicy under 300 in 30 minutes" or "get me dinner under 400" -> action="ORDER" (concrete filters ARE actionable, NEVER CLARIFY!).
- "show me / what restaurants / find options / near me" -> action="BROWSE" (exploratory, no auto-add).
- "order / get me / I want / give me / mangwa de / option 1" -> action="ORDER".
- "make it two" (when Cart has items) or "remove X" -> action="EDIT_CART".
- "swap X for something less spicy" -> action="SWAP_ITEM".
- Explicit "yes / confirm / place it / go ahead / haan" when Awaiting != NONE -> action="CONFIRM_ORDER". Questions like "wait, how much?" -> action="PREVIEW_CART" (NOT CONFIRM_ORDER!).`;

  const prompt = `${recentSnippet ? `Recent chat:\n${recentSnippet}\n\n` : ''}User message: ${params.message}`;

  let usage = { promptTokens: 0, completionTokens: 0 };
  for (let i = 0; i < params.models.length; i += 1) {
    try {
      const res = await generateText({
        model: params.models[i]!,
        system,
        prompt,
        temperature: 0,
        maxTokens: 280,
        maxRetries: 0,
        abortSignal: AbortSignal.timeout(18_000),
      });
      usage = {
        promptTokens: res.usage?.promptTokens ?? 0,
        completionTokens: res.usage?.completionTokens ?? 0,
      };
      const rawObj = extractJsonObject(res.text);
      if (rawObj) {
        const parsed = ActionPlanSchema.safeParse(rawObj);
        if (parsed.success) {
          const d = parsed.data;
          // Merge deterministic Hinglish/budget/allergen safety hints if extractor missed them
          const mergedAllergens = new Set<string>([
            ...(d.allergensMentioned ?? []),
            ...hints.suggestedAllergens,
          ]);
          return {
            plan: {
              action: d.action,
              dishQuery: d.dishQuery?.trim() || undefined,
              restaurantQuery: d.restaurantQuery?.trim() || undefined,
              cuisine: d.cuisine?.trim() || undefined,
              targetDishId: d.targetDishId?.trim() || undefined,
              targetDishIndex: d.targetDishIndex ?? undefined,
              quantity: d.quantity ?? undefined,
              maxPrice: d.maxPrice ?? hints.suggestedMaxTotalInr,
              maxEtaMinutes: d.maxEtaMinutes ?? hints.suggestedMaxEtaMinutes,
              minSpice: d.minSpice ?? hints.suggestedMinSpice,
              maxSpice: d.maxSpice ?? hints.suggestedMaxSpice,
              dietMentioned: d.dietMentioned ?? hints.suggestedDiet,
              allergensMentioned: mergedAllergens.size > 0 ? [...mergedAllergens] : undefined,
              sortBy: d.sortBy ?? undefined,
              orderId: d.orderId?.trim() || undefined,
              clearConstraints: d.clearConstraints ?? undefined,
              clarifyingQuestion: d.clarifyingQuestion?.trim() || undefined,
              hinglish: Boolean(d.hinglish || hints.detectedHinglish),
            },
            usage,
          };
        }
      }
      break;
    } catch (err: any) {
      const status = err?.statusCode ?? err?.lastError?.statusCode;
      if ((status === 429 || /429|rate_limit/i.test(String(err?.message ?? ''))) && i < params.models.length - 1) {
        continue;
      }
      break;
    }
  }

  return {
    plan: heuristicFallbackPlan(
      params.message,
      params.awaitingConfirmationMode,
      params.cartItemCount,
    ),
    usage,
  };
}
