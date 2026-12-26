/**
 * Explicit Affirmative Consent Validator
 *
 * Strict whole-message, word-bounded allow-list used by Genie's server-side
 * Turn Gate to ensure `place_order` (and high-value step-up acknowledgement)
 * NEVER runs on questions, hesitation, laughs ("haha"), partial prefix words
 * ("hang on", "yesterday"), or conditional clauses ("ok but actually pizza").
 */

const NEGATION_OR_QUESTION_PATTERNS: readonly RegExp[] = [
  /\?/,
  /\b(wait|hold\s+on|hang\s+on|stop|cancel|no|nope|nah|nahi|mat|don'?t|do\s+not|never\s*mind|change|swap|instead|remove|add|make\s+it|how\s+much|what'?s|what\s+is|which|why|when|where|is\s+it|are\s+they|too\s+expensive|too\s+spicy|but|however|though|actually|maybe|later|think|not\s+now|let\s+me|cheaper|different|another|less|more|other)\b/i,
];

// Anchored, word-bounded strict confirmation phrases ONLY (never arbitrary trailing words!)
const EXPLICIT_AFFIRMATIVE_PATTERNS: readonly RegExp[] = [
  /^(yes|yeah|yep|yup|sure|ok|okay|confirm|confirmed|go\s+ahead|proceed|approved|approve|haan|han|ha|theek\s+hai|bilkul|done)[!.]*$/i,
  /^(yes|yeah|yep|yup|sure|ok|okay|haan|han|ha|bilkul)[,\s]+(please\s+)?(please|confirm|confirmed|confirm\s+and\s+place(\s+the\s+order|\s+it)?|go\s+ahead(\s+and\s+(place|order)(\s+it|\s+the\s+order)?)?|proceed|place\s+(it|the\s+order|order)|order\s+it|do\s+it|kar\s+do|order\s+kar\s+do|book\s+kar\s+do|i\s+(explicitly\s+)?confirm(\s+this|\s+the)?(\s+high[- ]value)?(\s+order|\s+total)?(\s+of)?(\s*(?:₹|rs\.?|inr)?\s*\d[\d,]*)?)[!.]*$/i,
  /^(please\s+)?(place\s+(it|the\s+order|order)|confirm\s+(it|the\s+order|order|this\s+order|and\s+place(\s+the\s+order|\s+it)?)|go\s+ahead\s+and\s+(place|order)(\s+it|\s+the\s+order)?|do\s+it|order\s+it|kar\s+do|order\s+kar\s+do|book\s+kar\s+do)[!.]*$/i,
  /^(yes[,\s]+)?(i\s+(explicitly\s+)?confirm(\s+this|\s+the)?(\s+high[- ]value)?(\s+order|\s+total)?(\s+of)?|confirm)\s*(?:₹|rs\.?|inr)?\s*\d[\d,]*[!.]*$/i,
];

export interface ConsentCheckResult {
  readonly approved: boolean;
  readonly reason: string;
}

export function evaluateExplicitAffirmativeConsent(
  userMessage: string,
  explicitUiAction?: 'CONFIRM_ORDER' | 'CONFIRM_HIGH_VALUE_ORDER',
): ConsentCheckResult {
  if (explicitUiAction === 'CONFIRM_ORDER' || explicitUiAction === 'CONFIRM_HIGH_VALUE_ORDER') {
    return { approved: true, reason: `Explicit UI button action: ${explicitUiAction}` };
  }

  const trimmed = userMessage.trim().replace(/\s+/g, ' ');
  if (trimmed.length === 0 || trimmed.length > 100) {
    return { approved: false, reason: 'Message is empty or too long to be a simple confirmation.' };
  }

  for (const blocker of NEGATION_OR_QUESTION_PATTERNS) {
    if (blocker.test(trimmed)) {
      return {
        approved: false,
        reason: 'Message contains a question, hesitation, negation, or modification request.',
      };
    }
  }

  for (const pattern of EXPLICIT_AFFIRMATIVE_PATTERNS) {
    if (pattern.test(trimmed)) {
      return { approved: true, reason: 'Explicit affirmative confirmation detected.' };
    }
  }

  return {
    approved: false,
    reason: 'Message did not match an unambiguous affirmative confirmation phrase.',
  };
}
