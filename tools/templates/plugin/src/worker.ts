// An add-on's code runs in the host's QuickJS worker and answers the calls its host app makes (the "handlers" in manifest.json).
// It has no screen of its own, and it can only use what its own manifest declares: __HOST__'s permissions never pass to it.
import { defineWorker } from "@mini/sdk/worker";

export type Actions = {
  "__NS__.handle.v1": { input: { value?: string }; output: { value: string } };
__SURFACE_TYPES__};

export default defineWorker<Actions>({
  async "__NS__.handle.v1"(input, ctx) {
    const value = String(input?.value ?? "");
    const cur = await ctx.cap<{ value?: number | null }>("storage.kv", "get", { key: "calls" });
    await ctx.cap("storage.kv", "set", { key: "calls", value: (cur?.value ?? 0) + 1 });
    ctx.log("handled", value.length);
    return { value };
  },
__SURFACE_ACTIONS__});
