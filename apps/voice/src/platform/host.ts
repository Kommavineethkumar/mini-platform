// Glue between the controller's Platform and the real thing: the Mini SDK, the browser's audio and speech APIs.
import type { Mini } from "@mini/sdk";
import { BOT_PICTURE_ACTION, botLookOf, readBotPictures } from "@mini/types";
import type { Platform } from "../controller";
import type { BotTarget, RunInfo } from "../core/handoff";
import { speechProviders, type ModelEntry } from "../core/providers";
import type { VoiceSettings } from "../core/types";
import { canRecord, startMeterOnly, startRecording } from "./mic";
import { createTts } from "./tts";
import { recognitionCtor, startWebSpeech } from "./webspeech";

export interface Host {
  platform: Platform;
  /** False once we know the Agent app is not installed (so hand-offs fail with a clear message). */
  agentInstalled(): boolean | null;
  refreshAgent(): Promise<boolean>;
}

export function createHost(mini: Mini, getSettings: () => VoiceSettings): Host {
  let agent: boolean | null = null;

  const refreshAgent = async () => {
    try {
      const list = await mini.actions.list();
      agent = list.some((a: { id?: string }) => a.id === "agent.runs.list.v1" || a.id === "agent.ask.v1");
    } catch { /* keep the last answer */ }
    return agent !== false;
  };

  const platform: Platform = {
    settings: getSettings,
    now: () => Date.now(),
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    after: (ms, fn) => { const t = setTimeout(fn, ms); return () => clearTimeout(t); },
    navigatorLanguage: () => navigator.language || "en-US",
    async speechProviders() {
      const models = (await mini.model.models()) as ModelEntry[];
      return speechProviders(models);
    },
    webSpeech: recognitionCtor(),
    canRecord,
    startRecording,
    startMeter: startMeterOnly,
    startWebSpeech,
    async transcribe(clip, o) {
      const audio = await clip.audio();
      const r = await mini.cap<{ text: string }>("model", "transcribe", { audio, mime: clip.mime, ...(o.language ? { language: o.language } : {}), ...(o.provider ? { provider: o.provider } : {}) });
      return r?.text ?? "";
    },
    async listRuns() {
      // `invoke`, not `call`: polling must never sit waiting for a person to answer an approval.
      const r = await mini.invoke("agent.runs.list.v1", { limit: 10 });
      if (r.status !== "ok") throw new Error("the Agent's runs are not available");
      const runs = (r.output as { runs?: RunInfo[] } | undefined)?.runs;
      return Array.isArray(runs) ? runs : [];
    },
    async bots() {
      // No Agent installed: the host would answer 404 (and the browser logs it), so ask the action list instead of the Agent.
      if (agent !== true) await refreshAgent();
      if (agent === false) throw new Error("The Agent app is not installed.");
      const listed = await mini.invoke("agent.bots.list.v1", { limit: 100 }).catch(() => undefined);
      const rows = listed?.status === "ok" ? (listed.output as { bots?: unknown }).bots : undefined;
      if (Array.isArray(rows)) {
        return rows.flatMap((b: { id?: unknown; title?: unknown; look?: unknown }) => {
          if (typeof b?.id !== "string" || typeof b.title !== "string") return [];
          // An Agent from before looks sends none: that bot stays without one.
          return [{ id: b.id, title: b.title, ...(typeof b.look === "object" && b.look !== null ? { look: botLookOf(b.look, b.id) } : {}) }];
        });
      }
      // An Agent from before the bot list: its chats that are bots, drawn from their ids.
      const response = await mini.invoke("agent.conversations.list.v1", { limit: 100 });
      if (response.status !== "ok") throw new Error("The Agent bot list is unavailable.");
      const result = response.output as { conversations?: (BotTarget & { bot?: boolean; archived?: boolean })[] };
      return (result.conversations ?? []).filter((c) => c.bot === true && !c.archived).map(({ id, title }) => ({ id, title }));
    },
    // After the list is on screen: a bot with its own picture is drawn with it. Never rejects, a failure leaves that bot's face as it was.
    botPictures: (bots, have) => readBotPictures(bots, (id) => mini.invoke(BOT_PICTURE_ACTION, { botId: id }).then((r) => (r.status === "ok" ? r.output : undefined)), { have }),
    async target() { return (await mini.kv.get<string>("voice.target")) ?? ""; },
    async ask(prompt, conversationId, mustExist) {
      void mini.kv.set("voice.lastConversation", conversationId).catch(() => {});
      return mini.invoke("agent.ask.v1", { prompt, conversationId, ...(mustExist ? { mustExist: true } : {}) }, { waitMs: 0 }).then((r) => {
        if (r.status === "pending") return { status: "waiting" };
        if (r.status !== "ok") throw new Error("The Agent could not take that request.");
        return r.output as { status?: string; text?: string };
      });
    },
    async getRun(id) {
      const result = await mini.invoke("agent.run.get.v1", { task: id });
      if (result.status !== "ok") throw new Error("The Agent run is unavailable.");
      return result.output as { status: string; text?: string };
    },
    async cancelRun(runId) {
      // Always by id: without one the Agent stops whichever run is newest, which may not be ours.
      if (!runId) return;
      const result = await mini.invoke("agent.run.cancel.v1", { task: runId });
      if (result.status !== "ok") throw new Error("The Agent run could not be stopped.");
    },
    handOff(launch) {
      if (agent === false) throw new Error("The Agent app is not installed. Install it from the Library, then try again.");
      mini.ui.openView({ app: launch.app, view: launch.view, slot: launch.slot, params: launch.params });
    },
    notify: (text) => mini.ui.toast(text),
    allowMic: () => mini.ui.openView({ app: "core", view: "library", params: { app: "dev.mini.voice", section: "permissions" } }),
    tts: createTts(),
  };
  return { platform, agentInstalled: () => agent, refreshAgent };
}
