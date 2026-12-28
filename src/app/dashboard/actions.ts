"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { cleanPdfs, deleteOwned } from "@/lib/resumes/cleanup";
import { getMessages } from "@/lib/i18n";
import { getLocale } from "@/lib/i18n/server";

export async function deleteAnalysis(formData: FormData) {
  const id = formData.get("id");
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  const t = getMessages(await getLocale());
  if (!user || typeof id !== "string" || !id) return t.errors.deleteFailed;

  const result = await deleteOwned(supabase, user.id, "analysis", id);
  if (result === "failed") return t.errors.deleteFailed;
  revalidatePath("/dashboard", "layout");
  redirect("/dashboard");
}

export async function retryCleanup() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return;
  try {
    const { data, error } = await supabase.rpc("pending_pdf_cleanup");
    if (error || !(await cleanPdfs(supabase, user.id, data))) {
      console.warn("PDF cleanup remains pending");
    }
  } catch {
    console.warn("PDF cleanup remains pending");
  }
  revalidatePath("/dashboard", "layout");
}
