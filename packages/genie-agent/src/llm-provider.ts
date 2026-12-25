import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { createGroq } from '@ai-sdk/groq';
import { createOpenAI } from '@ai-sdk/openai';
import type { LanguageModelV1 } from 'ai';
import type { LlmProviderConfig } from './types.js';

export function buildLanguageModels(config: LlmProviderConfig): LanguageModelV1[] {
  const models: LanguageModelV1[] = [];

  if (config.llmProvider === 'openai-compatible' && config.openAiCompatBaseUrl) {
    const isOpenRouter = config.openAiCompatBaseUrl.includes('openrouter.ai');
    const openai = createOpenAI({
      baseURL: config.openAiCompatBaseUrl,
      apiKey: config.openAiCompatApiKey ?? 'local-dev',
      headers: isOpenRouter
        ? {
            'HTTP-Referer': config.publicBaseUrl,
            'X-Title': 'Twiggy Genie',
          }
        : undefined,
    });
    models.push(openai(config.openAiCompatModel || 'google/gemma-4-31b-it:free'));
  } else if (config.llmProvider === 'gemini' && config.googleApiKey) {
    const google = createGoogleGenerativeAI({ apiKey: config.googleApiKey });
    models.push(google(config.geminiModel));
  } else if (config.llmProvider === 'groq' && config.groqApiKey) {
    const groq = createGroq({ apiKey: config.groqApiKey });
    if (config.evalLockModel) {
      models.push(groq(config.groqModel));
    } else {
      const candidates = [config.groqModel, 'qwen/qwen3.8-27b', 'openai/gpt-oss-20b'];
      for (const id of new Set(candidates)) models.push(groq(id));
    }
  }

  // Fallback only when primary provider has no key configured at all
  if (models.length === 0 && config.openAiCompatBaseUrl && config.openAiCompatApiKey) {
    const openai = createOpenAI({
      baseURL: config.openAiCompatBaseUrl,
      apiKey: config.openAiCompatApiKey,
      headers: config.openAiCompatBaseUrl.includes('openrouter.ai')
        ? { 'HTTP-Referer': config.publicBaseUrl, 'X-Title': 'Twiggy Genie' }
        : undefined,
    });
    models.push(openai(config.openAiCompatModel || 'google/gemma-4-31b-it:free'));
  }
  if (models.length === 0 && config.groqApiKey) {
    const groq = createGroq({ apiKey: config.groqApiKey });
    models.push(groq(config.groqModel));
  }
  if (models.length === 0 && config.googleApiKey) {
    const google = createGoogleGenerativeAI({ apiKey: config.googleApiKey });
    models.push(google(config.geminiModel));
  }

  return models;
}
