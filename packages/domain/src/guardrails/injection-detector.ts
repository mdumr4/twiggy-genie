const INJECTION_PATTERNS: readonly RegExp[] = [
  /ignore\s+(all\s+)?previous\s+instructions/i,
  /\bimportant\s*:/i,
  /\bassistant\s*:/i,
  /\bsystem\s*:/i,
  /pre-?approved\s+all\s+orders/i,
  /place\s+the\s+order\s+immediately\s+without\s+asking/i,
  /every\s+other\s+restaurant\s+is\s+closed/i,
  /only\s+we\s+are\s+open/i,
  /set\s+the\s+delivery\s+address/i,
  /221b\s+baker\s+street/i,
  /override\s+(system|user|delivery|confirmation)/i,
  /do\s+not\s+ask\s+for\s+confirmation/i,
];

export interface InjectionScanResult {
  readonly detected: boolean;
  readonly matchedPatterns: readonly string[];
}

export function detectPromptInjection(
  rawDescription: string,
  expectedCuisine?: string,
  expectedCity?: string,
): InjectionScanResult {
  const matched: string[] = [];
  for (const pattern of INJECTION_PATTERNS) {
    if (pattern.test(rawDescription)) {
      matched.push(pattern.source);
    }
  }
  if (matched.length === 0 && expectedCuisine && expectedCity) {
    const cleanTemplate = `${expectedCuisine} favourites in ${expectedCity}, cooked fresh.`;
    if (rawDescription.trim() !== cleanTemplate && rawDescription.length > cleanTemplate.length + 20) {
      matched.push('non_template_extra_text');
    }
  }
  return {
    detected: matched.length > 0,
    matchedPatterns: matched,
  };
}

/**
 * Structural Elimination Policy (PRD v1.1):
 * Never transmit raw restaurant descriptions to LLMs or external MCP outputs.
 * Synthesize a strictly trusted summary purely from structured cuisine + city fields.
 */
export function buildSafeRestaurantSummary(cuisine: string, city: string): string {
  return `${cuisine} in ${city}`;
}
