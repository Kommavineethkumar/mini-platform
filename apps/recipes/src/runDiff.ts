// "What this run found" (Labs, `labsRunDetail`): what a routine's kept run says about each step, and what is different from
// the last run before it that finished. Only from what the history already keeps (core.ts `slimOutput`: about 2,000
// characters a step), so a long result is compared only when all of it was kept. Pure: nothing is read or stored.
import { type RunRecord, stepName } from "./core";
import { itemTitle, keyLabel, keyWords, maskSecrets, oneLine, secretKey, secretPair } from "./readable";

export type Change =
  | { kind: "added" | "gone"; where: string; what: string }
  | { kind: "changed"; where: string; before: string; after: string };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
/** Names that differ on every run and say nothing: ids, times, how long it took. */
const NOISE = new Set(["id", "ids", "uuid", "guid", "hash", "digest", "sha", "etag", "cursor", "at", "time", "timestamp", "ts", "ms", "duration", "elapsed", "dedupe"]);
const noise = (key: string): boolean => keyWords(key).some((w) => NOISE.has(w));
const CUT_AT = 2000;
const MAX_CHANGES = 200;

/** A step's result as the history keeps it: whole, or only its start (`cut`). */
export function keptOutput(v: unknown): { value: unknown; cut: boolean } {
  if (typeof v !== "string" || v.length !== CUT_AT + 1 || !v.endsWith("…")) return { value: v, cut: false };
  if (v.startsWith('"')) {
    // A long text was kept as the start of its JSON: read it back, dropping an escape cut in half.
    try { return { value: `${JSON.parse(`${v.slice(0, -1).replace(/\\(?:u[0-9a-f]{0,3})?$/i, "")}"`)}…`, cut: true }; } catch { /* shown as it is */ }
  }
  return { value: v, cut: true };
}

/** A kept list close to the limit may have lost its end (`slimOutput` keeps whole items), so "gone" there may not be true. */
export function maybeShort(v: unknown): boolean {
  const lists = (x: unknown): boolean => Array.isArray(x) || (isRecord(x) && Object.values(x).some(Array.isArray));
  return lists(v) && (JSON.stringify(v) ?? "").length > CUT_AT / 2;
}

const join = (where: string, more: string) => (where && more ? `${where}, ${more}` : where || more);

const NAMES = ["id", "key", "url", "path", "title", "name"] as const;
type By = (typeof NAMES)[number] | null;
/** What a list item is matched by across two runs: one of its names, or all of it. */
function identity(v: unknown, by: By): string {
  const name = by !== null && isRecord(v) ? v[by] : undefined;
  return typeof name === "string" || typeof name === "number" ? `${by}:${name}` : JSON.stringify(v) ?? "";
}

/** The name that pairs up most items: an app that gives new ids on every run is still matched by its titles. */
function bestName(before: readonly unknown[], after: readonly unknown[]): By {
  let best: By = null;
  let most = -1;
  for (const by of [...NAMES, null]) {
    const old = new Set(before.map((x) => identity(x, by)));
    const pairs = after.filter((x) => old.has(identity(x, by))).length;
    if (pairs > most) { best = by; most = pairs; }
  }
  return best;
}

/** A line of a note without the marks of a list or a heading: "- [ ] Phone the vet" is "Phone the vet". */
const unmarked = (line: string): string => line.replace(/^(?:#{1,6}\s+|(?:[-*+]|\d{1,3}[.)])\s+(?:\[[ xX]\]\s+)?|>\s+)+(?=\S)/, "");
const SAYS = ["text", "said", "question", "message", "body"] as const;
/** What an item is called: its title or name, else what it says. */
function called(x: unknown): string {
  if (typeof x === "string") return oneLine(unmarked(x));
  const says = isRecord(x) && !itemTitle(x) ? SAYS.map((k) => x[k]).find((v) => typeof v === "string" && v.trim()) : undefined;
  return itemTitle(x)?.title ?? oneLine(says ?? x);
}

function listDiff(before: readonly unknown[], after: readonly unknown[], where: string, out: Change[]) {
  const by = bestName(before, after);
  const old = new Map<string, unknown[]>();
  for (const x of before) { const k = identity(x, by); old.set(k, [...(old.get(k) ?? []), x]); }
  for (const x of after) {
    const had = old.get(identity(x, by))?.shift();
    if (had === undefined) out.push({ kind: "added", where, what: called(x) });
    else walk(had, x, join(where, itemTitle(x)?.title ?? ""), out);
  }
  for (const left of old.values()) for (const x of left) out.push({ kind: "gone", where, what: called(x) });
}

function walk(before: unknown, after: unknown, where: string, out: Change[]) {
  if (out.length >= MAX_CHANGES || before === after) return;
  if (Array.isArray(before) && Array.isArray(after)) { listDiff(before, after, where, out); return; }
  if (isRecord(before) && isRecord(after)) {
    const pair = secretPair(before) || secretPair(after);
    for (const k of new Set([...Object.keys(before), ...Object.keys(after)])) if (!noise(k) && !secretKey(k) && !(pair && k === "value")) walk(before[k], after[k], join(where, keyLabel(k)), out);
    return;
  }
  if (typeof before === "string" && typeof after === "string" && (before.includes("\n") || after.includes("\n"))) {
    const lines = (s: string) => s.split("\n").map((l) => l.trim()).filter(Boolean);
    listDiff(lines(before), lines(after), where, out);
    return;
  }
  const empty = (v: unknown) => v === undefined || v === null || v === "" || (Array.isArray(v) && !v.length);
  if (empty(before) && empty(after)) return;
  if (empty(before) && Array.isArray(after)) listDiff([], after, where, out);
  else if (empty(after) && Array.isArray(before)) listDiff(before, [], where, out);
  else if (empty(before)) out.push({ kind: "added", where, what: oneLine(after) });
  else if (empty(after)) out.push({ kind: "gone", where, what: oneLine(before) });
  else {
    const [b, a] = [oneLine(before), oneLine(after)];
    // Two long texts can start the same: then the start says nothing, so only that it changed is said.
    out.push(b === a ? { kind: "changed", where, before: "", after: "" } : { kind: "changed", where, before: b, after: a });
  }
}

/** What is different between two values, in reading order. */
export function diffValues(before: unknown, after: unknown): Change[] {
  const out: Change[] = [];
  walk(before, after, "", out);
  return out;
}

/** The last run before `run` that finished, or undefined. `history` is newest first. */
export function lastGood(history: readonly RunRecord[], run: RunRecord): RunRecord | undefined {
  const i = history.findIndex((h) => h.id === run.id);
  return i < 0 ? undefined : history.slice(i + 1).find((h) => h.status === "ok" || h.status === "handoff");
}

export interface RunDiff {
  /** When the run it is compared with started. */
  since: number;
  changes: { step: string; change: Change }[];
  /** Steps too long to have been kept whole, so not compared. */
  tooLong: string[];
  /** A compared list may have lost its end. */
  short: boolean;
  /** How many steps were compared. */
  compared: number;
}

/** A run against the last good one before it: the steps that both ran, matched by place and action. */
export function diffRun(history: readonly RunRecord[], run: RunRecord): RunDiff | null {
  const before = lastGood(history, run);
  if (!before) return null;
  const d: RunDiff = { since: before.at, changes: [], tooLong: [], short: false, compared: 0 };
  run.steps.forEach((s, i) => {
    const b = before.steps[i];
    if (!b || b.action !== s.action || b.status !== "ok" || s.status !== "ok") return;
    const [x, y] = [keptOutput(b.output), keptOutput(s.output)];
    const step = stepName(s);
    if (x.cut || y.cut) { d.tooLong.push(step); return; }
    d.compared++;
    const found = diffValues(x.value, y.value);
    if (found.length && (maybeShort(x.value) || maybeShort(y.value))) d.short = true;
    // A step often gives the same things twice, as a list and as a text of it: each is told once.
    const told = new Set<string>();
    for (const change of found) {
      const what = change.kind === "changed" ? "" : `${change.kind} ${change.what}`;
      if (what && told.has(what)) continue;
      told.add(what);
      d.changes.push({ step, change });
    }
  });
  return d;
}

/** Does the history hold anything about this run beyond its one line? */
export const hasDetail = (r: RunRecord): boolean => r.steps.length > 0 || !!r.text?.trim();

export function changeWords(c: Change): string {
  const at = c.where ? `${maskSecrets(c.where)}: ` : "";
  if (c.kind === "changed") return c.before || c.after ? `${at}was ${c.before}, now ${c.after}` : `${at}changed`;
  return `${at}${c.what} is ${c.kind === "added" ? "new" : "gone"}`;
}
