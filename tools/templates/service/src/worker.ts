// A service has no screen: its actions run in the host (QuickJS) when a schedule fires, an agent calls them or you press them in the palette.
// Only `ctx.cap(...)` reaches the outside world, and only for capabilities declared in manifest.json.
import { defineWorker } from "@mini/sdk/worker";

export type Actions = {
  "__NS__.run.v1": { input: Record<string, never>; output: { runs: number; at: number } };
  "__NS__.schedule.v1": { input: { every?: string }; output: { scheduled: string } };
__SURFACE_TYPES__};

export default defineWorker<Actions>({
  async "__NS__.run.v1"(_input, ctx) {
    const cur = await ctx.cap<{ value?: number | null }>("storage.kv", "get", { key: "runs" });
    const runs = (cur?.value ?? 0) + 1;
    await ctx.cap("storage.kv", "set", { key: "runs", value: runs });
    ctx.log("ran", runs);
    return { runs, at: Date.now() };
  },
  async "__NS__.schedule.v1"(input, ctx) {
    const every = String(input?.every ?? "1h");
    await ctx.cap("schedule", "set", { id: "main", action: "__NS__.run.v1", every, label: "__TITLE__" });
    return { scheduled: every };
  },
__SURFACE_ACTIONS__});
