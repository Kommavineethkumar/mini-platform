// The recordings library in the session view: the service with the real microphone, storage and speech model, and its line in the island,
// which stays while the person works in another app.
import type { Mini } from "@mini/sdk";
import type { Platform } from "../controller";
import type { VoiceSettings } from "../core/types";
import { dictate } from "@mini/sdk/dictation";
import { speechHint, taughtBy } from "../words/host";
import { startParts } from "../platform/mic";
import { toWav } from "../platform/wav";
import { ownRecordings } from "./owner";
import { kvOf } from "./kv";
import { RecordingService, type RecState, signalOf } from "./service";
import type { Heard } from "./timing";

export const RECORDING_ACTIVITY_ID = "voice.recording";

export function bootRecordings(mini: Mini, platform: Platform, settings: { current: VoiceSettings }, o: { talking(): boolean; stopReading(): void; signal(v: number[]): void }): RecordingService {
  let shown = "", sentAt = 0;
  /** One line in the island: recording or paused, and since when. It never says what is said. */
  const island = async (s: RecState) => {
    const next = s.phase === "recording" ? "Recording" : s.phase === "paused" ? "Recording paused" : s.phase === "off" ? "" : shown;
    if (next === shown) return;
    const was = shown;
    shown = next;
    try {
      if (!next) { await mini.activities.end(RECORDING_ACTIVITY_ID, { dismissAfterMs: 0 }); return; }
      if (was) await mini.activities.end(RECORDING_ACTIVITY_ID, { dismissAfterMs: 0 });
      await mini.activities.start({ id: RECORDING_ACTIVITY_ID, kind: "recording", title: next, ...(next === "Recording" ? { startedAt: Date.now() - s.ms } : {}), priority: "normal", icon: "mic", compact: { icon: "mic" }, actions: [{ id: "rec-stop", label: "Stop" }] });
    } catch { /* an old host without activities: "Mic in use" is still in the bar */ }
  };
  const service = new RecordingService({
    kv: kvOf(mini), who: () => ownRecordings(mini), workspace: () => mini.context?.workspace,
    now: platform.now, after: platform.after, mic: startParts, settings: () => settings.current,
    providers: () => platform.speechProviders(),
    async hear(clip, h) {
      const prompt = await speechHint(mini);
      const audio = h.wav ? await toWav(window, clip.audio) : clip.audio;
      const r = await mini.cap<Heard>("model", "transcribe", { audio, mime: h.wav ? "audio/wav" : clip.mime, timings: true, ...(prompt ? { prompt } : {}), ...(h.language ? { language: h.language } : {}), ...(h.provider ? { provider: h.provider } : {}) });
      return { ...r, text: r?.text ?? "" };
    },
    async fix(text) {
      const none = () => [];
      // Names and terms only: a recording is what was said, so no saved text and no writing style has a part in it.
      const [fixes, team, terms] = await Promise.all([platform.wordFixes?.().catch(none) ?? [], platform.teamWords?.().catch(none) ?? [], taughtBy(mini).then((t) => t.terms, none)]);
      return dictate(text, { fixes, team, terms, snippets: [] }, { style: "said", lang: settings.current.language }).text;
    },
    talking: o.talking, stopReading: o.stopReading,
    onState(s) { o.signal(signalOf(s, 0)); void island(s); },
    onLevel(s, level) { if (platform.now() - sentAt < 60) return; sentAt = platform.now(); o.signal(signalOf(s, level)); },
  });
  void service.tidy();
  return service;
}
