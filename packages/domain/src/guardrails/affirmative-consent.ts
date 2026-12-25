/**
 * Explicit Affirmative Consent Validator (PRD v1.1)
 *
 * Used by Genie's server-side Turn Gate to ensure `place_order` (and high-value
 * step-up acknowledgment) NEVER runs when the user asks a follow-up question
 * ("wait, how much?", "is it spicy?", "what's the ETA?") or hesitates.
 */

const NEGATION_OR_QUESTION_PATTERNS: readonly RegExp[] = [
  /\?/,
  /\b(wait|hold\s+on|stop|cancel|no|nope|nah|nahi|mat|don'?t|do\s+not|never\s*mind|change|swap|instead|remove|add|make\s+it|how\s+much|what'?s|what\s+is|which|why|when|where|is\s+it|are\s+they|too\s+expensive|too\s+spicy)\b/i,
];

const EXPLICIT_AFFIRMATIVE_PATTERNS: readonly RegExp[] = [
  /^(yes|yeah|yep|yup|sure|ok|okay|confirm|confirmed|go\s+ahead|place\s+(it|the\s+order|order)|proceed|do\s+it|order\s+it|approved|approve|haan|han|ha|theek\s+hai|kar\s+do|order\s+kar\s+do|book\s+kar\s+do|bilkul)([\s,!.\u20B90-9a-zA-Z]*)$/i,
  /\b(yes[,\s]+(please|confirm|place|go\s+ahead|order|proceed)|i\s+confirm|confirm\s+(the\s+)?order|place\s+(the\s+)?order|go\s+ahead\s+and\s+(place|order))\b/i,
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

  const trimmed = userMessage.trim();
  if (trimmed.length === 0) {
    return { approved: false, reason: 'Empty message is not explicit consent.' };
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
    reason: 'Message did not contain an unambiguous affirmative confirmation.',
  };
}
