// Changes in several apps made as one group (`change_together`, docs/design/agent-together.md): the whole list is known before the
// first of them runs, one yes covers it (the host's `actions.invoke/together`), and when one can't be made the ones before it go back.
//
// Mini has no transaction over several apps, so "not at all" is as good as each app's own way back: a kept copy of a file or a note,
// or the action its answer named (`undo`). What has no way back goes last, and stays when a later one fails; that is said on the list
// before the yes, and again after. The run itself is in loop.ts (`execTogether`); this file decides and puts back.
import { checkChange } from "./change-held";
import { sameAppHint } from "./undo-hint";
import { restoreSnapshots } from "./rewind-files";
import { answerOf, wayBack } from "./replay-inverse";
import { snapshotRefs } from "./snapshots";
import { stableStringify } from "./stall";
import { hasWayBack } from "./way-back";
import type { ActionInfo, Conversation, FileSnapshot, KvStore, RunContext, Step, ToolSpec } from "./types";
import type { UndoPlatform } from "./going-back";
import { CHANGE_TOGETHER } from "./virtual-names";

/** The most changes in one list: a person reads it whole before they say yes. The host holds the same line. */
export const MAX_TOGETHER = 12;
const MAX_VALUE = 512;
const MAX_REASON = 300;

export type ChangeState = "waiting" | "making" | "made" | "failed" | "unknown" | "not-made" | "back";
/** One change of a group, as its card shows it. */
export interface TogetherChange {
  /** The step that made it, once it has run. */
  stepId?: string;
  action: string;
  title: string;
  app: string;
  state: ChangeState;
  /** Mini knows no way to put it back. */
  stays?: true;
  /** The places in the list (from 0) whose answers it takes a value from. */
  builtOn?: number[];
  /** The copies kept of the file or note it wrote, by their store keys: they are in the chat's checkpoint. */
  copies?: string[];
  /** Why it failed, or why it could not be put back. */
  reason?: string;
}
export interface Together {
  title: string;
  /** `made`: all of them. `partly`: some stay after a failure or an undo. `none`: nothing of it stays. */
  status: "asking" | "making" | "putting-back" | "made" | "partly" | "none";
  changes: TogetherChange[];
}

export const togetherSpec = (): ToolSpec => ({
  name: CHANGE_TOGETHER,
  description:
    `Make 2 to ${MAX_TOGETHER} changes that belong together, in one app or several, all or not at all. The person sees the whole list and says yes once; if one fails, Mini puts back the ones before it. Use it when one request needs several changes and a part of them would be wrong alone. Look everything up first. Each change is one of your other tools with its input. To use what an earlier change answered, write {{1.trip.id}} as the whole value: the change's number, then the path in its answer. Mini does last what can't be put back, like a sent message.`,
  inputSchema: {
    type: "object",
    properties: {
      title: { type: "string", maxLength: 80, description: "What the person gets, in a few plain words." },
      changes: {
        type: "array", minItems: 2, maxItems: MAX_TOGETHER,
        items: { type: "object", properties: { tool: { type: "string", description: "The tool's name." }, input: { type: "object" } }, required: ["tool", "input"] },
      },
    },
    required: ["title", "changes"],
  },
});

export interface AskedChange { tool: string; input: Record<string, unknown> }
export interface PlannedChange {
  action: ActionInfo;
  /** The tool's name, for the call. */
  tool: string;
  input: Record<string, unknown>;
  /** Its number in the list as the model wrote it. */
  asked: number;
  stays: boolean;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const oneLine = (t: string, max: number) => {
  const s = t.replace(/\s+/g, " ").trim();
  return s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s;
};

export function parseTogether(input: unknown): { title: string; changes: AskedChange[] } | { error: string } {
  const o = isObj(input) ? input : {};
  const list = Array.isArray(o.changes) ? o.changes : [];
  if (list.length < 2 || list.length > MAX_TOGETHER) return { error: `changes must be a list of 2 to ${MAX_TOGETHER}. For one change, call its tool.` };
  const changes: AskedChange[] = [];
  const seen = new Map<string, number>();
  for (const [i, c] of list.entries()) {
    if (!isObj(c) || typeof c.tool !== "string" || !c.tool.trim()) return { error: `Change ${i + 1} needs the name of a tool.` };
    if (c.input !== undefined && !isObj(c.input)) return { error: `Change ${i + 1}: input must be an object.` };
    const change = { tool: c.tool.trim(), input: (c.input ?? {}) as Record<string, unknown> };
    const key = `${change.tool}\0${stableStringify(change.input)}`;
    const twin = seen.get(key);
    if (twin) return { error: `Change ${i + 1} is the same as change ${twin}. List it once.` };
    seen.set(key, i + 1);
    changes.push(change);
  }
  const title = typeof o.title === "string" ? oneLine(o.title, 80) : "";
  return { title: title || `${changes.length} changes`, changes };
}

// ---- values from an earlier change's answer: `{{1.trip.id}}`, alone in its place

const REF = /^\{\{(\d{1,2})((?:\.[A-Za-z0-9_-]{1,64}){1,6})\}\}$/;
/** `input` with `value` called for each `{{n.path}}` in it. */
function mapRefs(input: unknown, value: (n: number, path: string[], as: string) => unknown): unknown {
  if (typeof input === "string") {
    const m = REF.exec(input);
    return m ? value(Number(m[1]), (m[2] as string).slice(1).split("."), input) : input;
  }
  if (Array.isArray(input)) return input.map((v) => mapRefs(v, value));
  return isObj(input) ? Object.fromEntries(Object.entries(input).map(([k, v]) => [k, mapRefs(v, value)])) : input;
}
/** The changes `input` takes a value from, with the paths it takes. */
export function takesFrom(input: unknown): { n: number; path: string[] }[] {
  const out: { n: number; path: string[] }[] = [];
  mapRefs(input, (n, path, as) => { out.push({ n, path }); return as; });
  return out;
}
const at = (v: unknown, path: readonly string[]): unknown => path.reduce<unknown>((x, p) => (Array.isArray(x) ? x[Number(p)] : isObj(x) ? x[p] : undefined), v);

/** The input with the values it takes from earlier answers, by their place in the list; `missing` names the first that is not there. */
export function withValues(input: Record<string, unknown>, answers: ReadonlyMap<number, unknown>): { input: Record<string, unknown> } | { missing: string } {
  let missing = "";
  const out = mapRefs(input, (n, path, as) => {
    const v = at(answers.get(n), path);
    if (typeof v === "number" || typeof v === "boolean" || (typeof v === "string" && v.length <= MAX_VALUE)) return v;
    missing ||= path.join(".");
    return as;
  }) as Record<string, unknown>;
  return missing ? { missing } : { input: out };
}

/** The paths of single values in an answer's schema (`trip.id`, `trip.name`), the ids first. Undefined when it does not say. */
export function pathsOf(schema: unknown, depth = 0): string[] | undefined {
  if (!isObj(schema) || !isObj(schema.properties) || !Object.keys(schema.properties).length) return undefined;
  const out = Object.entries(schema.properties).flatMap(([k, v]) => {
    const kids = depth < 3 ? pathsOf(v, depth + 1) : undefined;
    if (kids) return kids.map((p) => `${k}.${p}`);
    const type = isObj(v) ? v.type : undefined;
    return type === "string" || type === "number" || type === "integer" || type === "boolean" ? [k] : [];
  });
  return out.sort((a, b) => Number(/(^|\.)id$/.test(b)) - Number(/(^|\.)id$/.test(a)));
}
/** Whether the schema lists everything the answer may hold down to `path`; false when it can't be told, as when it names no field at all. */
export const knownToLack = (schema: unknown, path: readonly string[]): boolean => {
  let s = schema;
  for (const p of path) {
    if (!isObj(s) || !isObj(s.properties) || !Object.keys(s.properties).length) return false;
    if (!Object.hasOwn(s.properties, p)) return s.additionalProperties !== true;
    s = s.properties[p];
  }
  return false;
};

/**
 * The order the changes are made in: what Mini can put back first, then what stays and whatever takes a value from it, each in the
 * order the model gave. `{{n.…}}` is renumbered to match. `error` says what is wrong with the list, for the model to put right.
 */
export function planTogether(asked: readonly (AskedChange & { action: ActionInfo })[]): { changes: PlannedChange[] } | { error: string } {
  const late: boolean[] = [];
  for (const [i, c] of asked.entries()) {
    const n = i + 1;
    if (c.action.sideEffect === "none") return { error: `Change ${n}: ${c.tool} changes nothing. Call it by itself first, then list only the changes.` };
    if (c.action.id.startsWith("browser.")) return { error: `Change ${n}: what is done on a web page can't be part of a list. Do it by itself, after the rest.` };
    for (const { n: from, path } of takesFrom(c.input)) {
      const source = asked[from - 1];
      if (from >= n || !source) return { error: `Change ${n} can take a value only from a change listed before it.` };
      const schema = (source.action as { output?: unknown }).output;
      if (knownToLack(schema, path)) return { error: `Change ${n}: the answer of change ${from} has no "${path.join(".")}". It has: ${(pathsOf(schema) ?? []).slice(0, 12).join(", ") || "no single values"}.` };
    }
    late.push(!hasWayBack(c.action) || takesFrom(c.input).some((r) => late[r.n - 1]));
  }
  const order = [...asked.keys()].sort((a, b) => Number(late[a]) - Number(late[b]) || a - b);
  const place = new Map(order.map((from, to) => [from + 1, to + 1]));
  return {
    changes: order.map((i) => {
      const c = asked[i];
      return { action: c.action, tool: c.tool, asked: i + 1, stays: !hasWayBack(c.action), input: mapRefs(c.input, (n, path) => `{{${place.get(n)}.${path.join(".")}}}`) as Record<string, unknown> };
    }),
  };
}

/** An answer that came back but says the thing was not done (core/change-held.ts reads what apps say). */
export function saysNotDone(action: string, input: unknown, output: unknown): string | undefined {
  const no = isObj(output) && (output.isError === true || typeof output.error === "string"), check = checkChange(action, input, output).check;
  if (!no && check?.state !== "nothing") return undefined;
  return (no && typeof output.error === "string" && output.error.trim()) || check?.why || "The app said it was not done.";
}

// ---- putting back

/** A change that was made, with what is needed to put it back. */
export interface MadeChange {
  action: string;
  app: string;
  output: unknown;
  files: readonly FileSnapshot[];
}
export type PutBack = { ok: true } | { ok: false; reason: string };

/**
 * Put one change back: from the copy kept of the file or note, else with the app's own action, as its answer named it. Only what is
 * still as the change left it (the copies are checked here, the apps check their own). Never anything that goes out of Mini.
 */
export async function putBack(p: UndoPlatform, made: MadeChange, ctx: RunContext | undefined, task: string): Promise<PutBack> {
  try {
    if (made.files.length) {
      const r = await restoreSnapshots(p, task, made.files, ctx, { task });
      const why = r.conflicts.length ? "It was changed again since." : r.errors[0] ?? r.plan.find((s) => s.op === "skip" && !s.already)?.reason;
      return why ? { ok: false, reason: oneLine(why, MAX_REASON) } : { ok: true };
    }
    // It was so already, so nothing was changed: `undo: null`, or `created: false` with the thing that was there.
    if (isObj(made.output) && (made.output.undo === null || made.output.created === false)) return { ok: true };
    const hint = sameAppHint(made.action, made.output);
    if (!hint) return { ok: false, reason: `${made.app} has no way to put it back.` };
    const back = await wayBack(p, made.action, hint, made.app);
    if (!back.ok) return back;
    const res = await p.invoke(hint.action, hint.input, task, undefined, ctx);
    if (res.status === "pending") return { ok: false, reason: "It waits for an answer in Requests." };
    if (res.status === "denied") return { ok: false, reason: oneLine(res.error?.message || "Not allowed.", MAX_REASON) };
    const not = saysNotDone(hint.action, hint.input, res.output);
    if (not) return { ok: false, reason: oneLine(not, MAX_REASON) };
    // A tidy that found a file moved on: what came back is back, and the app says what stayed.
    if (checkChange(hint.action, hint.input, res.output).check?.state === "partly") return { ok: false, reason: oneLine(isObj(res.output) && typeof res.output.text === "string" ? res.output.text : "Only part of it could be put back.", MAX_REASON) };
    return { ok: true };
  } catch (e) {
    const o = e as { message?: unknown; error?: { message?: unknown } } | undefined;
    return { ok: false, reason: oneLine(String(o?.error?.message ?? o?.message ?? e), MAX_REASON) };
  }
}

/**
 * Put a group's made changes back, newest first, noting each on the list. One that a later change was built on, when that later one
 * could not go back, stays too: a booking is not left on a trip that is gone. `load` gives what a change needs, or why it can't be read.
 */
export async function putGroupBack(o: {
  p: UndoPlatform;
  together: Together;
  load: (i: number) => Promise<MadeChange | undefined>;
  ctx: RunContext | undefined;
  task: string;
  onBack: (i: number) => void | Promise<void>;
}): Promise<void> {
  const { together } = o;
  const needed = new Set<number>();
  together.status = "putting-back";
  for (let i = together.changes.length - 1; i >= 0; i--) {
    const c = together.changes[i];
    const keep = (reason: string) => {
      c.reason = reason;
      for (const from of c.builtOn ?? []) needed.add(from);
    };
    if (c.state === "unknown") for (const from of c.builtOn ?? []) needed.add(from);
    if (c.state !== "made") continue;
    if (needed.has(i)) { keep("Something that stays was built on it."); continue; }
    const made = c.stays ? undefined : await o.load(i);
    const r: PutBack = made ? await putBack(o.p, made, o.ctx, `${o.task}:${i + 1}`) : { ok: false, reason: c.stays ? "It can't be put back." : "What it answered is no longer kept." };
    if (!r.ok) { keep(r.reason); continue; }
    c.state = "back";
    delete c.reason;
    await o.onBack(i);
  }
  together.status = together.changes.some((c) => c.state === "made" || c.state === "unknown") ? "partly" : "none";
}

/** The id of the call that makes change `n` of the group in step `stepId`, so a run that was cut short finds it again. */
export const changeCallId = (stepId: string, n: number) => `${stepId}:${n}`;

/** What the person can still undo of a group, newest first (0-based places). */
export const undoable = (t: Together): number[] => t.changes.flatMap((c, i) => (c.state === "made" && !c.stays && c.stepId ? [i] : [])).reverse();

const name = (c: TogetherChange) => `${c.title} (${c.app})`;
/** What the model reads when a group did not go through as a whole. */
export function notAllMade(t: Together, why: string): string {
  const back = t.changes.filter((c) => c.state === "back"), stay = t.changes.filter((c) => c.state === "made"), unsure = t.changes.filter((c) => c.state === "unknown");
  return [
    `Not all made. ${why}`,
    back.length ? `Mini put back: ${back.map(name).join("; ")}.` : "",
    stay.length ? `Still in place: ${stay.map((c) => `${name(c)}${c.reason ? `, because: ${c.reason}` : ""}`).join("; ")}.` : "",
    unsure.length ? `It is not known whether this was done, so look before you do it again: ${unsure.map(name).join("; ")}.` : "",
    !stay.length && !unsure.length ? "Nothing of this list stays. Put right what failed and send the whole list again, or tell the person what stopped it." : "Tell the person what stays and what does not.",
  ].filter(Boolean).join(" ");
}

/** What a made change needs to go back, from what the run and the chat keep: for a run that was cut short, and for the person's Undo. */
export async function keptChange(store: Pick<KvStore, "get">, c: TogetherChange, steps: readonly Step[], files: readonly FileSnapshot[]): Promise<MadeChange | undefined> {
  const step = steps.find((s) => s.id === c.stepId);
  if (!step) return undefined;
  const copies = files.filter((f) => snapshotRefs(f).some((r) => c.copies?.includes(r)));
  // Its copies are gone with an old checkpoint: the app may still have a way of its own.
  const output = copies.length ? undefined : await answerOf(store, step);
  return copies.length || output !== undefined ? { action: c.action, app: c.app, output, files: copies } : undefined;
}

/** Whether every one of these copies is of a file or note that a group wrote: its card has the Undo for them. */
export function onlyInGroups(steps: readonly Pick<Step, "together">[], files: readonly FileSnapshot[]): boolean {
  const refs = new Set(steps.flatMap((s) => s.together?.changes.flatMap((c) => c.copies ?? []) ?? []));
  return refs.size > 0 && files.every((f) => snapshotRefs(f).some((r) => refs.has(r)));
}

/** On the card: what became of the list, in one line. `live`: the run that makes it is going now. */
export function togetherLine(t: Together, o: { live: boolean; simulated?: boolean; /** The person said no to the list. */ denied?: boolean } = { live: false }): string {
  const n = t.changes.length, made = t.changes.filter((c) => c.state === "made").length;
  if (o.live && t.status === "asking") return `${n} changes, made together if you say yes`;
  if (o.live && t.status === "making") return `Making ${Math.min(n, made + 1)} of ${n}`;
  if (o.live && t.status === "putting-back") return "One could not be made. Putting the others back";
  if (o.simulated) return `Would make ${n} changes together`;
  if (t.status === "made") return `${n} changes made together`;
  const back = t.changes.some((c) => c.state === "back"), unsure = t.changes.some((c) => c.state === "unknown" || c.state === "making");
  if (!made && !unsure) return !back ? o.denied ? "You said no, so nothing was changed" : "Nothing was changed" : t.changes.some((c) => c.state === "failed") ? "One could not be made, so the rest was put back" : "Everything was put back";
  return unsure && !made ? "One may have been made. Check it" : `${made} of ${n} ${made === 1 ? "is" : "are"} still in place`;
}

/** For the agent's next message: the person undid this group, or as much of it as could be. */
export function noteGroupUndone(conv: Pick<Conversation, "fileNotes">, t: Together, back: readonly TogetherChange[]): void {
  if (!back.length) return;
  const stay = t.changes.filter((c) => c.state === "made");
  conv.fileNotes = [...(conv.fileNotes ?? []), `The person undid these changes of yours: ${back.map(name).join("; ")}.${stay.length ? ` Still in place: ${stay.map(name).join("; ")}.` : ""}`].slice(-6);
}
