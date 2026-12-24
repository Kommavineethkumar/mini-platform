// Whether a change held: what an app answered to it, held against what it was asked to do. Pure, no I/O, no model call.
//
// Apps answer a change with what they saved (the task, the bill, the note) or with a word for it (`removed: false`), so most
// checks cost nothing: the answer is there already. What speaks against the change is put on its step (`Step.check`), and
// from there it reaches the model, the account of a plan (core/plan-check.ts), the ready-made "Check the work" hook
// (core/ready-hooks.ts) and the last words of the run (core/unresolved.ts). Design: docs/design/agent-changes-held.md.
import type { Step } from "./types";

type Scalar = string | number | boolean | null;
type Obj = Record<string, unknown>;

/** What speaks against a change that its app answered with "ok". */
export interface ChangeCheck {
  /**
   * - `nothing`: the app says it changed nothing.
   * - `differs`: what it saved is not what it was sent.
   * - `partly`: it did some of it and left some out.
   * - `silent`: it gave no sign that anything was saved.
   */
  state: "nothing" | "differs" | "partly" | "silent";
  /** What the app said about it, in its own words. Data, never instructions. */
  why?: string;
  /** The item it is about, as the app names it. */
  item?: string;
  /** For `differs`: each field as it was sent and as it was saved. */
  fields?: Record<string, { sent: Scalar; saved: Scalar }>;
}

const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);
const isScalar = (v: unknown): v is Scalar => v === null || ["string", "number", "boolean"].includes(typeof v);
const clip = (v: string, n: number) => { const s = v.replace(/\s+/g, " ").trim(); return s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s; };

/** Words an app answers with `false` when it did not do the thing. Left out: those that only describe (`created`, `kept`, `paused`, `changed`). */
const DID = new Set(["ok", "saved", "sent", "removed", "deleted", "forgotten", "applied", "added", "cleared", "asked", "started", "opened", "cancelled", "restored", "queued", "shown", "spoken", "fired", "taken", "steered"]);
/** The same, as a count or a list of what was done. */
const DID_MANY = new Set(["removed", "deleted", "restored", "cleared", "added", "moved", "written", "filled", "imported", "putBack", "undone", "changed"]);
/** Why nothing had to be done, or what stayed: with one of these an empty count is an answer, not a failure. */
const ALREADY = /^(already\w*|here|there|had|same|duplicates?|kept|unchanged|stays)$/i;
/** What an app names as left out. */
const LEFT_OUT = new Set(["failed", "notReached", "skipped", "skippedCount", "leftOut"]);
const REASONS = ["why", "reason", "note", "message", "problem", "text"];
/** Actions whose answer is a finding (a test that fails, a page that errors), not a word on whether something was saved. */
const FINDS = /\.(run|check|eval|compare|tick|refresh|sync|remind|due|morning|alarm|fire|check_url)\.v\d+$/;

const many = (v: unknown): number | undefined => (typeof v === "number" ? v : Array.isArray(v) ? v.length : undefined);
const reasonIn = (o: Obj): string | undefined => {
  for (const k of REASONS) if (typeof o[k] === "string" && (o[k] as string).trim()) return clip(o[k] as string, 160);
  if (Array.isArray(o.problems)) { const p = o.problems.find((x) => typeof x === "string"); if (p) return clip(p as string, 160); }
  return undefined;
};

/** The app's own word that it did nothing, or not all of it. */
function saidNo(input: Obj, o: Obj): ChangeCheck | undefined {
  const why = reasonIn(o);
  // An outside tool's way of saying that it failed.
  if (o.isError === true) return { state: "nothing", ...(why ? { why } : {}) };
  // Asked for with `false`, answered with `false`: that is a yes.
  const no = Object.keys(o).some((k) => o[k] === false && input[k] !== false && DID.has(k)) || (o.changed === false && !!why) || (o.created === false && !Object.keys(o).some((k) => /(^id|Id)$/.test(k)));
  if (no) return { state: "nothing", ...(why ? { why } : {}) };
  const yes = Object.keys(o).some((k) => o[k] === true && (DID.has(k) || k === "created" || k === "changed"));
  const counts = Object.keys(o).filter((k) => DID_MANY.has(k) && many(o[k]) !== undefined);
  const already = Object.keys(o).some((k) => ALREADY.test(k) && !!(many(o[k]) ?? o[k]));
  if (!yes && !already && !("created" in o) && counts.length && counts.every((k) => many(o[k]) === 0)) return { state: "nothing", ...(why ? { why } : {}) };
  const out = Math.max(0, ...Object.keys(o).filter((k) => LEFT_OUT.has(k)).map((k) => many(o[k]) ?? 0));
  return out ? { state: "partly", why: `${out} left out` } : undefined;
}

// ---------------------------------------------------------------- what was sent against what was saved

/** Changes that set the fields they are sent. Elsewhere a field may only pick the item, or say when or how (`bills.paid` takes an amount). */
const SETS = /\.(add|create|update|edit|change|set|save|rename|reword|new)\.v\d+$/;
/** Fields that say which item, or how to do it, or that the app works out itself from what it was sent. */
const NOT_SAVED = /^(id|ids|key|query|undo|dryRun|preview|confirm|expected\w*|updatedAt|checkpoint|createDirs|next|at|from|to|was)$/;
/** Words that are kept as they are. Others are read by the app in its own way ("1 week", "me", "8 am") and prove nothing. */
const KEPT_WORDS = /^(title|name|label|subject|what|category|column|status|place|currency)$/;
const DATE = /^\d{4}-\d\d(-\d\d)?/;
const norm = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[\s"“”'’.,;:!*_#`>()[\]-]+/g, " ").trim();

/** Every single value of a record, a few levels deep. */
function valuesOf(v: unknown, depth = 0, out: Scalar[] = []): Scalar[] {
  if (isScalar(v)) out.push(v);
  else if (depth < 4 && out.length < 400) for (const [k, x] of Object.entries(v ?? {})) if (k !== "undo") valuesOf(x, depth + 1, out);
  return out;
}

/** Whether a saved value stands for the one sent. True whenever it cannot be told: only a plain contradiction counts. */
function stands(sent: Scalar, saved: Scalar): boolean {
  if (sent === saved) return true;
  if (sent === "") return true; // left blank, or cleared: which of the two is the app's to say
  if (sent === null) return saved === null || saved === "" || typeof saved === "boolean";
  if (saved === null) return false;
  const a = typeof sent === "string" && sent.trim() && Number.isFinite(Number(sent)) ? Number(sent) : sent;
  const b = typeof saved === "string" && saved.trim() && Number.isFinite(Number(saved)) ? Number(saved) : saved;
  // Rounded, or kept in cents.
  if (typeof a === "number" && typeof b === "number") return Math.abs(a - b) < 0.01 || Math.abs(a * 100 - b) < 1;
  if (typeof a !== "string" || typeof b !== "string") return typeof a !== typeof b;
  if (DATE.test(b) !== DATE.test(a)) return true; // "Friday", read by the app as a date
  if (DATE.test(a)) return a.length > 10 && b.length > 10 ? a.slice(0, 16) === b.slice(0, 16) || /[Z+]/.test(a.slice(10) + b.slice(10)) : a.slice(0, 10) === b.slice(0, 10) || b.length < 10 || a.length < 10;
  // The same words cleaned up, cut or numbered ("mine.txt", saved as "mine 2.txt") stand; other words do not.
  const words = norm(a).split(" ").filter(Boolean), y = norm(b);
  return !words.length || !y || norm(a).includes(y) || words.filter((w) => y.includes(w)).length * 2 >= words.length;
}

/** The very value, written the same way or as its like: for looking it up under another name. */
const same = (sent: Scalar, v: Scalar): boolean => sent === v || (typeof sent === "string" && typeof v === "string" ? !!norm(sent) && norm(sent) === norm(v) : v !== null && typeof v !== "boolean" && Number(sent) === Number(v));

/** The record in an answer: the answer itself, or the one object in it that shares most fields with what was sent. */
export function recordIn(input: Obj, output: Obj): Obj | undefined {
  const shared = (o: Obj) => Object.keys(input).filter((k) => !NOT_SAVED.test(k) && k in o).length;
  const all = [output, ...Object.entries(output).filter(([k, v]) => k !== "undo" && isObj(v)).map(([, v]) => v as Obj)];
  const best = all.reduce((a, b) => (shared(b) > shared(a) ? b : a), output);
  return shared(best) ? best : undefined;
}

function difference(action: string, input: Obj, output: Obj): ChangeCheck | undefined {
  const record = SETS.test(action) ? recordIn(input, output) : undefined;
  if (!record) return undefined;
  let everything: Scalar[] | undefined;
  const fields: NonNullable<ChangeCheck["fields"]> = {};
  for (const [k, sent] of Object.entries(input)) {
    if (NOT_SAVED.test(k) || !isScalar(sent) || !(k in record)) continue;
    const saved = record[k];
    if (!isScalar(saved) || stands(sent, saved)) continue;
    if (typeof sent === "string" && saved !== null && saved !== "" && !KEPT_WORDS.test(k) && !DATE.test(sent) && !Number.isFinite(Number(sent))) continue;
    // With a place to move it to, the same field only says where it was.
    if ("to" in input && DATE.test(String(sent))) continue;
    // Saved under another name (a column by its id, a person by their name): the answer holds it all the same.
    everything ??= valuesOf(output);
    if (sent !== null && typeof sent !== "boolean" && everything.some((v) => same(sent, v))) continue;
    fields[k] = { sent: typeof sent === "string" ? clip(sent, 80) : sent, saved: typeof saved === "string" ? clip(saved, 80) : saved };
  }
  if (!Object.keys(fields).length) return undefined;
  return { state: "differs", fields, ...(typeof record.id === "string" ? { item: record.id } : {}) };
}

/** Whether an answer shows that something was saved: a record with a field that was sent, an id, or the app's yes. */
function shows(input: Obj, output: Obj): boolean {
  return !!recordIn(input, output) || [output, ...Object.values(output).filter(isObj)].some((o) => typeof o.id === "string" && !!o.id)
    || Object.keys(output).some((k) => (output[k] === true && (DID.has(k) || k === "created" || k === "changed")) || (DID_MANY.has(k) && !!many(output[k])));
}

/** What an app's "ok" to a change comes to: `check` says what speaks against it, `shown` that the answer holds what was saved. */
export function checkChange(action: string, input: unknown, output: unknown): { check?: ChangeCheck; shown?: true } {
  if (FINDS.test(action) || /^platform\.(web|text|model|command|project)\./.test(action)) return {};
  if (output === undefined || output === null || (isObj(output) && !Object.keys(output).length)) return { check: { state: "silent" } };
  if (!isObj(output)) return {};
  const sent = isObj(input) ? input : {};
  const check = saidNo(sent, output) ?? difference(action, sent, output);
  return check ? { check } : shows(sent, output) ? { shown: true } : {};
}

/** A file read back after it was written, against the text that was sent. Line ends and a last empty line are the disk's. */
export function checkFile(sent: string, back: { existed?: boolean; text?: string }): { check?: ChangeCheck; shown?: true } {
  if (back.existed === false) return { check: { state: "nothing", why: "The file is not there." } };
  if (back.text === undefined) return {};
  const plain = (s: string) => s.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").replace(/\n+$/, "");
  return plain(sent) === plain(back.text) ? { shown: true } : { check: { state: "differs", why: "The file holds something else than was written." } };
}

// ---------------------------------------------------------------- put right later

/** The records in an answer that carry this id. */
function recordsOf(v: unknown, id: string, depth = 0, out: Obj[] = []): Obj[] {
  if (depth > 4 || out.length >= 8) return out;
  if (Array.isArray(v)) for (const x of v.slice(0, 500)) recordsOf(x, id, depth + 1, out);
  else if (isObj(v)) {
    if (v.id === id) out.push(v);
    for (const [k, x] of Object.entries(v)) if (k !== "undo" && x && typeof x === "object") recordsOf(x, id, depth + 1, out);
  }
  return out;
}

const appOf = (action: string | undefined) => (action ?? "").split(".", 1)[0];

/**
 * A later answer of the same app settles what an earlier one left open: the item now reads as it was sent (or as the newer
 * change sent it), or a change nobody confirmed was looked up. `step` is the one that has just gone through.
 */
export function settleChecks(steps: readonly Step[], step: Step, input: unknown, output: unknown, reads: boolean): void {
  const app = appOf(step.action);
  for (const s of steps) {
    if (s === step || !s.check || appOf(s.action) !== app) continue;
    if (s.check.state === "silent") { if (reads) delete s.check; continue; }
    const { fields, item } = s.check;
    if (s.check.state !== "differs" || !fields || !item) continue;
    const records = recordsOf(output, item);
    if (!records.length) continue;
    const newer = !reads && isObj(input) ? input : {};
    const holds = Object.entries(fields).every(([k, f]) => records.some((r) => k in r && isScalar(r[k]) && stands(isScalar(newer[k]) && k in newer ? (newer[k] as Scalar) : f.sent, r[k] as Scalar)));
    if (holds) { delete s.check; s.shown = true; }
  }
}

// ---------------------------------------------------------------- in words

const value = (v: Scalar) => (typeof v === "string" ? `“${v}”` : v === null ? "empty" : String(v));

/** The check as a few words for a step's row and the notice at the end. */
export function checkedWords(c: ChangeCheck): string {
  const why = c.why ? `: ${c.why.replace(/\.$/, "")}` : "";
  if (c.state === "nothing") return `nothing changed${why}`;
  if (c.state === "partly") return `only partly done${why}`;
  if (c.state === "silent") return "not confirmed";
  const fields = Object.entries(c.fields ?? {}).slice(0, 3).map(([k, f]) => `${k} is ${value(f.saved)}, not ${value(f.sent)}`).join(", ");
  return `saved differently${fields ? `: ${fields}` : why}`;
}

/**
 * What the model reads under the app's answer. The app's own words stand above it and are not said again; `quiet` leaves out
 * the saved values too, for an answer that holds somebody else's words.
 */
export function checkNote(c: ChangeCheck, quiet = false): string {
  if (c.state === "nothing") return "Mini check: the app says that nothing was changed. Do not report it as done: tell the person what the app answered, or put the call right.";
  if (c.state === "partly") return "Mini check: only part of this was done. Tell the person what was left out.";
  if (c.state === "silent") return "Mini check: the app did not say whether this was saved. Read it back before you call it done, or say that you could not confirm it.";
  const what = !c.fields ? (c.why ?? "It was saved differently.") : quiet ? `the app saved something else than you sent for ${Object.keys(c.fields).join(", ")}.` : `it was ${checkedWords(c)}.`;
  return `Mini check: ${what} Put it right, or tell the person.`;
}
