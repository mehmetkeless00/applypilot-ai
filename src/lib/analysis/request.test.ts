import { expect, it, vi } from "vitest";
import { createAnalysisRequest } from "./request";

it("reuses the request key after a lost response and rotates it for a new payload", async () => {
  const post = vi.fn().mockRejectedValueOnce(new Error("lost"))
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValue(new Response());
  const submit = createAnalysisRequest(post);
  const path = "/api/analyze";
  await expect(submit(path, { body: "one" })).rejects.toThrow();
  await submit(path, { body: "one" });
  await submit(path, { body: "two" });
  const keys = post.mock.calls.map(([, init]) => init.headers.get("Idempotency-Key"));
  expect(keys[0]).toBeTruthy();
  expect(keys[1]).toBe(keys[0]);
  expect(keys[2]).not.toBe(keys[0]);
});

it("retains the key when headers arrive but the success body is interrupted", async () => {
  const post = vi.fn().mockResolvedValueOnce(new Response("{"))
    .mockImplementation(async () => Response.json({ id: "result" }));
  const submit = createAnalysisRequest(post);
  for (let i = 0; i < 3; i++) await submit("/api/analyze", { body: "same" });
  const keys = post.mock.calls.map(([, init]) => init.headers.get("Idempotency-Key"));
  expect(keys[1]).toBe(keys[0]);
  expect(keys[2]).not.toBe(keys[0]);
});

it("does not report success for a truncated 200 response", async () => {
  const submit = createAnalysisRequest(async () => new Response("{"));
  expect((await submit("/api/analyze", {})).ok).toBe(false);
});

it("remembers ambiguous requests across form remounts without storing input text", async () => {
  const data = new Map<string, string>();
  vi.stubGlobal("sessionStorage", {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => data.set(key, value),
    removeItem: (key: string) => data.delete(key),
  });
  try {
    const post = vi.fn().mockRejectedValueOnce(new Error("lost"))
      .mockImplementation(async () => Response.json({ id: "ok" }));
    const run = () => createAnalysisRequest(post)("/api/analyze", { body: "private-synthetic-input" });
    await expect(run()).rejects.toThrow();
    expect(JSON.stringify([...data])).not.toContain("private-synthetic-input");
    await run();
    await run();
    const keys = post.mock.calls.map(([, init]) => init.headers.get("Idempotency-Key"));
    expect(keys[0]).toBe(keys[1]);
    expect(keys[1]).not.toBe(keys[2]);
  } finally {
    vi.unstubAllGlobals();
  }
});
