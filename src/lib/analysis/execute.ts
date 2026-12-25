import { isOwnedPdfPath } from "@/lib/resumes/path";
import { ApiError } from "@google/genai";
import { NextResponse } from "next/server";
import type { SupabaseClient, User } from "@supabase/supabase-js";
import { analyze, AnalysisRefusedError, AIConfigError, AITimeoutError, MODEL } from "@/lib/ai/analyze";
import { sanitizeAnalysisResult } from "@/lib/ai/sanitize";
import { reserveUsage } from "@/lib/billing/usage";
import {
  fetchLatestVersion,
  fetchVersion,
} from "@/lib/resumes/resumes";
import { extractPdfText } from "@/lib/resumes/extract";
import { DEFAULT_LOCALE, getMessages, type Locale } from "@/lib/i18n";

// Shared analysis execution used by POST /api/analyze and the re-score
// route: plan limits, resume resolution, the AI call, and the insert.

/** A request-level failure with a user-facing message and HTTP status. */
export class AnalysisRequestError extends Error {
  constructor(
    message: string,
    public readonly status: number,
  ) {
    super(message);
    this.name = "AnalysisRequestError";
  }
}

export interface ExecuteAnalysisInput {
  jobTitle: string;
  company?: string;
  jobDescription: string;
  resumeText?: string;
  resumeFilePath?: string;
  resumeId?: string;
  /** Pin a specific saved version instead of the resume's latest. */
  resumeVersionId?: string;
  saveResumeTitle?: string;
  rescoredFrom?: string;
  /** Language of the AI-generated output (stored on the analysis). */
  outputLanguage?: "en" | "tr";
  /** UI locale for user-facing error messages. */
  locale?: Locale;
}

export async function executeAnalysis(
  supabase: SupabaseClient,
  user: User,
  input: ExecuteAnalysisInput,
  key: string | null = null,
  requestPayload: unknown = input,
): Promise<{ id: string }> {
  const t = getMessages(input.locale ?? DEFAULT_LOCALE);
  const admission = await reserveUsage(supabase, "analysis", key, requestPayload, t);
  if (admission.status === "error") {
    throw new AnalysisRequestError(admission.message, admission.code);
  }
  if (admission.status === "replay") return { id: admission.id };
  if (admission.status !== "reserved") throw new AnalysisRequestError(t.errors.quotaUnavailable, 503);

  try {
    return await runReservedAnalysis(supabase, user, input, admission.token);
  } catch (err) {
    try {
      const { error } = await supabase.rpc("finish_analysis", {
        p_token: admission.token, p_analysis: null, p_title: null, p_content: null,
      });
      if (error) console.warn("Usage release failed. Lease will expire.");
    } catch {
      console.warn("Usage release unavailable. Lease will expire.");
    }
    throw err;
  }
}

async function runReservedAnalysis(
  supabase: SupabaseClient,
  user: User,
  input: ExecuteAnalysisInput,
  token: string,
) {
  const t = getMessages(input.locale ?? DEFAULT_LOCALE);
  // Resolve the resume source: a saved resume's latest version, or the
  // text/PDF provided inline with the request.
  let resumeText = input.resumeText;
  let resumeFilePath = input.resumeFilePath;
  let resumeId: string | null = null;
  let resumeVersionId: string | null = null;

  if (input.resumeId) {
    const version = input.resumeVersionId
      ? await fetchVersion(supabase, input.resumeId, input.resumeVersionId)
      : await fetchLatestVersion(supabase, input.resumeId);
    if (!version) {
      throw new AnalysisRequestError(t.errors.savedResumeNotFound, 404);
    }
    if (version.content) {
      // Parsed/edited text is preferred; the original PDF stays in storage
      // untouched and is only used when no text exists (e.g. scanned PDFs).
      resumeText = version.content;
      resumeFilePath = undefined;
    } else {
      resumeText = undefined;
      resumeFilePath = version.file_path ?? undefined;
    }
    resumeId = input.resumeId;
    resumeVersionId = version.id;
  }

  // When a PDF was uploaded, fetch it from storage (RLS scopes access,
  // but verify the path prefix anyway) and base64-encode for the model.
  let resumePdfBase64: string | undefined;
  let parsedPdfText: string | null = null;
  if (resumeFilePath) {
    if (!isOwnedPdfPath(user.id, resumeFilePath)) {
      throw new AnalysisRequestError(t.errors.invalidResumeFile, 400);
    }
    const { data: file, error: downloadError } = await supabase.storage
      .from("resumes")
      .download(resumeFilePath);
    if (downloadError || !file) {
      throw new AnalysisRequestError(t.errors.resumeUnreadable, 400);
    }
    const bytes = Buffer.from(await file.arrayBuffer());
    // The bucket's MIME restriction trusts the client; verify the content.
    if (!bytes.subarray(0, 5).toString("latin1").startsWith("%PDF-")) {
      throw new AnalysisRequestError(t.errors.invalidPdf, 400);
    }
    resumePdfBase64 = bytes.toString("base64");
    // Best-effort text: feeds the anti-fabrication corpus and, when the
    // resume is saved to the library, makes the version editable.
    parsedPdfText = await extractPdfText(bytes);
  }

  const outputLanguage = input.outputLanguage ?? "en";
  const { result: rawResult, servedBy, usage } = await analyze({
    jobTitle: input.jobTitle,
    company: input.company,
    jobDescription: input.jobDescription,
    resumeText: resumePdfBase64 ? undefined : resumeText,
    resumePdfBase64,
    outputLanguage,
  });

  // One line per analysis: which model served it and its token cost.
  console.info(
    `analysis served_by=${servedBy} prompt_tokens=${usage.promptTokens} ` +
      `output_tokens=${usage.outputTokens} thoughts_tokens=${usage.thoughtsTokens} ` +
      `total_tokens=${usage.totalTokens}`,
  );

  // Deterministic anti-fabrication guard: drops suggestions that altered
  // or invented facts (dates, metrics, names) and scrubs guess qualifiers.
  const { result } = sanitizeAnalysisResult(
    rawResult,
    resumeText ?? parsedPdfText ?? undefined,
  );

  const title = input.resumeId ? null : input.saveResumeTitle ?? null;
  const { data: id, error } = await supabase.rpc("finish_analysis", {
    p_token: token,
    p_title: title,
    p_content: title ? resumeText ?? parsedPdfText : null,
    p_analysis: {
      job_title: input.jobTitle,
      company: input.company ?? null,
      job_description: input.jobDescription,
      resume_text: resumeText ?? null,
      resume_file_path: resumeFilePath ?? null,
      resume_id: resumeId,
      resume_version_id: resumeVersionId,
      rescored_from: input.rescoredFrom ?? null,
      output_language: outputLanguage,
      fit_score: result.fit_score,
      fit_summary: result.fit_summary,
      missing_skills: result.missing_skills,
      strengths: result.strengths,
      tailored_summary: result.tailored_summary,
      cover_letter: result.cover_letter,
      ats_keywords: result.ats_keywords,
      resume_suggestions: result.resume_suggestions,
      model: servedBy,
    },
  });
  if (error || typeof id !== "string" || !id) {
    throw new AnalysisRequestError(t.errors.saveFailed, 500);
  }
  return { id };
}

/** Maps execution errors (request-level and AI-provider) to responses. */
export function analysisErrorResponse(
  err: unknown,
  locale: Locale = DEFAULT_LOCALE,
): NextResponse {
  const t = getMessages(locale);
  if (err instanceof AnalysisRequestError) {
    return NextResponse.json({ error: err.message }, { status: err.status });
  }
  if (err instanceof AIConfigError) {
    console.error("AI provider not configured");
    return NextResponse.json(
      { error: t.errors.aiError },
      { status: 500 },
    );
  }
  if (err instanceof AnalysisRefusedError) {
    return NextResponse.json({ error: t.errors.refused }, { status: 422 });
  }
  if (err instanceof AITimeoutError) {
    console.warn("Analysis timed out");
    return NextResponse.json({ error: t.errors.aiBusy }, { status: 504 });
  }
  if (err instanceof ApiError) {
    if (err.status === 401 || err.status === 403) {
      console.error("AI provider rejected credentials");
      return NextResponse.json(
        { error: t.errors.aiError },
        { status: 500 },
      );
    }
    if (err.status === 429) {
      return NextResponse.json({ error: t.errors.aiBusy }, { status: 429 });
    }
    if (err.status === 503) {
      // Model overloaded ("high demand"); temporary, so tell the user to retry.
      console.warn("Gemini overloaded (503)");
      return NextResponse.json({ error: t.errors.aiBusy }, { status: 503 });
    }
    if (err.status === 404) {
      // The configured model was retired or is closed to this project.
      console.error(`Gemini model unavailable (${MODEL})`);
      return NextResponse.json({ error: t.errors.aiError }, { status: 502 });
    }
    console.error("Gemini API error:", err.status);
    return NextResponse.json({ error: t.errors.aiError }, { status: 502 });
  }
  if (err instanceof TypeError && err.message.includes("fetch")) {
    return NextResponse.json({ error: t.errors.aiUnreachable }, { status: 502 });
  }
  console.error("Unexpected analyze error");
  return NextResponse.json({ error: t.errors.generic }, { status: 500 });
}
