import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import dotenv from 'dotenv';

for (const candidate of [
  resolve(process.cwd(), '.env'),
  resolve(process.cwd(), '../../.env'),
]) {
  if (existsSync(candidate)) {
    dotenv.config({ path: candidate, override: false });
  }
}

export interface AppConfig {
  readonly nodeEnv: 'development' | 'test' | 'production';
  readonly port: number;
  readonly host: string;
  readonly publicBaseUrl: string;
  readonly corsOrigin: string;
  readonly databaseUrl: string;
  readonly redisUrl: string | undefined;
  readonly jwtSecret: string;
  readonly llmProvider: 'gemini' | 'groq' | 'openai-compatible';
  readonly googleApiKey: string | undefined;
  readonly geminiModel: string;
  readonly groqApiKey: string | undefined;
  readonly groqModel: string;
  readonly openAiCompatBaseUrl: string | undefined;
  readonly openAiCompatApiKey: string | undefined;
  readonly openAiCompatModel: string | undefined;
  readonly evalLockModel: boolean;
  readonly enableSimulator: boolean;
  readonly enableDemoAdvance: boolean;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const nodeEnv =
    env.NODE_ENV === 'production'
      ? 'production'
      : env.NODE_ENV === 'test'
        ? 'test'
        : 'development';

  const jwtSecret =
    env.JWT_SECRET?.trim() ||
    (nodeEnv === 'production'
      ? (() => {
          throw new Error('JWT_SECRET must be set in production (minimum 32 chars).');
        })()
      : 'twiggy-genie-dev-jwt-secret-change-in-production-32chars');

  if (nodeEnv === 'production' && jwtSecret.length < 32) {
    throw new Error('JWT_SECRET must be at least 32 characters in production.');
  }

  const rawProvider = (env.LLM_PROVIDER ?? 'gemini').toLowerCase();
  const llmProvider: AppConfig['llmProvider'] =
    rawProvider === 'groq'
      ? 'groq'
      : rawProvider === 'openai-compatible'
        ? 'openai-compatible'
        : 'gemini';

  const databaseUrl =
    env.DATABASE_URL?.trim() ||
    (nodeEnv === 'production'
      ? (() => {
          throw new Error('DATABASE_URL must be set in production (PGlite fallback is disabled in production).');
        })()
      : 'pglite://.twiggy-local-pg');

  return {
    nodeEnv,
    port: Number.parseInt(env.PORT ?? '4000', 10) || 4000,
    host: env.HOST ?? '0.0.0.0',
    publicBaseUrl: (env.PUBLIC_BASE_URL ?? 'http://localhost:4000').replace(/\/+$/, ''),
    corsOrigin: env.CORS_ORIGIN ?? 'http://localhost:3000',
    databaseUrl,
    redisUrl: env.REDIS_URL?.trim() || undefined,
    jwtSecret,
    llmProvider,
    googleApiKey: env.GOOGLE_GENERATIVE_AI_API_KEY?.trim() || env.GEMINI_API_KEY?.trim() || undefined,
    geminiModel: env.GEMINI_MODEL?.trim() || 'gemini-2.5-flash',
    groqApiKey: env.GROQ_API_KEY?.trim() || undefined,
    groqModel: env.GROQ_MODEL?.trim() || 'openai/gpt-oss-120b',
    openAiCompatBaseUrl: env.OPENAI_COMPAT_BASE_URL?.trim() || undefined,
    openAiCompatApiKey: env.OPENAI_COMPAT_API_KEY?.trim() || undefined,
    openAiCompatModel: env.OPENAI_COMPAT_MODEL?.trim() || undefined,
    evalLockModel: env.EVAL_LOCK_MODEL === 'true',
    enableSimulator: env.DISABLE_SIMULATOR !== 'true' && nodeEnv !== 'test',
    enableDemoAdvance: env.ENABLE_DEMO_ADVANCE === 'true' || nodeEnv !== 'production',
  };
}
