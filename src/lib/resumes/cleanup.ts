import { isOwnedPdfPath } from "./path";
import type { SupabaseClient } from "@supabase/supabase-js";

export async function cleanPdfs(
  client: SupabaseClient,
  owner: string,
  paths: unknown,
): Promise<boolean> {
  if (!Array.isArray(paths) || !paths.every(path => isOwnedPdfPath(owner, path))) return false;
  if (!paths.length) return true;

  try {
    const { error } = await client.storage.from("resumes").remove([...new Set(paths)]);
    if (error) return false;
    // A successful Storage response can include only a subset (e.g. RLS).
    const check = await client.rpc("pending_pdf_cleanup");
    return !check.error && Array.isArray(check.data) && check.data.length === 0;
  } catch {
    return false;
  }
}

export async function deleteOwned(
  client: SupabaseClient,
  owner: string,
  kind: "analysis" | "resume",
  id: string,
) {
  try {
    const { data, error } = await client.rpc("delete_owned", { p_kind: kind, p_id: id });
    if (error || !Array.isArray(data)) return "failed";
    return await cleanPdfs(client, owner, data) ? "done" : "pending";
  } catch {
    return "failed";
  }
}
