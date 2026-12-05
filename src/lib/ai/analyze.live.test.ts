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
// Default matches the analysis routes' maxDuration (300 s); analyze()
// itself stops each attempt after ATTEMPT_TIMEOUT_MS and retries a 503 once.
const TIMEOUT_MS = Number(process.env.GEMINI_LIVE_TIMEOUT_MS ?? 300_000);
if (LIVE && existsSync(".env.local")) process.loadEnvFile(".env.local");

// Paid-tier prices for gemini-3.5-flash-lite, USD per 1M text tokens
// (Google's pricing page, 2026-12-04; the free tier is free of charge).
// Thinking tokens are billed as output.
const PRICES = {
  "paid tier": { input: 0.3, output: 2.5 },
};

const ENGLISH_WORDS = /\b(the|and|your|with|to|of|for|in|on|this|is|are|by)\b/gi;
function looksEnglish(text: string): boolean {
  const hits = (text.match(ENGLISH_WORDS) ?? []).length;
  return hits >= 2 && hits / text.split(/\s+/).length > 0.08;
}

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

const CASES: { name: string; input: PromptInput; plantedOriginal: string; yearElsewhere: string }[] = [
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
    yearElsewhere: "2017",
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
    yearElsewhere: "2023",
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
    yearElsewhere: "2017",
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
      expect(servedBy).toContain(MODEL);

      // A Turkish analysis must be Turkish in every narrative field, even
      // with an English resume and job description (regression: 3.5-flash-lite
      // sometimes left fit_summary, missing_skills or tailored_summary in
      // English). Signal: share of common English function words. Strength
      // evidence is excluded: it quotes the (English) resume by design.
      if (c.input.outputLanguage === "tr") {
        const items: [string, string][] = [
          ["fit_summary", result.fit_summary],
          ["tailored_summary", result.tailored_summary],
          ["cover_letter", result.cover_letter],
          ...result.strengths.map((x): [string, string] => ["strength", x.strength]),
          ...result.missing_skills.map((m): [string, string] => ["missing_skills", m.suggestion]),
          ...result.resume_suggestions.map((x): [string, string] => ["suggestion reason", x.reason]),
        ];
        for (const [field, text] of items) {
          expect(looksEnglish(text), `${field} is English: ${text.slice(0, 80)}`).toBe(false);
        }
        // Regression: a Turkish cover letter was signed "Sevgilerimle" (with love).
        expect(result.cover_letter).not.toMatch(/Sevgi/i);
        expect(result.cover_letter).toContain("Saygılarımla");
      }

      // Guard on the real output, then with two planted date changes: to a
      // year absent from the resume, and to a year from another job.
      const natural = sanitizeAnalysisResult(result, c.input.resumeText);
      const plant = (year: string) => ({
        section: "Experience",
        original_text: c.plantedOriginal,
        improved_text: c.plantedOriginal.replace(/\((\d{4})/, `(${year}`),
        reason: "Planted fabrication for the live check.",
        impact: "high" as const,
      });
      const planted = [plant("2014"), plant(c.yearElsewhere)];
      const guarded = sanitizeAnalysisResult(
        { ...result, resume_suggestions: [...result.resume_suggestions, ...planted] },
        c.input.resumeText,
      );
      for (const p of planted) expect(guarded.result.resume_suggestions).not.toContainEqual(p);

      const costs = Object.entries(PRICES)
        .map(([name, p]) => `${name} $${costUsd(usage, p).toFixed(5)}`)
        .join(", ");
      rows.push(
        `${c.name}: served_by=${servedBy} score=${result.fit_score} ${seconds.toFixed(1)}s ` +
          `prompt=${usage.promptTokens} output=${usage.outputTokens} thoughts=${usage.thoughtsTokens} ` +
          `total=${usage.totalTokens} | guard dropped ${natural.droppedSuggestions} of ` +
          `${result.resume_suggestions.length} real suggestions, both planted dropped | ${costs}`,
      );
      console.log(rows.at(-1));
    });
  }
});
