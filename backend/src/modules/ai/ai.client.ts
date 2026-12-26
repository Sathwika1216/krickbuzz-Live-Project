import { env } from '../../config/env';
import { logger } from '../../config/logger';

export type AiProvider = 'gemini' | 'groq';
export type AiFeature = 'commentary' | 'ask' | 'moderation' | 'unspecified';

export interface AiGenerateOptions {
  feature?: AiFeature;
  systemPrompt?: string;
  userPrompt: string;
  maxTokens?: number;
  temperature?: number;
  jsonMode?: boolean;
  timeoutMs?: number;
}

export interface AiClientConfig {
  provider?: AiProvider;
  geminiApiKey?: string;
  geminiModel?: string;
  groqApiKey?: string;
  groqModel?: string;
  timeoutMs?: number;
  fetchFn?: typeof fetch;
  sleepFn?: (delayMs: number) => Promise<void>;
}

export class AiClient {
  private readonly provider: AiProvider;
  private readonly geminiApiKey?: string;
  private readonly geminiModel: string;
  private readonly groqApiKey?: string;
  private readonly groqModel: string;
  private readonly timeoutMs: number;
  private readonly fetchFn: typeof fetch;
  private readonly sleepFn: (delayMs: number) => Promise<void>;
  private providerBlockedUntil = 0;

  constructor(config: AiClientConfig = {}) {
    this.provider = config.provider ?? env.AI_PROVIDER;
    this.geminiApiKey = config.geminiApiKey ?? (process.env.GEMINI_API_KEY || env.GEMINI_API_KEY);
    this.geminiModel = config.geminiModel ?? env.GEMINI_MODEL;
    this.groqApiKey = config.groqApiKey ?? (process.env.GROQ_API_KEY || env.GROQ_API_KEY);
    this.groqModel = config.groqModel ?? env.GROQ_MODEL;
    this.timeoutMs = config.timeoutMs ?? env.AI_TIMEOUT_MS;
    this.fetchFn = config.fetchFn ?? fetch;
    this.sleepFn = config.sleepFn ?? ((delayMs) => new Promise((resolve) => setTimeout(resolve, delayMs)));
  }

  public isConfigured(): boolean {
    if (this.provider === 'groq') {
      return Boolean(this.groqApiKey?.trim());
    }
    return Boolean(this.geminiApiKey?.trim());
  }

  public getProvider(): AiProvider {
    return this.provider;
  }

  /**
   * Calls the configured LLM provider (Gemini or Groq) with a per-attempt timeout.
   * Returns trimmed text on success or null when unconfigured/failed.
   */
  public async generateText(options: AiGenerateOptions): Promise<string | null> {
    const startedAt = Date.now();
    let outcome = 'provider_error';
    let text: string | null = null;
    try {
      if (!this.isConfigured()) {
        outcome = 'unconfigured';
        return null;
      }

      if (this.provider === 'groq') {
        const response = await this.fetchWithRetry(
          'groq',
          'https://api.groq.com/openai/v1/chat/completions',
          this.groqRequest(options),
          options.timeoutMs,
          options.feature
        );
        if (!response) return null;
        const data = (await response.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
        text = data.choices?.[0]?.message?.content?.trim() || null;
      } else {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(this.geminiModel)}:generateContent`;
        const response = await this.fetchWithRetry(
          'gemini',
          url,
          this.geminiRequest(options),
          options.timeoutMs,
          options.feature
        );
        if (!response) return null;
        const data = (await response.json()) as {
          candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        };
        text = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || null;
      }

      outcome = text ? 'success' : 'empty_response';
      return text;
    } catch (err) {
      logger.warn('AI provider request failed', {
        provider: this.provider,
        feature: options.feature ?? 'unspecified',
        error: err instanceof Error ? err.message : String(err),
      });
      return null;
    } finally {
      logger.info('AI usage', {
        provider: this.provider,
        feature: options.feature ?? 'unspecified',
        outcome,
        durationMs: Date.now() - startedAt,
        outputCharacters: text?.length ?? 0,
      });
    }
  }

  private geminiRequest(options: AiGenerateOptions): Omit<RequestInit, 'signal'> {
    const body: Record<string, unknown> = {
      contents: [{ role: 'user', parts: [{ text: options.userPrompt }] }],
      generationConfig: {
        temperature: options.temperature ?? 0.2,
        maxOutputTokens: options.maxTokens ?? 180,
        ...(options.jsonMode ? { responseMimeType: 'application/json' } : {}),
      },
    };

    if (options.systemPrompt) {
      body.systemInstruction = { parts: [{ text: options.systemPrompt }] };
    }

    return {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': this.geminiApiKey!.trim(),
      },
      body: JSON.stringify(body),
    };
  }

  private groqRequest(options: AiGenerateOptions): Omit<RequestInit, 'signal'> {
    const messages: Array<{ role: 'system' | 'user'; content: string }> = [];
    if (options.systemPrompt) {
      messages.push({ role: 'system', content: options.systemPrompt });
    }
    messages.push({ role: 'user', content: options.userPrompt });

    const body: Record<string, unknown> = {
      model: this.groqModel,
      messages,
      temperature: options.temperature ?? 0.2,
      max_tokens: options.maxTokens ?? 180,
      ...(options.jsonMode ? { response_format: { type: 'json_object' } } : {}),
    };

    return {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.groqApiKey!.trim()}`,
      },
      body: JSON.stringify(body),
    };
  }

  private async fetchWithRetry(
    provider: AiProvider,
    url: string,
    init: Omit<RequestInit, 'signal'>,
    timeoutMs = this.timeoutMs,
    feature: AiFeature = 'unspecified'
  ): Promise<Response | null> {
    const maxAttempts = 3;
    const retryableStatuses = new Set([408, 429, 500, 502, 503, 504]);

    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      const cooldownMs = this.providerBlockedUntil - Date.now();
      if (cooldownMs > 0) {
        await this.sleepFn(cooldownMs);
      }
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      let response: Response;
      try {
        response = await this.fetchFn(url, { ...init, signal: controller.signal });
      } catch (err) {
        const timedOut = controller.signal.aborted;
        if (attempt === maxAttempts - 1 || timedOut) {
          logger.warn('AI provider request failed', {
            provider,
            feature,
            attempt: attempt + 1,
            timedOut,
            error: err instanceof Error ? err.message : String(err),
          });
          return null;
        }
        clearTimeout(timer);
        await this.sleepFn(250 * (attempt + 1));
        continue;
      } finally {
        clearTimeout(timer);
      }

      if (response.ok) return response;

      logger.warn('AI provider returned non-OK status', {
        provider,
        feature,
        status: response.status,
        attempt: attempt + 1,
      });
      if (!retryableStatuses.has(response.status) || attempt === maxAttempts - 1) {
        return null;
      }

      const retryAfterMs = this.parseRetryAfter(response.headers.get('retry-after'));
      const delayMs = retryAfterMs ?? 250 * (attempt + 1);
      if (response.status === 429) {
        this.providerBlockedUntil = Math.max(this.providerBlockedUntil, Date.now() + delayMs);
      }
      await this.sleepFn(delayMs);
    }

    return null;
  }

  private parseRetryAfter(value: string | null): number | null {
    if (!value) return null;
    const seconds = Number(value);
    if (Number.isFinite(seconds) && seconds >= 0) {
      return seconds * 1000;
    }
    const timestamp = Date.parse(value);
    return Number.isFinite(timestamp) ? Math.max(0, timestamp - Date.now()) : null;
  }
}
