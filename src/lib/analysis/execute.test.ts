import { ApiError } from "@google/genai";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AITimeoutError } from "@/lib/ai/analyze";
import { analysisErrorResponse } from "./execute";

afterEach(() => vi.restoreAllMocks());

describe("analysisErrorResponse", () => {
  it("maps a retired or unavailable model (404) to 502 and logs the model to update", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = analysisErrorResponse(
      new ApiError({ message: "models/gemini-3.5-flash-lite is no longer available", status: 404 }),
    );
    expect(res.status).toBe(502);
    expect((await res.json()).error).toMatch(/AI service returned an error/);
    expect(log.mock.calls[0][0]).toContain("Gemini model unavailable (gemini-3.5-flash-lite)");
  });

  it("maps an overloaded model (503) to the busy message", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const res = analysisErrorResponse(new ApiError({ message: "high demand", status: 503 }));
    expect(res.status).toBe(503);
    expect((await res.json()).error).toMatch(/busy/i);
  });

  it("maps a timed-out call to 504 with the busy message", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const res = analysisErrorResponse(new AITimeoutError());
    expect(res.status).toBe(504);
    expect((await res.json()).error).toMatch(/busy/i);
  });

  it("still maps rate limits to 429", () => {
    const res = analysisErrorResponse(new ApiError({ message: "quota", status: 429 }));
    expect(res.status).toBe(429);
  });
});
