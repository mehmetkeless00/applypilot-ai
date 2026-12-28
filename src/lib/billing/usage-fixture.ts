// Route-test double for the two transactional RPCs. PostgreSQL tests exercise
// the real limits, uniqueness, leases and transaction isolation separately.
export function analysisRpc(
  initial: () => { count: number; plan: string; failed?: boolean },
  inserts: Record<string, unknown>[],
  save: () => Promise<{ data: { id: string } | null; error: unknown }>,
  usage: Record<string, unknown>[],
) {
  const completed = new Map<string, string>();
  const pending = new Map<string, string>();
  return async (name: string, args: { p_key: string; p_token: string; p_analysis: Record<string, unknown> | null }) => {
    if (name === "reserve_usage") {
      const { count, plan, failed } = initial();
      if (failed) return { error: {} };
      if (completed.has(args.p_key)) return { data: { status: "replay", id: completed.get(args.p_key) } };
      if (pending.has(args.p_key)) return { data: { status: "pending" } };
      const used = count + pending.size + completed.size;
      if (used >= (plan === "pro" ? 50 : 3)) return { data: { status: "monthly", plan } };
      if (used >= 10) return { data: { status: "hourly" } };
      const token = crypto.randomUUID();
      pending.set(args.p_key, token);
      return { data: { status: "reserved", token } };
    }
    const key = [...pending].find(([, token]) => token === args.p_token)?.[0];
    if (name !== "finish_analysis" || !key) throw new Error("Unexpected RPC");
    if (!args.p_analysis) {
      pending.delete(key);
      return { data: null };
    }
    const { data, error } = await save();
    if (error || !data) return { error };
    inserts.push(args.p_analysis);
    usage.push({ user_id: "user-123", kind: "analysis" });
    pending.delete(key);
    completed.set(key, data.id);
    return { data: data.id };
  };
}
