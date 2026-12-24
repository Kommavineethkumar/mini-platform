// Creative without its window: only the "Sessions" widget, from what lastOpen.ts keeps on this device.
import { defineWorker } from "@mini/sdk/worker";
import { LAST_KEY, lastWidget } from "./lastOpen";

export type CreativeActions = { "creative.widget.sessions.v1": { input: Record<string, never> | undefined; output: ReturnType<typeof lastWidget> } };

export default defineWorker<CreativeActions>({
  async "creative.widget.sessions.v1"(_input, ctx) {
    return lastWidget((await ctx.cap<{ value?: unknown }>("storage.kv", "get", { key: LAST_KEY }))?.value);
  },
});
