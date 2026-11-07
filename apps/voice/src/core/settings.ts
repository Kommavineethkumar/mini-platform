import { PTT_KEYS, type PttKey, type VoiceSettings } from "./types";

export const DEFAULTS: VoiceSettings = { pttKey: "Alt+Space", inputDevice: "", provider: "", language: "", speakReplies: true, voice: "", rate: 1 };
export const RATES = [0.8, 1, 1.2, 1.5];

const str = (v: unknown, d: string, max = 200) => (typeof v === "string" ? v.slice(0, max) : d);

/** The person's saved settings merged over the defaults, with every value checked (they come from outside this code). */
export function readSettings(raw: Record<string, unknown> | undefined | null): VoiceSettings {
  const r = raw ?? {};
  const rate = typeof r.rate === "number" && Number.isFinite(r.rate) ? Math.min(2, Math.max(0.5, r.rate)) : DEFAULTS.rate;
  return {
    pttKey: PTT_KEYS.includes(r.pttKey as PttKey) ? (r.pttKey as PttKey) : DEFAULTS.pttKey,
    inputDevice: str(r.inputDevice, DEFAULTS.inputDevice),
    provider: str(r.provider, DEFAULTS.provider, 100),
    language: /^[A-Za-z]{2,3}([-_][A-Za-z0-9]{2,8})?$/.test(str(r.language, "")) ? str(r.language, "").replace("_", "-") : "",
    speakReplies: typeof r.speakReplies === "boolean" ? r.speakReplies : DEFAULTS.speakReplies,
    voice: str(r.voice, DEFAULTS.voice),
    rate,
  };
}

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
