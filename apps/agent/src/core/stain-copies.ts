// Stain (Labs, off by default; design hub moonshots.html#stain, "One value, three places").
//
// The card listed a stained value only where this one call carries it. But the same page address may already sit in a note
// the agent wrote earlier in the run, or in another send of the run that waits too. The design's point is one stain per value
// wherever it lands, so the card now says where else the run put the value: "Also in Notes, written earlier in this run".
// A swap here rewrites only this call, so the person also sees what it leaves behind, and for another waiting send of the
// run that carries the same address they can ask for the same swap there with their own press (the host asks again there).
//
// It only says more. Nothing here washes a value, changes a call or loosens what the host asks; a copy is found by the value's
// exact text (an address case-blind, an amount by what it says however it is written), in the steps the run itself recorded.
//
// A copy in a note can be swapped too (the design's "one wash cleans every copy"): after the person swapped the address on
// this send, a note the run wrote it into offers "Swap in the note too", their own press, with Undo for 10 seconds. Here
// are only the pure parts: which note a copy is (`noteOf`) and the note's text with the address put as theirs
// (`swapInNote`); the controller reads and writes the note with Notes' own guarded actions.
//
// A copy in a workspace file the run wrote with the Editor's own `editor.write.v1` can be swapped the same way (round
// seventy): "Swap in the file too" on the person's press, with Undo for 10 seconds. Here is which file a copy is
// (`fileOf`); the controller reads it with `editor.read.v1` and writes it with `editor.write.v1` guarded by the SHA-256 of
// what it read (`expectedSha256`), so an edit since is never written over.
//
// Round seventy-one: the same for a file the run wrote with the Files app's own `files.write.v1` or `files.create.v1`
// (`filesFileOf`, `fileCopyOf`): the controller reads it with `files.read.v1` (`filesReadText`) and writes it with
// `files.write.v1` guarded by the revision it read (`expectedRevision`), keeping no checkpoint (`checkpoint: false`).
import { appLabel, holdsValue, spotTitle, workspacePath, writesIntoMini, type CarriedSpot } from "./stain-carry";
import { normalizeStain } from "./stain";
import { sameMarkedValue, stainItems, washKey } from "./stain-wash";
import type { Run, Step } from "./types";

/** The most copies a value's row lists; the rest are counted. */
export const MAX_COPIES = 3;

/**
 * The most copies a value's row lists once the person pressed "Show them" (memory only, for that card). A press of the
 * row's buttons reaches only the places listed, so listing more is how more is reached; the rest are still counted.
 */
export const MAX_COPIES_ALL = 12;

export interface StainCopy {
  /** The run that recorded the step (the lead run, or one of its sub-agents). */
  runId: string;
  stepId: string;
  /** `written`: a call of the run wrote the value into one of Mini's own apps. `waiting`: another send of the run waits on it. */
  how: "written" | "waiting";
  /** The app it went into ("Notes"), for a written copy. */
  app: string;
  /** The step's own title, first part ("Create note"). */
  title: string;
}

export interface StainCopies {
  copies: StainCopy[];
  /** How many more copies there are than are listed. */
  more: number;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Every string in a call's input, normalised, bounded in depth, count and length. */
function textsOf(v: unknown, out: string[], depth = 0, budget = { chars: 200_000 }): void {
  if (out.length >= 1_000 || depth > 8 || budget.chars <= 0) return;
  if (typeof v === "string") {
    const s = v.length > budget.chars ? v.slice(0, budget.chars) : v;
    budget.chars -= s.length;
    const n = normalizeStain(s);
    if (n) out.push(n);
  } else if (Array.isArray(v)) for (const x of v.slice(0, 500)) textsOf(x, out, depth + 1, budget);
  else if (isRecord(v)) for (const x of Object.values(v)) textsOf(x, out, depth + 1, budget);
}

/** Whether a call's input holds the value as a whole word. */
export function inputHolds(input: unknown, value: string): boolean {
  const want = normalizeStain(value);
  if (!want) return false;
  const texts: string[] = [];
  textsOf(input, texts);
  return texts.some((t) => holdsValue(t, want));
}

/** A step's title without what follows its first " · " (the card shows the app and the verb). */
const titleOf = (s: Step) => (s.title.split(" · ")[0] ?? s.title).trim().slice(0, 80) || "a step";

/**
 * Where else the run put the stained value `value` of step `here`: calls of the run (lead run and sub-agents) that wrote it
 * into one of Mini's own apps and ran, and other sends of the run that wait on a stained request carrying the same value.
 * Oldest first. A simulated call, a call that failed or was denied, and the step itself are left out. A value cut short on
 * a card (no wash key) has no copies, since its exact text is not known. At most `limit` are listed; `more` counts the rest.
 */
export function stainCopies(value: string, runs: readonly Pick<Run, "id" | "steps">[], here: string, limit = MAX_COPIES): StainCopies {
  const key = washKey(value);
  if (!key) return { copies: [], more: 0 };
  const found: (StainCopy & { at: number })[] = [];
  for (const run of runs) {
    for (const s of run.steps ?? []) {
      if (s.id === here || s.kind !== "tool" || !s.action || s.simulated) continue;
      if (s.status === "waiting" && s.request && s.stain && stainItems(s.stain).some((i) => sameMarkedValue(i.value, value))) {
        found.push({ runId: run.id, stepId: s.id, how: "waiting", app: appLabel(s.action), title: titleOf(s), at: s.startedAt });
      } else if (s.status === "ok" && writesIntoMini(s.action, s.input, s.risk, undefined) && inputHolds(s.input, value)) {
        found.push({ runId: run.id, stepId: s.id, how: "written", app: appLabel(s.action), title: titleOf(s), at: s.startedAt });
      }
    }
  }
  found.sort((a, b) => a.at - b.at);
  const copies = found.slice(0, limit).map(({ at: _at, ...c }) => c);
  return { copies, more: Math.max(0, found.length - copies.length) };
}

/** The row's line for one copy. `swappedTo`: the person swapped the address in that note for this one, on their press. */
export function copyLine(c: StainCopy, swappedTo?: string): string {
  if (c.how === "written" && swappedTo) return `In ${c.app}: swapped for ${swappedTo} on your press (${c.title}).`;
  return c.how === "written"
    ? `Also in ${c.app}: the agent wrote it there earlier in this run (${c.title}).`
    : `Also in another send that waits in this run (${c.title}).`;
}

/** "the note", "the file", or both, for the written copies `ids` (by step) of which `files` are files. */
function placesWord(ids: readonly string[], files: ReadonlySet<string> | undefined): string {
  const file = ids.some((id) => files?.has(id));
  const note = ids.some((id) => !files?.has(id));
  return file && note ? "the note and the file" : file ? "the file" : "the note";
}

/**
 * What the card says under a value's copies: what a press on this card does and does not change. With `notes`, the
 * written copies that are notes or Editor files a swap can reach (`noteOf`, `fileOf`) and the ones the person already
 * swapped (`cleaned`, by step); `files` marks which of those are files, so the card says "the file" for them.
 */
export function copiesNote(copies: readonly StainCopy[], swappedHere: boolean, notes?: { swappable: ReadonlySet<string>; cleaned: ReadonlySet<string>; files?: ReadonlySet<string> }): string {
  const written = copies.filter((c) => c.how === "written");
  const left = notes ? written.filter((c) => !notes.cleaned.has(c.stepId)) : written;
  if (notes && written.length) {
    const reachable = left.filter((c) => notes.swappable.has(c.stepId)).map((c) => c.stepId);
    const noteLeft = reachable.length;
    const otherLeft = left.length - noteLeft;
    const word = placesWord(reachable, notes.files);
    if (!swappedHere) {
      return noteLeft && !otherLeft
        ? `A swap here changes this send only. After it, you can swap ${word} too.`
        : "Nothing on this card changes the copy written into Mini.";
    }
    if (!left.length) return `The swap changed this send and ${placesWord(written.map((c) => c.stepId), notes.files)}.`;
    const still = word === "the note and the file" ? "still have" : "still has";
    return noteLeft && !otherLeft
      ? `The swap changed this send only. ${word.charAt(0).toUpperCase()}${word.slice(1)} ${still} the page's address.`
      : "The swap changed this send only. The copy written into Mini still has the page's address.";
  }
  if (swappedHere) {
    return written.length
      ? "The swap changed this send only. The copy written into Mini still has the page's address."
      : "The swap changed this send only.";
  }
  return written.length ? "Nothing on this card changes the copy written into Mini." : "";
}

// ---------------------------------------------------------------- the copy in a note (moonshots.html#stain: one wash, every copy)

/** How long Undo stays on the card after the person swapped the address in a note: the design's 10 seconds. */
export const NOTE_UNDO_MS = 10_000;

const NOTE_ID = /^n_[a-z0-9]{1,64}$/;

/**
 * The note a written copy went into, when the call was one of Notes' own: the note `notes.create.v1` made (its answer's id,
 * also when the stored answer was cut short) or the note `notes.update.v1` changed. Undefined for anything else.
 */
export function noteOf(step: Pick<Step, "action" | "input" | "output" | "status">): string | undefined {
  if (step.status !== "ok") return undefined;
  const ok = (v: unknown) => (typeof v === "string" && NOTE_ID.test(v) ? v : undefined);
  if (step.action === "notes.update.v1") return isRecord(step.input) ? ok(step.input.id) : undefined;
  if (step.action !== "notes.create.v1" || !isRecord(step.output)) return undefined;
  const out = step.output;
  const direct = ok(out.id) ?? (isRecord(out.note) ? ok(out.note.id) : undefined);
  if (direct) return direct;
  // A long answer is stored cut short as JSON text; the id is the first thing in it.
  if (out._truncated === true && typeof out.preview === "string") return ok(/^\{"id":"(n_[a-z0-9]{1,64})"/.exec(out.preview)?.[1]);
  return undefined;
}

// ---------------------------------------------------------------- the copy in an Editor file (round seventy)

/** The largest file a swap reads and writes: anything larger is left as it is (1 MB, the Editor's own read limit). */
export const FILE_SWAP_MAX_BYTES = 1_000_000;

/** The path a write's answer names (the app's own reading of it), else the path it was given. */
function pathSaid(step: Pick<Step, "input" | "output">): string | undefined {
  const said = isRecord(step.output) && typeof step.output.path === "string" ? step.output.path : undefined;
  const given = isRecord(step.input) && typeof step.input.path === "string" ? step.input.path : undefined;
  return said ?? given;
}

/**
 * The workspace file a written copy went into, when the call was the Editor's own `editor.write.v1` and it ran: the path
 * its answer names (the Editor's own reading of it), else the path it was given. Only a path relative to the workspace:
 * an absolute path, a drive, a `${…}` placeholder, a `..` part, an empty part or a control character is refused, as is a
 * path past 1,024 characters. Undefined for anything else.
 */
export function fileOf(step: Pick<Step, "action" | "input" | "output" | "status">): string | undefined {
  if (step.status !== "ok" || step.action !== "editor.write.v1") return undefined;
  return workspacePath(pathSaid(step));
}

/**
 * Round seventy-one: the workspace file a written copy went into, when the call was one of the Files app's own writes,
 * `files.write.v1` or `files.create.v1`, and it ran. The same path rules as `fileOf` (Files' paths are relative to the
 * workspace too, and its answer names the path as Files read it). Undefined for anything else.
 */
export function filesFileOf(step: Pick<Step, "action" | "input" | "output" | "status">): string | undefined {
  if (step.status !== "ok" || (step.action !== "files.write.v1" && step.action !== "files.create.v1")) return undefined;
  return workspacePath(pathSaid(step));
}

/** The workspace file a written copy went into and the app whose own calls read and write it (`fileOf`, `filesFileOf`). */
export function fileCopyOf(step: Pick<Step, "action" | "input" | "output" | "status">): { app: "editor" | "files"; path: string } | undefined {
  const editor = fileOf(step);
  if (editor) return { app: "editor", path: editor };
  const files = filesFileOf(step);
  return files ? { app: "files", path: files } : undefined;
}

/**
 * Round one hundred and four: the note or file a write into Mini put its values in, for the memory sheet's list of values
 * from web pages (ui/StainWritten.tsx), so the person can open it. Read as the copies are (`noteOf`, `fileCopyOf`) from the
 * call that ran: a note Notes' own `notes.create.v1` made or `notes.update.v1` changed, with its title (the answer's, else the
 * first line of the text written; at most 60 characters, `spotTitle`), or a workspace file the Editor's or Files' own write
 * named. Undefined for any other call (memory, another app, a path outside the workspace). Pure.
 */
export function writtenSpotOf(action: string, input: unknown, output: unknown): CarriedSpot | undefined {
  const step = { action, input, output, status: "ok" as const };
  const note = noteOf(step);
  if (note) {
    const out = isRecord(output) ? output : {};
    const said = typeof out.title === "string" ? out.title : isRecord(out.note) && typeof out.note.title === "string" ? out.note.title : undefined;
    const text = isRecord(input) && typeof input.text === "string" ? input.text : undefined;
    const title = spotTitle(said ?? text);
    return title ? { app: "notes", note, title } : { app: "notes", note };
  }
  const file = fileCopyOf(step);
  return file ? { app: file.app, path: file.path } : undefined;
}

/** What Files' `revision` looks like (`files.read.v1`, `files.write.v1`): 16 hex digits. */
const FILES_REVISION = /^[0-9a-f]{16}$/;

/**
 * Round seventy-one: the file's whole text from a `files.read.v1` answer, with the revision `files.write.v1` checks
 * (`expectedRevision`), or why it can't be swapped. Files answers a preview: the raw text is `source` where `content` is a
 * rendering of it (JSON, HTML), else `content` (plain text, Markdown, code). A table (CSV), a picture or a PDF has no raw
 * text there; a file over `FILE_SWAP_MAX_BYTES` (Files answers `oversize`), binary or with a replaced character is not
 * plain text; text whose length is not the file's size is not the whole file; an answer with no revision is a Files that
 * would not check.
 */
export function filesReadText(out: unknown): { text: string; revision: string } | { why: "unread" | "large" | "binary" | "unchecked" } {
  if (!isRecord(out) || !isRecord(out.preview)) return { why: "unread" };
  const p = out.preview;
  const size = typeof out.size === "number" ? out.size : undefined;
  if (p.kind === "oversize" || (size ?? 0) > FILE_SWAP_MAX_BYTES) return { why: "large" };
  if (p.kind === "binary") return { why: "binary" };
  const raw = p.kind === "json" || p.kind === "html" ? p.source : p.kind === "text" || p.kind === "markdown" || p.kind === "code" ? p.content : undefined;
  if (typeof raw !== "string") return { why: "unread" };
  if (raw.includes("\u0000") || raw.includes("\uFFFD")) return { why: "binary" };
  const bytes = new TextEncoder().encode(raw).length;
  if (bytes > FILE_SWAP_MAX_BYTES) return { why: "large" };
  if (size !== undefined && bytes !== size) return { why: "unread" };
  if (typeof out.revision !== "string" || !FILES_REVISION.test(out.revision)) return { why: "unchecked" };
  return { text: raw, revision: out.revision };
}

/** Whether `v` is a revision as Files answers one. */
export const isFilesRevision = (v: unknown): v is string => typeof v === "string" && FILES_REVISION.test(v);

const NOTE_WORD = /[\p{L}\p{N}]/u;
/** What may stand right before an address and make it part of a longer one. */
const NOTE_ADDRESS_PART = /[\p{L}\p{N}._%+-]/u;
/** What may stand right after an address and make it part of a longer one (a dot only when more follows it). */
const NOTE_ADDRESS_TAIL = /[\p{L}\p{N}_%+-]/u;

/**
 * The note's text with each copy of the address `from` (case-blind) put as `to`, and how many it changed. A copy counts
 * only as a whole address: not part of a longer one before or after it (`xrefunds@…`, `…example.net`). A copy written with
 * other characters in it (invisible ones, look-alike letters) is not found, so it stays as it was, and stays marked.
 */
export function swapInNote(text: string, from: string, to: string): { text: string; count: number } {
  const want = from.toLowerCase();
  if (!want.includes("@") || !to.includes("@")) return { text, count: 0 };
  const lower = text.toLowerCase();
  // Lower-casing can change a string's length; then only an exact-case copy counts.
  const [hay, w] = lower.length === text.length ? [lower, want] : [text, from];
  let out = "";
  let last = 0;
  let count = 0;
  for (let at = hay.indexOf(w); at >= 0; at = hay.indexOf(w, at + 1)) {
    if (at < last) continue;
    const before = text[at - 1] ?? "";
    const after = text[at + w.length] ?? "";
    const next = text[at + w.length + 1] ?? "";
    if (NOTE_ADDRESS_PART.test(before)) continue;
    if (NOTE_ADDRESS_TAIL.test(after) || (after === "." && NOTE_WORD.test(next))) continue;
    out += text.slice(last, at) + to;
    last = at + w.length;
    count++;
  }
  return count ? { text: out + text.slice(last), count } : { text, count: 0 };
}

// ---------------------------------------------------------------- every copy at once (moonshots.html#stain: "all three are washed at once")

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * The card's line after the person's one press of "Swap in every place": how many other sends, notes and Editor files
 * (`files`) now carry their clean address `to`, that every send still asks, how many places were left as they were, and
 * how many places of the run the card did not list (`notListed`), which the press never reached.
 */
export function sweepSaid(to: string, sends: number, notes: number, left: number, notListed = 0, files = 0): string {
  const parts = [sends ? count(sends, "other send", "other sends") : "", notes ? count(notes, "note", "notes") : "", files ? count(files, "file", "files") : ""].filter(Boolean);
  const where = parts.length > 2 ? `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}` : parts.join(" and ");
  const asks = sends ? "Mini still asks you to allow each send." : "Mini still asks you to allow this send.";
  const rest = left ? ` ${left === 1 ? "1 place was left as it is." : `${left} places were left as they are.`}` : "";
  const unlisted = notListed > 0
    ? ` ${notListed === 1 ? "1 place not listed on this card was left as it is." : `${notListed} places not listed on this card were left as they are.`}`
    : "";
  return `Swapped for ${to} in ${where} too. ${asks}${rest}${unlisted}`;
}

// ---------------------------------------------------------------- the copies on Mini's own card in the shell (round eighty-two)

/**
 * The Agent's action Mini's own window asks, as the person, for one marked value on the card the host raised for a send of
 * one of the Agent's runs: where else that run put it, as one short line (`copiesSaid`). Read-only, never offered to the model.
 */
export const STAIN_COPIES_ACTION = "agent.stain.copies.v1";

/** What the shell asks about: the run that raised the request (the request's actor), the request, and one value on its card. */
export interface CopiesAsk {
  run: string;
  request: string;
  value: string;
}

/** A run or request id as the host and the Agent make them: letters, digits, `_` and `-`. */
const ASK_ID = /^[A-Za-z0-9_-]{1,120}$/;

/** The shell's ask, or undefined when it is not exactly `{ run, request, value }` with ids and a value of 1 to 200 characters. */
export function copiesAskOf(input: unknown): CopiesAsk | undefined {
  if (!isRecord(input) || Object.keys(input).some((k) => k !== "run" && k !== "request" && k !== "value")) return undefined;
  const { run, request, value } = input;
  if (typeof run !== "string" || !ASK_ID.test(run) || typeof request !== "string" || !ASK_ID.test(request)) return undefined;
  if (typeof value !== "string" || !value.trim() || value.length > 200) return undefined;
  return { run, request, value };
}

/**
 * The copies of `value` for Mini's own card: the step of `run` that waits on the host's request `request` with a stain, and
 * only when `value` is one of that step's marked values (so the card learns nothing of a value it does not show); then
 * `stainCopies` over `tree`, the run with its lead and sub-agents. No copies otherwise.
 */
export function requestCopies(ask: CopiesAsk, run: Pick<Run, "id" | "steps"> | undefined, tree: readonly Pick<Run, "id" | "steps">[]): StainCopies {
  const none = { copies: [], more: 0 };
  const step = run?.steps?.find((s) => s.request === ask.request && s.status === "waiting" && s.kind === "tool");
  const key = washKey(ask.value);
  if (!step?.stain || !key || !stainItems(step.stain).some((i) => sameMarkedValue(i.value, ask.value))) return none;
  return stainCopies(ask.value, tree, step.id);
}

/** One copy as Mini's card names it: the app and the step's title, or another send that waits. */
const copyPlace = (c: StainCopy) => (c.how === "written" ? `${c.app} (${c.title})` : `another send that waits (${c.title})`);

/**
 * The one read-only line Mini's own card shows under a marked value: "Also in this run: Notes (Create note), another send
 * that waits (Send mail), and 2 more." Empty when there are no copies.
 */
export function copiesSaid({ copies, more }: StainCopies): string {
  if (!copies.length) return "";
  const places = copies.slice(0, MAX_COPIES).map(copyPlace);
  const left = more + Math.max(0, copies.length - MAX_COPIES);
  return `Also in this run: ${places.join(", ")}${left ? `, and ${left} more` : ""}.`;
}
