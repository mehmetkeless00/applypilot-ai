// Tab-local recovery after a lost response. Keep only a digest, random
// request key and expiry in session storage. Never persist CV text.
const RETRY_WINDOW = 60 * 60 * 1000;

async function requestIdentity(path: string, body?: string) {
  const bytes = new TextEncoder().encode(JSON.stringify([path, body]));
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return "analysis:" + Array.from(hash, b => b.toString(16).padStart(2, "0")).join("");
}

function newAttempt(identity: string) {
  let key = crypto.randomUUID().toString();
  let expires = Date.now() + RETRY_WINDOW;
  try {
    const cached = JSON.parse(sessionStorage.getItem(identity) ?? "null");
    if (typeof cached?.key === "string" && cached.expires > Date.now()) {
      key = cached.key;
      expires = cached.expires;
    } else {
      sessionStorage.setItem(identity, JSON.stringify({ key, expires }));
    }
  } catch {
    // Private browsing or a full quota can disable storage.
  }
  return { identity, key, expires };
}

export function createAnalysisRequest(post: typeof fetch = fetch) {
  let previous: ReturnType<typeof newAttempt> | undefined;
  return async (path: string, init: { body?: string; headers?: HeadersInit; method?: "POST" }) => {
    const identity = await requestIdentity(path, init.body);
    if (previous?.identity !== identity || previous.expires <= Date.now()) {
      previous = newAttempt(identity);
    }
    const current = previous;
    const headers = new Headers(init.headers);
    headers.set("Idempotency-Key", current.key);
    const response = await post(path, { ...init, method: "POST", headers });
    if (response.ok) {
      const result = await response.clone().json().catch(() => null);
      if (typeof result?.id !== "string" || !result.id) return new Response(null, { status: 502 });
    }
    if (response.status < 500 && response.status !== 409) {
      if (previous === current) previous = undefined;
      try {
        if (JSON.parse(sessionStorage.getItem(identity) ?? "null")?.key === current.key) {
          sessionStorage.removeItem(identity);
        }
      } catch {
        // The in-memory key is already cleared.
      }
    }
    return response;
  };
}
