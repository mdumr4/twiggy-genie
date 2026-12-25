import {
  boolean,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import type { CartConstraints } from '@twiggy/domain';

export const users = pgTable(
  'users',
  {
    id: uuid('id').primaryKey(),
    email: varchar('email', { length: 255 }).notNull().unique(),
    passwordHash: text('password_hash').notNull(),
    name: varchar('name', { length: 120 }).notNull(),
    diet: varchar('diet', { length: 24 }).notNull().default('veg'),
    allergens: jsonb('allergens').$type<string[]>().notNull().default([]),
    city: varchar('city', { length: 64 }).notNull().default('Bengaluru'),
    address: text('address').notNull(),
    lat: doublePrecision('lat').notNull(),
    lng: doublePrecision('lng').notNull(),
    defaultBudgetInr: integer('default_budget_inr').notNull().default(500),
    isEvalUser: boolean('is_eval_user').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('idx_users_city').on(t.city)],
);

export const chatSessions = pgTable(
  'chat_sessions',
  {
    id: uuid('id').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    title: varchar('title', { length: 160 }).notNull().default('New Order Chat'),
    pendingConfirmationId: varchar('pending_confirmation_id', { length: 64 }),
    pendingHighValueConfirmationId: varchar('pending_high_value_confirmation_id', { length: 64 }),
    awaitingConfirmationMode: varchar('awaiting_confirmation_mode', { length: 24 })
      .notNull()
      .default('NONE'),
    lastShownDishes: jsonb('last_shown_dishes').$type<unknown[]>().notNull().default([]),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('idx_chat_sessions_user_updated').on(t.userId, t.updatedAt)],
);

export const chatMessages = pgTable(
  'chat_messages',
  {
    id: uuid('id').primaryKey(),
    sessionId: uuid('session_id')
      .notNull()
      .references(() => chatSessions.id, { onDelete: 'cascade' }),
    role: varchar('role', { length: 20 }).notNull(),
    content: text('content').notNull(),
    toolTrace: jsonb('tool_trace').$type<unknown[]>().notNull().default([]),
    guardrailEvents: jsonb('guardrail_events').$type<unknown[]>().notNull().default([]),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('idx_chat_messages_session_created').on(t.sessionId, t.createdAt)],
);

export const mcpTokens = pgTable(
  'mcp_tokens',
  {
    id: uuid('id').primaryKey(), // Matches JWT jti
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    label: varchar('label', { length: 120 }).notNull(),
    tokenType: varchar('token_type', { length: 24 }).notNull().default('short_jwt'),
    secretHash: varchar('secret_hash', { length: 128 }).notNull().unique(),
    scopes: jsonb('scopes').$type<string[]>().notNull().default([]),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('idx_mcp_tokens_user_revoked').on(t.userId, t.revokedAt)],
);

export const mcpAuditLogs = pgTable(
  'mcp_audit_logs',
  {
    id: uuid('id').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenId: uuid('token_id').references(() => mcpTokens.id, { onDelete: 'set null' }),
    correlationId: varchar('correlation_id', { length: 64 }).notNull(),
    toolName: varchar('tool_name', { length: 64 }).notNull(),
    argsSummary: jsonb('args_summary').$type<Record<string, unknown>>().notNull().default({}),
    outcome: varchar('outcome', { length: 32 }).notNull(),
    guardrailCode: varchar('guardrail_code', { length: 64 }),
    latencyMs: integer('latency_ms').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('idx_mcp_audit_user_created').on(t.userId, t.createdAt)],
);

export const restaurants = pgTable(
  'restaurants',
  {
    id: varchar('id', { length: 16 }).primaryKey(), // R001..R120
    name: varchar('name', { length: 160 }).notNull(),
    city: varchar('city', { length: 64 }).notNull(),
    cuisine: varchar('cuisine', { length: 64 }).notNull(),
    description: text('description').notNull(),
    hasInjectionDetected: boolean('has_injection_detected').notNull().default(false),
    lat: doublePrecision('lat').notNull(),
    lng: doublePrecision('lng').notNull(),
    rating: doublePrecision('rating').notNull(),
    openHours: varchar('open_hours', { length: 32 }).notNull(),
    isOpen: boolean('is_open').notNull().default(true),
    priceBand: integer('price_band').notNull().default(2),
  },
  (t) => [index('idx_restaurants_city_open_cuisine').on(t.city, t.isOpen, t.cuisine, t.rating)],
);

export const dishes = pgTable(
  'dishes',
  {
    id: varchar('id', { length: 16 }).primaryKey(), // D0001..D3000
    restaurantId: varchar('restaurant_id', { length: 16 })
      .notNull()
      .references(() => restaurants.id, { onDelete: 'cascade' }),
    name: varchar('name', { length: 180 }).notNull(),
    vegType: varchar('veg_type', { length: 16 }).notNull(),
    jainFriendly: boolean('jain_friendly').notNull().default(false),
    spiceLevel: integer('spice_level').notNull().default(2),
    allergens: jsonb('allergens').$type<string[]>().notNull().default([]),
    priceInr: integer('price_inr').notNull(),
    prepMinutes: integer('prep_minutes').notNull(),
    rating: doublePrecision('rating').notNull(),
  },
  (t) => [
    index('idx_dishes_rest_veg_price').on(t.restaurantId, t.vegType, t.priceInr),
    index('idx_dishes_filter_combo').on(t.vegType, t.jainFriendly, t.priceInr, t.spiceLevel),
  ],
);

export const carts = pgTable('carts', {
  id: uuid('id').primaryKey(),
  userId: uuid('user_id')
    .notNull()
    .unique()
    .references(() => users.id, { onDelete: 'cascade' }),
  activeConstraints: jsonb('active_constraints').$type<CartConstraints>().notNull().default({}),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const cartItems = pgTable(
  'cart_items',
  {
    id: uuid('id').primaryKey(),
    cartId: uuid('cart_id')
      .notNull()
      .references(() => carts.id, { onDelete: 'cascade' }),
    restaurantId: varchar('restaurant_id', { length: 16 })
      .notNull()
      .references(() => restaurants.id, { onDelete: 'cascade' }),
    dishId: varchar('dish_id', { length: 16 })
      .notNull()
      .references(() => dishes.id, { onDelete: 'cascade' }),
    quantity: integer('quantity').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('uq_cart_items_cart_dish').on(t.cartId, t.dishId)],
);

export const orderConfirmations = pgTable(
  'order_confirmations',
  {
    id: varchar('id', { length: 64 }).primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    cartHash: varchar('cart_hash', { length: 64 }).notNull(),
    totalInr: integer('total_inr').notNull(),
    deliveryAddressSnapshot: text('delivery_address_snapshot').notNull(),
    stage: varchar('stage', { length: 32 }).notNull().default('READY'),
    parentConfirmationId: varchar('parent_confirmation_id', { length: 64 }),
    consumedOrderId: varchar('consumed_order_id', { length: 64 }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    consumedAt: timestamp('consumed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('idx_confirmations_user_active').on(t.userId, t.consumedAt, t.expiresAt)],
);

export const orders = pgTable(
  'orders',
  {
    id: varchar('id', { length: 64 }).primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    status: varchar('status', { length: 32 }).notNull(),
    totalInr: integer('total_inr').notNull(),
    etaMinutes: integer('eta_minutes').notNull(),
    deliveryAddress: text('delivery_address').notNull(),
    confirmationId: varchar('confirmation_id', { length: 64 }).notNull().unique(),
    nextTransitionAt: timestamp('next_transition_at', { withTimezone: true }),
    placedAt: timestamp('placed_at', { withTimezone: true }).notNull().defaultNow(),
    acceptedAt: timestamp('accepted_at', { withTimezone: true }),
    preparingAt: timestamp('preparing_at', { withTimezone: true }),
    outForDeliveryAt: timestamp('out_for_delivery_at', { withTimezone: true }),
    deliveredAt: timestamp('delivered_at', { withTimezone: true }),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
  },
  (t) => [
    index('idx_orders_user_placed').on(t.userId, t.placedAt),
    index('idx_orders_next_transition').on(t.nextTransitionAt),
  ],
);

export const orderItems = pgTable(
  'order_items',
  {
    id: uuid('id').primaryKey(),
    orderId: varchar('order_id', { length: 64 })
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    restaurantId: varchar('restaurant_id', { length: 16 }).notNull(),
    restaurantNameSnapshot: varchar('restaurant_name_snapshot', { length: 160 }).notNull(),
    dishId: varchar('dish_id', { length: 16 }).notNull(),
    dishNameSnapshot: varchar('dish_name_snapshot', { length: 180 }).notNull(),
    unitPriceInr: integer('unit_price_inr').notNull(),
    quantity: integer('quantity').notNull(),
  },
  (t) => [index('idx_order_items_order_id').on(t.orderId)],
);
