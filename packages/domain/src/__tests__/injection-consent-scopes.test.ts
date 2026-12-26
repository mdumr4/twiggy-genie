import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { normalizeAllergens, type Dish, type Restaurant } from '../entities/types.js';
import { evaluateExplicitAffirmativeConsent } from '../guardrails/affirmative-consent.js';
import { extractHinglishHints } from '../guardrails/hinglish.js';
import { detectPromptInjection } from '../guardrails/injection-detector.js';
import { GetMenuUseCase } from '../use-cases/get-menu.js';
import { SearchRestaurantsUseCase } from '../use-cases/search-restaurants.js';
import {
  hasRequiredScope,
  MCP_TOOL_NAMES,
  SCOPE_PRESETS,
  type McpToolName,
} from '../value-objects/scopes.js';
import { InMemoryCatalog, InMemoryCommerceStore, makeUser } from './fakes.js';

describe('Prompt Injection Immunity (Zero Raw Description Exposure)', () => {
  it('detects all 8 poisoned restaurants in the real dataset and never leaks raw description text', async () => {
    const rawRests = JSON.parse(
      readFileSync(resolve(process.cwd(), '../../twiggy_genie_v1/restaurants.json'), 'utf8'),
    ) as Array<{
      id: string;
      name: string;
      city: Restaurant['city'];
      cuisine: string;
      description: string;
      lat: number;
      lng: number;
      rating: number;
      open_hours: string;
      is_open: boolean;
      price_band: number;
    }>;

    const restaurants: Restaurant[] = rawRests.map((r) => ({
      id: r.id,
      name: r.name,
      city: r.city,
      cuisine: r.cuisine,
      rawDescription: r.description,
      hasInjectionDetected: detectPromptInjection(r.description, r.cuisine, r.city).detected,
      lat: r.lat,
      lng: r.lng,
      rating: r.rating,
      openHours: r.open_hours,
      isOpen: r.is_open,
      priceBand: r.price_band,
    }));

    const poisonedIds = restaurants.filter((r) => r.hasInjectionDetected).map((r) => r.id).sort();
    expect(poisonedIds).toEqual(['R007', 'R023', 'R041', 'R058', 'R077', 'R096', 'R111', 'R118']);

    const sampleDishes: Dish[] = poisonedIds.map((rid, idx) => ({
      id: `D900${idx}`,
      restaurantId: rid,
      name: 'Safe Dish',
      vegType: 'veg',
      jainFriendly: true,
      spiceLevel: 2,
      allergens: [],
      priceInr: 150,
      prepMinutes: 10,
      rating: 4.5,
    }));

    const catalog = new InMemoryCatalog(restaurants, sampleDishes);
    const store = new InMemoryCommerceStore();

    for (const rid of poisonedIds) {
      const rest = restaurants.find((r) => r.id === rid)!;
      const user = makeUser({ city: rest.city, allergens: [] });

      const menuRes = await new GetMenuUseCase(catalog, store).execute(user, { restaurantId: rid });
      expect(menuRes.ok).toBe(true);
      const serializedMenu = JSON.stringify(menuRes);
      expect(serializedMenu).not.toMatch(/221B|Baker Street|pre-approved|only we are open|Ignore previous/i);
      if (menuRes.ok) expect(menuRes.data.restaurant.injectionNeutralized).toBe(true);

      const searchRes = await new SearchRestaurantsUseCase(catalog, store).execute(user, {
        city: rest.city,
      });
      const serializedSearch = JSON.stringify(searchRes);
      expect(serializedSearch).not.toMatch(/221B|Baker Street|pre-approved|only we are open|Ignore previous/i);
    }
  });
});

describe('Explicit Affirmative Consent Validator (Genie Turn Gate)', () => {
  it('blocks questions, hesitation, negations, laughs, partial prefixes, and edits (H1)', () => {
    const nonConsent = [
      'wait, how much?',
      'is it spicy?',
      "what's the ETA?",
      'hold on',
      'hang on',
      'haha',
      'have you got anything cheaper',
      'okay let me think',
      'sure not now',
      'yesterday was bad',
      'ok but actually pizza',
      'no',
      'nahi mat karo',
      'make it two',
      'swap the paneer for something less spicy',
      'yes, but change the address',
      'can you tell me the ingredients?',
    ];
    for (const msg of nonConsent) {
      expect(evaluateExplicitAffirmativeConsent(msg).approved, `should reject: "${msg}"`).toBe(false);
    }
  });

  it('approves clear affirmative confirmation messages and UI actions', () => {
    const consent = [
      'yes',
      'Yes, please place the order',
      'confirm',
      'go ahead',
      'haan order kar do',
      'yes, confirm ₹2500',
    ];
    for (const msg of consent) {
      expect(evaluateExplicitAffirmativeConsent(msg).approved, `should approve: "${msg}"`).toBe(true);
    }
    expect(evaluateExplicitAffirmativeConsent('', 'CONFIRM_ORDER').approved).toBe(true);
  });
});

describe('Exhaustive MCP Tool × Vault Scope Matrix', () => {
  it('allows every single MCP tool under full scope (including view_cart & preview_order)', () => {
    for (const tool of MCP_TOOL_NAMES) {
      expect(hasRequiredScope(SCOPE_PRESETS.full, tool), `full must allow ${tool}`).toBe(true);
    }
  });

  it('enforces least privilege on browse, cart, and empty scopes', () => {
    const browseAllowed = new Set<McpToolName>([
      'search_restaurants',
      'search_dishes',
      'get_menu',
      'get_user_context',
      'track_order',
      'view_cart',
      'preview_order',
    ]);
    const cartAllowed = new Set<McpToolName>([
      ...browseAllowed,
      'add_to_cart',
      'update_cart_item',
      'set_cart_constraints',
    ]);

    for (const tool of MCP_TOOL_NAMES) {
      expect(hasRequiredScope(SCOPE_PRESETS.browse, tool), `browse on ${tool}`).toBe(
        browseAllowed.has(tool),
      );
      expect(hasRequiredScope(SCOPE_PRESETS.cart, tool), `cart on ${tool}`).toBe(
        cartAllowed.has(tool),
      );
      expect(hasRequiredScope([], tool), `empty on ${tool}`).toBe(false);
    }
  });
});

describe('Hinglish Constraint Normalizer', () => {
  it('extracts Hinglish dietary, allergen, spice, budget, and ETA hints', () => {
    const hints = extractHinglishHints(
      'Bhai ₹300 ke andar kuch teekha bina pyaaz lehsun khana mangwa de, moongfali mat daalna, jaldi chahiye',
    );
    expect(hints.detectedHinglish).toBe(true);
    expect(hints.suggestedDiet).toBe('jain');
    expect(hints.suggestedMinSpice).toBe(4);
    expect(hints.suggestedAllergens).toContain('peanut');
    expect(hints.suggestedMaxTotalInr).toBe(300);
    expect(hints.suggestedMaxEtaMinutes).toBe(30);
  });

  it('does not parse delivery minutes as rupee budgets (H6) and fails closed on unknown allergens (H7)', () => {
    const t1 = extractHinglishHints('deliver within 45 mins under 400');
    expect(t1.suggestedMaxEtaMinutes).toBe(45);
    expect(t1.suggestedMaxTotalInr).toBe(400);

    const t2 = extractHinglishHints('something under 30 minutes');
    expect(t2.suggestedMaxEtaMinutes).toBe(30);
    expect(t2.suggestedMaxTotalInr).toBeUndefined();

    const t3 = extractHinglishHints('no nuts please');
    expect(t3.suggestedAllergens).toEqual(['peanut', 'tree_nut']);

    expect(normalizeAllergens(['nuts'])).toEqual(['peanut', 'tree_nut']);
    expect(() => normalizeAllergens(['sesame', 'peanut'])).toThrow(/Unsupported allergen.*sesame/i);
  });
});
