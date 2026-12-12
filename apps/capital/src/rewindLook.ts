// Replay (Agent labs, app setting `labsReplay`): what taking one Agent step back would do to a planned hour or a backlog
// item, shown in Capital. The hub (agent.html#replay) has Replay "watch your files, notes, mail and calendar return" and
// "sit next to the real app and ghost the changes onto it". Capital answers each change with its own way back (undo.ts),
// and Replay takes a step back through it. When the person presses Show in Capital in Replay, the Agent opens Capital
// with view params `{ rewindLook }`: the record's kind and id, the edit time and workspace the way back was made for, the
// step's title and turn, and for a put-back the record as Capital's own answer named it.
//
// It only shows. Nothing here writes, deletes or restores; taking the step back stays on Replay's two-press buttons with
// Undo. Pure: the panel hands in the records Capital already holds and the workspace it is in.
import { categories, type Row } from "./core";
import { hourName, restorable } from "./undo";

/** What Replay asks Capital to show: the step's way back, as Capital's answer named it. */
export interface RewindLook {
  record: "hour" | "item";
  /** `remove`: the record is taken off; `restore`: it is put back as it was. */
  kind: "remove" | "restore";
  id: string;
  /** The edit time the way back was made for; absent when a deleted record would be put back. */
  expectedUpdatedAt?: string;
  /** The workspace the change was made in. */
  workspace?: string;
  /** For `restore`: the record as it would come back, checked as Capital checks it before putting it back. */
  row?: Row;
  /** The step's title in Replay ("Plan an hour"). */
  step: string;
  /** Its turn in the chat, from 1. */
  turn: number;
}

const ID = /^[A-Za-z0-9._-]{1,120}$/;
const CHECK = { categories, modes: ["human", "agent", "oversight"], energies: ["Low", "Medium", "High"] } as const;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** One plain line: control characters and bidi marks out, at most `max` characters. */
export function lineOf(v: unknown, max = 80): string | undefined {
  if (typeof v !== "string" && typeof v !== "number") return undefined;
  // biome-ignore lint/suspicious/noControlCharactersInRegex: the rule is about control characters
  const t = String(v).replace(/[\u0000-\u001f\u007f-\u009f؜‎‏‪-‮⁦-⁩]/g, " ").replace(/\s+/g, " ").trim();
  if (!t) return undefined;
  const chars = [...t];
  return chars.length > max ? `${chars.slice(0, max - 1).join("").trimEnd()}…` : t;
}

/** The `rewindLook` of a view's params, checked; undefined for anything else, so a malformed ask only shows nothing. */
export function rewindLookOf(params: unknown): RewindLook | undefined {
  if (!isObj(params) || !isObj(params.rewindLook)) return undefined;
  const l = params.rewindLook;
  if (l.record !== "hour" && l.record !== "item") return undefined;
  if (l.kind !== "remove" && l.kind !== "restore") return undefined;
  if (typeof l.id !== "string" || !ID.test(l.id)) return undefined;
  if (l.expectedUpdatedAt !== undefined && typeof l.expectedUpdatedAt !== "string") return undefined;
  if (l.workspace !== undefined && typeof l.workspace !== "string") return undefined;
  if (l.kind === "remove" && l.expectedUpdatedAt === undefined) return undefined;
  let row: Row | undefined;
  if (l.kind === "restore") {
    try { row = restorable(l.record, l.row, CHECK); } catch { return undefined; }
    if (row.id !== l.id) return undefined;
  }
  const turn = typeof l.turn === "number" && Number.isInteger(l.turn) && l.turn > 0 ? l.turn : 1;
  return {
    record: l.record, kind: l.kind, id: l.id, step: lineOf(l.step) ?? "this step", turn,
    ...(typeof l.expectedUpdatedAt === "string" ? { expectedUpdatedAt: l.expectedUpdatedAt } : {}),
    ...(typeof l.workspace === "string" ? { workspace: l.workspace } : {}),
    ...(row ? { row } : {}),
  };
}

/** The fields shown, in order, with the words for each. */
const FIELDS: Record<RewindLook["record"], [string, string][]> = {
  hour: [
    ["intention", "Intention"], ["date", "Date"], ["startTime", "Start time"], ["status", "Status"], ["category", "Category"],
    ["workMode", "Work mode"], ["expectedOutput", "Expected output"], ["actualActivity", "Actual activity"], ["output", "Output"],
    ["score", "Value"], ["focus", "Focus"], ["energy", "Energy"], ["interruptions", "Interruptions"], ["notes", "Notes"], ["followUp", "Follow-up"],
  ],
  item: [["title", "Title"], ["category", "Category"], ["energy", "Energy"], ["minutes", "Minutes"], ["status", "Status"], ["expectedOutput", "Expected output"]],
};

/** One field of the record: as it is now, and as the take-back would leave it. */
export interface LookField {
  label: string;
  /** `same`: stays; `gone`: goes with the record; `back`: comes back with it; `changed`: goes back to an earlier value. */
  kind: "same" | "gone" | "back" | "changed";
  now?: string;
  after?: string;
}

export type LookState =
  /** Drawn: the fields, and the record's name for the heading. */
  | { at: "fields"; what: "off" | "back" | "as_was"; name: string; fields: LookField[] }
  /** Nothing drawn, and why. */
  | { at: "refused"; reason: string };

const value = (row: Row | undefined, key: string) => (row ? lineOf(row[key], 120) : undefined);
const nameOf = (record: RewindLook["record"], row: Row) => (record === "hour" ? hourName(row) : `“${lineOf(row.title, 36) ?? "Untitled"}”`);

/**
 * What taking the step back would do, against the records Capital holds now (`rows`, the hours or the backlog) in
 * `workspace`. Refuses, with a reason, where Capital itself would leave the record alone.
 */
export function lookState(look: RewindLook, rows: readonly Row[] | undefined, workspace: string | undefined): LookState {
  if (!rows) return { at: "refused", reason: "Capital has not read its records yet." };
  if (look.workspace !== undefined && look.workspace !== workspace) return { at: "refused", reason: "That change was made in another workspace, so nothing is shown here." };
  const cur = rows.find((r) => r.id === look.id);
  const keys = FIELDS[look.record];
  if (look.kind === "remove") {
    if (!cur) return { at: "refused", reason: "It is not there now, so taking the step back would change nothing." };
    if (cur.updatedAt !== look.expectedUpdatedAt) return { at: "refused", reason: "It changed since the step, so Capital would leave it as it is." };
    return { at: "fields", what: "off", name: nameOf(look.record, cur), fields: shown(keys.map(([k, label]) => ({ label, kind: "gone", now: value(cur, k) }))) };
  }
  const row = look.row;
  if (!row) return { at: "refused", reason: "Capital was not told what would come back." };
  if (look.expectedUpdatedAt === undefined) {
    if (cur) return { at: "refused", reason: "Something already has its place, so Capital would leave it as it is." };
    return { at: "fields", what: "back", name: nameOf(look.record, row), fields: shown(keys.map(([k, label]) => ({ label, kind: "back", after: value(row, k) }))) };
  }
  if (!cur) return { at: "refused", reason: "It is gone now, so nothing would be put back." };
  if (cur.updatedAt !== look.expectedUpdatedAt) return { at: "refused", reason: "It changed since the step, so Capital would leave it as it is." };
  const fields = keys.map(([k, label]): LookField => {
    const now = value(cur, k);
    const after = value(row, k);
    if (now === after) return { label, kind: "same", ...(now !== undefined ? { now } : {}) };
    return { label, kind: "changed", ...(now !== undefined ? { now } : {}), ...(after !== undefined ? { after } : {}) };
  });
  return { at: "fields", what: "as_was", name: nameOf(look.record, row), fields: shown(fields) };
}

/** Fields with nothing on either side are left out. */
const shown = (fields: LookField[]) => fields.filter((f) => f.now !== undefined || f.after !== undefined);

/** The panel's heading: "Taking back “Plan an hour” from turn 2 of the chat". */
export function lookTitle(look: Pick<RewindLook, "step" | "turn">): string {
  return `Taking back “${look.step}” from turn ${look.turn} of the chat`;
}

/** One plain sentence for what the panel shows. */
export function lookSummary(look: Pick<RewindLook, "record">, s: LookState): string {
  if (s.at === "refused") return `Nothing is shown: ${s.reason}`;
  const where = look.record === "hour" ? "the plan" : "the backlog";
  if (s.what === "off") return `It would take ${s.name} off ${where}.`;
  if (s.what === "back") return `It would put ${s.name} back on ${where}.`;
  const n = s.fields.filter((f) => f.kind === "changed").length;
  return n
    ? `It would put ${s.name} back as it was: ${n} ${n === 1 ? "field changes" : "fields change"}.`
    : `It would put ${s.name} back as it was, which is how it is now.`;
}
