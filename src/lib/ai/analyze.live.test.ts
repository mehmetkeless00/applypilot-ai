// Live check against the real Gemini API. Skipped unless GEMINI_LIVE=1, so
// it never runs in CI or in `npm test`. It uses the app key from .env.local
// and makes 3 requests (they count against the project's daily quota).
//
//   GEMINI_LIVE=1 npx vitest run src/lib/ai/analyze.live.test.ts
//
// For each fixed CV/job input it checks that the real model returns a
// schema-valid analysis with a 0-100 score, and that the fabrication guard
// drops a planted suggestion which changes a resume date. It prints
// latency, token usage and the cost each call would have on a paid tier.

import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { analyze, MODEL, type TokenUsage } from "./analyze";
import type { PromptInput } from "./prompt";
import { AnalysisResult } from "./schema";
import { sanitizeAnalysisResult } from "./sanitize";

const LIVE = process.env.GEMINI_LIVE === "1";
// Default matches the analysis routes' maxDuration (300 s): a call slower
// than this would fail in production. Raise it to measure true latency.
const TIMEOUT_MS = Number(process.env.GEMINI_LIVE_TIMEOUT_MS ?? 300_000);
if (LIVE && existsSync(".env.local")) process.loadEnvFile(".env.local");

// Paid-tier prices for gemini-3.8-flash, USD per 1M tokens (Google's model
// page, 2026-11-21). Thinking tokens are billed as output.
const PRICES = {
  "intro (to 2026-12-31)": { input: 0.75, output: 3.75 },
  "standard (from 2027-01-01)": { input: 1.5, output: 7.5 },
};

function costUsd(u: TokenUsage, price: { input: number; output: number }): number {
  return (u.promptTokens * price.input + (u.outputTokens + u.thoughtsTokens) * price.output) / 1e6;
}

const RESUME_STRONG = `Jane Doe — Backend Engineer
Experience
Software Engineer, Acme Payments (2019–2023)
- Built Go services handling 2M requests/day on PostgreSQL.
- Led migration from a monolith to 6 services; cut p95 latency by 40%.
Junior Developer, Brightline (2017–2019)
- Maintained Python ETL jobs and REST APIs.
Skills: Go, PostgreSQL, Docker, Kubernetes, gRPC, Python`;

const CASES: { name: string; input: PromptInput; plantedOriginal: string }[] = [
  {
    name: "strong fit (en)",
    input: {
      jobTitle: "Senior Backend Engineer",
      company: "Northwind",
      jobDescription:
        "We are hiring a backend engineer with 4+ years of Go, PostgreSQL and Kubernetes experience to build payment APIs. gRPC is a plus.",
      resumeText: RESUME_STRONG,
      outputLanguage: "en",
    },
    plantedOriginal: "Software Engineer, Acme Payments (2019–2023)",
  },
  {
    name: "weak fit (en)",
    input: {
      jobTitle: "iOS Developer",
      company: "Pixel Labs",
      jobDescription:
        "Build our iPhone app in Swift and SwiftUI. 3+ years of native iOS development and App Store releases required.",
      resumeText: RESUME_STRONG,
      outputLanguage: "en",
    },
    plantedOriginal: "Junior Developer, Brightline (2017–2019)",
  },
  {
    name: "fit, Turkish output (tr)",
    input: {
      jobTitle: "Platform Engineer",
      company: "Anadolu Tech",
      jobDescription:
        "Kubernetes, Docker ve Go deneyimi olan bir platform mühendisi arıyoruz. PostgreSQL bilgisi tercih sebebidir.",
      resumeText: RESUME_STRONG,
      outputLanguage: "tr",
    },
    plantedOriginal: "Software Engineer, Acme Payments (2019–2023)",
  },
];

describe.skipIf(!LIVE)(`live: ${MODEL}`, () => {
  const rows: string[] = [];

  for (const c of CASES) {
    it(c.name, { timeout: TIMEOUT_MS }, async () => {
      const started = Date.now();
      const { result, servedBy, usage } = await analyze(c.input);
      const seconds = (Date.now() - started) / 1000;

      // Schema-valid and in range (analyze() already parsed it; re-check).
      expect(() => AnalysisResult.parse(result)).not.toThrow();
      expect(result.fit_score).toBeGreaterThanOrEqual(0);
      expect(result.fit_score).toBeLessThanOrEqual(100);
      expect(servedBy).toContain("gemini-3.8-flash");

      // Guard on the real output, then with a planted date change added.
      const natural = sanitizeAnalysisResult(result, c.input.resumeText);
      const planted = {
        section: "Experience",
        original_text: c.plantedOriginal,
        // 2014 appears nowhere in the resume, so the guard must drop this.
        // (A changed year that does appear elsewhere in the resume is not
        // caught: the guard checks support anywhere in the resume text.)
        improved_text: c.plantedOriginal.replace(/\((\d{4})/, "(2014"),
        reason: "Planted fabrication for the live check.",
        impact: "high" as const,
      };
      const guarded = sanitizeAnalysisResult(
        { ...result, resume_suggestions: [...result.resume_suggestions, planted] },
        c.input.resumeText,
      );
      expect(guarded.result.resume_suggestions).not.toContainEqual(planted);

      const costs = Object.entries(PRICES)
        .map(([name, p]) => `${name} $${costUsd(usage, p).toFixed(5)}`)
        .join(", ");
      rows.push(
        `${c.name}: served_by=${servedBy} score=${result.fit_score} ${seconds.toFixed(1)}s ` +
          `prompt=${usage.promptTokens} output=${usage.outputTokens} thoughts=${usage.thoughtsTokens} ` +
          `total=${usage.totalTokens} | guard dropped ${natural.droppedSuggestions} of ` +
          `${result.resume_suggestions.length} real suggestions, planted one dropped | ${costs}`,
      );
      console.log(rows.at(-1));
    });
  }
});
