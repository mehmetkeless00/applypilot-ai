import { FinishReason, GoogleGenAI, ThinkingLevel } from "@google/genai";
import { z } from "zod";
import { AnalysisResult, clampScore, type AnalysisResultData } from "./schema";
import { buildUserParts, systemPromptFor, type PromptInput } from "./prompt";

// gemini-2.5-flash is closed to new projects and shuts down on 2026-12-01
// at the earliest (requests then route to another model), so the app pins
// its successor. Thinking level is pinned too, so a change to Google's
// default cannot silently change behaviour. Gemini 3 models deprecate
// temperature/top_p/top_k and reject prefilled model turns: send neither.
export const MODEL = "gemini-3.8-flash";
export const THINKING_LEVEL = ThinkingLevel.MEDIUM;

/** Thrown when the model declines to analyze the content (safety block). */
export class AnalysisRefusedError extends Error {
  constructor() {
    super("The AI declined to analyze this content.");
    this.name = "AnalysisRefusedError";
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

export async function analyze(input: PromptInput): Promise<AnalyzeOutput> {
  const client = getClient();

  const response = await client.models.generateContent({
    model: MODEL,
    contents: [{ role: "user", parts: buildUserParts(input) }],
    config: {
      systemInstruction: systemPromptFor(input.outputLanguage ?? "en"),
      responseMimeType: "application/json",
      responseJsonSchema: RESPONSE_JSON_SCHEMA,
      maxOutputTokens: 16000,
      thinkingConfig: { thinkingLevel: THINKING_LEVEL },
    },
  });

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
