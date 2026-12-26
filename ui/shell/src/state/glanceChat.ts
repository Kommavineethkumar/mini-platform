// What the menu bar's box does with the person's words, the pure part: the conversation it holds with Mini's agent and the one thing it
// last made (a note, an app draft). The main shell owns both (state/glanceAsk.ts) and publishes them inside the glance model, so the
// menu bar window keeps nothing: closed and opened again, or rebuilt, it shows the same conversation. No signals, no host calls.

import type { GlanceFileMark } from "./glanceFiles";

/** Where the box sends words: Mini's agent, the Builder (a draft from one sentence) or Notes. */
export type GlanceAskTo = "agent" | "builder" | "notes";
export const GLANCE_ASK_TO: readonly GlanceAskTo[] = ["agent", "builder", "notes"];

/** The words of one message, in bytes: the desktop drops one over 8 KB (`MAX_BODY` in crates/mini-desktop/src/ipc.rs) unless files come with it. */
export const GLANCE_ASK_BYTES = 6000;
/** The Builder reads a request of at most this many characters (`builder.draft.create.v1`). */
export const GLANCE_BUILD_MAX = 2000;
export const GLANCE_TURNS_MAX = 12;
export const GLANCE_TURN_TEXT_MAX = 6000;
/** The conversation's share of a published model, which the desktop takes up to 33 KB of (`MAX_RUNTIME_BODY` in crates/mini-desktop/src/ipc.rs). */
export const GLANCE_CHAT_BYTES = 20_000;

export type GlanceTurnState = "working" | "waiting" | "done" | "stopped" | "error";
export interface GlanceTurn {
  id: string;
  who: "you" | "mini";
  text: string;
  /** What was sent with the words, by name only. */
  files?: GlanceFileMark[];
  /** Mini's turns only. */
  state?: GlanceTurnState;
  /** While working: the step the run is on, in plain words. `text` is then what is written so far. */
  line?: string;
  /** While working with a plan: how far it is. */
  done?: number;
  total?: number;
  /** The text was cut to fit; the whole answer is in the Agent. */
  cut?: true;
}
/** A bot to talk to: its name, the line it is known by, and what its avatar is drawn from. */
export interface GlanceBot { id: string; title: string; line?: string; look: { seed: string; hue?: number; glyph?: string; icon?: string } }
export interface GlanceChat {
  /** Whose chat it is, when it is one of the person's bots. Absent: Mini's own. */
  with?: GlanceBot;
  turns: GlanceTurn[];
  busy?: boolean;
  /** The Agent keeps this conversation, so it can be opened there. */
  canOpen?: true;
  /** When it last moved (ms), so the menu bar knows whether to open on it. */
  at: number;
}
/** What the box last made, or is making. */
export interface GlanceMade {
  to: "builder" | "notes";
  title: string;
  line?: string;
  busy?: boolean;
  error?: true;
  canOpen?: true;
}

export const bytesOf = (s: string): number => new TextEncoder().encode(s).length;

/** The person's words when they can be sent: trimmed, not empty and not too long. */
export function parseAskText(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const t = raw.trim();
  return t && bytesOf(JSON.stringify(t)) <= GLANCE_ASK_BYTES ? t : null;
}

/** Why the words in the box cannot be sent yet, in a sentence, or null. */
export function askProblem(text: string, to: GlanceAskTo): string | null {
  const t = text.trim();
  if (!t) return null;
  if (to === "builder" && t.length > GLANCE_BUILD_MAX) return `Describe the app in at most ${GLANCE_BUILD_MAX} characters.`;
  return parseAskText(t) ? null : "That is too long for here. Open Mini to send it.";
}

function clip(t: GlanceTurn, max: number): GlanceTurn {
  if (t.text.length <= max) return t;
  // Counted in whole characters, so the cut never leaves half an emoji behind.
  return { ...t, text: `${[...t.text.slice(0, max)].slice(0, -1).join("").trimEnd()}…`, cut: true };
}

/** The conversation as published: the newest turns, each cut to fit, within its share of the model. The newest turn always stays. */
export function chatForGlance(c: GlanceChat): GlanceChat {
  const out: GlanceTurn[] = [];
  let left = GLANCE_CHAT_BYTES;
  for (const t of c.turns.slice(-GLANCE_TURNS_MAX).reverse()) {
    const one = clip(t, GLANCE_TURN_TEXT_MAX);
    const size = bytesOf(JSON.stringify(one));
    if (out.length && size > left) break;
    left -= size;
    out.unshift(one);
  }
  return { ...c, turns: out };
}

/** A line of the answer as the menu bar draws it. */
export type AnswerBlock =
  | { kind: "p"; parts: AnswerPart[] }
  | { kind: "h"; parts: AnswerPart[] }
  | { kind: "li"; parts: AnswerPart[]; n?: number }
  | { kind: "code"; text: string };
export interface AnswerPart { text: string; as?: "b" | "code" }

function parts(line: string): AnswerPart[] {
  const out: AnswerPart[] = [];
  let at = 0;
  // A link keeps its words only: the menu bar opens nothing an answer names. The whole answer, with its links, is in the Agent.
  const src = line.replace(/!?\[([^\]\n]{1,300})\]\([^)\s]{1,2000}\)/g, "$1");
  for (const m of src.matchAll(/\*\*([^*\n]{1,500})\*\*|`([^`\n]{1,500})`/g)) {
    if (m.index > at) out.push({ text: src.slice(at, m.index) });
    out.push(m[1] !== undefined ? { text: m[1], as: "b" } : { text: m[2] ?? "", as: "code" });
    at = m.index + m[0].length;
  }
  if (at < src.length) out.push({ text: src.slice(at) });
  return out.length ? out : [{ text: "" }];
}

/** An answer cut mid-word: its last line without the marks that have not been closed yet, so none of them shows while it is written. */
export function closeOpenMarks(text: string): string {
  if ((text.match(/^\s*```/gm) ?? []).length % 2) return text;
  const at = text.lastIndexOf("\n") + 1;
  let line = text.slice(at);
  if (/^\s*(\d{1,3}[.)]?|[-*•]|#{1,6}|`{1,3})\s*$/.test(line)) return text.slice(0, at);
  line = line.replace(/\[([^[\]]*)(\](\([^)\s]*)?)?$/, "$1");
  if ((line.match(/`/g) ?? []).length % 2) line = line.endsWith("`") ? line.slice(0, -1) : `${line}\``;
  else {
    line = line.replace(/([^*]|^)\*$/, "$1");
    if ((line.match(/\*\*/g) ?? []).length % 2) line = line.endsWith("**") ? line.slice(0, -2) : `${line.trimEnd()}**`;
  }
  return text.slice(0, at) + line;
}

/** The answer's Markdown as a few plain shapes: paragraphs, headings, lists and code. Anything else stays as it was written. */
export function answerBlocks(text: string): AnswerBlock[] {
  const out: AnswerBlock[] = [];
  let code: string[] | null = null;
  let para: string[] = [];
  const flush = () => { if (para.length) out.push({ kind: "p", parts: parts(para.join(" ")) }); para = []; };
  for (const raw of text.split("\n")) {
    if (/^\s*```/.test(raw)) {
      if (code) { out.push({ kind: "code", text: code.join("\n") }); code = null; } else { flush(); code = []; }
      continue;
    }
    if (code) { code.push(raw); continue; }
    const line = raw.trim();
    if (!line) { flush(); continue; }
    const h = /^#{1,6}\s+(.+)$/.exec(line), b = /^[-*•]\s+(.+)$/.exec(line), n = /^(\d{1,3})[.)]\s+(.+)$/.exec(line);
    if (h) { flush(); out.push({ kind: "h", parts: parts(h[1] ?? "") }); }
    else if (b) { flush(); out.push({ kind: "li", parts: parts(b[1] ?? "") }); }
    else if (n) { flush(); out.push({ kind: "li", n: Number(n[1]), parts: parts(n[2] ?? "") }); }
    else para.push(line);
  }
  if (code) out.push({ kind: "code", text: code.join("\n") });
  flush();
  return out;
}
