import { GoogleGenAI, ThinkingLevel, type Schema } from '@google/genai';
import type { GeminiModelId, ThinkingLevelName } from '../src/shared/types.ts';

let cachedClient: GoogleGenAI | null = null;

function getClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error(
      'GEMINI_API_KEY is not configured. Add a valid key in Settings > Secrets to run live AI turns.'
    );
  }
  if (!cachedClient) {
    cachedClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedClient;
}

function mapThinkingLevel(model: GeminiModelId, level: ThinkingLevelName): ThinkingLevel {
  if (level === 'minimal') {
    // gemini-4-hydrogen does not support MINIMAL; map gracefully to LOW
    return model === 'gemini-3.1-flash-lite' ? ThinkingLevel.MINIMAL : ThinkingLevel.LOW;
  }
  if (level === 'low') return ThinkingLevel.LOW;
  if (level === 'high') return ThinkingLevel.HIGH;
  return ThinkingLevel.MEDIUM;
}

export async function generateSeatStream(params: {
  model: GeminiModelId;
  thinkingLevel: ThinkingLevelName;
  systemInstruction: string;
  prompt: string;
  onChunk?: (text: string) => void;
  signal?: AbortSignal;
}): Promise<{ text: string; durationMs: number; tokenEstimate: number }> {
  const ai = getClient();
  const started = Date.now();
  const responseStream = await ai.models.generateContentStream({
    model: params.model,
    contents: params.prompt,
    config: {
      systemInstruction: params.systemInstruction,
      thinkingConfig: {
        thinkingLevel: mapThinkingLevel(params.model, params.thinkingLevel),
      },
    },
  });

  let fullText = '';
  for await (const chunk of responseStream) {
    if (params.signal?.aborted) {
      throw new Error('Turn aborted by user');
    }
    const piece = chunk.text ?? '';
    if (piece) {
      fullText += piece;
      params.onChunk?.(piece);
    }
  }

  const durationMs = Date.now() - started;
  const tokenEstimate = Math.max(1, Math.round((params.prompt.length + fullText.length) / 4));
  return { text: fullText.trim(), durationMs, tokenEstimate };
}

export async function generateText(params: {
  model?: GeminiModelId;
  thinkingLevel?: ThinkingLevelName;
  systemInstruction?: string;
  prompt: string;
}): Promise<{ text: string; durationMs: number }> {
  const ai = getClient();
  const model = params.model ?? 'gemini-4-hydrogen';
  const started = Date.now();
  const response = await ai.models.generateContent({
    model,
    contents: params.prompt,
    config: {
      systemInstruction: params.systemInstruction,
      thinkingConfig: {
        thinkingLevel: mapThinkingLevel(model, params.thinkingLevel ?? 'low'),
      },
    },
  });
  return {
    text: (response.text ?? '').trim(),
    durationMs: Date.now() - started,
  };
}

export async function generateStructuredJson<T>(params: {
  model?: GeminiModelId;
  thinkingLevel?: ThinkingLevelName;
  systemInstruction?: string;
  prompt: string;
  schema: Schema;
}): Promise<{ data: T; durationMs: number }> {
  const ai = getClient();
  const model = params.model ?? 'gemini-4-hydrogen';
  const started = Date.now();
  const response = await ai.models.generateContent({
    model,
    contents: params.prompt,
    config: {
      systemInstruction: params.systemInstruction,
      responseMimeType: 'application/json',
      responseSchema: params.schema,
      thinkingConfig: {
        thinkingLevel: mapThinkingLevel(model, params.thinkingLevel ?? 'low'),
      },
    },
  });

  const raw = (response.text ?? '{}').trim();
  const parsed = JSON.parse(raw) as T;
  return {
    data: parsed,
    durationMs: Date.now() - started,
  };
}
