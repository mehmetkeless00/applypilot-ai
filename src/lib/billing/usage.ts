import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import type { Messages } from "@/lib/i18n";
import { PLANS } from "./plans";
import type { SupabaseClient } from "@supabase/supabase-js";

// Plan limits reset on UTC calendar-month boundaries.
export function monthStartUtc(now: Date = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

export type UsageKind = "analysis" | "import" | "export";

/**
 * Counts events in the append-only usage ledger. Unlike counting rows in
 * `analyses`, this can't be reset by deleting records.
 */
export async function countUsageSince(
  supabase: SupabaseClient,
  kind: UsageKind,
  since: Date,
): Promise<number> {
  const { count, error } = await supabase
    .from("usage_events")
    .select("id", { count: "exact", head: true })
    .eq("kind", kind)
    .gte("created_at", since.toISOString());
  if (error || count == null || !Number.isSafeInteger(count) || count < 0) throw new Error("Usage unavailable");
  return count;
}

type Admission =
  | { status: "reserved"; token: string }
  | { status: "replay"; id: string }
  | { status: "recorded" }
  | { status: "error"; code: number; message: string };

function digest(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

export async function reserveUsage(
  supabase: SupabaseClient,
  kind: UsageKind,
  key: string | null,
  payload: unknown,
  t: Messages,
): Promise<Admission> {
  const fail = (code: number, message: string): Admission => ({ status: "error", code, message });
  if (key !== null && !/^[!-~]{1,128}$/.test(key)) return fail(400, t.errors.invalidRequest);
  try {
    const { data, error } = await supabase.rpc("reserve_usage", {
      p_kind: kind,
      p_key: digest(key ?? randomUUID()),
      p_fingerprint: digest(JSON.stringify(payload)),
    });
    if (error) return fail(503, t.errors.quotaUnavailable);
    switch (data?.status) {
      case "reserved":
        if (kind === "analysis" && z.uuid().safeParse(data.token).success) {
          return { status: "reserved", token: data.token };
        }
        break;
      case "replay":
        if (kind === "analysis" && typeof data.id === "string" && data.id) {
          return { status: "replay", id: data.id };
        }
        break;
      case "recorded":
        if (kind !== "analysis") return { status: "recorded" };
        break;
      case "pending":
        return fail(409, t.errors.requestPending);
      case "conflict":
        return fail(409, t.errors.requestConflict);
      case "monthly":
        if (data.plan === "free") {
          return fail(402, t.errors.quotaFree(PLANS.free.analysesPerMonth, PLANS.pro.analysesPerMonth));
        }
        if (data.plan === "pro") return fail(402, t.errors.quotaPro(PLANS.pro.analysesPerMonth));
        break;
      case "hourly":
        return fail(429, kind === "import" ? t.errors.import.rateLimited :
          kind === "export" ? t.errors.exportLimit : t.errors.rateLimited);
    }
  } catch {
    // No admission on transport failure or malformed RPC results.
  }
  return fail(503, t.errors.quotaUnavailable);
}
