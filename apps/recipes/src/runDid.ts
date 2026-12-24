// "What this run did" and what "Undo this run" says (ui/RunDid.tsx draws it, runUndo.ts does it): which steps changed
// something, what each made by name and where it opens, which can be taken back, and every sentence around that. From the
// run's record (what runHints.ts kept with it) and the host's list of actions. Pure: nothing is run, read or stored here.
import { type RunRecord, type SideEffect, type StepResult, BOT_TRIGGER, appInfo, stepName } from "./core";
import { stayWords } from "./chain";
import type { ListedAction } from "./practice";
import { listedOf, practiceRight } from "./practice";
import { DEEP, ranBy } from "./innerRuns";
import { isQuestion } from "./question";
import { maskSecrets } from "./readable";
import { type LeftStep, type StepUndo, knownRead, madeOf, rootOf, tooOldToUndo, undoDeletes, undoProblem, waysBack, withoutWays } from "./runHints";
import { WATCH_PAGE, WATCH_STEPS } from "./watchPage";

export interface Listing extends ListedAction { title?: string; appName?: string }

/** What an undo leaves when it was changed since: a whole note or file, or only the lines it added to a note. */
type Guard = "note" | "file" | "lines";

export interface DidStep {
  /** The step's index in the run. */
  step: number;
  label: string;
  /** What it made or changed, by name. */
  name?: string;
  /** What the run said about it ("Tried 3 times, then worked"). */
  note?: string;
  open?: { app: string; params: Record<string, string> };
  /** What its undo does, in the app's words, when it can be taken back now. */
  undo?: string;
  /** Its undo deletes or replaces something, so the person is asked first. */
  deletes?: boolean;
  /** Its undo leaves a note or a file that was edited since the run as it is. */
  guarded?: Guard;
  /** It was taken back. */
  undone?: boolean;
  /** Why an undo left it as it is. */
  left?: string;
  /** What is left is only a part: some of what it did for a list was taken back. */
  partly?: boolean;
  /** The recipe that did it, when a step of this one ran another: `step` is then that step's. */
  inside?: string;
  /** Why it can't be taken back, for a step that never could. */
  stays: string;
}

export interface RunDid {
  changed: DidStep[];
  /** The steps that only read, by name; `screen` of them moved only what is on screen. */
  read: string[];
  screen: number;
  /** The agent did its part too: that is not in this list. */
  agent: boolean;
  /** That what it started stays when this one is undone (chain.ts). */
  after: string;
}

const sideOf = (action: string, side: SideEffect | "unknown" | undefined): "read" | "screen" | "changed" => {
  if (knownRead(action)) return "read";
  if (side !== "none") return "changed";
  return practiceRight(action, { side, app: "" }) === "screen" ? "screen" : "read";
};

/** They run a command on this computer: what it did there is not Mini's to take back. */
const COMMANDS: ReadonlySet<string> = new Set(["platform.command.run.v1", "platform.command.online.v1", "platform.command.outside.v1", "terminal.run.v1", "terminal.start.v1", "terminal.input.v1", "terminal.task.run.v1"]);
/** Ways back that check the thing is still as the run left it, and refuse when it is not. */
const CHECKS: ReadonlySet<string> = new Set(["files.checkpoint.restore.v1", "files.trash.v1", "files.write.many.undo.v1"]);
/** It takes the lines a step added to a note out again, where they are as they were added, and leaves the rest of the note. */
const TAKES_LINES = "notes.append.undo.v1";
const guardOf = (ways: readonly StepUndo[]): Guard | undefined => (ways.some((u) => rootOf(u.action) === "notes" && u.action !== TAKES_LINES) ? "note" : ways.some((u) => u.action === TAKES_LINES) ? "lines" : ways.some((u) => CHECKS.has(u.action)) ? "file" : undefined);

/** Why a step with no way back stays as it is. */
function staysWhy(s: StepResult, side: SideEffect | "unknown" | undefined, app: string, old: boolean): string {
  if (old && waysBack(s).length) return "it ran more than 30 days ago";
  if (side === undefined && waysBack(s).length) return `${app} is turned off or not installed`;
  if (COMMANDS.has(s.action)) return "the command has already run";
  if (s.action === BOT_TRIGGER) return "the bot has already started";
  if (rootOf(s.action) === "teamboard" && side === "external") return "your team may have seen it";
  if (side === "external") return "it reached something outside Mini";
  return `${app} has no way to undo it`;
}

/**
 * What a run did, or null while the host's list is not known: whether a step changed anything can't be said without it.
 * `inner`: the runs of other recipes that its steps asked for, by id (innerRuns.ts). What they did is in it as this run's own.
 */
export function didOf(run: RunRecord, actions: readonly Listing[], now: number, inner?: ReadonlyMap<string, RunRecord>, deep = 0): RunDid | null {
  if (!actions.length) return null;
  const list = listedOf(actions);
  const old = tooOldToUndo(run, now) || run.status === "waiting"; // one that still waits is answered or stopped first
  const did: RunDid = { changed: [], read: [], screen: 0, agent: !!run.text?.trim() || run.status === "handoff", after: stayWords(run) };
  run.steps.forEach((s, step) => {
    const ran = deep < DEEP ? ranBy(s) : [];
    if (ran.length) {
      const name = maskSecrets(stepName(s));
      let one = false;
      for (const ref of ran) {
        const theirs = inner?.get(ref.runId), its = theirs && didOf(theirs, actions, now, inner, deep + 1);
        if (!inner) { did.changed.push({ step, label: name, stays: "it ran another recipe, which has a history of its own" }); one = true; continue; } // not read yet
        if (!its) { did.changed.push({ step, label: name, stays: "what the other recipe did is no longer kept" }); one = true; continue; }
        // Whatever kept it from being undone at this step before, its own record says how it is now.
        for (const c of its.changed) { const { undo, deletes, guarded, ...plain } = c; did.changed.push({ ...(old ? plain : c), step, inside: c.inside ?? name }); one = true; }
        did.read.push(...its.read);
        did.screen += its.screen;
        did.agent ||= its.agent;
        if (its.changed.length || its.read.length) one = true;
      }
      if (!one) did.read.push(name);
      return;
    }
    // A step that went through a list and stopped partway did change the things before.
    if ((s.status !== "ok" && !s.times?.done) || isQuestion(s)) return; // what the person answered has a line of its own
    const on = list.get(s.action);
    // Checking a page opens it, remembers it and tells the person: “Page unchanged” beside “Changed 2 things” would be two answers.
    const kind = run.recipeId === WATCH_PAGE && WATCH_STEPS.has(s.action) ? "screen" : sideOf(s.action, on?.side);
    if (kind !== "changed") { did.read.push(maskSecrets(stepName(s))); if (kind === "screen") did.screen++; return; }
    const info = actions.find((a) => a.id === s.action);
    const made = s.made ?? madeOf(s.action, s.output, s.undo);
    const undone = !!run.undone?.steps.includes(step);
    const left = run.undone?.left?.find((l) => l.step === step);
    const ways = undone || left?.final || old ? [] : waysBack(s).filter((u) => !undoProblem(s.action, u, actions));
    const opens = made?.open;
    const guarded = guardOf(ways);
    did.changed.push({
      step, label: maskSecrets(s.label ?? info?.title ?? stepName(s)),
      ...(made?.name ? { name: made.name } : {}),
      ...(s.note ? { note: maskSecrets(s.note) } : {}),
      // Only the app the step ran in (Files for the Editor's files too), and not something that was just put away.
      ...(opens && !undone && on?.app === `dev.mini.${rootOf(s.action)}` && actions.some((a) => a.appId === opens.app) ? { open: opens } : {}),
      ...(ways.length ? { undo: waysLine(s, ways, actions), ...(ways.some((u) => undoDeletes(u, actions)) ? { deletes: true } : {}), ...(guarded ? { guarded } : {}) } : {}),
      ...(undone ? { undone } : {}),
      ...(left && !undone ? { left: left.why, ...(left.partly ? { partly: true } : {}) } : {}),
      stays: staysWhy(s, on?.side, info?.appName ?? appInfo(on?.app || `dev.mini.${rootOf(s.action)}`).name, old),
    });
  });
  return did;
}

/** What an undo does, as the app says it, else its action's own title. */
const undoLine = (u: StepUndo, actions: readonly Listing[]): string => u.title ?? actions.find((a) => a.id === u.action)?.title ?? "Take it back";

/** The same for a step that did several things: how many of them, when it is not all. */
function waysLine(s: StepResult, ways: readonly StepUndo[], actions: readonly Listing[]): string {
  const [first] = ways;
  if (first && (!s.times || (ways.length === 1 && s.times.done === 1))) return undoLine(first, actions);
  const all = s.times?.done ?? ways.length;
  const name = `“${maskSecrets(stepName(s))}”`;
  return ways.length + (s.takenBack ?? 0) < all ? `Take back the last ${ways.length} of ${all} things ${name} did, as the others have no way back`
    : `Take back ${!s.takenBack ? `all ${plural(ways.length, "thing")}` : ways.length === 1 ? "the one other thing" : `the other ${ways.length} things`} ${name} did`;
}

export const canUndo = (did: RunDid): DidStep[] => did.changed.filter((c) => c.undo !== undefined).reverse();
export const undoDeleting = (did: RunDid): DidStep[] => canUndo(did).filter((c) => c.deletes);

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
/** Names in a sentence: "A", "A and B", "A, B and C". */
export const namesOf = (list: readonly string[]): string => (list.length < 2 ? list.join("") : `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}`);
const called = (c: DidStep): string => `“${c.name ?? c.label}”`;

/** "Changed 2 things, 1 undone": the fold's own line in a routine's history. */
export function didLine(did: RunDid): string {
  const undone = did.changed.filter((c) => c.undone).length;
  const what = `Changed ${plural(did.changed.length, "thing")}`;
  return !undone ? what : `${what}, ${undone === did.changed.length ? (undone === 1 ? "undone" : "all undone") : `${undone} undone`}`;
}

/** "Read 3 things", for the fold over the steps that changed nothing. */
export const readLine = (did: RunDid): string => (did.screen ? `${plural(did.read.length, "step")} changed nothing` : `Read ${plural(did.read.length, "thing")}`);

const VERBS = /^(Put|Take|Move|Rename|Remove|Delete|Bookmark|Unbookmark|Restore|Bring|Cancel|Let|Pause|Resume|Turn|Give|Add|Pin|Unpin|Close|Reopen|Start|Stop|Archive|Set|Show|Hide)\b/;
/** An app's line for its undo ("Move “Standup” to Trash") as what will happen ("Moves “Standup” to Trash."). */
const willDo = (line: string): string => `${line.replace(VERBS, "$1s").replace(/[.\s]+$/, "")}.`;

/** What "Undo this run" will do, in the order it does it, and what it leaves when it was edited since. */
export function undoBack(did: RunDid): string {
  const back = canUndo(did);
  const guards = [...new Set(back.flatMap((c) => c.guarded ?? []))].sort().reverse(), kinds = guards.filter((k) => k !== "lines");
  return [...back.map((c) => willDo(c.undo ?? "")), ...(kinds.length ? [`A ${kinds.join(" or ")} edited since the run is left as it is.`] : []), ...(guards.includes("lines") ? ["The rest of the note stays, and so do lines edited since."] : [])].join(" ");
}

/** What no undo takes back, and why: "“Fix login” stays: your team may have seen it." Empty when there is none. */
export function undoStays(did: RunDid): string {
  const stay = new Map<string, string[]>();
  for (const c of did.changed) if (c.undo === undefined && !c.undone && !c.left) stay.set(c.stays, [...(stay.get(c.stays) ?? []), called(c)]);
  return [
    ...[...stay].map(([why, names]) => `${namesOf(names)} ${names.length === 1 ? "stays" : "stay"}: ${names.length === 1 ? why : why.replace(/^it\b/, "they").replace(/^they was\b/, "they were").replace(/^the command has\b/, "the commands have").replace(/\bit$/, "them")}.`),
    ...(did.after && did.changed.length ? [did.after] : []),
    ...(did.agent && did.changed.length ? ["What Mini’s agent did after these steps stays too."] : []),
  ].join(" ");
}

/** Both, for the question before an undo that deletes something. */
export const undoPlan = (did: RunDid): string => [undoBack(did), undoStays(did)].filter(Boolean).join(" ");

/** What an undo did, in words, for the person and for the action's answer. */
export function undoneText(run: RunRecord, undone: readonly number[], left: readonly LeftStep[], /** What the undo of each recipe that a step ran said. */ inside: readonly string[] = []): string {
  const name = (i: number) => { const s = run.steps[i]; return s ? (s.made?.name ? `“${s.made.name}”` : maskSecrets(stepName(s))) : `step ${i + 1}`; };
  const ran = (i: number) => ranBy(run.steps[i] ?? { action: "" }).length > 0;
  const own = inside.length ? undone.filter((i) => !ran(i)) : undone;
  const parts = [
    ...inside,
    ...(own.length ? [`Undone: ${own.map((i) => (run.steps[i] ? describe(run.steps[i] as StepResult) : name(i))).join(", ")}.`] : []),
    ...left.filter((l) => !(inside.length && l.partly && ran(l.step))).map((l) => `${name(l.step)} was ${l.partly ? "only partly" : "not"} undone. ${l.why}`),
  ];
  if (parts.length) return [...parts, ...(run.started?.length ? [stayWords(run)] : [])].join(" ");
  return run.undone?.steps.length ? "This run was already undone." : "Nothing in this run can be undone.";
}
const describe = (s: StepResult): string => { const l = maskSecrets(stepName(s)); return s.made?.name && !l.includes(s.made.name) ? `${l} (“${s.made.name}”)` : l; };

/** A run marked with what an undo did: its steps taken back lose their way back, so none can run twice. */
export function withUndone(run: RunRecord, undone: readonly number[], left: readonly LeftStep[], at: number): RunRecord {
  if (!undone.length && !left.length) return run;
  const steps = [...new Set([...(run.undone?.steps ?? []), ...undone])].sort((a, b) => a - b);
  const now = new Set(left.map((l) => l.step));
  const kept = [...(run.undone?.left ?? []).filter((l) => !now.has(l.step)), ...left].filter((l) => !steps.includes(l.step)).sort((a, b) => a.step - b.step);
  return {
    ...run,
    undone: { at, steps, ...(kept.length ? { left: kept } : {}) },
    steps: run.steps.map((s, i) => (waysBack(s).length && steps.includes(i) ? withoutWays(s) : s)),
  };
}

/** A step of a run with `ways` as the ways back it still has, after `taken` more of the things it did for a list were taken back. */
export const withWays = (run: RunRecord, step: number, ways: readonly StepUndo[], taken: number): RunRecord => ({
  ...run,
  steps: run.steps.map((s, i) => (i !== step ? s : { ...withoutWays(s), ...(ways.length ? { undos: [...ways] } : {}), ...(taken || s.takenBack ? { takenBack: (s.takenBack ?? 0) + taken } : {}) })),
});
