import { describe, expect, it } from "vitest";
import { buildUserParts, SYSTEM_PROMPT, systemPromptFor, TURKISH_REMINDER } from "./prompt";

describe("systemPromptFor", () => {
  it("returns the base prompt unchanged for English", () => {
    expect(systemPromptFor("en")).toBe(SYSTEM_PROMPT);
  });

  it("keeps every anti-fabrication rule in the Turkish prompt", () => {
    const prompt = systemPromptFor("tr");
    // The full factual-integrity section is present verbatim.
    expect(prompt).toContain(SYSTEM_PROMPT);
    expect(prompt).toContain("Factual integrity (non-negotiable");
    expect(prompt).toContain('"July 2025" must remain "July 2025"');
  });

  it("directs Turkish output without translating facts", () => {
    const prompt = systemPromptFor("tr");
    expect(prompt).toContain("Output language: Turkish.");
    expect(prompt).toContain("Never translate proper nouns");
    // original_text must stay verbatim so apply-suggestion matching works.
    expect(prompt).toContain(
      "original_text must remain the candidate's exact resume text, completely untranslated",
    );
    expect(prompt).toContain(
      "improved_text must stay in the same language as original_text",
    );
    // Regression: production translated English improved_text into Turkish.
    expect(prompt).toContain("Never translate improved_text into Turkish");
    // Regression: a Turkish cover letter was signed "Sevgilerimle" (with love).
    expect(prompt).toContain('close it with "Saygılarımla,"');
  });
});

describe("output language reminder", () => {
  const input = {
    jobTitle: "Backend Engineer",
    jobDescription: "Go and Postgres.",
    resumeText: "Six years of Go.",
  };

  it("ends the user message with a Turkish-output reminder for Turkish analyses", () => {
    const parts = buildUserParts({ ...input, outputLanguage: "tr" });
    expect(parts.at(-1)).toEqual({ text: TURKISH_REMINDER });
    expect(TURKISH_REMINDER).toContain("<output_language>Turkish</output_language>");
    // The reminder must not undo the rule that resume text stays untranslated.
    expect(TURKISH_REMINDER).toContain("Keep original_text and improved_text in the resume's own language");
  });

  it("adds no reminder for English analyses", () => {
    for (const parts of [buildUserParts(input), buildUserParts({ ...input, outputLanguage: "en" })]) {
      expect(parts.some((p) => p.text === TURKISH_REMINDER)).toBe(false);
    }
  });

  it("asks for suggestions that actually change the passage", () => {
    expect(SYSTEM_PROMPT).toContain("never return a suggestion whose improved_text repeats original_text");
  });
});

describe("date grounding", () => {
  // Regression: without today's date the model fell back to its training
  // year and described July 2025 experience as "future dates" in mid-2026.
  it("supplies today's date to the model", () => {
    const today = new Date().toISOString().slice(0, 10);
    const parts = buildUserParts({
      jobTitle: "Engineer",
      jobDescription: "Build things.",
      resumeText: "Resume body",
    });
    const header = parts[0].text ?? "";
    expect(header).toContain(`<current_date>${today}</current_date>`);
  });

  it("instructs the model to judge recency only against the provided date", () => {
    expect(SYSTEM_PROMPT).toContain("Judge recency only against that date");
    expect(SYSTEM_PROMPT).toContain('"July 2025" must remain "July 2025"');
  });
});
