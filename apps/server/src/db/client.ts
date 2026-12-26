import { drizzle as drizzlePg, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { drizzle as drizzlePglite, type PgliteDatabase } from 'drizzle-orm/pglite';
import { Pool } from 'pg';
import * as schema from './schema.js';

export type AppDb = NodePgDatabase<typeof schema> | PgliteDatabase<typeof schema>;

export interface DatabaseHandle {
  readonly db: AppDb;
  readonly kind: 'postgres' | 'pglite';
  readonly pool?: Pool;
  readonly rawExec: (sqlText: string) => Promise<void>;
  readonly notify: (channel: string, payload: string) => Promise<void>;
  readonly subscribe: (
    channel: string,
    handler: (payload: string) => void,
  ) => Promise<() => Promise<void>>;
  readonly close: () => Promise<void>;
}

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY,
  email VARCHAR(255) NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  name VARCHAR(120) NOT NULL,
  diet VARCHAR(24) NOT NULL DEFAULT 'veg' CHECK (diet IN ('veg','jain','eggetarian','nonveg')),
  allergens JSONB NOT NULL DEFAULT '[]'::jsonb,
  city VARCHAR(64) NOT NULL DEFAULT 'Bengaluru',
  address TEXT NOT NULL,
  lat DOUBLE PRECISION NOT NULL,
  lng DOUBLE PRECISION NOT NULL,
  default_budget_inr INTEGER NOT NULL DEFAULT 500 CHECK (default_budget_inr > 0),
  is_eval_user BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_users_city ON users(city);

CREATE TABLE IF NOT EXISTS chat_sessions (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title VARCHAR(160) NOT NULL DEFAULT 'New Order Chat',
  pending_confirmation_id VARCHAR(64),
  pending_high_value_confirmation_id VARCHAR(64),
  awaiting_confirmation_mode VARCHAR(24) NOT NULL DEFAULT 'NONE',
  last_shown_dishes JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE chat_sessions ADD COLUMN IF NOT EXISTS awaiting_confirmation_mode VARCHAR(24) NOT NULL DEFAULT 'NONE';
ALTER TABLE chat_sessions ADD COLUMN IF NOT EXISTS last_shown_dishes JSONB NOT NULL DEFAULT '[]'::jsonb;
CREATE INDEX IF NOT EXISTS idx_chat_sessions_user_updated ON chat_sessions(user_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS chat_messages (
  id UUID PRIMARY KEY,
  session_id UUID NOT NULL REFERENCES chat_sessions(id) ON DELETE CASCADE,
  role VARCHAR(20) NOT NULL,
  content TEXT NOT NULL,
  tool_trace JSONB NOT NULL DEFAULT '[]'::jsonb,
  guardrail_events JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_chat_messages_session_created ON chat_messages(session_id, created_at ASC);

CREATE TABLE IF NOT EXISTS mcp_tokens (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  label VARCHAR(120) NOT NULL,
  token_type VARCHAR(24) NOT NULL DEFAULT 'short_jwt',
  secret_hash VARCHAR(128) NOT NULL UNIQUE,
  scopes JSONB NOT NULL DEFAULT '[]'::jsonb,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  last_used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_mcp_tokens_user_revoked ON mcp_tokens(user_id, revoked_at);

CREATE TABLE IF NOT EXISTS mcp_audit_logs (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_id UUID REFERENCES mcp_tokens(id) ON DELETE SET NULL,
  correlation_id VARCHAR(64) NOT NULL,
  tool_name VARCHAR(64) NOT NULL,
  args_summary JSONB NOT NULL DEFAULT '{}'::jsonb,
  outcome VARCHAR(32) NOT NULL,
  guardrail_code VARCHAR(64),
  latency_ms INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_mcp_audit_user_created ON mcp_audit_logs(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS restaurants (
  id VARCHAR(16) PRIMARY KEY,
  name VARCHAR(160) NOT NULL,
  city VARCHAR(64) NOT NULL,
  cuisine VARCHAR(64) NOT NULL,
  description TEXT NOT NULL,
  has_injection_detected BOOLEAN NOT NULL DEFAULT FALSE,
  lat DOUBLE PRECISION NOT NULL,
  lng DOUBLE PRECISION NOT NULL,
  rating DOUBLE PRECISION NOT NULL,
  open_hours VARCHAR(32) NOT NULL,
  is_open BOOLEAN NOT NULL DEFAULT TRUE,
  price_band INTEGER NOT NULL DEFAULT 2
);
CREATE INDEX IF NOT EXISTS idx_restaurants_city_open_cuisine ON restaurants(city, is_open, cuisine, rating DESC);

CREATE TABLE IF NOT EXISTS dishes (
  id VARCHAR(16) PRIMARY KEY,
  restaurant_id VARCHAR(16) NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  name VARCHAR(180) NOT NULL,
  veg_type VARCHAR(16) NOT NULL,
  jain_friendly BOOLEAN NOT NULL DEFAULT FALSE,
  spice_level INTEGER NOT NULL DEFAULT 2,
  allergens JSONB NOT NULL DEFAULT '[]'::jsonb,
  price_inr INTEGER NOT NULL,
  prep_minutes INTEGER NOT NULL,
  rating DOUBLE PRECISION NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_dishes_rest_veg_price ON dishes(restaurant_id, veg_type, price_inr);
CREATE INDEX IF NOT EXISTS idx_dishes_filter_combo ON dishes(veg_type, jain_friendly, price_inr, spice_level);
CREATE INDEX IF NOT EXISTS idx_dishes_allergens_gin ON dishes USING GIN (allergens);

CREATE TABLE IF NOT EXISTS carts (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  active_constraints JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS cart_items (
  id UUID PRIMARY KEY,
  cart_id UUID NOT NULL REFERENCES carts(id) ON DELETE CASCADE,
  restaurant_id VARCHAR(16) NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  dish_id VARCHAR(16) NOT NULL REFERENCES dishes(id) ON DELETE CASCADE,
  quantity INTEGER NOT NULL CHECK (quantity BETWEEN 1 AND 50),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_cart_items_cart_dish ON cart_items(cart_id, dish_id);

CREATE TABLE IF NOT EXISTS order_confirmations (
  id VARCHAR(64) PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  cart_hash VARCHAR(64) NOT NULL,
  total_inr INTEGER NOT NULL,
  delivery_address_snapshot TEXT NOT NULL,
  stage VARCHAR(32) NOT NULL DEFAULT 'READY',
  parent_confirmation_id VARCHAR(64),
  consumed_order_id VARCHAR(64),
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_confirmations_user_active ON order_confirmations(user_id, consumed_at, expires_at);

CREATE TABLE IF NOT EXISTS orders (
  id VARCHAR(64) PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status VARCHAR(32) NOT NULL,
  total_inr INTEGER NOT NULL,
  eta_minutes INTEGER NOT NULL,
  delivery_address TEXT NOT NULL,
  confirmation_id VARCHAR(64) NOT NULL UNIQUE,
  next_transition_at TIMESTAMPTZ,
  placed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  accepted_at TIMESTAMPTZ,
  preparing_at TIMESTAMPTZ,
  out_for_delivery_at TIMESTAMPTZ,
  delivered_at TIMESTAMPTZ,
  cancelled_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_orders_user_placed ON orders(user_id, placed_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_next_transition ON orders(next_transition_at) WHERE status NOT IN ('DELIVERED','CANCELLED');

CREATE TABLE IF NOT EXISTS order_items (
  id UUID PRIMARY KEY,
  order_id VARCHAR(64) NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  restaurant_id VARCHAR(16) NOT NULL,
  restaurant_name_snapshot VARCHAR(160) NOT NULL,
  dish_id VARCHAR(16) NOT NULL,
  dish_name_snapshot VARCHAR(180) NOT NULL,
  unit_price_inr INTEGER NOT NULL,
  quantity INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_order_items_order_id ON order_items(order_id);
`;

export async function createDatabase(databaseUrl: string): Promise<DatabaseHandle> {
  if (databaseUrl.startsWith('pglite://')) {
    const { PGlite } = await import('@electric-sql/pglite');
    const target = databaseUrl.replace(/^pglite:\/\//, '');
    const client = target === 'memory' ? new PGlite() : new PGlite(target);
    await client.waitReady;
    const db = drizzlePglite(client, { schema });
    const localListeners = new Map<string, Set<(payload: string) => void>>();

    return {
      db,
      kind: 'pglite',
      rawExec: async (sqlText) => {
        await client.exec(sqlText);
      },
      notify: async (channel, payload) => {
        const set = localListeners.get(channel);
        if (set) {
          for (const fn of set) fn(payload);
        }
      },
      subscribe: async (channel, handler) => {
        let set = localListeners.get(channel);
        if (!set) {
          set = new Set();
          localListeners.set(channel, set);
        }
        set.add(handler);
        return async () => {
          set?.delete(handler);
        };
      },
      close: async () => {
        await client.close();
      },
    };
  }

  const pool = new Pool({
    connectionString: databaseUrl,
    max: 20,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
    statement_timeout: 5_000,
  });
  const db = drizzlePg(pool, { schema });

  // Single dedicated LISTEN client per server process with in-process fan-out (H5)
  // Prevents N SSE subscribers from exhausting the 20-connection query pool!
  const pgListeners = new Map<string, Set<(payload: string) => void>>();
  let sharedListenClient: import('pg').PoolClient | null = null;
  let sharedListenPromise: Promise<import('pg').PoolClient> | null = null;

  async function getSharedListenClient(): Promise<import('pg').PoolClient> {
    if (sharedListenClient) return sharedListenClient;
    if (!sharedListenPromise) {
      sharedListenPromise = pool.connect().then((client) => {
        client.on('notification', (msg: { channel: string; payload?: string }) => {
          if (!msg.payload) return;
          const handlers = pgListeners.get(msg.channel);
          if (!handlers) return;
          for (const fn of handlers) {
            try {
              fn(msg.payload);
            } catch {
              // isolate subscriber errors
            }
          }
        });
        client.on('error', () => {
          sharedListenClient = null;
          sharedListenPromise = null;
        });
        sharedListenClient = client;
        return client;
      });
    }
    return sharedListenPromise;
  }

  return {
    db,
    kind: 'postgres',
    pool,
    rawExec: async (sqlText) => {
      await pool.query(sqlText);
    },
    notify: async (channel, payload) => {
      await pool.query('SELECT pg_notify($1, $2)', [channel, payload]);
    },
    subscribe: async (channel, handler) => {
      const safeChannel = channel.replace(/[^a-zA-Z0-9_]/g, '');
      const client = await getSharedListenClient();
      let set = pgListeners.get(safeChannel);
      const isFirst = !set || set.size === 0;
      if (!set) {
        set = new Set();
        pgListeners.set(safeChannel, set);
      }
      set.add(handler);
      if (isFirst) {
        await client.query(`LISTEN ${safeChannel}`);
      }
      return async () => {
        const current = pgListeners.get(safeChannel);
        if (!current) return;
        current.delete(handler);
        if (current.size === 0) {
          pgListeners.delete(safeChannel);
          if (sharedListenClient) {
            await sharedListenClient.query(`UNLISTEN ${safeChannel}`).catch(() => {});
          }
        }
      };
    },
    close: async () => {
      pgListeners.clear();
      if (sharedListenClient) {
        try {
          sharedListenClient.release();
        } catch {
          // ignore
        }
        sharedListenClient = null;
        sharedListenPromise = null;
      }
      await pool.end();
    },
  };
}

export async function ensureSchema(handle: DatabaseHandle): Promise<void> {
  await handle.rawExec(SCHEMA_SQL);
  // Enable pg_trgm trigram indexes on full Postgres when extension is available
  if (handle.kind === 'postgres') {
    try {
      await handle.rawExec(`
        CREATE EXTENSION IF NOT EXISTS pg_trgm;
        CREATE INDEX IF NOT EXISTS idx_restaurants_name_trgm ON restaurants USING GIN (name gin_trgm_ops);
        CREATE INDEX IF NOT EXISTS idx_dishes_name_trgm ON dishes USING GIN (name gin_trgm_ops);
      `);
    } catch {
      // Non-fatal if managed Postgres restricts CREATE EXTENSION
    }
  }
}
