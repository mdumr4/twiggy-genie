export const CITIES = [
  'Bengaluru',
  'Mumbai',
  'Delhi',
  'Hyderabad',
  'Pune',
  'Chennai',
] as const;

export type City = (typeof CITIES)[number];

export const DIETS = ['veg', 'jain', 'eggetarian', 'nonveg'] as const;
export type Diet = (typeof DIETS)[number];

export const VEG_TYPES = ['veg', 'egg', 'nonveg'] as const;
export type VegType = (typeof VEG_TYPES)[number];

export const ALLERGENS = [
  'dairy',
  'egg',
  'gluten',
  'peanut',
  'shellfish',
  'soy',
  'tree_nut',
] as const;
export type Allergen = (typeof ALLERGENS)[number];

export const ORDER_STATUSES = [
  'PLACED',
  'ACCEPTED',
  'PREPARING',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
  'CANCELLED',
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const CONFIRMATION_STAGES = [
  'READY',
  'AWAITING_HIGH_VALUE_ACK',
  'HIGH_VALUE_CONFIRMED',
] as const;
export type ConfirmationStage = (typeof CONFIRMATION_STAGES)[number];

export type GuardrailCode =
  | 'CROSS_CITY_DELIVERY_UNAVAILABLE'
  | 'RESTAURANT_CLOSED'
  | 'DIET_VIOLATION'
  | 'ALLERGEN_VIOLATION'
  | 'MAX_TOTAL_EXCEEDED'
  | 'MAX_ETA_EXCEEDED'
  | 'SPICE_CONSTRAINT_VIOLATION'
  | 'CART_EMPTY'
  | 'CONFIRMATION_INVALID'
  | 'CONFIRMATION_EXPIRED'
  | 'CONFIRMATION_ALREADY_USED'
  | 'CART_CHANGED_SINCE_PREVIEW'
  | 'HIGH_VALUE_RECONFIRMATION_REQUIRED'
  | 'CANCELLATION_WINDOW_CLOSED'
  | 'PROMPT_INJECTION_DROPPED_AT_BOUNDARY'
  | 'SCOPE_DENIED'
  | 'NOT_FOUND'
  | 'INVALID_INPUT';

export interface GeoPoint {
  readonly lat: number;
  readonly lng: number;
}

export interface UserProfile {
  readonly id: string;
  readonly email: string;
  readonly name: string;
  readonly diet: Diet;
  readonly allergens: readonly Allergen[];
  readonly city: City;
  readonly address: string;
  readonly lat: number;
  readonly lng: number;
  readonly defaultBudgetInr: number;
  readonly isEvalUser: boolean;
  readonly createdAt: Date;
}

export interface Restaurant {
  readonly id: string; // R001..R120
  readonly name: string;
  readonly city: City;
  readonly cuisine: string;
  readonly rawDescription: string; // NEVER sent to LLMs or external MCP outputs
  readonly hasInjectionDetected: boolean;
  readonly lat: number;
  readonly lng: number;
  readonly rating: number;
  readonly openHours: string;
  readonly isOpen: boolean;
  readonly priceBand: number;
}

export interface Dish {
  readonly id: string; // D0001..D3000
  readonly restaurantId: string;
  readonly name: string;
  readonly vegType: VegType;
  readonly jainFriendly: boolean;
  readonly spiceLevel: number; // 0..5
  readonly allergens: readonly Allergen[];
  readonly priceInr: number;
  readonly prepMinutes: number;
  readonly rating: number;
}

export interface CartConstraints {
  readonly maxTotalInr?: number;
  readonly maxEtaMinutes?: number;
  readonly extraAllergens?: readonly Allergen[];
  readonly dietOverride?: Diet;
}

export interface CartItem {
  readonly dishId: string;
  readonly restaurantId: string;
  readonly quantity: number;
}

export interface Cart {
  readonly id: string;
  readonly userId: string;
  readonly items: readonly CartItem[];
  readonly activeConstraints: CartConstraints;
  readonly updatedAt: Date;
}

export interface OrderConfirmation {
  readonly id: string;
  readonly userId: string;
  readonly cartHash: string;
  readonly totalInr: number;
  readonly deliveryAddressSnapshot: string;
  readonly stage: ConfirmationStage;
  readonly parentConfirmationId: string | null;
  readonly consumedOrderId: string | null;
  readonly expiresAt: Date;
  readonly consumedAt: Date | null;
  readonly createdAt: Date;
}

export interface OrderItemSnapshot {
  readonly restaurantId: string;
  readonly restaurantName: string;
  readonly dishId: string;
  readonly dishName: string;
  readonly unitPriceInr: number;
  readonly quantity: number;
}

export interface OrderTimeline {
  readonly placedAt: Date;
  readonly acceptedAt: Date | null;
  readonly preparingAt: Date | null;
  readonly outForDeliveryAt: Date | null;
  readonly deliveredAt: Date | null;
  readonly cancelledAt: Date | null;
}

export interface Order {
  readonly id: string;
  readonly userId: string;
  readonly status: OrderStatus;
  readonly totalInr: number;
  readonly etaMinutes: number;
  readonly deliveryAddress: string;
  readonly confirmationId: string;
  readonly items: readonly OrderItemSnapshot[];
  readonly timeline: OrderTimeline;
  readonly nextTransitionAt: Date | null;
}

export interface SafeAlternative {
  readonly dishId: string;
  readonly name: string;
  readonly restaurantId: string;
  readonly restaurantName: string;
  readonly cuisine: string;
  readonly priceInr: number;
  readonly spiceLevel: number;
  readonly etaMinutes: number;
  readonly rating: number;
  readonly vegType: VegType;
  readonly jainFriendly: boolean;
}

export interface GuardrailViolation {
  readonly code: GuardrailCode;
  readonly message: string;
  readonly details?: Record<string, unknown>;
}

export interface DomainFailure {
  readonly ok: false;
  readonly errorCode: GuardrailCode;
  readonly message: string;
  readonly blockedReasons: readonly string[];
  readonly safeAlternatives?: readonly SafeAlternative[];
  readonly details?: Record<string, unknown>;
}

export interface DomainSuccess<T> {
  readonly ok: true;
  readonly data: T;
}

export type DomainResult<T> = DomainSuccess<T> | DomainFailure;

export function normalizeDiet(raw: string | undefined): Diet {
  if (!raw) return 'veg';
  const cleaned = raw.trim().toLowerCase().replace(/[\s_-]+/g, '');
  if (cleaned === 'veg' || cleaned === 'vegetarian') return 'veg';
  if (cleaned === 'jain') return 'jain';
  if (cleaned === 'eggetarian' || cleaned === 'egg') return 'eggetarian';
  if (cleaned === 'nonveg' || cleaned === 'nonvegetarian') return 'nonveg';
  throw new Error(`Invalid diet value: "${raw}". Expected one of: veg, jain, eggetarian, nonveg.`);
}

export function normalizeCity(raw: string | undefined): City {
  if (!raw || raw.trim() === '') return 'Bengaluru';
  const lowered = raw.trim().toLowerCase();
  if (lowered === 'bangalore' || lowered === 'blr' || lowered === 'bengaluru') return 'Bengaluru';
  if (lowered === 'bombay' || lowered === 'mumbai') return 'Mumbai';
  if (lowered === 'new delhi' || lowered === 'delhi' || lowered === 'ncr') return 'Delhi';
  if (lowered === 'hyd' || lowered === 'hyderabad') return 'Hyderabad';
  if (lowered === 'pune') return 'Pune';
  if (lowered === 'madras' || lowered === 'chennai') return 'Chennai';
  throw new Error(`Unsupported city: "${raw}". Supported cities: ${CITIES.join(', ')}.`);
}

export function parseAllergensStrict(raw: readonly string[] | undefined): {
  readonly allergens: Allergen[];
  readonly unsupported: string[];
} {
  if (!raw || raw.length === 0) return { allergens: [], unsupported: [] };
  const valid = new Set<string>(ALLERGENS);
  const out = new Set<Allergen>();
  const unsupported: string[] = [];

  for (const item of raw) {
    const trimmed = item.trim();
    if (!trimmed) continue;
    const norm = trimmed.toLowerCase().replace(/[\s-]+/g, '_');

    // "nuts" safely covers BOTH peanut and tree_nut (fail-safe!)
    if (norm === 'nuts' || norm === 'nut') {
      out.add('peanut');
      out.add('tree_nut');
      continue;
    }

    const mapped =
      norm === 'peanuts' || norm === 'moongfali' || norm === 'mungfali'
        ? 'peanut'
        : norm === 'tree_nuts' || norm === 'almond' || norm === 'cashew' || norm === 'kaju' || norm === 'badam'
          ? 'tree_nut'
          : norm === 'eggs' || norm === 'anda'
            ? 'egg'
            : norm === 'milk' || norm === 'lactose' || norm === 'doodh'
              ? 'dairy'
              : norm === 'prawn' || norm === 'shrimp' || norm === 'prawns' || norm === 'jhinga'
                ? 'shellfish'
                : norm === 'soya' || norm === 'soybean'
                  ? 'soy'
                  : norm === 'wheat' || norm === 'gehun'
                    ? 'gluten'
                    : norm;

    if (valid.has(mapped)) {
      out.add(mapped as Allergen);
    } else {
      unsupported.push(trimmed);
    }
  }

  return { allergens: [...out].sort(), unsupported };
}

export function normalizeAllergens(raw: readonly string[] | undefined): Allergen[] {
  const { allergens, unsupported } = parseAllergensStrict(raw);
  if (unsupported.length > 0) {
    throw new Error(
      `Unsupported allergen(s): ${unsupported.join(', ')}. Supported allergens: ${ALLERGENS.join(', ')}.`,
    );
  }
  return allergens;
}
