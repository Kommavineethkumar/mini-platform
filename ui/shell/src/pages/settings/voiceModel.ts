// Settings › Voice: the Voice app's own settings (apps/voice, core/settings.ts), read and written from here. Pure helpers: the values
// are checked the way the app checks them, since they come from outside this code; the page itself is Voice.tsx.
import { DEFAULT_SHORTCUT, readShortcut } from "@mini/sdk/shortcut";

export const VOICE_APP_ID = "dev.mini.voice";

export interface VoicePrefs {
  shortcut: string;
  wake: "listen" | "tap";
  afterReply: "close" | "listen";
  autoSend: boolean;
  inputDevice: string;
  provider: string;
  speakReplies: boolean;
  voice: string;
  rate: number;
  narrate: boolean;
  /** One line, or a line per run step too (VOI-04); "steps" counts only while `labsNarrateSteps` is on. */
  narration: "line" | "steps";
  /** Labs, "Narrate each step" (off): the switch lives in Voice's own settings. */
  labsNarrateSteps: boolean;
  noiseGate: boolean;
}
export const VOICE_RATES = [0.8, 1, 1.2, 1.5];

const str = (v: unknown, d: string, max = 200) => (typeof v === "string" ? v.slice(0, max) : d);
const bool = (v: unknown, d: boolean) => (typeof v === "boolean" ? v : d);

/** The Voice app's saved settings over its defaults. */
export function readVoicePrefs(raw: Record<string, unknown> | null | undefined): VoicePrefs {
  const r = raw ?? {};
  return {
    shortcut: raw && "shortcut" in raw ? readShortcut(r.shortcut) : DEFAULT_SHORTCUT,
    wake: r.wake === "tap" ? "tap" : "listen",
    afterReply: r.afterReply === "listen" ? "listen" : "close",
    autoSend: bool(r.autoSend, true),
    inputDevice: str(r.inputDevice, ""),
    provider: str(r.provider, "", 100),
    speakReplies: bool(r.speakReplies, true),
    voice: str(r.voice, ""),
    rate: typeof r.rate === "number" && Number.isFinite(r.rate) ? Math.min(2, Math.max(0.5, r.rate)) : 1,
    narrate: bool(r.narrate, true),
    narration: r.narration === "steps" ? "steps" : "line",
    labsNarrateSteps: bool(r.labsNarrateSteps, false),
    noiseGate: bool(r.noiseGate, true),
  };
}

/** The settings object to save: what the app already had, with `patch` over it (the host replaces the whole object). */
export const mergeVoiceSettings = (cur: Record<string, unknown> | null | undefined, patch: Partial<VoicePrefs>): Record<string, unknown> => ({ ...(cur ?? {}), ...patch });

/** Engine choices: automatic, the browser's recognition, then each model provider (the app picks a speech model from it). */
export function engineOptions(providers: readonly { id: string }[] | null | undefined, current: string): { value: string; label: string }[] {
  const out = [{ value: "", label: "Automatic" }, { value: "browser", label: "Browser speech recognition" }, ...(providers ?? []).map((p) => ({ value: p.id, label: p.id }))];
  if (current && !out.some((o) => o.value === current)) {
    const status = providers === undefined ? "checking…" : providers === null ? "couldn’t check" : "not listed";
    out.push({ value: current, label: `${current} (${status})` });
  }
  return out;
}
