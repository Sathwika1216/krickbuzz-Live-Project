import { env } from '../../config/env';
import { logger } from '../../config/logger';

export type AiProvider = 'gemini' | 'groq';

export interface AiGenerateOptions {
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
}

export class AiClient {
  private readonly provider: AiProvider;
  private readonly geminiApiKey?: string;
  private readonly geminiModel: string;
  private readonly groqApiKey?: string;
  private readonly groqModel: string;
  private readonly timeoutMs: number;
  private readonly fetchFn: typeof fetch;

  constructor(config: AiClientConfig = {}) {
    this.provider = config.provider ?? env.AI_PROVIDER;
    this.geminiApiKey = config.geminiApiKey ?? (process.env.GEMINI_API_KEY || env.GEMINI_API_KEY);
    this.geminiModel = config.geminiModel ?? env.GEMINI_MODEL;
    this.groqApiKey = config.groqApiKey ?? (process.env.GROQ_API_KEY || env.GROQ_API_KEY);
    this.groqModel = config.groqModel ?? env.GROQ_MODEL;
    this.timeoutMs = config.timeoutMs ?? env.AI_TIMEOUT_MS;
    this.fetchFn = config.fetchFn ?? fetch;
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
   * Calls the configured LLM provider (Gemini or Groq) with a strict timeout.
   * Returns trimmed text on success or null when unconfigured/failed.
   */
  public async generateText(options: AiGenerateOptions): Promise<string | null> {
    if (!this.isConfigured()) {
      return null;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? this.timeoutMs);

    try {
      if (this.provider === 'groq') {
        return await this.callGroq(options, controller.signal);
      }
      return await this.callGemini(options, controller.signal);
    } catch (err) {
      logger.warn('AI provider request failed', {
        provider: this.provider,
        error: err instanceof Error ? err.message : String(err),
      });
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  private async callGemini(options: AiGenerateOptions, signal: AbortSignal): Promise<string | null> {
    const apiKey = this.geminiApiKey!.trim();
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(this.geminiModel)}:generateContent`;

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

    const response = await this.fetchFn(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify(body),
      signal,
    });

    if (!response.ok) {
      logger.warn('Gemini API returned non-OK status', { status: response.status });
      return null;
    }

    const data = (await response.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const text = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
    return text && text.length > 0 ? text : null;
  }

  private async callGroq(options: AiGenerateOptions, signal: AbortSignal): Promise<string | null> {
    const apiKey = this.groqApiKey!.trim();
    const url = 'https://api.groq.com/openai/v1/chat/completions';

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

    const response = await this.fetchFn(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(body),
      signal,
    });

    if (!response.ok) {
      logger.warn('Groq API returned non-OK status', { status: response.status });
      return null;
    }

    const data = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const text = data.choices?.[0]?.message?.content?.trim();
    return text && text.length > 0 ? text : null;
  }
}
