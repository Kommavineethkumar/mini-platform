// Headless action for the Voice widget. Reads Voice's own settings and the one key it keeps in storage.kv.
import { defineWorker } from "@mini/sdk/worker";
import { voiceWidget } from "./widgets";

export type VoiceActions = {
  "voice.widget.status.v1": { input: Record<string, never>; output: ReturnType<typeof voiceWidget> };
};

export default defineWorker<VoiceActions>({
  async "voice.widget.status.v1"(_input, ctx) {
    const r = await ctx.cap<{ value?: unknown }>("storage.kv", "get", { key: "voice.target" });
    return voiceWidget({ settings: ctx.settings, target: r?.value }, Date.now());
  },
});
