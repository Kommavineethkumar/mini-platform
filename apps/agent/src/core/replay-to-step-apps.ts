// Replay (labs, app setting `labsReplay`): "Rewind to here" at a step, through the apps too. The hub's Replay drags back
// through the run and watches "files, notes, mail and calendar return"; it "needs one timeline and an inverse per action
// class". Rewind files to here (core/replay-to-step.ts) puts back the files later steps changed, and Take back this step
// (core/replay-inverse.ts) takes back one step with no kept copy through the app's own way back. This joins the two:
// every later step whose app named its own way back is offered with the files, each with its own box, and taken back
// newest first, so a note made and then trashed comes out of Trash before it goes back in.
//
// The same limits as one step's take-back apply to each: only the app's own action as its answer named it, checked
// against the catalog (same app, nothing that sends data out of Mini), through the host's usual path so a rule that asks
// still asks. The check only reads. A run stops at the first step that is not done (refused, or waiting for an OK in
// Requests) and leaves the earlier steps as they are, because an earlier step's way back may rely on the later one
// having gone back first. Undo runs each app's own way back from its take-back, in the reverse order, and stops the same way.
import { replayTurns, type ReplayTurn } from "./replay";
import { runInverse, stepInverseScope, wayBack, type StepInverse } from "./replay-inverse";
import type { RewindToStep } from "./replay-to-step";
import { worldSteps } from "./replay-world";
import type { AgentPlatform, Conversation, Run } from "./types";
import type { UndoHint } from "./undo-hint";

/** A later step its app can take back, checked. */
export interface AppTakeBack {
  /** `WorldStep.id`. */
  id: string;
  title: string;
  turn: number;
  scope: StepInverse;
}

/** A later step that looked as if its app could take it back, but the check said no. */
export interface AppTakeBackRefused {
  id: string;
  title: string;
  turn: number;
  reason: string;
}

/** The check: what can go back through the apps, newest step first (the order they run), and what can't. */
export interface AppTakeBackCheck {
  ready: AppTakeBack[];
  refused: AppTakeBackRefused[];
}

/** One step taken back, with the app's own way back from that (its Undo), when it named one. */
export interface AppTakeBackDone {
  id: string;
  title: string;
  turn: number;
  scope: StepInverse;
  again: UndoHint | null;
  unchanged: boolean;
}

/** Where a run of take-backs or undos stopped, and why. */
export interface AppStop {
  id: string;
  title: string;
  turn: number;
  /** "pending": waiting for the person's OK in Requests; "refused": the app or Mini said no. */
  why: "pending" | "refused";
  reason: string;
}

export interface AppTakeBackRun {
  /** In the order they ran (newest step first). */
  done: AppTakeBackDone[];
  stopped?: AppStop;
  /** With `goOn`: steps their app refused, each with why; the ones that did not hang on them went ahead. */
  refused?: AppStop[];
  /** Steps not reached because the run stopped first, or (with `goOn`) because they hang on a refused one. */
  left: { id: string; title: string; turn: number }[];
}

export interface AppUndoRun {
  /** In the order they ran (the reverse of the take-backs). */
  undone: { id: string; title: string; turn: number; appName: string }[];
  stopped?: AppStop;
  /** Steps whose app gave no way to put the take-back back, and steps not reached because the run stopped first. */
  left: { id: string; title: string; turn: number; reason: string }[];
}

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The ids, names and paths a way back names: what it touches. Times, versions and yes or no are left out. */
function touches(hint: Pick<UndoHint, "input">): string[] {
  const out: string[] = [];
  const walk = (v: unknown, key = "") => {
    if (typeof v === "string") { if (v.trim() && !/^expected|hash|revision/i.test(key)) out.push(v); }
    else if (Array.isArray(v)) for (const x of v) walk(x, key);
    else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) walk(x, k);
  };
  walk(hint.input);
  return out;
}

/**
 * Whether two ways back may touch the same thing: the same id or path, one inside the other's folder, or one's bare name
 * at the end of the other's path (a rename). In doubt it says yes, and the older step is left alone.
 */
export function mayTouchSame(a: Pick<UndoHint, "input">, b: Pick<UndoHint, "input">): boolean {
  const near = (x: string, y: string) => x === y || y.startsWith(`${x}/`) || y.endsWith(`/${x}`);
  const theirs = touches(b);
  return touches(a).some((x) => theirs.some((y) => near(x, y) || near(y, x)));
}

/**
 * Check every later step of `scope` whose app named its own way back: the kept answer read again and the way back looked
 * up in the catalog. Reads the kept answers and the action list only; changes nothing.
 */
export async function checkAppTakeBacks(
  p: Pick<AgentPlatform, "store" | "listTools">,
  conv: Conversation,
  runs: Readonly<Record<string, Run | undefined>>,
  scope: Pick<RewindToStep, "inverseIds">,
  turns: readonly ReplayTurn[] = replayTurns(conv),
): Promise<AppTakeBackCheck> {
  const ready: AppTakeBack[] = [];
  const refused: AppTakeBackRefused[] = [];
  const all = scope.inverseIds.length ? worldSteps(conv, runs, turns) : [];
  // One read of the action list for the whole check.
  let tools: ReturnType<AgentPlatform["listTools"]> | undefined;
  const once = { store: p.store, listTools: () => (tools ??= p.listTools()) };
  for (const id of scope.inverseIds) {
    let r: Awaited<ReturnType<typeof stepInverseScope>>;
    try {
      r = await stepInverseScope(once, conv, runs, id, turns);
    } catch (e) {
      r = { ok: false, reason: `Mini could not check it: ${errText(e)}` };
    }
    if (r.ok) ready.push({ id, title: r.scope.step.title, turn: r.scope.step.turn, scope: r.scope });
    else {
      const s = all.find((x) => x.id === id);
      refused.push({ id, title: s?.title ?? "A step", turn: s?.turn ?? 0, reason: r.reason });
    }
  }
  return { ready: ready.reverse(), refused };
}

/**
 * Take back the picked steps (`items`, newest first, from `checkAppTakeBacks`), each once through its app's own action.
 * `stop` is asked before each one and may give a reason to stop (a run started, the lab went off, the chat closed).
 * Stops at the first step that is not done; the steps after it in `items` are left as they are. With `goOn`, a step its app
 * refused (it changed since, say) stops only the older steps that may touch the same thing (`mayTouchSame`); one waiting
 * for an OK still stops them all.
 */
export async function runAppTakeBacks(
  p: Pick<AgentPlatform, "invoke">,
  conv: Conversation,
  items: readonly AppTakeBack[],
  stop: () => string | undefined = () => undefined,
  goOn = false,
): Promise<AppTakeBackRun> {
  const out: AppTakeBackRun = { done: [], left: [] };
  const no: AppTakeBack[] = [];
  for (const [i, it] of items.entries()) {
    if (no.some((r) => mayTouchSame(r.scope.hint, it.scope.hint))) { no.push(it); out.left.push({ id: it.id, title: it.title, turn: it.turn }); continue; }
    const halt = stop();
    const o = halt ? { status: "refused" as const, reason: halt } : await runInverse(p, conv, it.scope, it.scope.hint, "take-back");
    if (o.status === "done") {
      out.done.push({ id: it.id, title: it.title, turn: it.turn, scope: it.scope, again: o.again, unchanged: o.unchanged });
      continue;
    }
    const at: AppStop = { id: it.id, title: it.title, turn: it.turn, why: o.status, reason: o.status === "pending" ? "Waiting for your OK in Requests." : o.reason };
    if (goOn && !halt && o.status === "refused") { no.push(it); (out.refused ??= []).push(at); continue; }
    out.stopped = at;
    out.left.push(...items.slice(i + 1).map((x) => ({ id: x.id, title: x.title, turn: x.turn })));
    break;
  }
  return out;
}

/**
 * Undo take-backs (`done`, as `runAppTakeBacks` answered them): the last one taken back is put back first, each through
 * its app's own way back from the take-back, checked against the catalog again first. A step whose app gave no way back
 * is named and passed over. Stops at the first that is not done.
 */
export async function undoAppTakeBacks(
  p: Pick<AgentPlatform, "invoke" | "listTools">,
  conv: Conversation,
  done: readonly AppTakeBackDone[],
  stop: () => string | undefined = () => undefined,
): Promise<AppUndoRun> {
  const out: AppUndoRun = { undone: [], left: [] };
  const order = [...done].reverse();
  for (const [i, d] of order.entries()) {
    if (!d.again) { out.left.push({ id: d.id, title: d.title, turn: d.turn, reason: `${d.scope.appName} gave no way to put it back.` }); continue; }
    const halt = stop();
    let o: Awaited<ReturnType<typeof runInverse>>;
    if (halt) o = { status: "refused", reason: halt };
    else {
      const ok = await wayBack(p, d.scope.hint.action, d.again, d.scope.appName);
      o = ok.ok ? await runInverse(p, conv, d.scope, d.again, "undo") : { status: "refused", reason: ok.reason };
    }
    if (o.status === "done") { out.undone.push({ id: d.id, title: d.title, turn: d.turn, appName: d.scope.appName }); continue; }
    out.stopped = { id: d.id, title: d.title, turn: d.turn, why: o.status, reason: o.status === "pending" ? "Waiting for your OK in Requests." : o.reason };
    for (const x of order.slice(i + 1)) out.left.push({ id: x.id, title: x.title, turn: x.turn, reason: "Not reached, because Undo stopped first." });
    break;
  }
  return out;
}
