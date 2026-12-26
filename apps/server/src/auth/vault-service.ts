import { createHash, randomBytes, randomUUID } from 'node:crypto';
import {
  CITY_DEFAULTS,
  normalizeAllergens,
  normalizeCity,
  normalizeDiet,
  SCOPE_PRESETS,
  type Allergen,
  type City,
  type Diet,
  type McpScope,
  type ScopePreset,
  type UserProfile,
} from '@twiggy/domain';
import bcrypt from 'bcryptjs';
import { jwtVerify, SignJWT } from 'jose';
import type { PostgresUserRepository, PostgresVaultRepository } from '../db/repositories.js';

export interface VerifiedMcpAuth {
  readonly user: UserProfile;
  readonly tokenId: string;
  readonly tokenLabel: string;
  readonly scopes: readonly string[];
  readonly expiresAt: number; // unix seconds
}

function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

export class AuthAndVaultService {
  private readonly secretKey: Uint8Array;

  constructor(
    jwtSecret: string,
    private readonly users: PostgresUserRepository,
    private readonly vault: PostgresVaultRepository,
  ) {
    this.secretKey = new TextEncoder().encode(jwtSecret);
  }

  async signup(input: {
    email: string;
    password: string;
    name: string;
    diet?: string;
    allergens?: readonly string[];
    city?: string;
    address?: string;
    lat?: number;
    lng?: number;
    defaultBudgetInr?: number;
  }): Promise<{ user: UserProfile; sessionToken: string }> {
    const existing = await this.users.findByEmailWithPassword(input.email);
    if (existing) {
      throw new Error('EMAIL_ALREADY_EXISTS');
    }
    const city: City = normalizeCity(input.city);
    const diet: Diet = normalizeDiet(input.diet);
    const allergens: Allergen[] = normalizeAllergens(input.allergens);
    const defaults = CITY_DEFAULTS[city];
    const passwordHash = await bcrypt.hash(input.password, 10);

    let lat = defaults.lat;
    let lng = defaults.lng;
    if (
      typeof input.lat === 'number' &&
      typeof input.lng === 'number' &&
      Number.isFinite(input.lat) &&
      Number.isFinite(input.lng)
    ) {
      const dLat = Math.abs(input.lat - defaults.lat);
      const dLng = Math.abs(input.lng - defaults.lng);
      if (dLat <= 0.16 && dLng <= 0.16) {
        lat = input.lat;
        lng = input.lng;
      }
    }

    const user = await this.users.createUser({
      email: input.email,
      passwordHash,
      name: input.name,
      diet,
      allergens,
      city,
      address: input.address?.trim() || defaults.address,
      lat,
      lng,
      defaultBudgetInr: Math.max(100, Math.round(input.defaultBudgetInr ?? 500)),
      isEvalUser: false,
    });

    const sessionToken = await this.signWebSession(user.id);
    return { user, sessionToken };
  }

  async login(email: string, password: string): Promise<{ user: UserProfile; sessionToken: string } | null> {
    const found = await this.users.findByEmailWithPassword(email);
    if (!found) return null;
    const ok = await bcrypt.compare(password, found.passwordHash);
    if (!ok) return null;
    const sessionToken = await this.signWebSession(found.user.id);
    return { user: found.user, sessionToken };
  }

  async signWebSession(userId: string): Promise<string> {
    return new SignJWT({ typ: 'web_session' })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(userId)
      .setIssuedAt()
      .setExpirationTime('7d')
      .sign(this.secretKey);
  }

  async verifyWebSession(token: string): Promise<UserProfile | null> {
    try {
      const { payload } = await jwtVerify(token, this.secretKey);
      if (payload.typ !== 'web_session' || !payload.sub) return null;
      return this.users.findById(payload.sub);
    } catch {
      return null;
    }
  }

  async mintMcpToken(params: {
    userId: string;
    label: string;
    preset?: ScopePreset;
    scopes?: readonly McpScope[];
    ttlSeconds?: number;
    tokenType?: 'short_jwt' | 'vault_key';
  }): Promise<{
    tokenId: string;
    token: string;
    tokenType: 'short_jwt' | 'vault_key';
    scopes: readonly string[];
    expiresAt: Date;
  }> {
    const scopes = params.scopes ?? SCOPE_PRESETS[params.preset ?? 'full'];
    const ttlSeconds = Math.min(Math.max(params.ttlSeconds ?? 900, 60), 7 * 24 * 3600);
    const tokenId = randomUUID();
    const nowSec = Math.floor(Date.now() / 1000);
    const expSec = nowSec + ttlSeconds;
    const expiresAt = new Date(expSec * 1000);
    const tokenType = params.tokenType ?? 'short_jwt';

    let rawToken: string;
    if (tokenType === 'vault_key') {
      rawToken = `twg_vault_${randomBytes(24).toString('base64url')}`;
    } else {
      rawToken = await new SignJWT({
        typ: 'mcp_access',
        scopes: [...scopes],
      })
        .setProtectedHeader({ alg: 'HS256' })
        .setSubject(params.userId)
        .setJti(tokenId)
        .setIssuedAt(nowSec)
        .setExpirationTime(expSec)
        .sign(this.secretKey);
    }

    await this.vault.createTokenRecord({
      id: tokenId,
      userId: params.userId,
      label: params.label.trim() || 'MCP Client Token',
      tokenType,
      secretHash: sha256Hex(rawToken),
      scopes,
      expiresAt,
    });

    return { tokenId, token: rawToken, tokenType, scopes, expiresAt };
  }

  async exchangeVaultKeyForShortJwt(
    vaultKey: string,
    ttlSeconds = 900,
  ): Promise<{ accessToken: string; expiresIn: number; scopes: readonly string[] } | null> {
    const record = await this.vault.findBySecretHash(sha256Hex(vaultKey.trim()));
    if (!record || record.tokenType !== 'vault_key') return null;
    if (record.revokedAt !== null || record.expiresAt.getTime() <= Date.now()) return null;

    await this.vault.touchLastUsed(record.id);
    const minted = await this.mintMcpToken({
      userId: record.userId,
      label: `${record.label} (exchanged short JWT)`,
      scopes: record.scopes as McpScope[],
      ttlSeconds,
      tokenType: 'short_jwt',
    });

    return {
      accessToken: minted.token,
      expiresIn: ttlSeconds,
      scopes: minted.scopes,
    };
  }

  async verifyMcpBearerToken(rawToken: string): Promise<VerifiedMcpAuth | null> {
    const token = rawToken.trim();
    if (!token) return null;

    try {
      const { payload } = await jwtVerify(token, this.secretKey);
      if (payload.typ !== 'mcp_access' || !payload.sub || !payload.jti || !payload.exp) {
        return null;
      }

      const record = await this.vault.findById(payload.jti);
      if (!record || record.userId !== payload.sub) return null;
      if (record.revokedAt !== null) return null;
      if (record.expiresAt.getTime() <= Date.now()) return null;

      const user = await this.users.findById(payload.sub);
      if (!user) return null;

      await this.vault.touchLastUsed(record.id).catch(() => {});

      return {
        user,
        tokenId: record.id,
        tokenLabel: record.label,
        scopes: Array.isArray(record.scopes) ? record.scopes : [],
        expiresAt: payload.exp,
      };
    } catch {
      return null;
    }
  }

  /**
   * Required Automated Judge Contract: POST /api/eval/token
   * Defaults city to Bengaluru (where R001 / D0001 live) and mints a 24h `full`-scoped token.
   */
  async provisionEvalUserAndToken(input: {
    diet?: string;
    allergens?: readonly string[];
    city?: string;
    budget?: number;
  }): Promise<{ token: string; user: UserProfile }> {
    const city: City = normalizeCity(input.city); // Defaults to Bengaluru if omitted!
    const diet: Diet = normalizeDiet(input.diet);
    const allergens: Allergen[] = normalizeAllergens(input.allergens);
    const defaults = CITY_DEFAULTS[city];
    const id = randomUUID();
    const budget = Math.max(50, Math.round(input.budget ?? 500));

    const user = await this.users.createUser({
      id,
      email: `eval-${id.slice(0, 8)}@eval.twiggy.local`,
      passwordHash: '!eval-user-no-password-login!',
      name: `Eval User (${city})`,
      diet,
      allergens,
      city,
      address: defaults.address,
      lat: defaults.lat,
      lng: defaults.lng,
      defaultBudgetInr: budget,
      isEvalUser: true,
    });

    // Long-lived 24-hour full-scoped token so automated judge suites never suffer premature expiry
    const minted = await this.mintMcpToken({
      userId: user.id,
      label: 'Automated Eval Token',
      preset: 'full',
      ttlSeconds: 24 * 3600,
      tokenType: 'short_jwt',
    });

    return { token: minted.token, user };
  }
}
