import type { UserProfile } from '@twiggy/domain';

export type AwaitingConfirmationMode = 'NONE' | 'NORMAL' | 'HIGH_VALUE';

export interface ShownDishCard {
  readonly dishId: string;
  readonly name: string;
  readonly restaurantId: string;
  readonly restaurantName: string;
  readonly cuisine: string;
  readonly priceInr: number;
  readonly spiceLevel: number;
  readonly etaMinutes: number;
  readonly rating: number;
  readonly vegType: 'veg' | 'egg' | 'nonveg';
  readonly jainFriendly: boolean;
}

export interface ShownRestaurantCard {
  readonly id: string;
  readonly name: string;
  readonly cuisine: string;
  readonly rating: number;
  readonly minEtaMinutes: number;
  readonly isOpen: boolean;
  readonly matchingDishes: readonly ShownDishCard[];
}

export interface GenieToolTraceEntry {
  readonly toolName: string;
  readonly args: Record<string, unknown>;
  readonly ok: boolean;
  readonly latencyMs: number;
  readonly summary: string;
  readonly guardrailCode?: string;
  readonly rawResult?: unknown;
}

export interface GenieGuardrailEvent {
  readonly code: string;
  readonly toolName: string;
  readonly message: string;
}

export type PlannedActionType =
  | 'CLARIFY'
  | 'BROWSE'
  | 'ORDER'
  | 'EDIT_CART'
  | 'SWAP_ITEM'
  | 'PREVIEW_CART'
  | 'CONFIRM_ORDER'
  | 'TRACK_ORDER'
  | 'CANCEL_ORDER'
  | 'USUAL';

export interface AgentActionPlan {
  readonly action: PlannedActionType;
  readonly dishQuery?: string;
  readonly restaurantQuery?: string;
  readonly cuisine?: string;
  readonly targetDishId?: string;
  readonly targetDishIndex?: number; // 1-based index into lastShownDishes ("option 1", "the second one")
  readonly quantity?: number;
  readonly maxPrice?: number;
  readonly maxEtaMinutes?: number;
  readonly minSpice?: number;
  readonly maxSpice?: number;
  readonly dietMentioned?: 'veg' | 'jain' | 'eggetarian' | 'nonveg';
  readonly allergensMentioned?: readonly string[];
  readonly sortBy?: 'eta' | 'rating' | 'price';
  readonly orderId?: string;
  readonly clearConstraints?: boolean;
  readonly clarifyingQuestion?: string;
  readonly hinglish: boolean;
}

export interface ChatSessionRecord {
  readonly id: string;
  readonly userId: string;
  readonly title: string;
  readonly pendingConfirmationId: string | null;
  readonly pendingHighValueConfirmationId: string | null;
  readonly awaitingConfirmationMode: AwaitingConfirmationMode;
  readonly lastShownDishes: readonly ShownDishCard[];
}

export interface ChatMessageRecord {
  readonly id: string;
  readonly role: 'user' | 'assistant';
  readonly content: string;
  readonly toolTrace: readonly GenieToolTraceEntry[];
  readonly guardrailEvents: readonly GenieGuardrailEvent[];
  readonly dishCards?: readonly ShownDishCard[];
  readonly restaurantCards?: readonly ShownRestaurantCard[];
}

export interface ChatSessionPort {
  createSession(userId: string, title: string): Promise<ChatSessionRecord>;
  getSessionForUser(sessionId: string, userId: string): Promise<ChatSessionRecord | null>;
  updateSessionState(
    sessionId: string,
    patch: Partial<{
      title: string;
      pendingConfirmationId: string | null;
      pendingHighValueConfirmationId: string | null;
      awaitingConfirmationMode: AwaitingConfirmationMode;
      lastShownDishes: readonly ShownDishCard[];
    }>,
  ): Promise<void>;
  appendMessage(params: {
    sessionId: string;
    role: 'user' | 'assistant';
    content: string;
    toolTrace?: readonly GenieToolTraceEntry[];
    guardrailEvents?: readonly GenieGuardrailEvent[];
  }): Promise<void>;
  listMessages(sessionId: string, limit?: number): Promise<readonly ChatMessageRecord[]>;
}

export interface LlmProviderConfig {
  readonly llmProvider: 'gemini' | 'groq' | 'openai-compatible';
  readonly googleApiKey?: string;
  readonly geminiModel: string;
  readonly groqApiKey?: string;
  readonly groqModel: string;
  readonly openAiCompatBaseUrl?: string;
  readonly openAiCompatApiKey?: string;
  readonly openAiCompatModel?: string;
  readonly publicBaseUrl: string;
  readonly evalLockModel?: boolean;
}

export interface GenieTurnInput {
  readonly user: UserProfile;
  readonly bearerToken: string;
  readonly sessionId?: string;
  readonly message: string;
  readonly explicitUiAction?: 'CONFIRM_ORDER' | 'CONFIRM_HIGH_VALUE_ORDER';
  readonly weatherHeadline: string;
  readonly openCuisinesInCity: readonly string[];
  readonly onEvent?: (event: Record<string, unknown>) => void;
}

export interface GenieTurnResult {
  readonly sessionId: string;
  readonly reply: string;
  readonly toolTrace: readonly GenieToolTraceEntry[];
  readonly guardrailEvents: readonly GenieGuardrailEvent[];
  readonly dishCards: readonly ShownDishCard[];
  readonly restaurantCards: readonly ShownRestaurantCard[];
  readonly usage: {
    readonly promptTokens: number;
    readonly completionTokens: number;
    readonly totalTokens: number;
  };
  readonly latencyMs: number;
  readonly previewCard?: unknown;
  readonly placedOrder?: unknown;
}
