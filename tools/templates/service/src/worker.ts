// A service has no screen: its actions run in the host (QuickJS) when a `background` trigger fires (manifest.json), an agent calls them or you press them in the palette.
// A service from outside Mini does nothing until the person turns it on in Settings, Running.
// Only `ctx.cap(...)` reaches the outside world, and only for capabilities declared in manifest.json.
import { defineWorker } from "@mini/sdk/worker";

export type Actions = {
  "__NS__.run.v1": { input: Record<string, never>; output: { runs: number; at: number } };
__SURFACE_TYPES__};

export default defineWorker<Actions>({
  async "__NS__.run.v1"(_input, ctx) {
    const cur = await ctx.cap<{ value?: number | null }>("storage.kv", "get", { key: "runs" });
    const runs = (cur?.value ?? 0) + 1;
    await ctx.cap("storage.kv", "set", { key: "runs", value: runs });
    ctx.log("ran", runs);
    return { runs, at: Date.now() };
  },
__SURFACE_ACTIONS__});
