// What Builder has so far of an app or a change it is still making (docs/design/builder-go-on.md). It is kept beside the app while the
// work runs, so a stop, a model that no longer answers or a closed Mini costs nothing: Go on starts from here and not from the ask.
// It is let go once the change is kept, refused, or something else is asked. Pure: no DOM, no host.
import type { AppHeader, DrawAsk } from "./format";

/** A version that was read and put through the checks, as the engine holds it. */
export interface KeptVersion {
  html: string;
  header: AppHeader;
  say?: string;
  fixes: readonly string[];
  draws?: readonly DrawAsk[];
  symbol?: string;
  look?: string;
  useProblems: readonly string[];
}

/** How far a turn has come (`TurnRequest.onKeep`), and where the next one may go on (`TurnRequest.resume`). */
export interface KeptWork {
  /** The plan it is made from. */
  plan?: string;
  /** What the model has written of it. */
  reply?: string;
  /** The reply came to its end. */
  whole?: true;
  version?: KeptVersion;
  /** The version starts, and nothing was found wrong with it. */
  works?: true;
}

export type CutOff = "stopped" | "failed";

export interface Unfinished extends KeptWork {
  ask: string;
  /** Builder's own question that the ask already answers, so that it is not asked again. */
  answered?: string;
  /** The version of the app it changes. Absent: a new app. */
  base?: string;
  at: number;
  /** How it ended. Absent while it runs, so on a later day: Mini was closed, or the computer slept. */
  why?: CutOff;
  /** Why it failed, for the person. */
  message?: string;
}

/** Less of a file than this is sooner written again than gone on with. */
const MIN_REPLY = 600;
/** Mini keeps up to 1 MB under one key. */
const MAX_KEPT = 900_000;
/** Work older than this was meant for another day. */
const MAX_AGE_MS = 30 * 24 * 3_600_000;

/** A reply worth going on with: enough of it, and not the model's own thinking. */
const usable = (reply: string | undefined): boolean => reply !== undefined && reply.length >= MIN_REPLY && (!/^\s*<think>/i.test(reply) || /<\/think>/i.test(reply));

/** The work without what cannot be gone on with, or null when nothing is left. */
export function keepable(work: KeptWork): KeptWork | null {
  const { plan, version, works } = work;
  // With a version there, the reply it was read from is of no more use.
  if (version) return { ...(plan ? { plan } : {}), version, ...(works ? { works } : {}) };
  if (usable(work.reply)) return { ...(plan ? { plan } : {}), reply: work.reply, ...(work.whole ? { whole: true as const } : {}) };
  return plan ? { plan } : null;
}

/** As it is kept: cut down to what fits under one key. */
export function toKeep(u: Unfinished): Unfinished | null {
  const { plan: _p, reply: _r, whole: _w, version: _v, works: _k, ...told } = u;
  const work = keepable(u);
  if (!work) return null;
  const kept = { ...told, ...work };
  if (JSON.stringify(kept).length <= MAX_KEPT) return kept;
  return work.plan ? { ...told, plan: work.plan } : null;
}

const text = (v: unknown): v is string => typeof v === "string" && v !== "";

/** What storage gave back, or null when it is not ours, is old, or is for another version than `base`. */
export function readKept(raw: unknown, base: string | undefined, now: number): Unfinished | null {
  if (typeof raw !== "object" || raw === null) return null;
  const u = raw as Partial<Unfinished>;
  if (!text(u.ask) || typeof u.at !== "number" || now - u.at > MAX_AGE_MS || (u.base ?? undefined) !== base) return null;
  const v = u.version as KeptVersion | undefined;
  if (v && !(text(v.html) && typeof v.header === "object" && v.header !== null && text(v.header.name) && Array.isArray(v.fixes) && Array.isArray(v.useProblems))) return null;
  if ((u.plan !== undefined && !text(u.plan)) || (u.reply !== undefined && !text(u.reply))) return null;
  return keepable(u) ? (u as Unfinished) : null;
}

/** What is kept, said to the person. `first`: there is no app yet. */
export function keptWords(work: KeptWork, first: boolean): string {
  const it = first ? "app" : "change";
  if (work.works) return first ? "The first version is written and it starts." : "The change is written and it starts.";
  if (work.version) return `The ${first ? "first version" : "change"} is written, with something still to put right.`;
  if (work.reply) {
    const lines = work.reply.split("\n").length;
    return work.whole ? `The ${it} is written and not tried yet.` : `Part of the ${it} is written${lines >= 20 ? `, about ${Math.round(lines / 10) * 10} lines` : ""}.`;
  }
  return `The plan for the ${it} is ready.`;
}

/** What Go on does from there. */
export function goOnWords(work: KeptWork): string {
  if (work.works) return "Go on gives it the last checks.";
  if (work.version) return "Go on puts that right.";
  if (work.reply) return work.whole ? "Go on tries it out." : "Go on writes the rest.";
  return "Go on starts writing from it.";
}

export interface CutWords { head: string; body: string }

const ended = (words: string): string => (/[.!?…]$/.test(words) ? words : `${words}.`);

/** What happened, what is kept and what Go on does, for the chat and for the stage. */
export function cutWords(u: Pick<Unfinished, "why" | "message"> & KeptWork, first: boolean): CutWords {
  const head = u.why === "stopped" ? (first ? "You stopped before the app was ready" : "You stopped this change")
    : u.why === "failed" ? (first ? "Your app isn't finished yet" : "This change isn't finished yet")
    : first ? "Mini closed before the app was ready" : "Mini closed before this change was ready";
  const kept = `${keptWords(u, first)}${first ? "" : " Your app is as it was."} ${goOnWords(u)}`;
  return { head, body: u.why === "failed" && u.message ? `${ended(u.message.trim())} ${kept}` : kept };
}
