import { randomBytes, randomUUID } from 'node:crypto';
import {
  AddToCartUseCase,
  CancelOrderUseCase,
  CITY_DEFAULTS,
  GetMenuUseCase,
  GetUserContextUseCase,
  normalizeAllergens,
  normalizeCity,
  normalizeDiet,
  PlaceOrderUseCase,
  PreviewOrderUseCase,
  SCOPE_PRESETS,
  SearchRestaurantsUseCase,
  SetCartConstraintsUseCase,
  TrackOrderUseCase,
  UpdateCartItemUseCase,
  ViewCartUseCase,
  type ClockPort,
  type IdGeneratorPort,
  type ScopePreset,
  type UserProfile,
} from '@twiggy/domain';
import { Hono } from 'hono';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import { cors } from 'hono/cors';
import { stream, streamSSE } from 'hono/streaming';
import { GenieAgentService } from './agent/genie-agent.js';
import { AuthAndVaultService } from './auth/vault-service.js';
import type { AppConfig } from './config.js';
import type { DatabaseHandle } from './db/client.js';
import {
  PostgresCartRepository,
  PostgresCatalogSearchAdapter,
  PostgresChatRepository,
  PostgresConfirmationRepository,
  PostgresOrderRepository,
  PostgresUserRepository,
  PostgresVaultRepository,
} from './db/repositories.js';
import { AppMetrics } from './infra/metrics.js';
import { SlidingWindowRateLimiter } from './infra/rate-limit.js';
import { getContextualSuggestions } from './infra/weather.js';
import { logger } from './logger.js';
import { createTwiggyMcpHandler } from './mcp/mcp-server.js';
import { DurableOrderSimulator, PostgresOrderEventBus } from './simulator/order-simulator.js';

export interface ServerBundle {
  readonly app: Hono;
  readonly simulator: DurableOrderSimulator;
  readonly authVault: AuthAndVaultService;
  readonly orders: PostgresOrderRepository;
  readonly metrics: AppMetrics;
  readonly close: () => Promise<void>;
}

const SESSION_COOKIE = 'twiggy_session';

export function createServerApp(config: AppConfig, dbHandle: DatabaseHandle): ServerBundle {
  const users = new PostgresUserRepository(dbHandle);
  const catalog = new PostgresCatalogSearchAdapter(dbHandle);
  const carts = new PostgresCartRepository(dbHandle);
  const confirmations = new PostgresConfirmationRepository(dbHandle);
  const orders = new PostgresOrderRepository(dbHandle);
  const vault = new PostgresVaultRepository(dbHandle);
  const chats = new PostgresChatRepository(dbHandle);
  const eventBus = new PostgresOrderEventBus(dbHandle);
  const metrics = new AppMetrics();

  const clock: ClockPort = { now: () => new Date() };
  const ids: IdGeneratorPort = {
    generateConfirmationId: (prefix = 'conf') =>
      `${prefix}_${randomBytes(9).toString('base64url')}`,
    generateOrderId: () => `ORD-${randomBytes(4).toString('hex').toUpperCase()}`,
  };

  const authVault = new AuthAndVaultService(config.jwtSecret, users, vault);
  const simulator = new DurableOrderSimulator(orders, eventBus, 2_000);

  const searchUseCase = new SearchRestaurantsUseCase(catalog, carts);
  const getMenuUseCase = new GetMenuUseCase(catalog, carts);
  const viewCartUseCase = new ViewCartUseCase(carts, catalog);
  const addToCartUseCase = new AddToCartUseCase(carts, catalog);
  const updateCartItemUseCase = new UpdateCartItemUseCase(carts, catalog);
  const setConstraintsUseCase = new SetCartConstraintsUseCase(carts, catalog);
  const previewOrderUseCase = new PreviewOrderUseCase(carts, catalog, confirmations, clock, ids);
  const placeOrderUseCase = new PlaceOrderUseCase(orders, catalog, clock, ids, eventBus);
  const trackOrderUseCase = new TrackOrderUseCase(orders);
  const cancelOrderUseCase = new CancelOrderUseCase(orders, clock, eventBus);
  const userContextUseCase = new GetUserContextUseCase(orders);

  const mcpHandler = createTwiggyMcpHandler({
    catalog,
    carts,
    confirmations,
    orders,
    vault,
    eventBus,
    clock,
    ids,
    metrics,
  });

  const ipLimiter = new SlidingWindowRateLimiter(300, 60_000);
  const mcpTokenLimiter = new SlidingWindowRateLimiter(120, 60_000);
  const chatLimiter = new SlidingWindowRateLimiter(40, 60_000);

  const app = new Hono();

  // CORS (supports local Next.js + configured production origin)
  const allowedOrigins = new Set(
    config.corsOrigin
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  );
  app.use(
    '*',
    cors({
      origin: (origin) => {
        if (!origin) return '*';
        if (allowedOrigins.has('*') || allowedOrigins.has(origin)) return origin;
        if (origin.startsWith('http://localhost:') || origin.startsWith('http://127.0.0.1:')) {
          return origin;
        }
        return '';
      },
      credentials: true,
      allowHeaders: [
        'Content-Type',
        'Authorization',
        'Accept',
        'MCP-Protocol-Version',
        'Mcp-Session-Id',
        'Last-Event-ID',
      ],
      allowMethods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
      exposeHeaders: ['Mcp-Session-Id', 'MCP-Protocol-Version'],
    }),
  );

  // Request correlation ID + metrics
  app.use('*', async (c, next) => {
    metrics.recordHttpRequest();
    const corrId = c.req.header('x-request-id') ?? randomUUID();
    c.header('x-request-id', corrId);
    await next();
  });

  // Helper: resolve authenticated user from Cookie OR Bearer JWT
  async function resolveUser(c: any): Promise<UserProfile | null> {
    const authHeader = c.req.header('authorization');
    if (authHeader?.toLowerCase().startsWith('bearer ')) {
      const token = authHeader.slice(7).trim();
      const verifiedMcp = await authVault.verifyMcpBearerToken(token);
      if (verifiedMcp) return verifiedMcp.user;
      const verifiedWeb = await authVault.verifyWebSession(token);
      if (verifiedWeb) return verifiedWeb;
    }
    const cookieToken = getCookie(c, SESSION_COOKIE);
    if (cookieToken) {
      return authVault.verifyWebSession(cookieToken);
    }
    return null;
  }

  // =========================================================================
  // Health & Observability
  // =========================================================================
  app.get('/health', (c) =>
    c.json({ status: 'ok', service: 'twiggy-genie-server', version: '1.1.0' }),
  );

  app.get('/ready', async (c) => {
    try {
      await dbHandle.rawExec('SELECT 1');
      return c.json({ status: 'ready', db: dbHandle.kind });
    } catch {
      return c.json({ status: 'not_ready' }, 503);
    }
  });

  app.get('/metrics', (c) => {
    c.header('Content-Type', 'text/plain; version=0.0.4');
    return c.text(metrics.renderPrometheus());
  });

  // =========================================================================
  // REQUIRED JUDGE CONTRACT: POST /api/eval/token
  // =========================================================================
  app.post('/api/eval/token', async (c) => {
    try {
      const body = (await c.req.json().catch(() => ({}))) as {
        diet?: string;
        allergens?: string[];
        city?: string;
        budget?: number;
      };
      const provisioned = await authVault.provisionEvalUserAndToken({
        diet: body.diet,
        allergens: Array.isArray(body.allergens) ? body.allergens : [],
        city: body.city,
        budget: typeof body.budget === 'number' ? body.budget : undefined,
      });
      return c.json({
        token: provisioned.token,
        user: {
          id: provisioned.user.id,
          city: provisioned.user.city,
          diet: provisioned.user.diet,
          allergens: provisioned.user.allergens,
          budget: provisioned.user.defaultBudgetInr,
        },
      });
    } catch (err) {
      return c.json(
        {
          error: 'INVALID_PROFILE',
          message: err instanceof Error ? err.message : 'Invalid eval profile.',
        },
        400,
      );
    }
  });

  // =========================================================================
  // Auth (M1)
  // =========================================================================
  app.post('/api/auth/signup', async (c) => {
    try {
      const body = (await c.req.json()) as {
        email?: string;
        password?: string;
        name?: string;
        diet?: string;
        allergens?: string[];
        city?: string;
        address?: string;
        defaultBudgetInr?: number;
      };
      if (!body.email || !body.password || body.password.length < 6 || !body.name) {
        return c.json(
          { error: 'INVALID_INPUT', message: 'Name, email, and password (min 6 chars) are required.' },
          400,
        );
      }
      const { user, sessionToken } = await authVault.signup({
        email: body.email,
        password: body.password,
        name: body.name,
        diet: body.diet,
        allergens: body.allergens,
        city: body.city,
        address: body.address,
        defaultBudgetInr: body.defaultBudgetInr,
      });
      setCookie(c, SESSION_COOKIE, sessionToken, {
        httpOnly: true,
        sameSite: 'Lax',
        secure: config.nodeEnv === 'production',
        path: '/',
        maxAge: 7 * 24 * 3600,
      });
      return c.json({ user, sessionToken }, 201);
    } catch (err) {
      if (err instanceof Error && err.message === 'EMAIL_ALREADY_EXISTS') {
        return c.json({ error: 'EMAIL_EXISTS', message: 'An account with this email already exists.' }, 409);
      }
      return c.json(
        { error: 'SIGNUP_FAILED', message: err instanceof Error ? err.message : 'Signup failed.' },
        400,
      );
    }
  });

  app.post('/api/auth/login', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { email?: string; password?: string };
    if (!body.email || !body.password) {
      return c.json({ error: 'INVALID_INPUT', message: 'Email and password are required.' }, 400);
    }
    const res = await authVault.login(body.email, body.password);
    if (!res) {
      return c.json({ error: 'INVALID_CREDENTIALS', message: 'Invalid email or password.' }, 401);
    }
    setCookie(c, SESSION_COOKIE, res.sessionToken, {
      httpOnly: true,
      sameSite: 'Lax',
      secure: config.nodeEnv === 'production',
      path: '/',
      maxAge: 7 * 24 * 3600,
    });
    return c.json({ user: res.user, sessionToken: res.sessionToken });
  });

  app.post('/api/auth/logout', (c) => {
    deleteCookie(c, SESSION_COOKIE, { path: '/' });
    return c.json({ ok: true });
  });

  app.get('/api/auth/me', async (c) => {
    const user = await resolveUser(c);
    if (!user) return c.json({ error: 'UNAUTHORIZED' }, 401);
    return c.json({ user });
  });

  // =========================================================================
  // Profile, Preference Memory (G2), & Weather/Time Suggestions (Bonus)
  // =========================================================================
  app.get('/api/profile', async (c) => {
    const user = await resolveUser(c);
    if (!user) return c.json({ error: 'UNAUTHORIZED' }, 401);
    const ctx = await userContextUseCase.execute(user);
    return c.json(ctx.ok ? ctx.data : { profile: user });
  });

  app.patch('/api/profile', async (c) => {
    const user = await resolveUser(c);
    if (!user) return c.json({ error: 'UNAUTHORIZED' }, 401);
    try {
      const body = (await c.req.json()) as {
        name?: string;
        diet?: string;
        allergens?: string[];
        city?: string;
        address?: string;
        defaultBudgetInr?: number;
      };
      const patch: Record<string, unknown> = {};
      if (body.name !== undefined && body.name.trim()) patch.name = body.name.trim();
      if (body.diet !== undefined) patch.diet = normalizeDiet(body.diet);
      if (body.allergens !== undefined) patch.allergens = normalizeAllergens(body.allergens);
      if (body.city !== undefined) {
        const nextCity = normalizeCity(body.city);
        patch.city = nextCity;
        patch.lat = CITY_DEFAULTS[nextCity].lat;
        patch.lng = CITY_DEFAULTS[nextCity].lng;
        if (!body.address) patch.address = CITY_DEFAULTS[nextCity].address;
      }
      if (body.address !== undefined && body.address.trim()) patch.address = body.address.trim();
      if (typeof body.defaultBudgetInr === 'number' && body.defaultBudgetInr >= 50) {
        patch.defaultBudgetInr = Math.round(body.defaultBudgetInr);
      }

      const updated = await users.updateProfile(user.id, patch as any);
      return c.json({ user: updated });
    } catch (err) {
      return c.json(
        { error: 'INVALID_INPUT', message: err instanceof Error ? err.message : 'Invalid profile update.' },
        400,
      );
    }
  });

  app.get('/api/context/suggestions', async (c) => {
    const user = await resolveUser(c);
    if (!user) return c.json({ error: 'UNAUTHORIZED' }, 401);
    const [suggestions, ctx] = await Promise.all([
      getContextualSuggestions(user.city),
      userContextUseCase.execute(user),
    ]);
    return c.json({
      suggestions,
      preferences: ctx.ok ? ctx.data.preferences : null,
    });
  });

  // =========================================================================
  // MCP Token Vault (Short-Lived Scoped Tokens, Exchange, Instant Revoke, Audit)
  // =========================================================================
  app.post('/api/vault/tokens', async (c) => {
    const user = await resolveUser(c);
    if (!user) return c.json({ error: 'UNAUTHORIZED' }, 401);
    const body = (await c.req.json().catch(() => ({}))) as {
      label?: string;
      preset?: ScopePreset;
      ttlSeconds?: number;
      tokenType?: 'short_jwt' | 'vault_key';
    };
    const preset: ScopePreset =
      body.preset && body.preset in SCOPE_PRESETS ? body.preset : 'full';
    const minted = await authVault.mintMcpToken({
      userId: user.id,
      label: body.label || `MCP Token (${preset})`,
      preset,
      ttlSeconds: body.ttlSeconds ?? 900, // 15 min default short-lived token!
      tokenType: body.tokenType ?? 'short_jwt',
    });
    return c.json(
      {
        tokenId: minted.tokenId,
        token: minted.token,
        tokenType: minted.tokenType,
        scopes: minted.scopes,
        expiresAt: minted.expiresAt.toISOString(),
        mcpEndpoint: `${config.publicBaseUrl}/mcp`,
      },
      201,
    );
  });

  app.get('/api/vault/tokens', async (c) => {
    const user = await resolveUser(c);
    if (!user) return c.json({ error: 'UNAUTHORIZED' }, 401);
    const list = await vault.listForUser(user.id);
    return c.json({ tokens: list, mcpEndpoint: `${config.publicBaseUrl}/mcp` });
  });

  app.delete('/api/vault/tokens/:id', async (c) => {
    const user = await resolveUser(c);
    if (!user) return c.json({ error: 'UNAUTHORIZED' }, 401);
    const revoked = await vault.revokeToken(c.req.param('id'), user.id);
    if (!revoked) return c.json({ error: 'NOT_FOUND', message: 'Token not found or already revoked.' }, 404);
    return c.json({ ok: true, revoked: true });
  });

  app.post('/api/vault/exchange', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      vaultKey?: string;
      ttlSeconds?: number;
    };
    if (!body.vaultKey) {
      return c.json({ error: 'INVALID_INPUT', message: 'vaultKey is required.' }, 400);
    }
    const exchanged = await authVault.exchangeVaultKeyForShortJwt(
      body.vaultKey,
      Math.min(Math.max(body.ttlSeconds ?? 900, 60), 3600),
    );
    if (!exchanged) {
      return c.json({ error: 'INVALID_VAULT_KEY', message: 'Vault key is invalid, revoked, or expired.' }, 401);
    }
    return c.json(exchanged);
  });

  app.get('/api/vault/audit', async (c) => {
    const user = await resolveUser(c);
    if (!user) return c.json({ error: 'UNAUTHORIZED' }, 401);
    const logs = await vault.listAuditLogs(user.id, 60);
    return c.json({ logs });
  });

  // =========================================================================
  // Commerce REST API (M2 — Same Domain Core & Guardrails as MCP)
  // =========================================================================
  app.get('/api/restaurants', async (c) => {
    const user = await resolveUser(c);
    if (!user) return c.json({ error: 'UNAUTHORIZED' }, 401);
    const q = c.req.query();
    const res = await searchUseCase.execute(user, {
      city: q.city,
      cuisine: q.cuisine,
      query: q.query,
      vegOnly: q.vegOnly === 'true',
      jainOnly: q.jainOnly === 'true',
      maxPrice: q.maxPrice ? Number(q.maxPrice) : undefined,
      minRating: q.minRating ? Number(q.minRating) : undefined,
      maxEtaMinutes: q.maxEtaMinutes ? Number(q.maxEtaMinutes) : undefined,
      minSpice: q.minSpice ? Number(q.minSpice) : undefined,
      maxSpice: q.maxSpice ? Number(q.maxSpice) : undefined,
      onlyOpen: q.onlyOpen !== 'false',
      limit: q.limit ? Number(q.limit) : undefined,
    });
    return res.ok ? c.json(res.data) : c.json(res, 400);
  });

  app.get('/api/restaurants/:id/menu', async (c) => {
    const user = await resolveUser(c);
    if (!user) return c.json({ error: 'UNAUTHORIZED' }, 401);
    const q = c.req.query();
    const res = await getMenuUseCase.execute(user, {
      restaurantId: c.req.param('id'),
      search: q.search,
      maxPrice: q.maxPrice ? Number(q.maxPrice) : undefined,
      minSpice: q.minSpice ? Number(q.minSpice) : undefined,
      maxSpice: q.maxSpice ? Number(q.maxSpice) : undefined,
      onlySafe: q.onlySafe === 'true',
    });
    return res.ok ? c.json(res.data) : c.json(res, res.errorCode === 'NOT_FOUND' ? 404 : 400);
  });

  app.get('/api/cart', async (c) => {
    const user = await resolveUser(c);
    if (!user) return c.json({ error: 'UNAUTHORIZED' }, 401);
    const res = await viewCartUseCase.execute(user);
    return res.ok ? c.json(res.data) : c.json(res, 400);
  });

  app.post('/api/cart/items', async (c) => {
    const user = await resolveUser(c);
    if (!user) return c.json({ error: 'UNAUTHORIZED' }, 401);
    const body = (await c.req.json().catch(() => ({}))) as { dishId?: string; quantity?: number };
    if (!body.dishId) return c.json({ ok: false, errorCode: 'INVALID_INPUT', message: 'dishId required.' }, 400);
    const res = await addToCartUseCase.execute(user, {
      dishId: body.dishId,
      quantity: body.quantity,
    });
    return res.ok ? c.json(res.data) : c.json(res, 422);
  });

  app.patch('/api/cart/items/:dishId', async (c) => {
    const user = await resolveUser(c);
    if (!user) return c.json({ error: 'UNAUTHORIZED' }, 401);
    const body = (await c.req.json().catch(() => ({}))) as { quantity?: number };
    if (typeof body.quantity !== 'number') {
      return c.json({ ok: false, errorCode: 'INVALID_INPUT', message: 'quantity number required.' }, 400);
    }
    const res = await updateCartItemUseCase.execute(user, {
      dishId: c.req.param('dishId'),
      quantity: body.quantity,
    });
    return res.ok ? c.json(res.data) : c.json(res, 422);
  });

  app.delete('/api/cart/items/:dishId', async (c) => {
    const user = await resolveUser(c);
    if (!user) return c.json({ error: 'UNAUTHORIZED' }, 401);
    const res = await updateCartItemUseCase.execute(user, {
      dishId: c.req.param('dishId'),
      quantity: 0,
    });
    return res.ok ? c.json(res.data) : c.json(res, 400);
  });

  app.post('/api/cart/constraints', async (c) => {
    const user = await resolveUser(c);
    if (!user) return c.json({ error: 'UNAUTHORIZED' }, 401);
    const body = (await c.req.json().catch(() => ({}))) as Record<string, any>;
    const res = await setConstraintsUseCase.execute(user, {
      maxTotalInr: body.maxTotalInr,
      maxEtaMinutes: body.maxEtaMinutes,
      extraAllergens: body.extraAllergens,
      minSpice: body.minSpice,
      maxSpice: body.maxSpice,
      clear: Boolean(body.clear),
    });
    return res.ok ? c.json(res.data) : c.json(res, 400);
  });

  app.post('/api/orders/preview', async (c) => {
    const user = await resolveUser(c);
    if (!user) return c.json({ error: 'UNAUTHORIZED' }, 401);
    const body = (await c.req.json().catch(() => ({}))) as {
      acknowledgeHighValueConfirmationId?: string;
    };
    const res = await previewOrderUseCase.execute(user, {
      acknowledgeHighValueConfirmationId: body.acknowledgeHighValueConfirmationId,
    });
    return res.ok ? c.json(res.data) : c.json(res, 422);
  });

  app.post('/api/orders', async (c) => {
    const user = await resolveUser(c);
    if (!user) return c.json({ error: 'UNAUTHORIZED' }, 401);
    const body = (await c.req.json().catch(() => ({}))) as { confirmationId?: string };
    const res = await placeOrderUseCase.execute(user, {
      confirmationId: body.confirmationId ?? '',
    });
    return res.ok ? c.json(res.data, res.data.idempotentReplay ? 200 : 201) : c.json(res, 422);
  });

  app.get('/api/orders', async (c) => {
    const user = await resolveUser(c);
    if (!user) return c.json({ error: 'UNAUTHORIZED' }, 401);
    const list = await orders.listOrdersForUser(user.id, 30);
    return c.json({ orders: list });
  });

  app.get('/api/orders/:id', async (c) => {
    const user = await resolveUser(c);
    if (!user) return c.json({ error: 'UNAUTHORIZED' }, 401);
    const res = await trackOrderUseCase.execute(user, { orderId: c.req.param('id') });
    return res.ok ? c.json(res.data) : c.json(res, 404);
  });

  app.post('/api/orders/:id/cancel', async (c) => {
    const user = await resolveUser(c);
    if (!user) return c.json({ error: 'UNAUTHORIZED' }, 401);
    const body = (await c.req.json().catch(() => ({}))) as { reason?: string };
    const res = await cancelOrderUseCase.execute(user, {
      orderId: c.req.param('id'),
      reason: body.reason,
    });
    return res.ok ? c.json(res.data) : c.json(res, res.errorCode === 'NOT_FOUND' ? 404 : 409);
  });

  app.post('/api/orders/:id/advance', async (c) => {
    const user = await resolveUser(c);
    if (!user) return c.json({ error: 'UNAUTHORIZED' }, 401);
    const updated = await simulator.advanceOrderManually(c.req.param('id'), user.id);
    if (!updated) {
      return c.json({ error: 'CANNOT_ADVANCE', message: 'Order not found or already in terminal state.' }, 409);
    }
    return c.json({ order: updated });
  });

  // Live Order Tracking SSE (G3 — Backed by PostgreSQL LISTEN/NOTIFY)
  app.get('/api/orders/:id/stream', async (c) => {
    const user = await resolveUser(c);
    if (!user) return c.json({ error: 'UNAUTHORIZED' }, 401);
    const orderId = c.req.param('id');
    const existing = await orders.getOrderByIdForUser(orderId, user.id);
    if (!existing) return c.json({ error: 'NOT_FOUND' }, 404);

    return streamSSE(c, async (sseStream) => {
      await sseStream.writeSSE({
        event: 'status',
        data: JSON.stringify({
          orderId: existing.id,
          status: existing.status,
          etaMinutes: existing.etaMinutes,
          updatedAt: new Date().toISOString(),
        }),
      });

      if (existing.status === 'DELIVERED' || existing.status === 'CANCELLED') {
        return;
      }

      let closed = false;
      const unsub = await eventBus.subscribeOrderStatus((ev) => {
        if (closed || ev.orderId !== orderId || ev.userId !== user.id) return;
        void sseStream.writeSSE({
          event: 'status',
          data: JSON.stringify(ev),
        });
      });

      const keepAlive = setInterval(() => {
        if (!closed) {
          void sseStream.writeSSE({ event: 'ping', data: '{}' });
        }
      }, 15_000);

      await new Promise<void>((resolve) => {
        sseStream.onAbort(() => {
          closed = true;
          clearInterval(keepAlive);
          void unsub().finally(resolve);
        });
      });
    });
  });

  // =========================================================================
  // STATELESS REMOTE MCP SERVER (PART 3 — MCP SDK v2 createMcpHandler)
  // =========================================================================
  async function handleAuthedMcpRequest(rawRequest: Request): Promise<Response> {
    const ip = rawRequest.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'local';
    const ipCheck = ipLimiter.check(ip);
    if (!ipCheck.allowed) {
      return new Response(
        JSON.stringify({ error: 'RATE_LIMITED', message: 'Too many requests.' }),
        {
          status: 429,
          headers: {
            'Content-Type': 'application/json',
            'Retry-After': String(ipCheck.retryAfterSeconds),
          },
        },
      );
    }

    const authHeader = rawRequest.headers.get('authorization');
    if (!authHeader?.toLowerCase().startsWith('bearer ')) {
      return new Response(
        JSON.stringify({
          error: 'UNAUTHORIZED',
          message: 'Missing Authorization: Bearer <token> header.',
        }),
        {
          status: 401,
          headers: {
            'Content-Type': 'application/json',
            'WWW-Authenticate': 'Bearer realm="twiggy-genie-mcp"',
          },
        },
      );
    }

    const rawToken = authHeader.slice(7).trim();
    const verified = await authVault.verifyMcpBearerToken(rawToken);
    if (!verified) {
      return new Response(
        JSON.stringify({
          error: 'TOKEN_INVALID_OR_REVOKED',
          message: 'Bearer token is invalid, expired, or has been revoked in the MCP Token Vault.',
        }),
        {
          status: 401,
          headers: {
            'Content-Type': 'application/json',
            'WWW-Authenticate': 'Bearer realm="twiggy-genie-mcp", error="invalid_token"',
          },
        },
      );
    }

    const tokenCheck = mcpTokenLimiter.check(verified.tokenId);
    if (!tokenCheck.allowed) {
      return new Response(
        JSON.stringify({ error: 'RATE_LIMITED', message: 'Token rate limit exceeded.' }),
        {
          status: 429,
          headers: {
            'Content-Type': 'application/json',
            'Retry-After': String(tokenCheck.retryAfterSeconds),
          },
        },
      );
    }

    const correlationId = rawRequest.headers.get('x-request-id') ?? randomUUID();

    return mcpHandler.fetch(rawRequest, {
      authInfo: {
        token: rawToken,
        clientId: verified.tokenId,
        scopes: [...verified.scopes],
        expiresAt: verified.expiresAt,
        extra: { verified, correlationId },
      },
    });
  }

  app.all('/mcp', async (c) => handleAuthedMcpRequest(c.req.raw));

  // =========================================================================
  // GENIE STREAMING AGENT & PERSISTED CHAT HISTORY (PART 1 — M4 + G1)
  // =========================================================================
  const genieAgent = new GenieAgentService(config, chats, handleAuthedMcpRequest);

  app.get('/api/chat/sessions', async (c) => {
    const user = await resolveUser(c);
    if (!user) return c.json({ error: 'UNAUTHORIZED' }, 401);
    const sessions = await chats.listSessionsForUser(user.id, 25);
    return c.json({ sessions });
  });

  app.post('/api/chat/sessions', async (c) => {
    const user = await resolveUser(c);
    if (!user) return c.json({ error: 'UNAUTHORIZED' }, 401);
    const body = (await c.req.json().catch(() => ({}))) as { title?: string };
    const session = await chats.createSession(user.id, body.title?.trim() || 'New Order Chat');
    return c.json({ session }, 201);
  });

  app.get('/api/chat/sessions/:id/messages', async (c) => {
    const user = await resolveUser(c);
    if (!user) return c.json({ error: 'UNAUTHORIZED' }, 401);
    const session = await chats.getSessionForUser(c.req.param('id'), user.id);
    if (!session) return c.json({ error: 'NOT_FOUND' }, 404);
    const messages = await chats.listMessages(session.id, 100);
    return c.json({ session, messages });
  });

  app.post('/api/chat', async (c) => {
    const user = await resolveUser(c);
    if (!user) return c.json({ error: 'UNAUTHORIZED' }, 401);

    const limitCheck = chatLimiter.check(user.id);
    if (!limitCheck.allowed) {
      return c.json(
        { error: 'RATE_LIMITED', message: 'Chat rate limit exceeded. Please wait a moment.' },
        429,
      );
    }

    const body = (await c.req.json().catch(() => ({}))) as {
      sessionId?: string;
      message?: string;
      stream?: boolean;
      explicitUiAction?: 'CONFIRM_ORDER' | 'CONFIRM_HIGH_VALUE_ORDER';
    };

    if (!body.message || !body.message.trim()) {
      return c.json({ error: 'INVALID_INPUT', message: 'message is required.' }, 400);
    }

    // Mint an ephemeral 5-minute MCP JWT for Genie's internal MCP client (or reuse caller's valid MCP token)
    let mcpBearer: string;
    const authHeader = c.req.header('authorization');
    if (authHeader?.toLowerCase().startsWith('bearer ')) {
      const candidate = authHeader.slice(7).trim();
      const verifiedMcp = await authVault.verifyMcpBearerToken(candidate);
      if (verifiedMcp) {
        mcpBearer = candidate;
      } else {
        const minted = await authVault.mintMcpToken({
          userId: user.id,
          label: 'Genie Ephemeral Turn Token',
          preset: 'full',
          ttlSeconds: 300,
        });
        mcpBearer = minted.token;
      }
    } else {
      const minted = await authVault.mintMcpToken({
        userId: user.id,
        label: 'Genie Ephemeral Turn Token',
        preset: 'full',
        ttlSeconds: 300,
      });
      mcpBearer = minted.token;
    }

    if (body.stream === false) {
      const result = await genieAgent.runTurn({
        user,
        bearerToken: mcpBearer,
        sessionId: body.sessionId,
        message: body.message.trim(),
        explicitUiAction: body.explicitUiAction,
      });
      return c.json(result);
    }

    // Stream NDJSON events (tool_call, tool_result, guardrail, token, done) for G1 live UI
    c.header('Content-Type', 'application/x-ndjson; charset=utf-8');
    c.header('Cache-Control', 'no-cache');
    return stream(c, async (out) => {
      try {
        await genieAgent.runTurn({
          user,
          bearerToken: mcpBearer,
          sessionId: body.sessionId,
          message: body.message!.trim(),
          explicitUiAction: body.explicitUiAction,
          onEvent: (ev) => {
            void out.write(`${JSON.stringify(ev)}\n`);
          },
        });
      } catch (err) {
        logger.error({ err }, 'Genie chat stream error');
        await out.write(
          `${JSON.stringify({
            type: 'error',
            message: 'Genie ran into a temporary issue. Please try again.',
          })}\n`,
        );
      }
    });
  });

  return {
    app,
    simulator,
    authVault,
    orders,
    metrics,
    close: async () => {
      simulator.stop();
      await mcpHandler.close();
      await dbHandle.close();
    },
  };
}
