import { DEFAULT_SHORTCUT, readShortcut } from "@mini/sdk/shortcut";
import { KEEP_COUNTS } from "./recent";
import type { VoiceSettings } from "./types";

export const DEFAULTS: VoiceSettings = { shortcut: DEFAULT_SHORTCUT, wake: "listen", afterReply: "close", autoSend: true, inputDevice: "", provider: "", language: "", speakReplies: true, speakProvider: "", voice: "", rate: 1, narrate: true, narration: "line", labsNarrateSteps: false, labsMyDay: false, noiseGate: true, keepRecent: true, keepCount: 5 };

const str = (v: unknown, d: string, max = 200) => (typeof v === "string" ? v.slice(0, max) : d);

/** The person's saved settings merged over the defaults, every value checked (they come from outside this code). */
export function readSettings(raw: Record<string, unknown> | undefined | null): VoiceSettings {
  const r = raw ?? {};
  const rate = typeof r.rate === "number" && Number.isFinite(r.rate) ? Math.min(2, Math.max(0.5, r.rate)) : DEFAULTS.rate;
  const lang = str(r.language, "");
  return {
    shortcut: readShortcut(r.shortcut),
    wake: r.wake === "tap" || r.wake === "listen" ? r.wake : DEFAULTS.wake,
    afterReply: r.afterReply === "listen" || r.afterReply === "close" ? r.afterReply : DEFAULTS.afterReply,
    autoSend: typeof r.autoSend === "boolean" ? r.autoSend : DEFAULTS.autoSend,
    inputDevice: str(r.inputDevice, DEFAULTS.inputDevice),
    provider: str(r.provider, DEFAULTS.provider, 100),
    language: /^[A-Za-z]{2,3}([-_][A-Za-z0-9]{2,8})?$/.test(lang) ? lang.replace("_", "-") : "",
    speakReplies: typeof r.speakReplies === "boolean" ? r.speakReplies : DEFAULTS.speakReplies,
    speakProvider: str(r.speakProvider, DEFAULTS.speakProvider),
    voice: str(r.voice, DEFAULTS.voice),
    rate,
    narrate: typeof r.narrate === "boolean" ? r.narrate : DEFAULTS.narrate,
    narration: r.narration === "steps" || r.narration === "line" ? r.narration : DEFAULTS.narration,
    labsNarrateSteps: typeof r.labsNarrateSteps === "boolean" ? r.labsNarrateSteps : DEFAULTS.labsNarrateSteps,
    labsMyDay: r.labsMyDay === true,
    noiseGate: typeof r.noiseGate === "boolean" ? r.noiseGate : DEFAULTS.noiseGate,
    keepRecent: typeof r.keepRecent === "boolean" ? r.keepRecent : DEFAULTS.keepRecent,
    keepCount: KEEP_COUNTS.find((n) => String(n) === String(r.keepCount)) ?? DEFAULTS.keepCount,
  };
}

/** Per-step narration is on: the lab is on, the person chose it, and "Say what it is doing" is on (VOI-04). */
export const narratesSteps = (s: VoiceSettings) => s.labsNarrateSteps && s.narration === "steps" && s.narrate;

/** The language to listen for: the setting, else the browser's. */
export const effectiveLanguage = (s: VoiceSettings, navLang?: string) => s.language || navLang || "en-US";
export const LANGUAGES: { value: string; label: string }[] = [
  { value: "", label: "Automatic" },
  { value: "en-US", label: "English (US)" },
  { value: "en-GB", label: "English (UK)" },
  { value: "en-IN", label: "English (India)" },
  { value: "de-DE", label: "Deutsch" },
  { value: "es-ES", label: "Español" },
  { value: "fr-FR", label: "Français" },
  { value: "it-IT", label: "Italiano" },
  { value: "pt-BR", label: "Português (Brasil)" },
  { value: "hi-IN", label: "हिन्दी" },
  { value: "ta-IN", label: "தமிழ்" },
  { value: "ja-JP", label: "日本語" },
  { value: "zh-CN", label: "中文" },
];
export const RATES = [0.8, 1, 1.2, 1.5];
