// What somebody was still writing when Voice was closed: the words of a debrief or its draft, and what is in the box on Talk.
//
//   - words only. The recording is in memory and goes with the page, as it always did;
//   - `storage.kv` on this device, sealed at rest and sent nowhere: `voice.unfinished.<what>` in a person's own workspace, with the
//     person's id after it in a team's, where somebody else may sign in on this computer;
//   - gone once it is kept, sent, shared, discarded or emptied, when the person signs out while Voice is open, and after
//     UNFINISHED_DAYS: the manifest's `retention` says the same, so the host's sweep takes it when Voice is never opened again.
import { DESTS, type Dest } from "@mini/sdk/write-down";
import type { Kept } from "./debriefKeep";
import type { Assignee, Draft, DraftTask, Excerpt, Line, Member } from "./debrief";

export type What = "talk" | "debrief";
export const UNFINISHED_PREFIX = "voice.unfinished.";
export const UNFINISHED_DAYS = 7;
export const UNFINISHED_MS = UNFINISHED_DAYS * 24 * 60 * 60_000;
/** `person`: "" where the workspace is the person's own. */
export const unfinishedKey = (what: What, person: string): string => `${UNFINISHED_PREFIX}${what}${person ? `:${encodeURIComponent(person)}` : ""}`;

type Bag = Record<string, unknown>;
const bag = (v: unknown): Bag | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Bag) : null);
const list = <T>(v: unknown, one: (b: Bag) => T | null): T[] => (Array.isArray(v) ? v.map((x) => { const b = bag(x); return b && one(b); }).filter((x): x is T => x !== null) : []);
const str = (v: unknown): string => (typeof v === "string" ? v : "");

/** What is stored, while it is not too old: its words, not checked yet, and when they were written. */
export function readStored(raw: unknown, now: number): { value: unknown; at: number } | null {
  const b = bag(raw);
  return b && typeof b.at === "number" && now - b.at < UNFINISHED_MS ? { value: b.value, at: Math.min(b.at, now) } : null;
}

// ------------------------------------------------------------------ Talk

export interface TalkWords { text: string; last: Dest; spoken?: boolean }
export function readTalk(v: unknown): TalkWords | null {
  const b = bag(v), text = str(b?.text);
  if (!b || !text.trim()) return null;
  return { text, last: DESTS.find((d) => d === b.last) ?? "ask", ...(b.spoken === true ? { spoken: true } : {}) };
}

// ------------------------------------------------------------------ Debrief

/** Words not made into a draft yet, or the draft, with what was already made of it so that nothing is made twice. */
export type DebriefWords = { text: string } | { draft: Draft; made?: { note: string | null; tasks: [string, string][] } };

const lineOf = (b: Bag): Line | null => (typeof b.id === "string" && typeof b.text === "string" ? { id: b.id, text: b.text, from: typeof b.from === "string" ? b.from : null, included: b.included === true } : null);
const memberOf = (b: Bag): Member | null => (typeof b.id === "string" && typeof b.name === "string" ? { id: b.id, name: b.name, ...(typeof b.email === "string" ? { email: b.email } : {}) } : null);
function whoOf(v: unknown): Assignee {
  const b = bag(v) ?? {}, m = bag(b.member);
  return {
    member: m && memberOf(m), heard: typeof b.heard === "string" ? b.heard : null, note: typeof b.note === "string" ? b.note : null,
    ...(b.manual === true ? { manual: true } : {}), ...(typeof b.typed === "string" ? { typed: b.typed } : {}), ...(typeof b.typedId === "string" ? { typedId: b.typedId } : {}),
  };
}
const taskOf = (b: Bag): DraftTask | null => { const l = lineOf(b); return l && { ...l, assignee: whoOf(b.assignee) }; };
// Only what is surely ticked goes out again: an excerpt that does not say so stays out.
const excerptOf = (b: Bag): Excerpt | null => (typeof b.id === "string" && typeof b.text === "string" ? { id: b.id, text: b.text, removed: b.removed !== false, flagged: b.flagged === true } : null);

export function readDebrief(v: unknown): DebriefWords | null {
  const b = bag(v), d = bag(b?.draft), text = str(b?.text);
  if (!d) return text.trim() ? { text } : null;
  if (typeof d.id !== "string" || !d.id) return null;
  const p = bag(d.project), made = bag(b?.made);
  const draft: Draft = {
    id: d.id, title: str(d.title), excerpts: list(d.excerpts, excerptOf), summary: list(d.summary, lineOf), questions: list(d.questions, lineOf), tasks: list(d.tasks, taskOf),
    keepTranscript: d.keepTranscript === true, project: p && typeof p.id === "string" && typeof p.name === "string" ? { id: p.id, name: p.name, ...(p.team === true ? { team: true as const } : {}) } : null, members: list(d.members, memberOf),
    ...(typeof d.said === "number" && Number.isFinite(d.said) ? { said: d.said } : {}),
  };
  if (![draft.excerpts, draft.summary, draft.questions, draft.tasks].some((l) => l.length)) return null;
  const tasks = Array.isArray(made?.tasks) ? made.tasks.filter((t): t is [string, string] => Array.isArray(t) && t.length === 2 && t.every((x) => typeof x === "string")) : [];
  return { draft, ...(made ? { made: { note: typeof made.note === "string" ? made.note : null, tasks } } : {}) };
}

/** What was made of a draft before Voice was closed, as "Keep a note and the tasks" counts it. */
export const madeOf = (w: DebriefWords): Kept | null => ("draft" in w && w.made ? { draft: w.draft.id, note: w.made.note, tasks: new Map(w.made.tasks) } : null);
