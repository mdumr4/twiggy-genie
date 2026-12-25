export const API_BASE = (
  process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000'
).replace(/\/+$/, '');

export interface UserProfile {
  id: string;
  email: string;
  name: string;
  diet: 'veg' | 'jain' | 'eggetarian' | 'nonveg';
  allergens: string[];
  city: 'Bengaluru' | 'Mumbai' | 'Delhi' | 'Hyderabad' | 'Pune' | 'Chennai';
  address: string;
  defaultBudgetInr: number;
}

export interface CartView {
  cartId: string;
  restaurants: Array<{
    restaurantId: string;
    restaurantName: string;
    cuisine: string;
    city: string;
    isOpen: boolean;
    etaMinutes: number;
    subtotalInr: number;
    items: Array<{
      dishId: string;
      name: string;
      quantity: number;
      unitPriceInr: number;
      lineTotalInr: number;
      spiceLevel: number;
      vegType: 'veg' | 'egg' | 'nonveg';
      jainFriendly: boolean;
      etaMinutes: number;
    }>;
  }>;
  itemCount: number;
  subtotalInr: number;
  deliveryFeeInr: number;
  totalInr: number;
  overallEtaMinutes: number;
  deliveryAddress: string;
  activeConstraints: {
    maxTotalInr?: number;
    maxEtaMinutes?: number;
    extraAllergens?: string[];
    minSpice?: number;
    maxSpice?: number;
  };
  budgetInr: number;
  budgetExceeded: boolean;
  requiresHighValueReconfirmation: boolean;
}

export interface OrderRecord {
  id: string;
  status: 'PLACED' | 'ACCEPTED' | 'PREPARING' | 'OUT_FOR_DELIVERY' | 'DELIVERED' | 'CANCELLED';
  totalInr: number;
  etaMinutes: number;
  deliveryAddress: string;
  items: Array<{
    restaurantId: string;
    restaurantName: string;
    dishId: string;
    dishName: string;
    unitPriceInr: number;
    quantity: number;
  }>;
  timeline: {
    placedAt: string;
    acceptedAt: string | null;
    preparingAt: string | null;
    outForDeliveryAt: string | null;
    deliveredAt: string | null;
    cancelledAt: string | null;
  };
}

export interface ToolTraceEntry {
  toolName: string;
  args: Record<string, unknown>;
  ok: boolean;
  latencyMs: number;
  summary: string;
  guardrailCode?: string;
  rawResult?: unknown;
}

export interface GuardrailEvent {
  code: string;
  toolName: string;
  message: string;
}

export interface ShownDishCard {
  dishId: string;
  name: string;
  restaurantId: string;
  restaurantName: string;
  cuisine: string;
  priceInr: number;
  spiceLevel: number;
  etaMinutes: number;
  rating: number;
  vegType: 'veg' | 'egg' | 'nonveg';
  jainFriendly: boolean;
}

export interface ShownRestaurantCard {
  id: string;
  name: string;
  cuisine: string;
  rating: number;
  minEtaMinutes: number;
  isOpen: boolean;
  matchingDishes: ShownDishCard[];
}

export interface ChatMessageItem {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  toolTrace: ToolTraceEntry[];
  guardrailEvents: GuardrailEvent[];
  dishCards?: ShownDishCard[];
  restaurantCards?: ShownRestaurantCard[];
  previewCard?: any;
  placedOrder?: any;
}

export interface ChatSessionItem {
  id: string;
  title: string;
  updatedAt: string;
}

const TOKEN_STORAGE_KEY = 'twiggy_session_token';

export function getStoredToken(): string | null {
  if (typeof window === 'undefined') return null;
  return window.localStorage.getItem(TOKEN_STORAGE_KEY);
}

export function setStoredToken(token: string | null): void {
  if (typeof window === 'undefined') return;
  if (token) window.localStorage.setItem(TOKEN_STORAGE_KEY, token);
  else window.localStorage.removeItem(TOKEN_STORAGE_KEY);
}

export async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getStoredToken();
  const headers = new Headers(init.headers);
  if (!headers.has('Content-Type') && init.body) {
    headers.set('Content-Type', 'application/json');
  }
  if (token && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers,
    credentials: 'include',
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.message || data?.error || `Request failed (${res.status})`);
  }
  return data as T;
}

export async function streamGenieChat(
  payload: {
    sessionId?: string;
    message: string;
    explicitUiAction?: 'CONFIRM_ORDER' | 'CONFIRM_HIGH_VALUE_ORDER';
  },
  onEvent: (event: Record<string, any>) => void,
): Promise<void> {
  const token = getStoredToken();
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(`${API_BASE}/api/chat`, {
    method: 'POST',
    headers,
    credentials: 'include',
    body: JSON.stringify({ ...payload, stream: true }),
  });

  if (!res.ok || !res.body) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err?.message || `Chat failed (${res.status})`);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        onEvent(JSON.parse(trimmed));
      } catch {
        // Ignore partial frames
      }
    }
  }
}
