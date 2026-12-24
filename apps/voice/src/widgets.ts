// The Voice widgets, from what Voice really keeps; nothing is made up. `status`: how voice requests are set up right now (its settings and
// the chosen bot in storage.kv), never what was said. `recent`: the last few things said to Voice, only while the person keeps them
// ("Keep my last 5 transcripts", core/recent.ts); with that off it reads nothing and says so.
import { readPlaces } from "./core/readKept";
import { readRecent } from "./core/recent";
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

/** The widget's data. A `list` of four rows with a glance of the shortcut. The small size shows only the first row's title, so that is the shortcut itself. */
export function voiceWidget(input: VoiceWidgetInput, now = Date.now()) {
  const s = input.settings ?? {};
  const shortcut = portableShortcut(s.shortcut);
  const lang = typeof s.language === "string" && /^[A-Za-z]{2,3}([-_][A-Za-z0-9]{2,8})?$/.test(s.language) ? s.language.replace("_", "-") : "";
  const auto = typeof s.autoSend === "boolean" ? s.autoSend : DEFAULTS.autoSend;
  const speak = typeof s.speakReplies === "boolean" ? s.speakReplies : DEFAULTS.speakReplies;
  const bot = typeof input.target === "string" && input.target.length > 0;
  return {
    kind: "list" as const,
    // Four settings are no figure: with an empty `value` the card says these words where a count would be.
    title: "Voice", subtitle: "Your settings", value: "",
    updatedAt: now,
    items: [
      { id: "shortcut", title: shortcut, subtitle: "Talk shortcut", icon: "keyboard", open },
      { id: "target", title: "Talk to", subtitle: bot ? "A bot you chose" : "Your main agent", icon: "agent", open },
      { id: "language", title: "Language", subtitle: lang ? (LANGUAGES.find((l) => l.value === lang)?.label ?? lang) : "Automatic", icon: "globe", open },
      { id: "send", title: auto ? "Sends when you stop talking" : "Waits for you to press Send", subtitle: speak ? "Answers are read aloud" : "Answers are silent", icon: "mic", open },
    ],
    footer: { text: "Open Voice", open },
    glance: { text: shortcut.slice(0, 24), icon: "mic" },
  };
}

export interface RecentWidgetInput {
  /** The app's settings as the host holds them (unchecked). */
  settings?: Record<string, unknown> | null;
  /** `voice.recent` from storage.kv (unchecked). Not read at all while keeping is off. */
  recent?: unknown;
  /** Bot names by id, when the Agent could say; a bot it did not name is "A bot you chose". Ids are never shown. */
  botNames?: Readonly<Record<string, string>> | null;
}

/** Keeping is on: the setting as the host holds it, else the default. */
export const keepsRecent = (settings: Record<string, unknown> | null | undefined) =>
  typeof settings?.keepRecent === "boolean" ? settings.keepRecent : DEFAULTS.keepRecent;

/** Text on one line: control characters and runs of white space become one space. */
const oneLine = (s: string) => Array.from(s, (c) => (c < " " || c === "\u007f" ? " " : c)).join("").replace(/\s+/g, " ").trim();

/** Which bot a transcript went to, in words: its name, or a plain stand-in. Never its id. */
function botLabel(botId: string, names: Readonly<Record<string, string>> | null | undefined): string {
  if (!botId) return "To your main agent";
  const name = names && Object.hasOwn(names, botId) ? oneLine(String(names[botId])).slice(0, 60) : "";
  return name ? `To ${name}` : "To a bot you chose";
}

/**
 * The "Recent transcripts" widget's data: the words of the last requests, newest first, each with when it was said and which bot it
 * went to. Every row is marked private, so a locked or presented Mini shows none of the words, and the glance only counts them.
 */
export function recentWidget(input: RecentWidgetInput, now = Date.now()) {
  const title = "Recent transcripts";
  if (!keepsRecent(input.settings)) {
    return {
      kind: "empty" as const, title, updatedAt: now,
      empty: { text: "Voice is not keeping what you say. Turn on Keep my last 5 transcripts in Voice settings to see your requests here." },
      footer: { text: "Open Voice", open },
      glance: { text: "Not kept", icon: "mic" },
    };
  }
  const list = readRecent(input.recent);
  if (!list.length) {
    return {
      kind: "empty" as const, title, updatedAt: now,
      empty: { text: "Nothing said yet. Your last 5 requests to Voice show up here." },
      footer: { text: "Open Voice", open },
      glance: { text: "Nothing yet", icon: "mic" },
    };
  }
  return {
    kind: "list" as const, title, subtitle: list.length === 1 ? "request" : "requests", updatedAt: now,
    items: list.map((e, i) => ({ id: `t${i}`, title: oneLine(e.text) || "…", subtitle: botLabel(e.botId, input.botNames), icon: "mic", time: e.at, private: true, open })),
    footer: { text: "Open Voice", open },
    glance: { text: list.length === 1 ? "1 recent request" : `${list.length} recent requests`, icon: "mic" },
  };
}

/**
 * "Go on listening": the texts stopped part way, newest first, each opening where it stopped. The names only, never the words of the
 * text; every row is private. They go by themselves after three days (core/readKept.ts).
 */
export function readingWidget(raw: unknown, now = Date.now()) {
  const title = "Go on listening", places = readPlaces(raw, now);
  if (!places.length) {
    return { kind: "empty" as const, title, updatedAt: now, empty: { text: "Nothing stopped part way. What you have read aloud waits here for three days when you stop it." }, footer: { text: "Open Voice", open }, glance: { text: "Nothing waits", icon: "mic" } };
  }
  return {
    kind: "list" as const, title, subtitle: places.length === 1 ? "text" : "texts", value: places.length, updatedAt: now,
    items: places.map((p) => ({ id: p.id, title: oneLine(p.title), subtitle: `${Math.max(1, Math.round((p.at / p.of) * 100))}% heard`, icon: "play", time: p.when, private: true, open: { app: open.app, view: open.view, params: { listen: { id: p.id, at: p.at } } } })),
    footer: { text: "Open Voice", open },
    glance: { text: places.length === 1 ? "1 to go on with" : `${places.length} to go on with`, icon: "mic" },
  };
}
