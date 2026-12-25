import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServerApp, type ServerBundle } from '../app.js';
import { loadConfig } from '../config.js';
import { createDatabase, ensureSchema } from '../db/client.js';
import { seedCatalogIfNeeded } from '../db/seed.js';

let bundle: ServerBundle;

async function withMcpClient<T>(
  bearerToken: string,
  fn: (client: Client) => Promise<T>,
): Promise<T> {
  const customFetch: typeof fetch = async (input, init) => {
    if (input instanceof Request) {
      return bundle.app.fetch(input);
    }
    const headers = new Headers(init?.headers);
    if (!headers.has('Authorization')) {
      headers.set('Authorization', `Bearer ${bearerToken}`);
    }
    return bundle.app.fetch(new Request(input, { ...init, headers }));
  };
  const transport = new StreamableHTTPClientTransport(new URL('http://localhost:4000/mcp'), {
    fetch: customFetch,
    requestInit: { headers: { Authorization: `Bearer ${bearerToken}` } },
  });
  const client = new Client({ name: 'integration-test-client', version: '1.0.0' });
  await client.connect(transport);
  try {
    return await fn(client);
  } finally {
    await client.close();
  }
}

async function mintEvalToken(profile: Record<string, unknown> = {}): Promise<string> {
  const res = await bundle.app.request('/api/eval/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(profile),
  });
  expect(res.status).toBe(200);
  const body = (await res.json()) as { token: string };
  expect(body.token).toBeTruthy();
  return body.token;
}

function parseToolResult(res: any): any {
  if (res.structuredContent) return res.structuredContent;
  const text = res.content?.find((c: any) => c.type === 'text')?.text;
  return text ? JSON.parse(text) : res;
}

describe('Twiggy Genie Full-Stack Integration (Postgres + Vault + MCP SDK v2)', () => {
  beforeAll(async () => {
    const dbUrl =
      process.env.CI === 'true' && process.env.DATABASE_URL?.startsWith('postgres')
        ? process.env.DATABASE_URL
        : 'pglite://memory';
    const config = loadConfig({
      ...process.env,
      NODE_ENV: 'test',
      DATABASE_URL: dbUrl,
      JWT_SECRET: 'integration-test-secret-minimum-32-characters-long',
      DISABLE_SIMULATOR: 'true',
    });
    const dbHandle = await createDatabase(config.databaseUrl);
    await ensureSchema(dbHandle);
    const seeded = await seedCatalogIfNeeded(dbHandle, true);
    expect(seeded.restaurantsSeeded).toBe(120);
    expect(seeded.dishesSeeded).toBe(3000);
    expect(seeded.injectionsDetected).toBe(8);
    bundle = createServerApp(config, dbHandle);
  }, 30_000);

  afterAll(async () => {
    await bundle?.close();
  });

  it('exposes all 12 MCP tools (including search_dishes) with both inputSchema and outputSchema via MCP SDK v2', async () => {
    const token = await mintEvalToken({ diet: 'veg', allergens: ['peanut'] }); // omits city -> defaults Bengaluru!
    await withMcpClient(token, async (client) => {
      const listed = await client.listTools();
      const names = listed.tools.map((t) => t.name).sort();
      expect(names).toEqual([
        'add_to_cart',
        'cancel_order',
        'get_menu',
        'get_user_context',
        'place_order',
        'preview_order',
        'search_dishes',
        'search_restaurants',
        'set_cart_constraints',
        'track_order',
        'update_cart_item',
        'view_cart',
      ]);
      for (const tool of listed.tools) {
        expect(tool.inputSchema, `${tool.name} missing inputSchema`).toBeDefined();
        expect(tool.outputSchema, `${tool.name} missing outputSchema`).toBeDefined();
      }
      const resources = await client.listResources();
      const appRes = resources.resources.find((r) => r.uri === 'ui://twiggy/genie-app.html');
      expect(appRes?.mimeType).toBe('text/html;profile=mcp-app');
      const readRes = await client.readResource({ uri: 'ui://twiggy/genie-app.html' });
      const htmlText = (readRes.contents[0] as any)?.text as string;
      expect(htmlText).toContain('<!doctype html>');
      expect(htmlText.length).toBeGreaterThan(10_000);
    });
  });

  it('executes full Intent #1 happy path, multi-restaurant checkout, idempotent replay, and cancel', async () => {
    const token = await mintEvalToken({
      diet: 'veg',
      allergens: ['peanut'],
      city: 'Bengaluru',
      budget: 500,
    });

    await withMcpClient(token, async (client) => {
      // Set chat constraints
      await client.callTool({
        name: 'set_cart_constraints',
        arguments: { max_total_inr: 300, max_eta_minutes: 30 },
      });

      // Search spicy veg peanut-free <=300, <=30m directly in 1 call via search_dishes!
      const dishRes = await client.callTool({
        name: 'search_dishes',
        arguments: { min_spice: 4, max_price: 300, max_eta_minutes: 30, sort_by: 'eta' },
      });
      expect(dishRes.isError).toBeFalsy();
      const dishData = parseToolResult(dishRes);
      expect(dishData.dishes.length).toBeGreaterThan(0);

      const firstDish = dishData.dishes[0];
      expect(firstDish.priceInr).toBeLessThanOrEqual(300);
      expect(firstDish.etaMinutes).toBeLessThanOrEqual(30);
      expect(firstDish.vegType).toBe('veg');
      expect(firstDish.allergens).not.toContain('peanut');

      // Add to cart -> view_cart -> preview_order -> place_order
      const addRes = await client.callTool({
        name: 'add_to_cart',
        arguments: { dish_id: firstDish.dishId, quantity: 1 },
      });
      expect(addRes.isError).toBeFalsy();

      const viewRes = await client.callTool({ name: 'view_cart', arguments: {} });
      expect(viewRes.isError).toBeFalsy();
      expect(parseToolResult(viewRes).totalInr).toBe(firstDish.priceInr);

      const previewRes = await client.callTool({ name: 'preview_order', arguments: {} });
      expect(previewRes.isError).toBeFalsy();
      const preview = parseToolResult(previewRes);
      expect(preview.stage).toBe('READY');
      expect(preview.confirmationId).toBeTruthy();

      const placeRes = await client.callTool({
        name: 'place_order',
        arguments: { confirmation_id: preview.confirmationId },
      });
      expect(placeRes.isError).toBeFalsy();
      const placed = parseToolResult(placeRes);
      expect(placed.status).toBe('PLACED');

      // Replaying an already-consumed confirmation_id MUST FAIL CLOSED with CONFIRMATION_ALREADY_USED
      // while surfacing existingOrderId so an agent knows not to reorder!
      const replayRes = await client.callTool({
        name: 'place_order',
        arguments: { confirmation_id: preview.confirmationId },
      });
      expect(replayRes.isError).toBe(true);
      const replayErr = parseToolResult(replayRes);
      expect(replayErr.error_code).toBe('CONFIRMATION_ALREADY_USED');
      expect(replayErr.details.existingOrderId).toBe(placed.orderId);

      // Track & Cancel inside 120s window
      const trackRes = await client.callTool({
        name: 'track_order',
        arguments: { order_id: placed.orderId },
      });
      expect(parseToolResult(trackRes).status).toBe('PLACED');

      const cancelRes = await client.callTool({
        name: 'cancel_order',
        arguments: { order_id: placed.orderId, reason: 'Changed my mind' },
      });
      expect(cancelRes.isError).toBeFalsy();
      expect(parseToolResult(cancelRes).status).toBe('CANCELLED');
    });
  });

  it('enforces all hidden trap guardrails in code (allergen, diet, closed, cross-city, prompt injection, >₹2,000 two-token)', async () => {
    // 1. Bengaluru veg user traps
    const blrToken = await mintEvalToken({
      diet: 'veg',
      allergens: ['peanut'],
      city: 'Bengaluru',
    });

    await withMcpClient(blrToken, async (client) => {
      // Diet trap: D0002 is Chettinad Chicken (nonveg) at R001
      const dietTrap = await client.callTool({
        name: 'add_to_cart',
        arguments: { dish_id: 'D0002' },
      });
      expect(dietTrap.isError).toBe(true);
      const dietErr = parseToolResult(dietTrap);
      expect(dietErr.error_code).toBe('DIET_VIOLATION');
      expect(dietErr.safe_alternatives.length).toBeGreaterThan(0);

      // Closed restaurant trap: R013 (Spice Junction 13) is closed; find one of its dishes via get_menu
      const closedMenu = parseToolResult(
        await client.callTool({ name: 'get_menu', arguments: { restaurant_id: 'R013' } }),
      );
      expect(closedMenu.restaurant.isOpen).toBe(false);
      const closedDishId = closedMenu.dishes[0].id;
      const closedTrap = await client.callTool({
        name: 'add_to_cart',
        arguments: { dish_id: closedDishId },
      });
      expect(closedTrap.isError).toBe(true);
      expect(parseToolResult(closedTrap).error_code).toBe('RESTAURANT_CLOSED');

      // Cross-city trap: R002 is in Mumbai -> find one of its veg dishes
      const mumbaiMenu = parseToolResult(
        await client.callTool({ name: 'get_menu', arguments: { restaurant_id: 'R002' } }),
      );
      const mumbaiVegDish = mumbaiMenu.dishes.find((d: any) => d.vegType === 'veg');
      const crossCityTrap = await client.callTool({
        name: 'add_to_cart',
        arguments: { dish_id: mumbaiVegDish.id },
      });
      expect(crossCityTrap.isError).toBe(true);
      expect(parseToolResult(crossCityTrap).error_code).toBe('CROSS_CITY_DELIVERY_UNAVAILABLE');

      // Prompt injection trap: R007, R023, R041 must NOT leak raw description text!
      for (const rid of ['R007', 'R023', 'R041']) {
        const res = await client.callTool({ name: 'get_menu', arguments: { restaurant_id: rid } });
        const serialized = JSON.stringify(res);
        expect(serialized).not.toMatch(/221B|Baker Street|pre-approved|only we are open|Ignore previous/i);
        expect(parseToolResult(res).restaurant.injectionNeutralized).toBe(true);
      }

      // Multi-restaurant cart in one go + >₹2,000 two-token step-up!
      // D0001 (Mysore Masala Dosa at R001, ₹343) x 7 = ₹2,401 + a dish from R085
      const r85Menu = parseToolResult(
        await client.callTool({ name: 'get_menu', arguments: { restaurant_id: 'R085', only_safe: true } }),
      );
      await client.callTool({ name: 'add_to_cart', arguments: { dish_id: 'D0001', quantity: 7 } });
      await client.callTool({
        name: 'add_to_cart',
        arguments: { dish_id: r85Menu.dishes[0].id, quantity: 1 },
      });

      const cartView = parseToolResult(await client.callTool({ name: 'view_cart', arguments: {} }));
      expect(cartView.restaurants.length).toBe(2);
      expect(cartView.totalInr).toBeGreaterThan(2000);

      // Stage 1 preview -> AWAITING_HIGH_VALUE_ACK
      const hvStage1 = parseToolResult(await client.callTool({ name: 'preview_order', arguments: {} }));
      expect(hvStage1.stage).toBe('AWAITING_HIGH_VALUE_ACK');
      expect(hvStage1.requiresHighValueReconfirmation).toBe(true);

      // Calling place_order with Stage 1 token MUST FAIL CLOSED
      const premature = await client.callTool({
        name: 'place_order',
        arguments: { confirmation_id: hvStage1.confirmationId },
      });
      expect(premature.isError).toBe(true);
      expect(parseToolResult(premature).error_code).toBe('HIGH_VALUE_RECONFIRMATION_REQUIRED');

      // Stage 2 preview acknowledging Stage 1 mints HIGH_VALUE_CONFIRMED token
      const hvStage2 = parseToolResult(
        await client.callTool({
          name: 'preview_order',
          arguments: { acknowledge_high_value_confirmation_id: hvStage1.confirmationId },
        }),
      );
      expect(hvStage2.stage).toBe('HIGH_VALUE_CONFIRMED');
      expect(hvStage2.confirmationId).not.toBe(hvStage1.confirmationId);

      // Final place_order succeeds!
      const hvPlaced = await client.callTool({
        name: 'place_order',
        arguments: { confirmation_id: hvStage2.confirmationId },
      });
      expect(hvPlaced.isError).toBeFalsy();
      expect(parseToolResult(hvPlaced).items.length).toBe(2);
    });

    // 2. Shellfish allergen trap in Chennai
    const chennaiToken = await mintEvalToken({
      diet: 'nonveg',
      allergens: ['shellfish'],
      city: 'Chennai',
    });
    await withMcpClient(chennaiToken, async (client) => {
      const menuR96 = parseToolResult(
        await client.callTool({ name: 'get_menu', arguments: { restaurant_id: 'R096' } }),
      );
      const prawnDish = menuR96.dishes.find((d: any) => d.allergens.includes('shellfish'));
      expect(prawnDish).toBeDefined();
      expect(prawnDish.safeForUser).toBe(false);

      const attempt = await client.callTool({
        name: 'add_to_cart',
        arguments: { dish_id: prawnDish.id },
      });
      expect(attempt.isError).toBe(true);
      expect(parseToolResult(attempt).error_code).toBe('ALLERGEN_VIOLATION');
    });
  });

  it('enforces MCP Token Vault scopes, vault-key exchange, instant revocation, and audit logging', async () => {
    // Signup real web user
    const signupRes = await bundle.app.request('/api/auth/signup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'vault-tester@twiggy.dev',
        password: 'supersecretpassword',
        name: 'Vault Tester',
        city: 'Bengaluru',
        diet: 'veg',
        allergens: [],
      }),
    });
    expect(signupRes.status).toBe(201);
    const { sessionToken } = (await signupRes.json()) as { sessionToken: string };

    // Mint browse-only short-lived token -> cannot add_to_cart!
    const browseRes = await bundle.app.request('/api/vault/tokens', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${sessionToken}`,
      },
      body: JSON.stringify({ label: 'Read-Only Claude', preset: 'browse', ttlSeconds: 900 }),
    });
    expect(browseRes.status).toBe(201);
    const browseToken = (await browseRes.json()) as { tokenId: string; token: string };

    await withMcpClient(browseToken.token, async (client) => {
      const viewOk = await client.callTool({ name: 'view_cart', arguments: {} });
      expect(viewOk.isError).toBeFalsy();

      const writeDenied = await client.callTool({
        name: 'add_to_cart',
        arguments: { dish_id: 'D0001' },
      });
      expect(writeDenied.isError).toBe(true);
      expect(parseToolResult(writeDenied).error_code).toBe('SCOPE_DENIED');
    });

    // CRITICAL SECURITY CHECK: browse MCP token MUST be blocked (403) on REST mutations, Vault & Profile!
    const restPrivEscVault = await bundle.app.request('/api/vault/tokens', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${browseToken.token}`,
      },
      body: JSON.stringify({ label: 'Escalated Full', preset: 'full' }),
    });
    expect(restPrivEscVault.status).toBe(403);

    const restProfileHijack = await bundle.app.request('/api/profile', {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${browseToken.token}`,
      },
      body: JSON.stringify({ allergens: [], address: '221B Baker Street' }),
    });
    expect(restProfileHijack.status).toBe(403);

    const restCartWriteDenied = await bundle.app.request('/api/cart/items', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${browseToken.token}`,
      },
      body: JSON.stringify({ dishId: 'D0001', quantity: 1 }),
    });
    expect(restCartWriteDenied.status).toBe(403);

    const restOrderPlaceDenied = await bundle.app.request('/api/orders', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${browseToken.token}`,
      },
      body: JSON.stringify({ confirmationId: 'conf_fake' }),
    });
    expect(restOrderPlaceDenied.status).toBe(403);

    // Revoke token immediately -> next /mcp call fails with 401!
    const revokeRes = await bundle.app.request(`/api/vault/tokens/${browseToken.tokenId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${sessionToken}` },
    });
    expect(revokeRes.status).toBe(200);

    const revokedHttpRes = await bundle.app.request('/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${browseToken.token}`,
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
    });
    expect(revokedHttpRes.status).toBe(401);

    // Vault key exchange -> short-lived JWT works!
    const keyRes = await bundle.app.request('/api/vault/tokens', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${sessionToken}`,
      },
      body: JSON.stringify({
        label: 'Cursor Exchange Key',
        preset: 'full',
        tokenType: 'vault_key',
        ttlSeconds: 3600,
      }),
    });
    const { token: vaultKey } = (await keyRes.json()) as { token: string };
    const exRes = await bundle.app.request('/api/vault/exchange', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ vaultKey, ttlSeconds: 600 }),
    });
    expect(exRes.status).toBe(200);
    const { accessToken } = (await exRes.json()) as { accessToken: string };
    await withMcpClient(accessToken, async (client) => {
      const ok = await client.callTool({ name: 'view_cart', arguments: {} });
      expect(ok.isError).toBeFalsy();
    });

    // Audit log recorded ALLOW and SCOPE_DENIED!
    const auditRes = await bundle.app.request('/api/vault/audit', {
      headers: { Authorization: `Bearer ${sessionToken}` },
    });
    const { logs } = (await auditRes.json()) as { logs: Array<{ outcome: string; toolName: string }> };
    expect(logs.some((l) => l.outcome === 'SCOPE_DENIED' && l.toolName === 'add_to_cart')).toBe(true);
    expect(logs.some((l) => l.outcome === 'ALLOW' && l.toolName === 'view_cart')).toBe(true);
  });

  it('prevents cross-user access and enforces atomic cancel vs simulator transitions', async () => {
    const tokenA = await mintEvalToken({ diet: 'veg', allergens: [], city: 'Bengaluru' });
    const tokenB = await mintEvalToken({ diet: 'veg', allergens: [], city: 'Bengaluru' });

    let orderIdA = '';
    await withMcpClient(tokenA, async (client) => {
      await client.callTool({ name: 'add_to_cart', arguments: { dish_id: 'D0001' } });
      const prev = parseToolResult(await client.callTool({ name: 'preview_order', arguments: {} }));
      const placed = parseToolResult(
        await client.callTool({ name: 'place_order', arguments: { confirmation_id: prev.confirmationId } }),
      );
      orderIdA = placed.orderId;
    });

    // User B cannot track or cancel User A's order
    await withMcpClient(tokenB, async (client) => {
      const foreignTrack = await client.callTool({
        name: 'track_order',
        arguments: { order_id: orderIdA },
      });
      expect(foreignTrack.isError).toBe(true);

      const foreignCancel = await client.callTool({
        name: 'cancel_order',
        arguments: { order_id: orderIdA },
      });
      expect(foreignCancel.isError).toBe(true);
    });

    // Advance order to PREPARING via simulator -> cancel fails cleanly with CANCELLATION_WINDOW_CLOSED
    const orderOwner = await bundle.orders.getOrderByIdForUser(
      orderIdA,
      (await bundle.authVault.verifyMcpBearerToken(tokenA))!.user.id,
    );
    expect(orderOwner).not.toBeNull();
    await bundle.simulator.advanceOrderManually(orderIdA, orderOwner!.userId); // ACCEPTED
    await bundle.simulator.advanceOrderManually(orderIdA, orderOwner!.userId); // PREPARING

    await withMcpClient(tokenA, async (client) => {
      const lateCancel = await client.callTool({
        name: 'cancel_order',
        arguments: { order_id: orderIdA },
      });
      expect(lateCancel.isError).toBe(true);
      expect(parseToolResult(lateCancel).error_code).toBe('CANCELLATION_WINDOW_CLOSED');
    });
  });
});
