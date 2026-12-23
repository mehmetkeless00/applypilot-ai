import { expect, it } from "vitest";
import { createClient } from "@supabase/supabase-js";
import { getMessages } from "@/lib/i18n";
import { countUsageSince, reserveUsage } from "./usage";

it.each([403, 200])("rejects a missing exact count (HTTP %i)", async (status) => {
  const client = createClient("http://localhost", "test", {
    global: { fetch: async () => new Response(null, { status }) },
  });
  await expect(countUsageSince(client, "analysis", new Date())).rejects.toThrow();
});

it.each(["en", "tr"])("fails closed on invalid reservation data in %s", async locale => {
  const client = createClient("http://localhost", "test", {
    global: { fetch: async () => Response.json({ status: "reserved", token: "invalid" }) },
  });
  const messages = getMessages(locale);
  expect(await reserveUsage(client, "analysis", null, {}, messages)).toEqual({
    status: "error", code: 503, message: messages.errors.quotaUnavailable,
  });
});
