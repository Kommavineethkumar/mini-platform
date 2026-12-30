// Glue between the controller's Platform and the real thing: the Mini SDK, the browser's audio and speech APIs.
import type { Mini } from "@mini/sdk";
import { BOT_PICTURE_ACTION, botLookOf, readBotPictures } from "@mini/types";
import type { Platform } from "../controller";
import type { BotTarget, RunInfo } from "../core/handoff";
import { ON_DEVICE, speakers, speechProviders, type ModelEntry, type ProviderRow, type Speaker, type SpeechProvider } from "../core/providers";
import type { VoiceSettings } from "../core/types";
import { canRecord, noMicrophone, startMeterOnly, startRecording } from "./mic";
import { createPlayer, createRoutedTts } from "./servertts";
import { createTts } from "./tts";
import { toWav } from "./wav";
import { readPacks, type SpeechPacks } from "../core/installs";
import { forgetOne, forgetRecent, putBackOne, rememberTranscript, trimRecent, type RecentTranscript } from "../core/recent";
import { readFixes } from "../core/wordFixes";
import { ownFixesKey } from "../session/teamOf";
import { teamFixes } from "../session/wordTeam";
import { speechHint, taughtBy } from "../words/host";
import { recognitionCtor, startWebSpeech } from "./webspeech";

export interface Host {
  platform: Platform;
  /** False once we know the Agent app is not installed (so hand-offs fail with a clear message). */
  agentInstalled(): boolean | null;
  refreshAgent(): Promise<boolean>;
  /** Who can turn speech into text and who can read text aloud, from `model/models`. */
  speech(): Promise<SpeechCatalog>;
  /** The speech models that can be downloaded to this computer, and where each one stands. */
  packs(): Promise<SpeechPacks>;
  /** Start a download (`install`), stop one (`cancel`), or delete an installed model (`remove`). Answers with the list afterwards. */
  pack(op: "install" | "cancel" | "remove", id: string): Promise<SpeechPacks>;
  /** True when this browser has a voice of its own (speechSynthesis). */
  browserVoice: boolean;
  /** Delete the kept transcripts (`voice.recent`) after any write still on its way. Best effort; never rejects. */
  forgetRecent(): Promise<void>;
  /** Keep only the last `most` of them. */
  trimRecent?(most: number): Promise<void>;
  /** Take one kept transcript out, and never keep it later (its write may still be on its way). Rejects when that failed. */
  forgetOne(at: number): Promise<RecentTranscript | null>;
  /** Undo `forgetOne`; `entry` is what it gave back. Nothing is written while keeping is off. */
  putBackOne(at: number, entry: RecentTranscript | null): Promise<void>;
}

export interface SpeechCatalog {
  listeners: SpeechProvider[];
  speakers: Speaker[];
}

/** Why an ask was refused, from the error's detail (`chat_busy`: its chat still has a run going). */
const askReason = (r: unknown): string => {
  const d = (r as { error?: { detail?: { reason?: unknown } } } | null)?.error?.detail?.reason;
  return typeof d === "string" ? d : "";
};
/** Installed models stay in the system's memory a while: reading them again this soon would do nothing. */
const WARM_EVERY_MS = 60_000;

export function createHost(mini: Mini, getSettings: () => VoiceSettings): Host {
  let agent: boolean | null = null;
  let known: Speaker[] = [];
  let warmedAt = -Infinity;
  let warming: Promise<void> = Promise.resolve();
  const browserTts = createTts();

  // Asked of the host directly: the SDK's `model.models()` keeps the model rows only, and the declared speech models
  // are on the provider rows.
  const speech = async (): Promise<SpeechCatalog> => {
    const r = await mini.cap<ModelEntry[] | { models?: ModelEntry[]; providers?: ProviderRow[] }>("model", "models", {});
    const models = Array.isArray(r) ? r : (r?.models ?? []);
    const rows = Array.isArray(r) ? [] : (r?.providers ?? []);
    known = speakers(rows);
    return { listeners: speechProviders(models, rows), speakers: known };
  };

  let agentInflight: Promise<boolean> | null = null;
  const refreshAgent = () => {
    if (agentInflight) return agentInflight;
    agentInflight = (async () => {
      try {
        const list = await mini.actions.list({ ids: ["agent.runs.list.v1", "agent.ask.v1"] });
        agent = list.some((a: { id?: string }) => a.id === "agent.runs.list.v1" || a.id === "agent.ask.v1");
      } catch { /* keep the last answer */ }
      return agent !== false;
    })().finally(() => { agentInflight = null; });
    return agentInflight;
  };

  // Kept transcripts are written one at a time, in order, and a delete waits for a write still on its way, so turning the setting
  // off cannot be undone by a write that started just before. The setting is read again when a write's turn comes.
  let recentChain: Promise<void> = Promise.resolve();
  const inTurn = <T,>(fn: () => Promise<T>): Promise<T> => {
    const turn = recentChain.then(fn);
    recentChain = turn.then(() => undefined, () => undefined);
    return turn;
  };
  const team = teamFixes(mini);
  /** When the requests were said that the person took out of Recent. */
  const forgotten = new Set<number>();

  const platform: Platform = {
    settings: getSettings,
    now: () => Date.now(),
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    after: (ms, fn) => { const t = setTimeout(fn, ms); return () => clearTimeout(t); },
    navigatorLanguage: () => navigator.language || "en-US",
    speechProviders: async () => (await speech()).listeners,
    webSpeech: recognitionCtor(),
    canRecord,
    startRecording,
    startMeter: startMeterOnly,
    noMicrophone,
    startWebSpeech,
    async transcribe(clip, o) {
      const recorded = await clip.audio();
      // Speech on this computer reads WAV only; everything else takes the recording as it is.
      const audio = o.wav ? await toWav(window, recorded) : recorded;
      const prompt = await speechHint(mini);
      const r = await mini.cap<{ text: string }>("model", "transcribe", { audio, mime: o.wav ? "audio/wav" : clip.mime, ...(prompt ? { prompt } : {}), ...(o.language ? { language: o.language } : {}), ...(o.provider ? { provider: o.provider } : {}) });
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
    async wordFixes() { const at = ownFixesKey(mini); return at ? readFixes(await mini.kv.get(at)) : []; },
    teamWords: () => team.list(),
    taught: () => taughtBy(mini),
    async ask(prompt, conversationId, mustExist) {
      void mini.kv.set("voice.lastConversation", conversationId).catch(() => {});
      return mini.invoke("agent.ask.v1", { prompt, conversationId, ...(mustExist ? { mustExist: true } : {}) }, { waitMs: 0 }).then((r) => {
        if (r.status === "pending") return { status: "waiting" };
        if (r.status !== "ok") throw Object.assign(new Error("The Agent could not take that request."), { reason: askReason(r), code: (r as { error?: { code?: unknown } }).error?.code });
        return r.output as { status?: string; text?: string };
      });
    },
    async getRun(id, o) {
      // `card` only for per-step narration (Labs): the plan's step titles and the current one, never what a step read or wrote.
      const result = await mini.invoke("agent.run.get.v1", { task: id, ...(o?.card ? { card: true } : {}) });
      if (result.status !== "ok") throw new Error("The Agent run is unavailable.");
      return result.output as { status: string; text?: string; card?: unknown };
    },
    async cancelRun(runId) {
      // Always by id: without one the Agent stops whichever run is newest, which may not be ours.
      if (!runId) return;
      const result = await mini.invoke("agent.run.cancel.v1", { task: runId });
      if (result.status !== "ok") throw new Error("The Agent run could not be stopped.");
    },
    handOff(launch) {
      if (agent === false) throw new Error("The Agent app is not installed. Install it from the Library, then try again.");
      mini.ui.openView({ app: launch.app, view: launch.view, slot: launch.slot, ...(launch.instance ? { instance: launch.instance } : {}), params: launch.params });
    },
    remember(entry) { void inTurn(() => (getSettings().keepRecent && !forgotten.has(entry.at) ? rememberTranscript(mini.kv, entry, getSettings().keepCount) : Promise.resolve())); },
    async warm() {
      team.warm();
      // Only speech on this computer has anything to read, and an older host does not know how: both are nothing to say.
      const now = Date.now();
      if (now - warmedAt < WARM_EVERY_MS) return warming;
      warmedAt = now;
      warming = (async () => {
        const c = await speech();
        const roles = [...(c.listeners.some((x) => x.kind === ON_DEVICE) ? ["transcribe"] : []), ...(c.speakers.some((x) => x.kind === ON_DEVICE) ? ["speak"] : [])];
        if (roles.length) await mini.cap("speech", "warm", roles.length === 1 ? { role: roles[0] } : {});
      })().catch(() => undefined);
      return warming;
    },
    notify: (text) => mini.ui.toast(text),
    allowMic: () => mini.ui.openView({ app: "core", view: "library", params: { appId: "dev.mini.voice", section: "granted" } }),
    tts: createRoutedTts({
      browser: browserTts,
      fetchClip: async (text, o) => {
        const r = await mini.cap<{ audio: string; mime: string }>("model", "speak", { text, provider: o.provider, speed: o.speed });
        if (!r?.audio) throw new Error("The voice service sent no audio.");
        return r;
      },
      play: createPlayer(),
      spareProvider: () => known[0]?.id,
      onFail: (message) => mini.ui.toastError(`Voice: ${message}${browserTts ? " Using the browser voice for this reply." : ""}`),
    }),
  };
  const packs = async () => readPacks(await mini.cap("speech", "catalog", {}));
  const pack = async (op: "install" | "cancel" | "remove", id: string) => readPacks(await mini.cap("speech", op, { id }));
  return { platform, agentInstalled: () => agent, refreshAgent, speech, packs, pack, browserVoice: !!browserTts, forgetRecent: () => inTurn(() => forgetRecent(mini.kv)), trimRecent: (most) => inTurn(() => trimRecent(mini.kv, most)),
    forgetOne: (at) => inTurn(async () => { const gone = await forgetOne(mini.kv, at); forgotten.add(at); return gone; }),
    putBackOne: (at, entry) => inTurn(async () => { if (entry && getSettings().keepRecent) await putBackOne(mini.kv, entry); forgotten.delete(at); }),
  };
}
