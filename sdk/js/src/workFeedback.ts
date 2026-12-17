// `work.feedback` v1 (docs/design/trail.md, "Feedback comes home"): the notes people left on work a Builder app sent out, so they
// can come back to that app. A frame link (docs/INTEGRATION.md), relayed by the shell: Canvas answers with the comments on the
// frames a "Send to… › Put on a board" put down, Creative with the cards of the review session a "Get feedback in a session"
// started. The one call, `notes`, takes the Builder project the hand-off's `back` named; the provider finds what it recorded
// from that project (Trail's book on its own device) and reads its own storage, without joining a room (no presence).
//
// The shell binds a consumer to one provider per link id, so each providing app has its own id with the same shape:
// `work.feedback.canvas` (Canvas) and `work.feedback.creative` (Creative). Builder only asks.
//
//   // a provider (Canvas), only while its own Trail lab is on
//   const served = serveWorkFeedback(mini.link, "canvas", (project) => notesFor(project));
//
//   // the consumer (Builder), only while the app's working screen is on screen
//   const source = workFeedbackSource(mini.link);
//   const back = await source.ask("p1");     // { canvas: WorkFeedback | null, creative: WorkFeedback | null }
//   source.rest();
//
// What leaves the provider is text: each note's words, the label of the part it is on, when, and whether it was resolved; and
// one place (a title and a way back). Never a name, a person's id, a vote, a count of votes or anything a veil hides. The
// parsers are the boundary (INTEGRATION rule 4): they never throw and drop what cannot be trusted.
import type { LinkConsumer, LinkProvider, LinkStatus, MiniLink } from "./link";
import { LINK_LIMITS } from "./link";

export const WORK_FEEDBACK_VERSION = "1.0.0";
export const WORK_FEEDBACK_RANGE = "^1.0.0";
/** The link each providing app serves. */
export const WORK_FEEDBACK_LINKS = { canvas: "work.feedback.canvas", creative: "work.feedback.creative" } as const;
export type WorkFeedbackApp = keyof typeof WORK_FEEDBACK_LINKS;
export const WORK_FEEDBACK_APPS: readonly WorkFeedbackApp[] = ["canvas", "creative"];
/** The one call a provider answers. */
export const WORK_FEEDBACK_CALL = "notes";
/** How often a consumer asks while the app's working screen is on screen and focused. */
export const WORK_FEEDBACK_POLL_MS = 60_000;
/** How long one ask may take (the shell answers a provider's command within the same time). */
export const WORK_FEEDBACK_TIMEOUT_MS = 2500;
/**
 * What one answer may hold: at most 50 notes of 500 characters, a part's label of 80, a place's title of 120, and the whole
 * answer within the link's state size (`LINK_LIMITS.stateChars`, 8 KB of JSON): the newest notes that fit are kept.
 */
export const WORK_FEEDBACK_LIMITS = { notes: 50, text: 500, part: 80, title: 120, id: 64, answerChars: LINK_LIMITS.stateChars } as const;

/** A Builder project id, as Builder's `projectParam` takes it. */
const PROJECT = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/;
const NOTE_ID = /^[A-Za-z0-9._:-]{1,64}$/;

export interface FeedbackNote {
  /** Opaque and stable for the same note: never an entry id or a person's id. */
  id: string;
  text: string;
  /** The label of the part the note is on (a frame's or a sticky's words), when there is one. */
  part?: string;
  /** When it was written (ms). */
  at: number;
  /** Closed where it was written (a resolved thread). */
  resolved?: boolean;
}
export interface FeedbackPlace { title: string; back: Record<string, unknown> }
export interface WorkFeedback { notes: FeedbackNote[]; place: FeedbackPlace }

const rec = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const jsonLen = (v: unknown) => { try { return JSON.stringify(v)?.length ?? Infinity; } catch { return Infinity; } };
// biome-ignore lint/suspicious/noControlCharactersInRegex: the rule is about control characters
const line = (s: string): string => s.replace(/[\u0000-\u001f\u007f\u2028\u2029\s]+/g, " ").trim();
const cut = (s: string, max: number): string => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);

/** The call's args, as a provider reads them: `{ project }`, a Builder project id. Null otherwise. */
export function parseWorkFeedbackAsk(args: unknown): string | null {
  const p = rec(args)?.project;
  return typeof p === "string" && PROJECT.test(p) ? p : null;
}

/** One note, read strictly: unknown keys dropped, words on one line and cut to size. Null when it cannot be used. */
export function readFeedbackNote(v: unknown): FeedbackNote | null {
  const o = rec(v);
  if (!o || typeof o.id !== "string" || !NOTE_ID.test(o.id) || typeof o.text !== "string") return null;
  const text = cut(line(o.text), WORK_FEEDBACK_LIMITS.text);
  if (!text || typeof o.at !== "number" || !Number.isFinite(o.at) || o.at < 0) return null;
  const part = typeof o.part === "string" ? cut(line(o.part), WORK_FEEDBACK_LIMITS.part) : "";
  return { id: o.id, text, ...(part ? { part } : {}), at: Math.round(o.at), ...(o.resolved === true ? { resolved: true } : {}) };
}

/**
 * An answer's notes, newest first, at most `WORK_FEEDBACK_LIMITS.notes`, each id once, and only as many as fit in the answer's
 * size with the place beside them.
 */
export function fitFeedback(notes: readonly FeedbackNote[], place: FeedbackPlace): WorkFeedback {
  const seen = new Set<string>();
  const sorted = [...notes].sort((a, b) => b.at - a.at).filter((n) => !seen.has(n.id) && seen.add(n.id)).slice(0, WORK_FEEDBACK_LIMITS.notes);
  const kept: FeedbackNote[] = [];
  let size = jsonLen({ notes: [], place });
  for (const n of sorted) {
    const add = jsonLen(n) + 1;
    if (size + add > WORK_FEEDBACK_LIMITS.answerChars) break;
    size += add;
    kept.push(n);
  }
  return { notes: kept, place };
}

/** A provider's answer, as a consumer reads it. Never throws; anything it cannot trust is null (nothing came back). */
export function parseWorkFeedback(v: unknown): WorkFeedback | null {
  const o = rec(v);
  const p = rec(o?.place);
  if (!o || !p || !Array.isArray(o.notes) || jsonLen(o) > WORK_FEEDBACK_LIMITS.answerChars) return null;
  const title = typeof p.title === "string" ? cut(line(p.title), WORK_FEEDBACK_LIMITS.title) : "";
  const back = rec(p.back);
  if (!title || !back || jsonLen(back) > LINK_LIMITS.callArgsChars) return null;
  const notes = o.notes.slice(0, WORK_FEEDBACK_LIMITS.notes * 2).map(readFeedbackNote).filter((n): n is FeedbackNote => n !== null);
  return fitFeedback(notes, { title, back: { ...back } });
}

/**
 * A short, stable, opaque id for a note, from what the provider keys it by (a thread's or a card's entry id, with the place):
 * so the consumer can tick a note off without learning the provider's ids.
 */
export function feedbackNoteId(...parts: readonly string[]): string {
  // Two FNV-1a passes with different seeds: 16 hex digits, enough to tell a place's notes apart.
  const fnv = (seed: number) => {
    let h = seed >>> 0;
    for (const s of parts) for (let i = 0; i <= s.length; i++) { h ^= i < s.length ? s.charCodeAt(i) : 0x1f; h = Math.imul(h, 0x01000193) >>> 0; }
    return h.toString(16).padStart(8, "0");
  };
  return `n${fnv(0x811c9dc5)}${fnv(0x2f6b1a3d)}`;
}

export interface ServeOptions {
  /** How long a call waits for a fresh answer before it answers with the last one (or nothing). Below the shell's 2.5 s. */
  deadlineMs?: number;
  /** How long a fresh answer is reused before it is read again. */
  freshMs?: number;
  now?: () => number;
}

/**
 * Serve `work.feedback.<app>`: `answer` gets the Builder project (already checked) and returns what came back for it, or null
 * when this app recorded nothing from that project. Reading may take longer than a call may wait (opening a stored room), so a
 * slow answer is kept for the next call and this call gets the last answer. Close the returned provider when the lab goes off.
 */
export function serveWorkFeedback(
  link: Pick<MiniLink, "provide">, app: WorkFeedbackApp,
  answer: (project: string) => WorkFeedback | null | Promise<WorkFeedback | null>, o: ServeOptions = {},
): LinkProvider {
  const deadlineMs = o.deadlineMs ?? 2000, freshMs = o.freshMs ?? 5000, now = o.now ?? Date.now;
  const kept = new Map<string, { at: number; value: WorkFeedback | null }>();
  const reading = new Map<string, Promise<WorkFeedback | null>>();
  const read = (project: string): Promise<WorkFeedback | null> => {
    let p = reading.get(project);
    if (p) return p;
    p = Promise.resolve().then(() => answer(project)).then((out) => (out ? parseWorkFeedback(out) : null), () => null).then((value) => {
      kept.set(project, { at: now(), value });
      // Only a handful of projects are ever asked about; keep the newest few.
      if (kept.size > 16) kept.delete(kept.keys().next().value as string);
      return value;
    }).finally(() => reading.delete(project));
    reading.set(project, p);
    return p;
  };
  return link.provide(WORK_FEEDBACK_LINKS[app], {
    version: WORK_FEEDBACK_VERSION,
    onCall: async (name, args) => {
      if (name !== WORK_FEEDBACK_CALL) return null;
      const project = parseWorkFeedbackAsk(args);
      if (!project) return null;
      const last = kept.get(project);
      if (last && now() - last.at < freshMs) return last.value;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<"late">((resolve) => { timer = setTimeout(() => resolve("late"), deadlineMs); });
      const out = await Promise.race([read(project), late]);
      clearTimeout(timer);
      return out === "late" ? kept.get(project)?.value ?? null : out;
    },
  });
}

/** What came back from each app; null where nothing did (no provider, nothing recorded, an error or a timeout). */
export type WorkFeedbackBack = Record<WorkFeedbackApp, WorkFeedback | null>;

export interface WorkFeedbackSource {
  /** Ask Canvas and Creative what came back for this Builder project. Never throws. */
  ask(project: string): Promise<WorkFeedbackBack>;
  /** Close the links, until the next ask opens them again. */
  rest(): void;
}

/**
 * The consumer side, for Builder: opens both links the first time it asks, waits (at most WORK_FEEDBACK_TIMEOUT_MS) for the shell
 * to say whether a provider is there, and asks each. `link` is null on a host without links: nothing ever comes back.
 */
export function workFeedbackSource(link: Pick<MiniLink, "consume"> | null | undefined, o: { timeoutMs?: number } = {}): WorkFeedbackSource {
  const timeoutMs = o.timeoutMs ?? WORK_FEEDBACK_TIMEOUT_MS;
  const open = new Map<WorkFeedbackApp, { c: LinkConsumer; known: Promise<LinkStatus>; off: () => void }>();
  const consumer = (app: WorkFeedbackApp) => {
    let held = open.get(app);
    if (held || !link) return held;
    const c = link.consume(WORK_FEEDBACK_LINKS[app], { range: WORK_FEEDBACK_RANGE });
    let off: () => void = () => {};
    const known = new Promise<LinkStatus>((resolve) => {
      const timer = setTimeout(() => resolve(c.status), timeoutMs);
      off = c.on("status", (s) => { clearTimeout(timer); resolve(s); });
    });
    held = { c, known, off: () => off() };
    open.set(app, held);
    return held;
  };
  const one = async (app: WorkFeedbackApp, project: string): Promise<WorkFeedback | null> => {
    try {
      const held = consumer(app);
      if (!held) return null;
      await held.known;
      if (held.c.status.state !== "up") return null;
      return parseWorkFeedback(await held.c.call(WORK_FEEDBACK_CALL, { project }, timeoutMs));
    } catch {
      return null;
    }
  };
  return {
    async ask(project) {
      if (!PROJECT.test(project)) return { canvas: null, creative: null };
      const [canvas, creative] = await Promise.all([one("canvas", project), one("creative", project)]);
      return { canvas, creative };
    },
    rest() {
      for (const held of open.values()) { held.off(); try { held.c.close(); } catch { /* the bridge is gone */ } }
      open.clear();
    },
  };
}
