// Headless actions for the Voice widgets. They read Voice's own settings and the keys it keeps in storage.kv.
import { defineWorker, type WorkerCtx } from "@mini/sdk/worker";
import { RECENT_KEY, readRecent } from "./core/recent";
import { keepsRecent, recentWidget, voiceWidget } from "./widgets";

export type VoiceActions = {
  "voice.widget.status.v1": { input: Record<string, never>; output: ReturnType<typeof voiceWidget> };
  "voice.widget.recent.v1": { input: Record<string, never>; output: ReturnType<typeof recentWidget> };
};

/** How long the widget waits for the Agent to name its bots before it shows "A bot you chose". */
export const BOT_NAMES_MS = 1500;

/** The names of the bots, by id, as the Agent lists them; empty when it cannot say in time. Never rejects. */
async function botNames(ctx: WorkerCtx): Promise<Record<string, string>> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const late = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), BOT_NAMES_MS); });
    const r = await Promise.race([ctx.invoke<{ bots?: unknown }>("agent.bots.list.v1", { limit: 200, includeDisabled: true }), late]);
    const out: Record<string, string> = {};
    if (r && Array.isArray(r.bots)) {
      for (const b of r.bots as { id?: unknown; title?: unknown }[]) if (typeof b?.id === "string" && typeof b.title === "string" && b.title.trim()) out[b.id] = b.title;
    }
    return out;
  } catch {
    return {};
  } finally {
    clearTimeout(timer);
  }
}

export default defineWorker<VoiceActions>({
  async "voice.widget.status.v1"(_input, ctx) {
    const r = await ctx.cap<{ value?: unknown }>("storage.kv", "get", { key: "voice.target" });
    return voiceWidget({ settings: ctx.settings, target: r?.value }, Date.now());
  },

  /** What was said lately, only while the person keeps it; with keeping off nothing is read. The Agent is asked only to name bots. */
  async "voice.widget.recent.v1"(_input, ctx) {
    if (!keepsRecent(ctx.settings)) return recentWidget({ settings: ctx.settings }, Date.now());
    const r = await ctx.cap<{ value?: unknown }>("storage.kv", "get", { key: RECENT_KEY });
    const names = readRecent(r?.value).some((e) => e.botId) ? await botNames(ctx) : {};
    return recentWidget({ settings: ctx.settings, recent: r?.value, botNames: names }, Date.now());
  },
});
