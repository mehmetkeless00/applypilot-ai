import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const generateMock = vi.fn();

vi.mock("@google/genai", () => ({
  ApiError: class extends Error {
    status: number;
    constructor({ message, status }: { message: string; status: number }) {
      super(message);
      this.status = status;
    }
  },
  GoogleGenAI: class {
    models = { generateContent: generateMock };
  },
  FinishReason: {
    STOP: "STOP",
    SAFETY: "SAFETY",
    PROHIBITED_CONTENT: "PROHIBITED_CONTENT",
    BLOCKLIST: "BLOCKLIST",
  },
  ThinkingLevel: { MINIMAL: "MINIMAL", MEDIUM: "MEDIUM" },
}));

import { ApiError } from "@google/genai";
import {
  analyze,
  AnalysisRefusedError,
  AITimeoutError,
  ATTEMPT_TIMEOUT_MS,
  MODEL,
  RETRY_DELAY_MS,
} from "./analyze";

// The client is cached module-wide, so config errors are tested against
// a fresh copy of the module before any successful call caches a client.
async function freshAnalyze() {
  vi.resetModules();
  return await import("./analyze");
}

const input = {
  jobTitle: "Backend Engineer",
  company: "Acme",
  jobDescription: "We need someone who knows Go and Postgres.",
  resumeText: "I have 6 years of Go experience.",
};

const validPayload = {
  fit_score: 81,
  fit_summary: "Strong match.",
  missing_skills: [],
  strengths: [{ strength: "Go", evidence: "6 years of Go experience." }],
  tailored_summary: "Experienced backend engineer.",
  cover_letter: "Dear team, ...",
  ats_keywords: [
    {
      keyword: "Go",
      status: "matched",
      importance: "required",
      suggestion: "Keep Go prominent in your skills list.",
    },
  ],
  resume_suggestions: [
    {
      section: "Summary",
      original_text: "I have 6 years of Go experience.",
      improved_text: "Backend engineer with 6 years of production Go experience.",
      reason: "Mirrors the job's core requirement in the first line.",
      impact: "high",
    },
  ],
};

function mockResponse(overrides: Record<string, unknown> = {}) {
  return {
    text: JSON.stringify(validPayload),
    modelVersion: MODEL,
    candidates: [{ finishReason: "STOP" }],
    ...overrides,
  };
}

beforeEach(() => {
  generateMock.mockReset();
  process.env.GEMINI_API_KEY = "test-gemini-key";
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("analyze", () => {
  it("returns the parsed result and serving model", async () => {
    generateMock.mockResolvedValue(mockResponse());
    const { result, servedBy } = await analyze(input);
    expect(result.fit_score).toBe(81);
    expect(result.strengths).toHaveLength(1);
    expect(servedBy).toBe(MODEL);
  });

  it("requests Gemini 3.5 Flash-Lite with schema-constrained JSON output", async () => {
    generateMock.mockResolvedValue(mockResponse());
    await analyze(input);
    const params = generateMock.mock.calls[0][0];
    expect(params.model).toBe("gemini-3.5-flash-lite");
    expect(params.config.responseMimeType).toBe("application/json");
    expect(params.config.responseJsonSchema).toBeDefined();
    expect(params.config.systemInstruction).toContain("career coach");
  });

  it("pins the thinking level to minimal", async () => {
    generateMock.mockResolvedValue(mockResponse());
    await analyze(input);
    const { config } = generateMock.mock.calls[0][0];
    expect(config.thinkingConfig).toEqual({ thinkingLevel: "MINIMAL" });
    expect(config.thinkingConfig).not.toHaveProperty("thinkingBudget");
  });

  it("sends no sampling parameters and no prefilled model turn (Gemini 3 rules)", async () => {
    generateMock.mockResolvedValue(mockResponse());
    await analyze(input);
    const { config, contents } = generateMock.mock.calls[0][0];
    for (const key of ["temperature", "topP", "topK", "candidateCount"]) {
      expect(config).not.toHaveProperty(key);
    }
    expect(contents).toHaveLength(1);
    expect(contents[0].role).toBe("user");
  });

  it("returns token usage from the response metadata", async () => {
    generateMock.mockResolvedValue(
      mockResponse({
        usageMetadata: {
          promptTokenCount: 1200,
          candidatesTokenCount: 900,
          thoughtsTokenCount: 400,
          totalTokenCount: 2500,
        },
      }),
    );
    const { usage } = await analyze(input);
    expect(usage).toEqual({ promptTokens: 1200, outputTokens: 900, thoughtsTokens: 400, totalTokens: 2500 });
  });

  it("reports zero usage when the API omits metadata", async () => {
    generateMock.mockResolvedValue(mockResponse());
    const { usage } = await analyze(input);
    expect(usage).toEqual({ promptTokens: 0, outputTokens: 0, thoughtsTokens: 0, totalTokens: 0 });
  });

  it("instructs the model to never alter resume facts or dates", async () => {
    generateMock.mockResolvedValue(mockResponse());
    await analyze(input);
    const system = generateMock.mock.calls[0][0].config.systemInstruction;
    expect(system).toContain("Factual integrity");
    // Recency comes only from the supplied <current_date>, never the
    // model's own assumption — and dates are never altered because of it.
    expect(system).toContain("Judge recency only against that date");
    expect(system).toContain('Never alter, doubt, or "correct" a resume date');
    expect(system).toMatch(/never write "assumed"/i);
  });

  it("throws AnalysisRefusedError when the prompt is blocked", async () => {
    generateMock.mockResolvedValue(
      mockResponse({
        text: undefined,
        promptFeedback: { blockReason: "SAFETY" },
        candidates: [],
      }),
    );
    await expect(analyze(input)).rejects.toBeInstanceOf(AnalysisRefusedError);
  });

  it("throws AnalysisRefusedError when the output is safety-blocked", async () => {
    generateMock.mockResolvedValue(
      mockResponse({ text: undefined, candidates: [{ finishReason: "SAFETY" }] }),
    );
    await expect(analyze(input)).rejects.toBeInstanceOf(AnalysisRefusedError);
  });

  it("clamps out-of-range scores from the model", async () => {
    generateMock.mockResolvedValue(
      mockResponse({ text: JSON.stringify({ ...validPayload, fit_score: 130 }) }),
    );
    const { result } = await analyze(input);
    expect(result.fit_score).toBe(100);
  });

  it("reports the concrete model version that served the response", async () => {
    generateMock.mockResolvedValue(
      mockResponse({ modelVersion: "gemini-3.5-flash-lite-001" }),
    );
    const { servedBy } = await analyze(input);
    expect(servedBy).toBe("gemini-3.5-flash-lite-001");
  });

  it("throws when the response has no text", async () => {
    generateMock.mockResolvedValue(
      mockResponse({ text: undefined, candidates: [{ finishReason: "STOP" }] }),
    );
    await expect(analyze(input)).rejects.toThrow(/no text/);
  });

  it("retries once when the model is overloaded (503)", async () => {
    vi.useFakeTimers();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    generateMock
      .mockRejectedValueOnce(new ApiError({ message: "high demand", status: 503 }))
      .mockResolvedValueOnce(mockResponse());
    const pending = analyze(input);
    await vi.advanceTimersByTimeAsync(RETRY_DELAY_MS);
    const { result } = await pending;
    expect(result.fit_score).toBe(81);
    expect(generateMock).toHaveBeenCalledTimes(2);
  });

  it("gives up after the second 503", async () => {
    vi.useFakeTimers();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    generateMock.mockRejectedValue(new ApiError({ message: "high demand", status: 503 }));
    const pending = analyze(input);
    const assertion = expect(pending).rejects.toMatchObject({ status: 503 });
    await vi.advanceTimersByTimeAsync(RETRY_DELAY_MS);
    await assertion;
    expect(generateMock).toHaveBeenCalledTimes(2);
  });

  it("does not retry rate limits (429) or other errors", async () => {
    generateMock.mockRejectedValue(new ApiError({ message: "quota", status: 429 }));
    await expect(analyze(input)).rejects.toMatchObject({ status: 429 });
    expect(generateMock).toHaveBeenCalledTimes(1);
  });

  it("aborts a call that exceeds the timeout and throws AITimeoutError", async () => {
    vi.useFakeTimers();
    generateMock.mockImplementation(
      ({ config }: { config: { abortSignal: AbortSignal } }) =>
        new Promise((_, reject) => {
          config.abortSignal.addEventListener("abort", () => reject(new Error("This operation was aborted")));
        }),
    );
    const pending = analyze(input);
    const assertion = expect(pending).rejects.toBeInstanceOf(AITimeoutError);
    await vi.advanceTimersByTimeAsync(ATTEMPT_TIMEOUT_MS);
    await assertion;
    expect(generateMock).toHaveBeenCalledTimes(1);
  });

  it("keeps the worst case within the routes' 300 s limit", () => {
    expect(2 * ATTEMPT_TIMEOUT_MS + RETRY_DELAY_MS).toBeLessThan(300_000);
  });

  it("throws AIConfigError when the key is unset", async () => {
    delete process.env.GEMINI_API_KEY;
    const mod = await freshAnalyze();
    await expect(mod.analyze(input)).rejects.toBeInstanceOf(mod.AIConfigError);
  });

  it("throws AIConfigError when the key is a placeholder", async () => {
    process.env.GEMINI_API_KEY = "placeholder";
    const mod = await freshAnalyze();
    await expect(mod.analyze(input)).rejects.toBeInstanceOf(mod.AIConfigError);
  });
});
