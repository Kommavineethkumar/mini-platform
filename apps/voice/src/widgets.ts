// The Voice widget: how voice requests are set up right now, from what Voice really keeps (its settings and the chosen bot in
// storage.kv). What was said is never kept by Voice, so it is not here; nothing is made up.
import { DEFAULTS, LANGUAGES } from "./core/settings";

export const VOICE_APP = "dev.mini.voice";
const open = { app: VOICE_APP, view: "main" };

/** `Mod+Shift+Space` as people read it on any computer: `⌘/Ctrl+Shift+Space`. Anything that is not text gives the default. */
export function portableShortcut(v: unknown): string {
  const raw = typeof v === "string" && v.trim() ? v.trim().slice(0, 60) : DEFAULTS.shortcut;
  const names: Record<string, string> = { mod: "⌘/Ctrl", cmdorctrl: "⌘/Ctrl", commandorcontrol: "⌘/Ctrl", cmd: "⌘", command: "⌘", meta: "⌘", super: "⌘", win: "Win", ctrl: "Ctrl", control: "Ctrl", alt: "Alt", option: "Alt", opt: "Alt", shift: "Shift", space: "Space" };
  return raw.split("+").map((p) => p.trim()).filter(Boolean).map((p) => names[p.toLowerCase()] ?? (p.length === 1 ? p.toUpperCase() : p.replace(/^Key/, ""))).join("+");
}

export interface VoiceWidgetInput {
  /** The app's settings as the host holds them (unchecked). */
  settings?: Record<string, unknown> | null;
  /** `voice.target` from storage.kv: the id of the bot that answers, or empty for the main agent. Never shown, only whether one is set. */
  target?: unknown;
}

/** The widget's data. A `list` of four rows with a glance of the shortcut. */
export function voiceWidget(input: VoiceWidgetInput, now = Date.now()) {
  const s = input.settings ?? {};
  const shortcut = portableShortcut(s.shortcut);
  const lang = typeof s.language === "string" && /^[A-Za-z]{2,3}([-_][A-Za-z0-9]{2,8})?$/.test(s.language) ? s.language.replace("_", "-") : "";
  const auto = typeof s.autoSend === "boolean" ? s.autoSend : DEFAULTS.autoSend;
  const speak = typeof s.speakReplies === "boolean" ? s.speakReplies : DEFAULTS.speakReplies;
  const bot = typeof input.target === "string" && input.target.length > 0;
  return {
    kind: "list" as const,
    title: "Voice",
    updatedAt: now,
    items: [
      { id: "shortcut", title: "Talk shortcut", subtitle: shortcut, icon: "keyboard", open },
      { id: "target", title: "Talk to", subtitle: bot ? "A bot you chose" : "Your main agent", icon: "agent", open },
      { id: "language", title: "Language", subtitle: lang ? (LANGUAGES.find((l) => l.value === lang)?.label ?? lang) : "Automatic", icon: "globe", open },
      { id: "send", title: auto ? "Sends when you stop talking" : "Waits for you to press Done", subtitle: speak ? "Answers are read aloud" : "Answers are silent", icon: "mic", open },
    ],
    footer: { text: "Open Voice", open },
    glance: { text: shortcut.slice(0, 24), icon: "mic" },
  };
}
