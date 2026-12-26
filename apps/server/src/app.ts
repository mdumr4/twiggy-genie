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
  SearchDishesUseCase,
  SearchRestaurantsUseCase,
  SetCartConstraintsUseCase,
  TrackOrderUseCase,
  UpdateCartItemUseCase,
  ViewCartUseCase,
  type ClockPort,
  type IdGeneratorPort,
  type McpScope,
  type ScopePreset,
  type UserProfile,
} from '@twiggy/domain';
import { GenieOrchestrator } from '@twiggy/genie-agent';
import { createTwiggyMcpHandler } from '@twiggy/mcp-server';
import { Hono } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { cors } from 'hono/cors';
import { stream, streamSSE } from 'hono/streaming';
import * as z from 'zod';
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
import {
  ALLOWED_LIVE_TOOL_NAMES,
  createGeminiLiveSession,
  executeLiveToolViaMcp,
} from './live/gemini-live-service.js';
import { DurableOrderSimulator, PostgresOrderEventBus } from './simulator/order-simulator.js';

export interface ServerBundle {
  readonly app: Hono;
  readonly simulator: DurableOrderSimulator;
  readonly authVault: AuthAndVaultService;
  readonly orders: PostgresOrderRepository;
  readonly metrics: AppMetrics;
  readonly close: () => Promise<void>;
}

interface ResolvedAuth {
  readonly user: UserProfile;
  readonly kind: 'web_session' | 'mcp_token';
  readonly scopes: readonly string[] | 'ALL';
  readonly rawMcpToken?: string;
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

  const searchRestaurantsUseCase = new SearchRestaurantsUseCase(catalog, carts);
  const searchDishesUseCase = new SearchDishesUseCase(catalog, carts);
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
    audit: vault,
    eventBus,
    clock,
    ids,
    metrics,
  });

  const ipLimiter = new SlidingWindowRateLimiter(300, 60_000);
  const mcpTokenLimiter = new SlidingWindowRateLimiter(120, 60_000);
  const chatLimiter = new SlidingWindowRateLimiter(40, 60_000);
  const authLimiter = new SlidingWindowRateLimiter(30, 60_000);
  const evalTokenLimiter = new SlidingWindowRateLimiter(120, 60_000);

  const CartConstraintsBodySchema = z.object({
    maxTotalInr: z.number().finite().positive().max(100_000).optional(),
    maxEtaMinutes: z.number().finite().positive().max(300).optional(),
    extraAllergens: z.array(z.string().min(1).max(40)).max(20).optional(),
    dietOverride: z.enum(['veg', 'jain', 'eggetarian', 'nonveg']).optional(),
    clear: z.boolean().optional(),
  });

  const parseFinitePositive = (raw: string | undefined): number | undefined => {
    if (raw === undefined || raw.trim() === '') return undefined;
    const num = Number(raw);
    return Number.isFinite(num) && num >= 0 ? num : undefined;
  };

  const clientIp = (c: any): string =>
    c.req.header('fly-client-ip') ??
    c.req.header('x-real-ip') ??
    c.req.header('x-forwarded-for')?.split(',')[0]?.trim() ??
    'local';

  const app = new Hono();

  const allowedOrigins = new Set(
    config.corsOrigin
      .split(',')
      .map((s) => s.trim().replace(/\/+$/, ''))
      .filter(Boolean),
  );
  app.use(
    '*',
    cors({
      origin: (origin) => {
        if (!origin) return '*';
        const normalizedOrigin = origin.replace(/\/+$/, '');
        if (allowedOrigins.has('*') || allowedOrigins.has(normalizedOrigin)) return origin;
        if (
          config.nodeEnv !== 'production' &&
          (origin.startsWith('http://localhost:') || origin.startsWith('http://127.0.0.1:'))
        ) {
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

  app.use('*', async (c, next) => {
    metrics.recordHttpRequest();
    const corrId = c.req.header('x-request-id') ?? randomUUID();
    c.header('x-request-id', corrId);
    await next();
  });

  // =========================================================================
  // STRICT AUTH & LEAST-PRIVILEGE REST SCOPE GUARDS (Security Fix)
  // =========================================================================
  async function resolveAuth(c: any): Promise<ResolvedAuth | null> {
    const authHeader = c.req.header('authorization');
    if (authHeader?.toLowerCase().startsWith('bearer ')) {
      const token = authHeader.slice(7).trim();
      const verifiedWeb = await authVault.verifyWebSession(token);
      if (verifiedWeb) {
        return { user: verifiedWeb, kind: 'web_session', scopes: 'ALL' };
      }
      const verifiedMcp = await authVault.verifyMcpBearerToken(token);
      if (verifiedMcp) {
        return {
          user: verifiedMcp.user,
          kind: 'mcp_token',
          scopes: verifiedMcp.scopes,
          rawMcpToken: token,
        };
      }
    }
    const cookieToken = getCookie(c, SESSION_COOKIE);
    if (cookieToken) {
      const verifiedWeb = await authVault.verifyWebSession(cookieToken);
      if (verifiedWeb) {
        return { user: verifiedWeb, kind: 'web_session', scopes: 'ALL' };
      }
    }
    return null;
  }

  /**
   * Vault management & Profile editing MUST NEVER be accessible via an MCP Bearer token!
   * Prevents a browse/cart/full MCP token from escalating privileges or altering allergens/address.
   */
  async function requireWebSession(c: any): Promise<UserProfile | Response> {
    const auth = await resolveAuth(c);
    if (!auth) return c.json({ error: 'UNAUTHORIZED' }, 401);
    if (auth.kind !== 'web_session') {
      return c.json(
        {
          error: 'WEB_SESSION_REQUIRED',
          message: 'MCP Bearer tokens cannot access account profile mutations or the MCP Token Vault.',
        },
        403,
      );
    }
    return auth.user;
  }

  /**
   * Commerce REST endpoints enforce the EXACT same least-privilege scopes as /mcp
   * whenever an MCP Bearer token is presented.
   */
  async function requireCommerceScope(
    c: any,
    requiredScope: McpScope,
  ): Promise<ResolvedAuth | Response> {
    const auth = await resolveAuth(c);
    if (!auth) return c.json({ error: 'UNAUTHORIZED' }, 401);
    if (auth.scopes !== 'ALL' && !auth.scopes.includes(requiredScope)) {
      return c.json(
        {
          error: 'SCOPE_DENIED',
          message: `Token lacks required scope "${requiredScope}" for this endpoint.`,
        },
        403,
      );
    }
    return auth;
  }

  // =========================================================================
  // Health & Observability
  // =========================================================================
  app.get('/health', (c) =>
    c.json({ status: 'ok', service: 'twiggy-genie-server', version: '1.2.0' }),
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
    const rl = evalTokenLimiter.check(clientIp(c));
    if (!rl.allowed) {
      return c.json({ error: 'RATE_LIMITED', message: 'Too many eval token requests.' }, 429);
    }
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
    const rl = authLimiter.check(clientIp(c));
    if (!rl.allowed) {
      return c.json({ error: 'RATE_LIMITED', message: 'Too many auth requests. Try again shortly.' }, 429);
    }
    try {
      const body = (await c.req.json()) as {
        email?: string;
        password?: string;
        name?: string;
        diet?: string;
        allergens?: string[];
        city?: string;
        address?: string;
        lat?: number;
        lng?: number;
        defaultBudgetInr?: number;
      };
      if (
        !body.email ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.email.trim()) ||
        !body.password ||
        body.password.length < 6 ||
        body.password.length > 128 ||
        !body.name ||
        body.name.trim().length > 120
      ) {
        return c.json(
          { error: 'INVALID_INPUT', message: 'Valid name, email, and password (6–128 chars) are required.' },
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
        lat: body.lat,
        lng: body.lng,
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
    const rl = authLimiter.check(clientIp(c));
    if (!rl.allowed) {
      return c.json({ error: 'RATE_LIMITED', message: 'Too many login attempts. Try again shortly.' }, 429);
    }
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
    const userOrRes = await requireWebSession(c);
    if (userOrRes instanceof Response) return userOrRes;
    return c.json({ user: userOrRes });
  });

  // =========================================================================
  // Profile (PATCH strictly web_session ONLY!) & Context Suggestions
  // =========================================================================
  app.get('/api/profile', async (c) => {
    const authOrRes = await requireCommerceScope(c, 'catalog:read');
    if (authOrRes instanceof Response) return authOrRes;
    const ctx = await userContextUseCase.execute(authOrRes.user);
    return c.json(ctx.ok ? ctx.data : { profile: authOrRes.user });
  });

  app.patch('/api/profile', async (c) => {
    const userOrRes = await requireWebSession(c);
    if (userOrRes instanceof Response) return userOrRes;
    try {
      const body = (await c.req.json()) as {
        name?: string;
        diet?: string;
        allergens?: string[];
        city?: string;
        address?: string;
        lat?: number;
        lng?: number;
        defaultBudgetInr?: number;
      };
      const patch: Record<string, unknown> = {};
      if (body.name !== undefined && body.name.trim()) patch.name = body.name.trim();
      if (body.diet !== undefined) patch.diet = normalizeDiet(body.diet);
      if (body.allergens !== undefined) patch.allergens = normalizeAllergens(body.allergens);

      const targetCity = body.city !== undefined ? normalizeCity(body.city) : userOrRes.city;
      if (body.city !== undefined) {
        patch.city = targetCity;
        patch.lat = CITY_DEFAULTS[targetCity].lat;
        patch.lng = CITY_DEFAULTS[targetCity].lng;
        if (!body.address) patch.address = CITY_DEFAULTS[targetCity].address;
      }

      // Accept user-chosen live GPS or neighborhood coordinates when inside the city's ~16 km kitchen zone
      let locationChanged = body.city !== undefined || body.address !== undefined;
      if (
        typeof body.lat === 'number' &&
        typeof body.lng === 'number' &&
        Number.isFinite(body.lat) &&
        Number.isFinite(body.lng)
      ) {
        const dLat = Math.abs(body.lat - CITY_DEFAULTS[targetCity].lat);
        const dLng = Math.abs(body.lng - CITY_DEFAULTS[targetCity].lng);
        if (dLat <= 0.16 && dLng <= 0.16) {
          patch.lat = body.lat;
          patch.lng = body.lng;
          locationChanged = true;
        } else {
          // Snap outer-metro coordinates to the city's kitchen hub so demo ETAs stay realistic
          patch.lat = CITY_DEFAULTS[targetCity].lat;
          patch.lng = CITY_DEFAULTS[targetCity].lng;
          locationChanged = true;
        }
      } else {
        // Also heal previously saved outer-metro coordinates (e.g. Hoskote) when user saves profile
        const existingDLat = Math.abs(userOrRes.lat - CITY_DEFAULTS[targetCity].lat);
        const existingDLng = Math.abs(userOrRes.lng - CITY_DEFAULTS[targetCity].lng);
        if (existingDLat > 0.16 || existingDLng > 0.16) {
          patch.lat = CITY_DEFAULTS[targetCity].lat;
          patch.lng = CITY_DEFAULTS[targetCity].lng;
          locationChanged = true;
        }
      }

      if (body.address !== undefined && body.address.trim()) patch.address = body.address.trim();
      if (typeof body.defaultBudgetInr === 'number' && body.defaultBudgetInr >= 50) {
        patch.defaultBudgetInr = Math.round(body.defaultBudgetInr);
      }

      const updated = await users.updateProfile(userOrRes.id, patch as any);

      // Clear stale ETA / price session caps when user changes delivery location (keep safety allergens/diet intact!)
      if (locationChanged) {
        const currentCart = await carts.getOrCreateCart(userOrRes.id);
        if (
          currentCart.activeConstraints.maxEtaMinutes !== undefined ||
          currentCart.activeConstraints.maxTotalInr !== undefined
        ) {
          await carts.updateCartConstraints(
            userOrRes.id,
            {
              extraAllergens: currentCart.activeConstraints.extraAllergens,
              dietOverride: currentCart.activeConstraints.dietOverride,
            },
            true,
          );
        }
      }

      return c.json({ user: updated });
    } catch (err) {
      return c.json(
        { error: 'INVALID_INPUT', message: err instanceof Error ? err.message : 'Invalid profile update.' },
        400,
      );
    }
  });

  app.get('/api/context/suggestions', async (c) => {
    const authOrRes = await requireCommerceScope(c, 'catalog:read');
    if (authOrRes instanceof Response) return authOrRes;
    const [suggestions, ctx] = await Promise.all([
      getContextualSuggestions(authOrRes.user.city),
      userContextUseCase.execute(authOrRes.user),
    ]);
    return c.json({
      suggestions,
      preferences: ctx.ok ? ctx.data.preferences : null,
    });
  });

  // =========================================================================
  // MCP Token Vault (STRICTLY web_session ONLY — never reachable by MCP tokens!)
  // =========================================================================
  app.post('/api/vault/tokens', async (c) => {
    const userOrRes = await requireWebSession(c);
    if (userOrRes instanceof Response) return userOrRes;
    const body = (await c.req.json().catch(() => ({}))) as {
      label?: string;
      preset?: ScopePreset;
      ttlSeconds?: number;
      tokenType?: 'short_jwt' | 'vault_key';
    };
    const preset: ScopePreset =
      body.preset && body.preset in SCOPE_PRESETS ? body.preset : 'full';
    const minted = await authVault.mintMcpToken({
      userId: userOrRes.id,
      label: body.label || `MCP Token (${preset})`,
      preset,
      ttlSeconds: body.ttlSeconds ?? 900,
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
    const userOrRes = await requireWebSession(c);
    if (userOrRes instanceof Response) return userOrRes;
    const list = await vault.listForUser(userOrRes.id);
    return c.json({ tokens: list, mcpEndpoint: `${config.publicBaseUrl}/mcp` });
  });

  app.delete('/api/vault/tokens/:id', async (c) => {
    const userOrRes = await requireWebSession(c);
    if (userOrRes instanceof Response) return userOrRes;
    const revoked = await vault.revokeToken(c.req.param('id'), userOrRes.id);
    if (!revoked) return c.json({ error: 'NOT_FOUND', message: 'Token not found or already revoked.' }, 404);
    return c.json({ ok: true, revoked: true });
  });

  app.post('/api/vault/exchange', async (c) => {
    const rl = authLimiter.check(clientIp(c));
    if (!rl.allowed) {
      return c.json({ error: 'RATE_LIMITED', message: 'Too many token exchange attempts.' }, 429);
    }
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
    const userOrRes = await requireWebSession(c);
    if (userOrRes instanceof Response) return userOrRes;
    const logs = await vault.listAuditLogs(userOrRes.id, 60);
    return c.json({ logs });
  });

  // =========================================================================
  // Commerce REST API (Scope-enforced!)
  // =========================================================================
  app.get('/api/restaurants', async (c) => {
    const authOrRes = await requireCommerceScope(c, 'catalog:read');
    if (authOrRes instanceof Response) return authOrRes;
    const q = c.req.query();
    const res = await searchRestaurantsUseCase.execute(authOrRes.user, {
      city: q.city,
      cuisine: q.cuisine,
      query: q.query,
      dishQuery: q.dishQuery,
      restaurantQuery: q.restaurantQuery,
      vegOnly: q.vegOnly === 'true',
      jainOnly: q.jainOnly === 'true',
      maxPrice: parseFinitePositive(q.maxPrice),
      minRating: parseFinitePositive(q.minRating),
      maxEtaMinutes: parseFinitePositive(q.maxEtaMinutes),
      minSpice: parseFinitePositive(q.minSpice),
      maxSpice: parseFinitePositive(q.maxSpice),
      sortBy: (q.sortBy as 'eta' | 'rating' | 'price') || undefined,
      onlyOpen: q.onlyOpen !== 'false',
      limit: parseFinitePositive(q.limit),
    });
    return res.ok ? c.json(res.data) : c.json(res, 400);
  });

  app.get('/api/dishes', async (c) => {
    const authOrRes = await requireCommerceScope(c, 'catalog:read');
    if (authOrRes instanceof Response) return authOrRes;
    const q = c.req.query();
    const res = await searchDishesUseCase.execute(authOrRes.user, {
      city: q.city,
      dishQuery: q.dishQuery ?? q.query,
      cuisine: q.cuisine,
      vegOnly: q.vegOnly === 'true',
      jainOnly: q.jainOnly === 'true',
      maxPrice: q.maxPrice ? Number(q.maxPrice) : undefined,
      maxEtaMinutes: q.maxEtaMinutes ? Number(q.maxEtaMinutes) : undefined,
      minSpice: q.minSpice ? Number(q.minSpice) : undefined,
      maxSpice: q.maxSpice ? Number(q.maxSpice) : undefined,
      sortBy: (q.sortBy as 'eta' | 'rating' | 'price') || undefined,
      limit: q.limit ? Number(q.limit) : undefined,
    });
    return res.ok ? c.json(res.data) : c.json(res, 400);
  });

  app.get('/api/restaurants/:id/menu', async (c) => {
    const authOrRes = await requireCommerceScope(c, 'catalog:read');
    if (authOrRes instanceof Response) return authOrRes;
    const q = c.req.query();
    const res = await getMenuUseCase.execute(authOrRes.user, {
      restaurantId: c.req.param('id'),
      search: q.search,
      maxPrice: parseFinitePositive(q.maxPrice),
      minSpice: parseFinitePositive(q.minSpice),
      maxSpice: parseFinitePositive(q.maxSpice),
      onlySafe: q.onlySafe === 'true',
    });
    return res.ok ? c.json(res.data) : c.json(res, res.errorCode === 'NOT_FOUND' ? 404 : 400);
  });

  app.get('/api/cart', async (c) => {
    const authOrRes = await requireCommerceScope(c, 'cart:read');
    if (authOrRes instanceof Response) return authOrRes;
    const res = await viewCartUseCase.execute(authOrRes.user);
    return res.ok ? c.json(res.data) : c.json(res, 400);
  });

  app.post('/api/cart/items', async (c) => {
    const authOrRes = await requireCommerceScope(c, 'cart:write');
    if (authOrRes instanceof Response) return authOrRes;
    const body = (await c.req.json().catch(() => ({}))) as { dishId?: string; quantity?: number };
    if (!body.dishId) return c.json({ ok: false, errorCode: 'INVALID_INPUT', message: 'dishId required.' }, 400);
    const res = await addToCartUseCase.execute(authOrRes.user, {
      dishId: body.dishId,
      quantity: body.quantity,
    });
    return res.ok ? c.json(res.data) : c.json(res, 422);
  });

  app.patch('/api/cart/items/:dishId', async (c) => {
    const authOrRes = await requireCommerceScope(c, 'cart:write');
    if (authOrRes instanceof Response) return authOrRes;
    const body = (await c.req.json().catch(() => ({}))) as { quantity?: number };
    if (typeof body.quantity !== 'number') {
      return c.json({ ok: false, errorCode: 'INVALID_INPUT', message: 'quantity number required.' }, 400);
    }
    const res = await updateCartItemUseCase.execute(authOrRes.user, {
      dishId: c.req.param('dishId'),
      quantity: body.quantity,
    });
    return res.ok ? c.json(res.data) : c.json(res, 422);
  });

  app.delete('/api/cart/items/:dishId', async (c) => {
    const authOrRes = await requireCommerceScope(c, 'cart:write');
    if (authOrRes instanceof Response) return authOrRes;
    const res = await updateCartItemUseCase.execute(authOrRes.user, {
      dishId: c.req.param('dishId'),
      quantity: 0,
    });
    return res.ok ? c.json(res.data) : c.json(res, 400);
  });

  app.post('/api/cart/constraints', async (c) => {
    const authOrRes = await requireCommerceScope(c, 'cart:write');
    if (authOrRes instanceof Response) return authOrRes;
    const raw = await c.req.json().catch(() => ({}));
    const parsed = CartConstraintsBodySchema.safeParse(raw);
    if (!parsed.success) {
      return c.json(
        {
          ok: false,
          errorCode: 'INVALID_INPUT',
          message: 'Invalid cart constraints payload.',
          issues: parsed.error.issues.map((i) => i.message),
        },
        400,
      );
    }
    const body = parsed.data;
    const res = await setConstraintsUseCase.execute(authOrRes.user, {
      maxTotalInr: body.maxTotalInr,
      maxEtaMinutes: body.maxEtaMinutes,
      extraAllergens: body.extraAllergens,
      dietOverride: body.dietOverride,
      clear: Boolean(body.clear),
    });
    return res.ok ? c.json(res.data) : c.json(res, 400);
  });

  app.post('/api/orders/preview', async (c) => {
    const authOrRes = await requireCommerceScope(c, 'cart:read');
    if (authOrRes instanceof Response) return authOrRes;
    const body = (await c.req.json().catch(() => ({}))) as {
      acknowledgeHighValueConfirmationId?: string;
    };
    const res = await previewOrderUseCase.execute(authOrRes.user, {
      acknowledgeHighValueConfirmationId: body.acknowledgeHighValueConfirmationId,
    });
    return res.ok ? c.json(res.data) : c.json(res, 422);
  });

  app.post('/api/orders', async (c) => {
    const authOrRes = await requireCommerceScope(c, 'order:place');
    if (authOrRes instanceof Response) return authOrRes;
    const body = (await c.req.json().catch(() => ({}))) as { confirmationId?: string };
    const res = await placeOrderUseCase.execute(authOrRes.user, {
      confirmationId: body.confirmationId ?? '',
    });
    return res.ok ? c.json(res.data, 201) : c.json(res, 422);
  });

  app.get('/api/orders', async (c) => {
    const authOrRes = await requireCommerceScope(c, 'catalog:read');
    if (authOrRes instanceof Response) return authOrRes;
    const list = await orders.listOrdersForUser(authOrRes.user.id, 30);
    return c.json({ orders: list });
  });

  app.get('/api/orders/:id', async (c) => {
    const authOrRes = await requireCommerceScope(c, 'catalog:read');
    if (authOrRes instanceof Response) return authOrRes;
    const res = await trackOrderUseCase.execute(authOrRes.user, { orderId: c.req.param('id') });
    return res.ok ? c.json(res.data) : c.json(res, 404);
  });

  app.post('/api/orders/:id/cancel', async (c) => {
    const authOrRes = await requireCommerceScope(c, 'order:cancel');
    if (authOrRes instanceof Response) return authOrRes;
    const body = (await c.req.json().catch(() => ({}))) as { reason?: string };
    const res = await cancelOrderUseCase.execute(authOrRes.user, {
      orderId: c.req.param('id'),
      reason: body.reason,
    });
    return res.ok ? c.json(res.data) : c.json(res, res.errorCode === 'NOT_FOUND' ? 404 : 409);
  });

  app.post('/api/orders/:id/advance', async (c) => {
    if (!config.enableDemoAdvance) {
      return c.json({ error: 'FORBIDDEN', message: 'Manual stage advance is disabled in production.' }, 403);
    }
    const userOrRes = await requireWebSession(c);
    if (userOrRes instanceof Response) return userOrRes;
    const updated = await simulator.advanceOrderManually(c.req.param('id'), userOrRes.id);
    if (!updated) {
      return c.json({ error: 'CANNOT_ADVANCE', message: 'Order not found or already in terminal state.' }, 409);
    }
    return c.json({ order: updated });
  });

  app.get('/api/orders/:id/stream', async (c) => {
    const authOrRes = await requireCommerceScope(c, 'catalog:read');
    if (authOrRes instanceof Response) return authOrRes;
    const orderId = c.req.param('id');
    const existing = await orders.getOrderByIdForUser(orderId, authOrRes.user.id);
    if (!existing) return c.json({ error: 'NOT_FOUND' }, 404);

    return streamSSE(c, async (sseStream) => {
      let closed = false;
      let finishStream: (() => void) | null = null;
      const donePromise = new Promise<void>((resolve) => {
        finishStream = resolve;
      });

      const unsub = await eventBus.subscribeOrderStatus((ev) => {
        if (closed || ev.orderId !== orderId || ev.userId !== authOrRes.user.id) return;
        void sseStream.writeSSE({
          event: 'status',
          data: JSON.stringify(ev),
        });
        if (ev.status === 'DELIVERED' || ev.status === 'CANCELLED') {
          closed = true;
          finishStream?.();
        }
      });

      // Re-read after subscribe() so no transition between snapshot and subscribe is missed
      const latest = (await orders.getOrderByIdForUser(orderId, authOrRes.user.id)) ?? existing;
      await sseStream.writeSSE({
        event: 'status',
        data: JSON.stringify({
          orderId: latest.id,
          status: latest.status,
          etaMinutes: latest.etaMinutes,
          updatedAt: new Date().toISOString(),
        }),
      });

      if (latest.status === 'DELIVERED' || latest.status === 'CANCELLED') {
        closed = true;
        await unsub();
        return;
      }

      const keepAlive = setInterval(() => {
        if (!closed) {
          void sseStream.writeSSE({ event: 'ping', data: '{}' });
        }
      }, 15_000);

      sseStream.onAbort(() => {
        closed = true;
        finishStream?.();
      });

      await donePromise;
      clearInterval(keepAlive);
      await unsub();
    });
  });

  // =========================================================================
  // STATELESS REMOTE MCP SERVER (Mounted from @twiggy/mcp-server)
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
  // GENIE 4-STEP AGENT GATEWAY (Mounted from @twiggy/genie-agent)
  // =========================================================================
  const genieOrchestrator = new GenieOrchestrator(config, chats, handleAuthedMcpRequest);

  app.get('/api/chat/sessions', async (c) => {
    const authOrRes = await requireCommerceScope(c, 'cart:write');
    if (authOrRes instanceof Response) return authOrRes;
    const sessions = await chats.listSessionsForUser(authOrRes.user.id, 25);
    return c.json({ sessions });
  });

  app.post('/api/chat/sessions', async (c) => {
    const authOrRes = await requireCommerceScope(c, 'cart:write');
    if (authOrRes instanceof Response) return authOrRes;
    const body = (await c.req.json().catch(() => ({}))) as { title?: string };
    const session = await chats.createSession(authOrRes.user.id, body.title?.trim() || 'New Order Chat');
    return c.json({ session }, 201);
  });

  app.get('/api/chat/sessions/:id/messages', async (c) => {
    const authOrRes = await requireCommerceScope(c, 'cart:write');
    if (authOrRes instanceof Response) return authOrRes;
    const session = await chats.getSessionForUser(c.req.param('id'), authOrRes.user.id);
    if (!session) return c.json({ error: 'NOT_FOUND' }, 404);
    const messages = await chats.listMessages(session.id, 100);
    return c.json({ session, messages });
  });

  app.post('/api/chat', async (c) => {
    const auth = await resolveAuth(c);
    if (!auth) return c.json({ error: 'UNAUTHORIZED' }, 401);
    // If an MCP token calls /api/chat (e.g. eval harness), require full ordering scopes
    if (auth.kind === 'mcp_token' && !auth.scopes.includes('cart:write')) {
      return c.json({ error: 'SCOPE_DENIED', message: 'Insufficient scope for Genie chat.' }, 403);
    }

    const limitCheck = chatLimiter.check(auth.user.id);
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

    // Reuse valid MCP token if provided, or mint a 5-min ephemeral MCP JWT for web sessions
    let mcpBearer: string;
    if (auth.kind === 'mcp_token' && auth.rawMcpToken) {
      mcpBearer = auth.rawMcpToken;
    } else {
      const minted = await authVault.mintMcpToken({
        userId: auth.user.id,
        label: 'Genie Ephemeral Turn Token',
        preset: 'full',
        ttlSeconds: 300,
      });
      mcpBearer = minted.token;
    }

    const [weatherCtx, openCuisinesInCity] = await Promise.all([
      getContextualSuggestions(auth.user.city),
      catalog.getOpenCuisinesInCity(auth.user.city),
    ]);

    if (body.stream === false) {
      const result = await genieOrchestrator.runTurn({
        user: auth.user,
        bearerToken: mcpBearer,
        sessionId: body.sessionId,
        message: body.message.trim(),
        explicitUiAction: body.explicitUiAction,
        weatherHeadline: weatherCtx.headline,
        openCuisinesInCity,
      });
      return c.json(result);
    }

    c.header('Content-Type', 'application/x-ndjson; charset=utf-8');
    c.header('Cache-Control', 'no-cache');
    return stream(c, async (out) => {
      try {
        await genieOrchestrator.runTurn({
          user: auth.user,
          bearerToken: mcpBearer,
          sessionId: body.sessionId,
          message: body.message!.trim(),
          explicitUiAction: body.explicitUiAction,
          weatherHeadline: weatherCtx.headline,
          openCuisinesInCity,
          onEvent: (ev) => {
            void out.write(`${JSON.stringify(ev)}\n`);
          },
        });
      } catch (err: any) {
        logger.error({ err }, 'Genie chat stream error');
        const msg = String(err?.message ?? '');
        const is429 = err?.statusCode === 429 || /rate_limit|429/i.test(msg);
        await out.write(
          `${JSON.stringify({
            type: 'error',
            message: is429
              ? 'LLM rate limit briefly reached — please wait a few seconds and try again.'
              : 'Genie ran into a temporary issue. Please try again.',
          })}\n`,
        );
      }
    });
  });

  // =========================================================================
  // REAL-TIME GEMINI LIVE VOICE API (gemini-live-1 WebRTC + Ephemeral Auth + /mcp Bridge)
  // =========================================================================
  const liveSessionLimiter = new SlidingWindowRateLimiter(15, 60_000);
  const liveToolBodySchema = z.object({
    toolName: z.string().min(1).max(64),
    args: z.record(z.string(), z.unknown()).optional().default({}),
  });

  app.post('/api/live/session', async (c) => {
    const userOrRes = await requireWebSession(c);
    if (userOrRes instanceof Response) return userOrRes;

    const rl = liveSessionLimiter.check(userOrRes.id);
    if (!rl.allowed) {
      return c.json(
        { error: 'RATE_LIMITED', message: 'Live voice session rate limit reached. Try again shortly.' },
        429,
      );
    }

    if (!config.googleApiKey) {
      return c.json(
        {
          error: 'LIVE_VOICE_UNAVAILABLE',
          message: 'GEMINI_API_KEY / GOOGLE_GENERATIVE_AI_API_KEY is not configured on the server.',
        },
        503,
      );
    }

    try {
      const [weatherCtx, openCuisinesInCity] = await Promise.all([
        getContextualSuggestions(userOrRes.city),
        catalog.getOpenCuisinesInCity(userOrRes.city),
      ]);

      const session = await createGeminiLiveSession({
        apiKey: config.googleApiKey,
        user: userOrRes,
        weatherHeadline: weatherCtx.headline,
        openCuisinesInCity,
      });

      return c.json(session, 201);
    } catch (err) {
      logger.error({ err }, 'Failed to create Gemini Live session');
      return c.json(
        {
          error: 'LIVE_SESSION_FAILED',
          message: err instanceof Error ? err.message : 'Could not start live voice session.',
        },
        502,
      );
    }
  });

  app.post('/api/live/tool', async (c) => {
    const userOrRes = await requireWebSession(c);
    if (userOrRes instanceof Response) return userOrRes;

    const raw = await c.req.json().catch(() => ({}));
    const parsed = liveToolBodySchema.safeParse(raw);
    if (!parsed.success || !ALLOWED_LIVE_TOOL_NAMES.has(parsed.data.toolName)) {
      return c.json(
        {
          ok: false,
          isError: true,
          error: 'INVALID_TOOL',
          message: `Unsupported live tool: "${raw?.toolName ?? ''}".`,
        },
        400,
      );
    }

    // Mint an ephemeral short-lived MCP JWT strictly server-side so browser JS never handles MCP secrets
    const minted = await authVault.mintMcpToken({
      userId: userOrRes.id,
      label: 'Genie Live Voice Tool Call',
      preset: 'full',
      ttlSeconds: 180,
    });

    const outcome = await executeLiveToolViaMcp({
      mcpUrl: `${config.publicBaseUrl}/mcp`,
      bearerToken: minted.token,
      mcpFetch: handleAuthedMcpRequest,
      toolName: parsed.data.toolName,
      args: parsed.data.args,
    });

    return c.json(outcome);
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
