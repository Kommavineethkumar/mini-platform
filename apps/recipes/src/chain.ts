// One recipe after another: a routine that waits for `recipes.recipe.finished`, Recipes' own event (events.ts), which only a run
// here can make (chainStart.ts). What it waits for, in words; why a chain can't be saved; and what the first one hands on. Pure.
//
// No circles, three times over: a save that would close one is refused in words, also one by way of what a recipe may make happen
// in an app; a run carries the routines that ran before it
// and none of them starts again; and at most `MAX_IN_A_ROW` run one after another. Only a run the person began (or a time they
// set, or something that happened to them) is followed: a recipe's own step, an agent or another app that runs one starts nothing.
import { type Recipe, type RecipeInput, type Routine, type RunRecord, allowed, isHeartbeat, runFailed } from "./core";
import { type AfterRef, waitsFor } from "./chainWords";
import { FINISHED, type KnownEvent, RECORD, isOutside, knownEvent } from "./events";
import { readRecordStart, recordEvent } from "./recordStart";
import { aimsProblem } from "./pageWords";
import { madeOf, rootOf } from "./runHints";

export { type AfterRef, afterWords, waitsFor } from "./chainWords";

/** The most recipes that run one after another, the first one counted. */
export const MAX_IN_A_ROW = 5;

/** What was run, for finding what follows it. */
export interface First { recipeId?: string; routineId?: string }

type Row = Pick<Routine, "id" | "label" | "recipeId" | "triggerOnEvent"> & Partial<Pick<Routine, "after" | "record" | "kind" | "note" | "enabled">>;

const text = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
/** What was asked for, checked: exactly one of a recipe and a routine. */
export function readAfter(raw: unknown): Omit<AfterRef, "title"> | null {
  const o = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  const recipeId = text(o.recipeId), routineId = text(o.routineId);
  if (!recipeId === !routineId) return null;
  return { ...(recipeId ? { recipeId } : { routineId }), ...(o.evenIfFailed === true ? { evenIfFailed: true as const } : {}) };
}

/** A routine whose runs others can wait for: one of a recipe (a chat's message and a note's copy are not). */
export const canBeFirst = (r: Pick<Routine, "kind" | "recipeId" | "note">): boolean => !isHeartbeat(r) && !r.note && !!r.recipeId;

/** Does this one start when `first` finishes? */
export function follows(r: Pick<Routine, "triggerOnEvent" | "after">, first: First): boolean {
  const a = waitsFor(r);
  return !!a && (a.routineId ? a.routineId === first.routineId : !!a.recipeId && a.recipeId === first.recipeId);
}
export const followersOf = <T extends Pick<Routine, "triggerOnEvent" | "after">>(all: readonly T[], first: First): T[] => all.filter((r) => follows(r, first));

const names = (list: readonly string[]): string => { const q = list.map((n) => `“${n}”`); return q.length < 2 ? q.join("") : `${q.slice(0, -1).join(", ")} and ${q[q.length - 1]}`; };
/** What stops starting when the first one is deleted. Empty when nothing follows it. */
export const goneWords = (followers: readonly Pick<Routine, "label">[]): string => (!followers.length ? "" :
  `${names(followers.map((r) => r.label))} ${followers.length === 1 ? "runs" : "run"} after it. ${followers.length === 1 ? "It stays, but won’t start" : "They stay, but won’t start"} until you pick something else to wait for.`);
/** That a new name breaks nothing. */
export const renamedWords = (followers: readonly Pick<Routine, "label">[]): string => (!followers.length ? "" :
  `${names(followers.map((r) => r.label))} still ${followers.length === 1 ? "runs" : "run"} after it, under its new name.`);
/** What an undo of the first run leaves: the runs it started are runs of their own. */
export const stayWords = (run: Pick<RunRecord, "started">): string => (!run.started?.length ? "" :
  `${names(run.started.map((t) => t.label))} ran after this and ${run.started.length === 1 ? "stays as it is. You can undo it in its own history" : "stay as they are. You can undo each in its own history"}, under Routines.`);

/**
 * Why this routine can't be saved beside the others, or null. `may`: whether what a routine runs may use an action. Paused ones
 * count too: they can be turned on again.
 */
export function chainProblem(r: Row, others: readonly Row[], may: May): string | null {
  const all = [...others.filter((o) => o.id !== r.id && canBeFirst(o)), r];
  const next = (x: Row) => followersOf(all, { recipeId: x.recipeId, routineId: x.id });
  const a = waitsFor(r);
  if (a && (a.routineId === r.id || (a.recipeId && a.recipeId === r.recipeId))) return `“${a.title}” can’t start itself: it would never stop. Pick something else to wait for.`;
  // Everything that comes after this one, nearest first. Itself among it is a circle.
  const down: Row[] = [];
  for (let at: Row[] = [r], seen = new Set<string>(); at.length;) {
    at = at.flatMap(next).filter((x) => !seen.has(x.id) && !!seen.add(x.id));
    if (a && at.some((x) => x.id === r.id)) return `“${a.title}” already runs after “${r.label}”, so the two would start each other and never stop. Pick something else to wait for.`;
    down.push(...at);
  }
  const before = (x: Row): Row[] => { const w = waitsFor(x); return w ? all.filter((o) => (w.routineId ? o.id === w.routineId : o.recipeId === w.recipeId)) : []; };
  const up: Row[] = [];
  for (let at: Row[] = [r], seen = new Set<string>([r.id]); at.length;) {
    at = at.flatMap(before).filter((x) => !seen.has(x.id) && !!seen.add(x.id));
    up.push(...at);
  }
  const circle = causedCircle(r, others, may);
  if (circle) return circle;
  const most = (x: Row, step: (y: Row) => Row[], left = MAX_IN_A_ROW + 1): number => (left <= 0 ? 0 : 1 + Math.max(0, ...step(x).map((y) => most(y, step, left - 1))));
  // The first recipe of all counts too, though it may have no routine of its own.
  const upTo = (x: Row, left = MAX_IN_A_ROW + 1): number => (left <= 0 || !waitsFor(x) ? 1 : 1 + Math.max(1, ...before(x).map((y) => upTo(y, left - 1))));
  if ((a || down.length) && upTo(r) + most(r, next) - 1 > MAX_IN_A_ROW) return `That makes more than ${MAX_IN_A_ROW} in a row, which is the most. Put some of the steps in one recipe instead.`;
  return null;
}

/**
 * Why what this routine does could make it start again by way of others, or null: it, or one that it starts, may do what makes a
 * thing happen that yet another waits for (events.ts `causes`), and so on back to it. A trip that ended adds a bill, a bill that
 * is due adds a trip. The app that such a thing happens in can't tell who made it, so what a recipe may do is what counts.
 */
export function causedCircle(r: Row, others: readonly Row[], may: May): string | null {
  const all = [...others.filter((o) => o.id !== r.id && canBeFirst(o)), r];
  const waitedFor = (y: Row): KnownEvent | undefined => { const start = y.triggerOnEvent === RECORD ? readRecordStart(y.record) : null; return start ? recordEvent(start) : knownEvent(y.triggerOnEvent); };
  const makes = (x: Row, y: Row): KnownEvent | undefined => { const e = waitedFor(y); return e?.causes?.some((c) => may(x, c, e.byAgent)) ? e : undefined; };
  /** Each routine this one could start, with the first step on the way there that is made this way, in words. */
  const seen = new Map<string, string>();
  for (let at: { x: Row; how: string }[] = [{ x: r, how: "" }]; at.length;) {
    const next: typeof at = [];
    for (const { x, how } of at) for (const y of all) {
      const e = makes(x, y);
      if ((!e && !follows(y, { recipeId: x.recipeId, routineId: x.id })) || (x.id === y.id && y.id === r.id)) continue; // by itself: events.ts `startsItself`
      const said = how || (e ? `“${x.label}” can make that ${e.when}, which starts “${y.label}”` : "");
      if (y.id === r.id) { if (said) return `${said}, so they would keep starting each other. Pick something else to wait for.`; continue; }
      if (seen.get(y.id) || (seen.has(y.id) && !said)) continue; // reached this way already
      seen.set(y.id, said);
      next.push({ x: y, how: said });
    }
    at = next;
  }
  return null;
}

/** May what this routine runs use the action? `byAgent`: only an agent part of it counts. */
export type May = (r: Row, action: string, byAgent?: boolean) => boolean;
/** `may` for `chainProblem`, from the recipes there are. */
export function mayOf(recipes: readonly Recipe[]): May {
  const byId = new Map(recipes.map((x) => [x.id, x]));
  return (r, action, byAgent) => { const x = byId.get(r.recipeId); return !!x && !(byAgent && !x.prompt.trim()) && allowed(x.actions, action); };
}

// ---------------------------------------------------------------- what the first one hands on

const KINDS = { folder: "folder", path: "file", note: "note", url: "page" } as const;
const WRITES = /^(files\.(write|append|create)|editor\.(write|save))\b/;
const NOTES = /^notes\.(create|append|update|daily)\b/;

/** What a run of this recipe can hand on (the keys of `FINISHED`'s things): its result always, and what it works on. */
export function givesOf(r: Pick<Recipe, "inputs" | "steps">): string[] {
  const out = new Set<string>(["text"]);
  for (const i of r.inputs) if (Object.hasOwn(KINDS, i.type)) out.add(KINDS[i.type as keyof typeof KINDS]);
  for (const s of r.steps) { if (WRITES.test(s.action)) out.add("file"); if (NOTES.test(s.action)) out.add("note"); }
  return [...out];
}

const COMMAND = /^(platform\.(command\.\w+|project\.run)|moldable\.eval|terminal\.(run|start|input|task\.run))\b/;
/** The first of these inputs that goes into a command, straight or by way of a step before it: somebody else's words would be run there. */
export const runAsCommand = (r: Pick<Recipe, "inputs" | "steps">, names: readonly string[]): RecipeInput | undefined =>
  r.inputs.find((i) => names.includes(i.name) && getsToCommand(r.steps, new RegExp(`\\{\\{\\s*(inputs\\.)?${i.name}\\b`)));
/** Does what this names get into a command, straight or by way of what a step before it gave? */
function getsToCommand(steps: Recipe["steps"], what: RegExp): boolean {
  const from = [what];
  for (const [n, s] of steps.entries()) {
    const uses = JSON.stringify([s.input ?? {}, s.each ?? ""]);
    if (!from.some((x) => x.test(uses))) continue;
    if (COMMAND.test(s.action)) return true;
    from.push(new RegExp(`\\bsteps\\.${n}\\b`), ...(s.each ? [/\{\{\s*item\b/] : []));
  }
  return false;
}
/**
 * Why an answer can't come from another recipe's run, or null: what that one found may be a web page's words or a file's name.
 * The person can still write that answer themselves.
 */
export function intoCommand(r: Pick<Recipe, "inputs" | "steps">, fill: Readonly<Record<string, string>>, from = "another recipe"): string | null {
  const i = runAsCommand(r, Object.keys(fill).filter((name) => fill[name] !== undefined));
  return i ? `“${i.label}” goes into a command, so it can’t come from ${from}. Write it here instead.` : null;
}

/** The same for whatever starts it: another recipe, or something somebody outside Mini wrote (events.ts `outside`), also straight from the event. */
export function commandProblem(event: string | undefined, r: Pick<Recipe, "inputs" | "steps">, fill: Readonly<Record<string, string>>): string | null {
  if (event === FINISHED) return intoCommand(r, fill);
  if (!isOutside(event)) return null;
  const [what, who] = event === RECORD ? ["what a record says", "a record of an app you made"] : ["what a web page says", "a web page"];
  return getsToCommand(r.steps, /\{\{\s*event\b/) ? `This recipe puts ${what} into a command, so ${event === RECORD ? who : "a page"} can’t start it. Take that out of the command, or pick something else to wait for.` : intoCommand(r, fill, who) ?? aimsProblem(event, r, fill);
}

export const RESULT_MAX = 4000;
/** What this run hands on: what it wrote first, then what it was given. */
export function gaveOf(run: RunRecord, r: Pick<Recipe, "inputs">, values: Readonly<Record<string, string>>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const i of r.inputs) {
    const key = Object.hasOwn(KINDS, i.type) ? KINDS[i.type as keyof typeof KINDS] : undefined;
    if (key && !out[key] && values[i.name]?.trim()) out[key] = values[i.name] as string;
  }
  let said = "";
  for (const s of run.steps) {
    if (s.status !== "ok") continue;
    const opens = WRITES.test(s.action) || NOTES.test(s.action) ? madeOf(s.action, s.output)?.open?.params : undefined;
    if (opens?.path) out.file = opens.path;
    if (opens?.noteId) out.note = opens.noteId;
    const t = rootOf(s.action) !== "notes" && typeof s.output === "object" && s.output !== null ? (s.output as { text?: unknown }).text : undefined;
    if (typeof t === "string" && t.trim()) said = t;
  }
  out.text = (run.text?.trim() || said.trim() || run.summary).slice(0, RESULT_MAX);
  return out;
}

/** Did it finish, and did it work? A run handed to the Agent, stopped or left out has not finished, nor one that waits for an answer: nothing follows it. */
export function finishedHow(run: RunRecord): "worked" | "failed" | null {
  if (run.stopped || run.status === "handoff" || run.status === "skipped" || run.status === "waiting") return null;
  if (run.status === "ok") return "worked";
  // One that went on without a step, as it was told to, did finish, as its own message says.
  return !runFailed(run) && run.steps.some((s) => s.passedOver || s.times) ? "worked" : "failed";
}
