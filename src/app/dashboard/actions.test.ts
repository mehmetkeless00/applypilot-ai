import { beforeEach, expect, it, vi } from "vitest";
import { deleteAnalysis } from "./actions";
import { deleteResume } from "./resumes/actions";
import { getMessages } from "@/lib/i18n";

const { remove, rpc, failure, redirect } = vi.hoisted(() => ({
  remove: vi.fn(), rpc: vi.fn(), failure: { db: false }, redirect: vi.fn(),
}));
vi.mock("next/navigation", () => ({ redirect }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "owner" } } }) },
    storage: { from: () => ({ remove }) }, rpc,
  }),
}));

beforeEach(() => {
  vi.resetAllMocks();
  failure.db = false;
  remove.mockResolvedValue({ error: null });
  rpc.mockImplementation(async () => failure.db ? { error: {} } : { data: [] });
});

for (const [field, action] of [["id", deleteAnalysis], ["resumeId", deleteResume]] as const) {
  const form = new FormData();
  form.set(field, "11111111-1111-4111-8111-111111111111");
  it(field + " keeps shared references", async () => {
    await action(form);
    expect(remove).not.toHaveBeenCalled();
    expect(redirect).toHaveBeenCalled();
  });
  it(field + " never removes storage on DB failure", async () => {
    failure.db = true;
    expect(await action(form)).toBe(getMessages("en").errors.deleteFailed);
    expect(remove).not.toHaveBeenCalled();
    expect(redirect).not.toHaveBeenCalled();
  });
}

it("explains retained CV text and PDFs before deleting in both locales", () => {
  for (const locale of ["en", "tr"]) {
    expect(getMessages(locale).resumes.deleteConfirm).toMatch(/PDF/);
    expect(getMessages(locale).resumes.deleteConfirm).toMatch(/text|metn/i);
  }
});

it("keeps a failed storage cleanup retryable and verifies the next removal", async () => {
  const { retryCleanup } = await import("./actions");
  const form = new FormData();
  form.set("id", "analysis");
  const queued = { data: ["owner/shared.pdf", "owner/shared.pdf"] };
  rpc.mockResolvedValueOnce(queued).mockResolvedValueOnce(queued).mockResolvedValueOnce({ data: [] });
  remove.mockResolvedValueOnce({ error: {} });
  await deleteAnalysis(form);
  expect(remove).toHaveBeenCalledWith(["owner/shared.pdf"]);
  expect(rpc).toHaveBeenCalledTimes(1);
  await retryCleanup();
  expect(remove).toHaveBeenCalledTimes(2);
  expect(rpc).toHaveBeenLastCalledWith("pending_pdf_cleanup");
});

it("rejects invalid or cross-owner paths in a cleanup response", async () => {
  const { retryCleanup } = await import("./actions");
  rpc.mockResolvedValue({ data: ["owner/../other.pdf", "other/file.pdf"] });
  await retryCleanup();
  expect(remove).not.toHaveBeenCalled();
});

it("does not expose a thrown cleanup transport failure or touch storage", async () => {
  const { retryCleanup } = await import("./actions");
  rpc.mockRejectedValueOnce(new Error("transport offline"));
  await expect(retryCleanup()).resolves.toBeUndefined();
  expect(remove).not.toHaveBeenCalled();
});
