import { NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { reserveUsage } from "@/lib/billing/usage";
import { importJobFromUrl, JobImportError } from "@/lib/jobimport/providers";
import { getMessages } from "@/lib/i18n";
import { getLocale } from "@/lib/i18n/server";

const kindToStatus: Record<JobImportError["kind"], number> = {
  invalid_url: 400,
  linkedin: 422,
  unsupported: 422,
  blocked: 422,
  not_found: 404,
  fetch_failed: 502,
};

export async function POST(request: Request) {
  const supabase = await createClient();
  const locale = await getLocale();
  const t = getMessages(locale);
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: t.errors.notAuthenticated }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const bodySchema = z.object({
    url: z.string().trim().min(1, t.errors.import.enterUrl).max(2000),
  });
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0].message },
      { status: 400 },
    );
  }

  const admission = await reserveUsage(
    supabase, "import", request.headers.get("Idempotency-Key"), parsed.data.url, t,
  );
  if (admission.status === "error") {
    return NextResponse.json({ error: admission.message }, { status: admission.code });
  }

  try {
    const job = await importJobFromUrl(parsed.data.url);
    return NextResponse.json(job);
  } catch (err) {
    if (err instanceof JobImportError) {
      // English keeps the importer's specific message; Turkish maps the
      // error kind to an equivalent actionable message.
      const message =
        locale === "en" ? err.message : t.errors.import.kinds[err.kind];
      return NextResponse.json(
        { error: message, kind: err.kind },
        { status: kindToStatus[err.kind] },
      );
    }
    console.error("Unexpected job import error:", err);
    return NextResponse.json(
      { error: t.errors.import.unexpected },
      { status: 500 },
    );
  }
}
