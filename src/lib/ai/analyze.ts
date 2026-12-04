import { ApiError, FinishReason, GoogleGenAI, ThinkingLevel } from "@google/genai";
import { z } from "zod";
import { AnalysisResult, clampScore, type AnalysisResultData } from "./schema";
import { buildUserParts, systemPromptFor, type PromptInput } from "./prompt";

// gemini-2.5-flash shut down on 2026-12-01; Google now routes its requests
// to gemini-3.5-flash-lite, so the app pins that model explicitly (and its
// default thinking level, minimal, so a change to Google's default cannot
// silently change behaviour). gemini-3.8-flash was tried first but was
// overloaded (503) or slower than the routes' 300 s limit in live checks.
// Gemini 3 models deprecate temperature/top_p/top_k and reject prefilled
// model turns: send neither.
export const MODEL = "gemini-3.5-flash-lite";
export const THINKING_LEVEL = ThinkingLevel.MINIMAL;

// Each attempt is cut off after ATTEMPT_TIMEOUT_MS. An overloaded model
// (HTTP 503) is retried once after RETRY_DELAY_MS. Worst case
// 2 x 115 s + 2 s stays under the analysis routes' 300 s maxDuration.
export const ATTEMPT_TIMEOUT_MS = 115_000;
export const RETRY_DELAY_MS = 2_000;
const MAX_ATTEMPTS = 2;

/** Thrown when the model declines to analyze the content (safety block). */
export class AnalysisRefusedError extends Error {
  constructor() {
    super("The AI declined to analyze this content.");
    this.name = "AnalysisRefusedError";
  }
}

/** Thrown when a Gemini call takes longer than ATTEMPT_TIMEOUT_MS. */
export class AITimeoutError extends Error {
  constructor() {
    super(`Gemini did not respond within ${ATTEMPT_TIMEOUT_MS / 1000} s`);
    this.name = "AITimeoutError";
  }
}

/** Thrown when GEMINI_API_KEY is missing or still a placeholder. */
export class AIConfigError extends Error {
  constructor(detail: string) {
    super(`GEMINI_API_KEY is not configured: ${detail}. Set a real key in .env.local (local) or the Vercel project settings (production).`);
    this.name = "AIConfigError";
  }
}

let _client: GoogleGenAI | null = null;
function getClient(): GoogleGenAI {
  if (!_client) {
    const key = process.env.GEMINI_API_KEY;
    if (!key) throw new AIConfigError("the variable is unset");
    if (key.toLowerCase().includes("placeholder")) {
      throw new AIConfigError("it still contains the placeholder value");
    }
    _client = new GoogleGenAI({ apiKey: key }); // server-only
  }
  return _client;
}

// The response schema Gemini constrains its JSON output to,
// derived from the same Zod schema used for validation.
const RESPONSE_JSON_SCHEMA = z.toJSONSchema(AnalysisResult);

export interface AnalyzeOutput {
  result: AnalysisResultData;
  /** Model version that actually produced the response. */
  servedBy: string;
  /** Token counts reported by the API (for cost tracking and logs). */
  usage: TokenUsage;
}

export interface TokenUsage {
  promptTokens: number;
  outputTokens: number;
  thoughtsTokens: number;
  totalTokens: number;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** One generateContent call, aborted after ATTEMPT_TIMEOUT_MS. */
async function generate(client: GoogleGenAI, input: PromptInput) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ATTEMPT_TIMEOUT_MS);
  try {
    return await client.models.generateContent({
      model: MODEL,
      contents: [{ role: "user", parts: buildUserParts(input) }],
      config: {
        systemInstruction: systemPromptFor(input.outputLanguage ?? "en"),
        responseMimeType: "application/json",
        responseJsonSchema: RESPONSE_JSON_SCHEMA,
        maxOutputTokens: 16000,
        thinkingConfig: { thinkingLevel: THINKING_LEVEL },
        abortSignal: controller.signal,
      },
    });
  } catch (error) {
    if (controller.signal.aborted) throw new AITimeoutError();
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

/** generate(), retried once when the model is overloaded (HTTP 503). */
async function generateWithRetry(client: GoogleGenAI, input: PromptInput) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await generate(client, input);
    } catch (error) {
      if (attempt >= MAX_ATTEMPTS || !(error instanceof ApiError && error.status === 503)) throw error;
      console.warn(`Gemini overloaded (503), retrying in ${RETRY_DELAY_MS} ms`);
      await sleep(RETRY_DELAY_MS);
    }
  }
}

export async function analyze(input: PromptInput): Promise<AnalyzeOutput> {
  const client = getClient();

  const response = await generateWithRetry(client, input);

  // Safety blocks surface as prompt feedback (input blocked) or as a
  // candidate finish reason (output blocked) — check before reading text.
  const finishReason = response.candidates?.[0]?.finishReason;
  if (
    response.promptFeedback?.blockReason ||
    finishReason === FinishReason.SAFETY ||
    finishReason === FinishReason.PROHIBITED_CONTENT ||
    finishReason === FinishReason.BLOCKLIST
  ) {
    throw new AnalysisRefusedError();
  }

  const text = response.text;
  if (!text) {
    throw new Error("Model response contained no text");
  }

  const parsed = AnalysisResult.parse(JSON.parse(text));
  return {
    result: { ...parsed, fit_score: clampScore(parsed.fit_score) },
    servedBy: response.modelVersion ?? MODEL,
    usage: {
      promptTokens: response.usageMetadata?.promptTokenCount ?? 0,
      outputTokens: response.usageMetadata?.candidatesTokenCount ?? 0,
      thoughtsTokens: response.usageMetadata?.thoughtsTokenCount ?? 0,
      totalTokens: response.usageMetadata?.totalTokenCount ?? 0,
    },
  };
}
