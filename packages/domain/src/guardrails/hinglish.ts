import type { Allergen, Diet } from '../entities/types.js';
import { DEFAULT_SPICY_MIN_LEVEL, SPICE_BANDS } from '../value-objects/spice.js';

export interface ParsedHinglishHints {
  readonly detectedHinglish: boolean;
  readonly suggestedMinSpice?: number;
  readonly suggestedMaxSpice?: number;
  readonly suggestedDiet?: Diet;
  readonly suggestedAllergens: readonly Allergen[];
  readonly suggestedMaxEtaMinutes?: number;
  readonly suggestedMaxTotalInr?: number;
  readonly normalizedQueryTerms: readonly string[];
}

export function extractHinglishHints(text: string): ParsedHinglishHints {
  const lower = text.toLowerCase();
  const terms: string[] = [];
  const allergens = new Set<Allergen>();
  let detectedHinglish = false;
  let suggestedMinSpice: number | undefined;
  let suggestedMaxSpice: number | undefined;
  let suggestedDiet: Diet | undefined;
  let suggestedMaxEtaMinutes: number | undefined;
  let suggestedMaxTotalInr: number | undefined;

  if (/\b(bhai|yaar|mangwa|bhej|chahiye|khana|teekha|tikha|sasta|jaldi|bina|pyaaz|lehsun|moongfali|meetha|kam|zyada|haan|kar\s+do|ke\s+andar)\b/i.test(lower)) {
    detectedHinglish = true;
  }

  if (/\b(teekha|tikha|chatpata|masaledar|spicy|extra\s+spicy|bahut\s+teekha)\b/i.test(lower)) {
    suggestedMinSpice = /\b(extra\s+spicy|bahut\s+teekha)\b/i.test(lower)
      ? SPICE_BANDS.EXTRA_SPICY
      : DEFAULT_SPICY_MIN_LEVEL;
  }
  if (/\b(kam\s+teekha|less\s+spicy|mild|non-?spicy|no\s+spice)\b/i.test(lower)) {
    suggestedMaxSpice = SPICE_BANDS.LIGHT_MEDIUM;
  }

  if (/\b(bina\s+pyaaz(\s+(aur\s+)?lehsun)?|no\s+onion(\s+and)?\s+garlic|jain)\b/i.test(lower)) {
    suggestedDiet = 'jain';
  } else if (/\b(shudh\s+shakahari|pure\s+veg|veg\s+only|vegetarian)\b/i.test(lower)) {
    suggestedDiet = 'veg';
  }

  if (/\b(moongfali|mungfali|peanut|peanuts)\b/i.test(lower) && /\b(no|mat|bina|without|allergic|allergy|free)\b/i.test(lower)) {
    allergens.add('peanut');
  }
  if (/\b(doodh|dairy|milk|lactose)\b/i.test(lower) && /\b(no|mat|bina|without|allergic|allergy|free)\b/i.test(lower)) {
    allergens.add('dairy');
  }
  if (/\b(anda|egg|eggs)\b/i.test(lower) && /\b(no|mat|bina|without|allergic|allergy|free)\b/i.test(lower)) {
    allergens.add('egg');
  }
  if (/\b(soy|soya)\b/i.test(lower) && /\b(no|mat|bina|without|allergic|allergy|free)\b/i.test(lower)) {
    allergens.add('soy');
  }
  if (/\b(shellfish|prawn|prawns|shrimp|jhinga)\b/i.test(lower) && /\b(no|mat|bina|without|allergic|allergy|free)\b/i.test(lower)) {
    allergens.add('shellfish');
  }
  if (/\b(gluten|gehun|wheat)\b/i.test(lower) && /\b(no|mat|bina|without|allergic|allergy|free)\b/i.test(lower)) {
    allergens.add('gluten');
  }
  if (/\b(tree[\s_-]?nut|kaju|badam|dry\s+fruit)\b/i.test(lower) && /\b(no|mat|bina|without|allergic|allergy|free)\b/i.test(lower)) {
    allergens.add('tree_nut');
  }
  if (/\bnuts\b/i.test(lower) && /\b(no|mat|bina|without|allergic|allergy|free)\b/i.test(lower)) {
    allergens.add('peanut');
    allergens.add('tree_nut');
  }

  if (/\b(meetha|mithai|sweet|dessert)\b/i.test(lower)) {
    terms.push('Desserts');
  }

  const budgetMatch =
    lower.match(
      /(?:under|below|within|ke\s+andar|max)\s*(?:₹|rs\.?|inr)?\s*(\d{2,5})(?!\s*(?:min|mins|minutes|hr|hrs|hour|hours|sec|secs|km|m\b))/i,
    ) ??
    lower.match(/(?:₹|rs\.?|inr)\s*(\d{2,5})\s*(?:ke\s+andar|tak|se\s+kam)?/i);
  if (budgetMatch?.[1]) {
    const parsed = Number.parseInt(budgetMatch[1], 10);
    if (Number.isFinite(parsed) && parsed > 0) {
      suggestedMaxTotalInr = parsed;
    }
  }

  const etaMatch = lower.match(/(?:in|within|under|arrives?\s+in)\s*(\d{1,3})\s*(?:min|mins|minutes)/i);
  if (etaMatch?.[1]) {
    const parsed = Number.parseInt(etaMatch[1], 10);
    if (Number.isFinite(parsed) && parsed > 0) {
      suggestedMaxEtaMinutes = parsed;
    }
  } else if (/\b(jaldi|fast|quick|turant)\b/i.test(lower)) {
    suggestedMaxEtaMinutes = 30;
  }

  return {
    detectedHinglish,
    suggestedMinSpice,
    suggestedMaxSpice,
    suggestedDiet,
    suggestedAllergens: [...allergens].sort(),
    suggestedMaxEtaMinutes,
    suggestedMaxTotalInr,
    normalizedQueryTerms: terms,
  };
}
