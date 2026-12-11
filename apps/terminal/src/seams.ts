// Living seams (labs, core setting `labs.seams`; CONTRACT § 5 "Seam crossings"): the Terminal on both ends of a seam.
//
// A paste into a shell is the crossing people most want to audit, and the SDK cannot see it by itself: the Terminal takes
// every paste through its own handler (and Ctrl+Shift+V reads the clipboard with no paste event at all). So a paste that
// actually reaches the shell is reported here by kind only (text or link), never the text. The shell records it as a seam
// only when another Mini pane made the latest copy; a paste from another program is not one.
//
// Undo one item: a paste of one plain line at a prompt gets a landing token, kept with the text in this frame's memory. On
// the person's press of Undo in the seam's ledger, the Terminal erases it again with Backspace, as if typed, only while the
// shell it went into is in front in the pane and nothing was typed into it since (so the line still ends with it). Take the
// change swaps in the passage as it reads now, the same way, and only when that is one plain line too. Nothing is ever
// submitted: no Enter is sent. A copy out of the Terminal names its session (`{ sessionId, seam: true }`), so "Go to where
// it came from" brings that shell to the front.
import { mini, type SeamPlace, type SeamUi } from "@mini/sdk";
import { parseSeamPlace, SEAM_TAKE_MAX } from "@mini/types/seam";

export { SEAM_SOURCE, SEAM_UNDO, SEAM_UPDATE } from "@mini/types/seam";

const seamOf = (): Partial<SeamUi> | undefined => (mini as { seam?: SeamUi }).seam;

const LINK_RE = /^https?:\/\/\S+$/i;
const LINK_MAX = 2048;

/** What kind of thing a paste carries: a lone address is a link, anything else text. Only the kind leaves the frame. */
export function pasteKind(text: string): "text" | "link" {
  const t = text.trim();
  return t.length <= LINK_MAX && LINK_RE.test(t) ? "link" : "text";
}

/** The longest paste that gets a landing token: each character is one Backspace to take it back out. */
export const LANDING_MAX = 500;
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what rules a line out
const NOT_PLAIN = /[\u0000-\u001F\u007F-\u009F​-‏‪-‮⁠-⁩﻿]|\p{M}/u;

/**
 * Can a paste of `text` be taken back out with Backspace, one per character? Only one plain line: no line break (the shell
 * would have run it), no tab (completion), no control or hidden character and no combining mark (a shell may erase a
 * character and its mark at once, and then the count would be off). At most LANDING_MAX characters.
 */
export function plainLine(text: string): boolean {
  const n = Array.from(text).length;
  return n > 0 && n <= LANDING_MAX && !NOT_PLAIN.test(text);
}

/** The keys that erase `text` from the end of the line: one Backspace (DEL, as the Terminal sends it) per character. */
export function eraseKeys(text: string): string { return "\x7f".repeat(Array.from(text).length); }

/** What the Terminal knows about a session at a paste or a press, from `LiveSession.seamNow`. */
export interface ShellNow {
  /** The session is the one in front in this pane, and the pane is on screen. */
  front: boolean;
  /** Connected and running: a key can reach the shell. */
  accepting: boolean;
  /** A full-screen program (vim, less) has the screen. */
  fullscreen: boolean;
  /** A command runs now (shell integration), so the line is that program's input, not the prompt's. */
  running: boolean;
  /** The cursor sits on an echo-off prompt such as "Password:". */
  secret: boolean;
  /** How many times input was sent to the shell (typing, a paste, a broadcast, a snippet); any change means the line moved. */
  sent: number;
  /** The socket the input went through: a new one (a reconnect) is not the line the paste went into. */
  link: unknown;
}

export interface TermLanding { session: string; text: string; sent: number; link: unknown }

/** How many landings the Terminal keeps; the oldest go first. */
export const TERM_LANDINGS_KEPT = 20;

function pageNonce(): string {
  const a = new Uint8Array(4);
  const c = (globalThis as { crypto?: Crypto }).crypto;
  if (c?.getRandomValues) c.getRandomValues(a);
  else for (let i = 0; i < a.length; i++) a[i] = Math.floor(Math.random() * 256);
  return Array.from(a, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** The landings of this frame, by token. Tokens are random per page, so one from before a reload names nothing. */
export function createTermLandings(cap = TERM_LANDINGS_KEPT, page = pageNonce()) {
  const landings = new Map<string, TermLanding>();
  let n = 0;
  return {
    /**
     * A paste of `text` reached `session`, and `now` is how it stands right after: the landing's token, or null when it
     * could not be taken back out (not one plain line, a full-screen program, a running command, an echo-off prompt, a
     * broadcast to other panes, which Undo here would not reach).
     */
    land(session: string, text: string, now: ShellNow, broadcast = false): string | null {
      if (!session || broadcast || !plainLine(text)) return null;
      if (!now.accepting || now.fullscreen || now.running || now.secret) return null;
      const token = `tl${page}.${++n}`;
      landings.set(token, { session, text, sent: now.sent, link: now.link });
      while (landings.size > cap) { const k = landings.keys().next().value; if (k === undefined) break; landings.delete(k); }
      return token;
    },
    get: (token: unknown): TermLanding | undefined => (typeof token === "string" ? landings.get(token) : undefined),
    drop(token: string): void { landings.delete(token); },
    clear(): void { landings.clear(); },
    get size() { return landings.size; },
  };
}

export type TermLandings = ReturnType<typeof createTermLandings>;

/** Why the Terminal cannot change what landed now, in words the seam's ledger shows, or null when it can. */
export function termSeamRefusal(l: TermLanding, now: ShellNow | null): string | null {
  if (!now) return "That shell session has ended, so Terminal left it as it is.";
  if (!now.front) return "Show the shell it went into in this pane, then try again.";
  if (!now.accepting) return "That shell is not connected now, so Terminal left it as it is.";
  if (now.fullscreen || now.running || now.secret || now.sent !== l.sent || now.link !== l.link) {
    return "It was changed since, so Terminal left it as it is.";
  }
  return null;
}

type Result = { ok: true } | { ok: false; reason: string };

/** What the Terminal does on a press, given how to read a session now and how to send it keys. */
export interface TermSeamDeps {
  landings: TermLandings;
  /** The session now, or null when the Terminal no longer has it. */
  now(session: string): ShellNow | null;
  /** Send keys to the session as if typed there only (never to other panes); returns whether they went. */
  keys(session: string, data: string): boolean;
  /** Put `text` at the session's prompt as a paste (bracketed when the shell asked for it), never with Enter. */
  paste(session: string, text: string): boolean;
}

/** `seam.undo {landing}`: erase what landed, only while it is still the end of the line as it landed. */
export function termSeamUndo(d: TermSeamDeps, input: unknown): Result {
  const token = (input as { landing?: unknown } | null | undefined)?.landing;
  const l = d.landings.get(token);
  if (!l || typeof token !== "string") return { ok: false, reason: "Terminal no longer knows where that went." };
  const no = termSeamRefusal(l, d.now(l.session));
  if (no) return { ok: false, reason: no };
  if (!d.keys(l.session, eraseKeys(l.text))) return { ok: false, reason: "That shell is not connected now, so Terminal left it as it is." };
  d.landings.drop(token);
  return { ok: true };
}

/** `seam.update {landing, text}`: swap what landed for `text`, one plain line, under the same conditions as Undo. */
export function termSeamUpdate(d: TermSeamDeps, input: unknown): Result {
  const { landing: token, text } = (input ?? {}) as { landing?: unknown; text?: unknown };
  const l = d.landings.get(token);
  if (!l || typeof token !== "string") return { ok: false, reason: "Terminal no longer knows where that went." };
  if (typeof text !== "string" || !text.trim() || text.length > SEAM_TAKE_MAX) return { ok: false, reason: "Terminal could not take that change." };
  const next = text.replace(/\r?\n$/, "");
  if (!plainLine(next)) return { ok: false, reason: "Terminal takes a change of one plain line only, so it left it as it is." };
  const no = termSeamRefusal(l, d.now(l.session));
  if (no) return { ok: false, reason: no };
  if (!d.keys(l.session, eraseKeys(l.text)) || !d.paste(l.session, next)) {
    d.landings.drop(token);
    return { ok: false, reason: "That shell is not connected now, so Terminal left it as it is." };
  }
  const after = d.now(l.session);
  l.text = next;
  if (after) { l.sent = after.sent; l.link = after.link; }
  return { ok: true };
}

/** Report a paste that reached the shell, by kind, with its landing token when it has one. */
export function reportPaste(text: string, landing: string | null, seam: Partial<SeamUi> | undefined = seamOf()): boolean {
  return seam?.crossed?.(landing ? { kind: pasteKind(text), via: "paste", landing } : { kind: pasteKind(text), via: "paste" }) ?? false;
}

/** The place a copy from the session `id` names: `{ sessionId, seam: true }`, ids only, or null when it is not one. */
export function termPlace(id: string | null | undefined): SeamPlace | null {
  return id ? parseSeamPlace({ sessionId: id, seam: true }) : null;
}

/** Say where a copy or drag from the Terminal comes from (`mini.seam.place`); returns a function that stops it. */
export function placeSeams(where: () => string | null | undefined, seam: Partial<SeamUi> | undefined = seamOf()): () => void {
  return seam?.place?.(() => termPlace(where())) ?? (() => {});
}

/** The session a seam's "Go to where it came from" names, or null when these params are not a seam's place. */
export function seamSession(params: unknown): string | null {
  if (!params || typeof params !== "object") return null;
  const p = params as { sessionId?: unknown; seam?: unknown };
  return p.seam === true && typeof p.sessionId === "string" && p.sessionId ? p.sessionId : null;
}
