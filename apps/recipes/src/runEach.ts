// A step that goes through a list (`each`, stepEach.ts): the same step done once for each thing, one after the other, at most 50
// times in a run. Every call is the step's own call (worker.ts hands it in), so the host's rules and questions hold for each.
//
//   a failure   stops there, unless the step is to carry on without it: then the rest goes on, and the run says how many failed.
//               A no, from a rule or a person, always stops it.
//   Stop        is read before each thing; the ones done stay done, and say so.
//   time        a call starts only while there is room for one as slow as the last and for keeping the run's record.
//
// The run gets one result for the step. What each call answered is kept small; its way back is taken from the whole answer.
import { type StepResult, slimOutput } from "./core";
import { itemTitle, maskSecrets } from "./readable";
import { type StepUndo, knownRead, madeOf, undoHintOf, withoutHint } from "./runHints";
import { markOfThing } from "./eachRest";
import { MAX_EACH } from "./stepEach";

/** The most of one call's answer the step's result keeps, as JSON. */
const ANSWER_MAX = 600;
const NAMES = 3;
/** Left over for keeping the run's record and telling the person. */
const CLOSING_MS = 15_000;

/** What a step that goes through a list gives the steps after it. */
export interface EachOutput { count: number; done: number; failed?: number; items: unknown[] }

/** What a thing in a list is called: its title or name, its words, or its place in the list. */
export function nameOfItem(item: unknown, n: number): string {
  const said = typeof item === "string" || typeof item === "number" ? String(item)
    : itemTitle(item)?.title ?? (typeof (item as { text?: unknown } | null)?.text === "string" ? (item as { text: string }).text : "");
  const t = maskSecrets(said.slice(0, 400)).replace(/[\s\p{Cc}\p{Cf}]+/gu, " ").trim();
  return !t ? `number ${n}` : t.length > 60 ? `${t.slice(0, 59).trimEnd()}…` : t;
}
/** "a, b, c and 9 more". */
export function namesOfItems(names: readonly string[], total = names.length): string {
  const first = names.slice(0, NAMES);
  const more = total - first.length;
  if (more > 0) return `${first.join(", ")} and ${more} more`;
  return first.length < 2 ? first.join("") : `${first.slice(0, -1).join(", ")} and ${first[first.length - 1]}`;
}

export interface EachDeps {
  /** Do the step for one thing. */
  call: (item: unknown, n: number) => Promise<{ ok: true; output: unknown } | { ok: false; error: unknown; stopped?: boolean }>;
  /** The person pressed Stop. */
  stop: () => Promise<boolean>;
  deadline: number;
  /** Go on after a failure. */
  carry: boolean;
  /** Is this failure a no, which always stops the step? */
  refused: (error: unknown) => boolean;
  explain: (error: unknown) => string;
  /** Marks of what the runs it goes on from tried (eachRest.ts), which are not in the list any more. */
  seen?: readonly string[];
}

export interface EachRan {
  /** The result but for its name, how long it took and, when it failed, whether it was refused. */
  result: Omit<StepResult, "action" | "label" | "ms" | "status"> & { output: EachOutput };
  /** Things it did, which can't be told from `result.output.items` alone. */
  done: number;
  /** It stopped at a failure (or every one failed), with the error. */
  error?: unknown;
  stopped?: boolean;
  noTime?: boolean;
}

export async function runEach(action: string, list: readonly unknown[], d: EachDeps): Promise<EachRan> {
  const todo = list.slice(0, MAX_EACH);
  const items: unknown[] = [];
  const undos: StepUndo[] = [];
  const names: string[] = [];
  let open: { app: string; params: Record<string, string> } | undefined;
  let failed = 0, took = 0, firstBad = "", error: unknown, stopped = false, noTime = false, ended = false;
  for (const [i, item] of todo.entries()) {
    if (await d.stop()) { stopped = true; break; }
    const at = Date.now();
    if (at + took + CLOSING_MS > d.deadline) { noTime = true; break; }
    const r = await d.call(item, i + 1);
    took = Date.now() - at;
    if (r.ok) {
      items.push(slimOutput(withoutHint(r.output), ANSWER_MAX) ?? null);
      if (knownRead(action)) continue;
      const undo = undoHintOf(action, r.output);
      if (undo) undos.push(undo);
      const made = madeOf(action, r.output, undo);
      if (made?.name) names.push(made.name);
      open = made?.open;
      continue;
    }
    failed++;
    error ??= r.error;
    firstBad ||= `“${nameOfItem(item, i + 1)}”`;
    if (r.stopped) { stopped = true; break; }
    if (!d.carry || d.refused(r.error)) { error = r.error; firstBad = `“${nameOfItem(item, i + 1)}”`; ended = true; break; }
  }
  const of = list.length, done = items.length, left = of - todo.length;
  const tried = done + failed, did = `Did ${done} of ${of}`;
  const said = stopped ? [`${did}, then you stopped the run`]
    : noTime ? [`${did}, then there was no time left`]
    : ended ? [`${did}, then ${firstBad} failed`]
    : [did, ...(failed ? [`${failed} failed, first ${firstBad}: ${d.explain(error)}`.replace(/[.\s]+$/, "")] : []), ...(left > 0 ? [`${left} left out, because a step does at most ${MAX_EACH} in a run`] : [])];
  const stops = ended || (failed > 0 && !done && !stopped);
  return {
    result: {
      output: { count: of, done, ...(failed ? { failed } : {}), items },
      note: said.join(". "),
      times: { done, of, ...(failed ? { failed } : {}), ...(!ended && !stopped && of > tried ? { left: of - tried } : {}), seen: [...(d.seen ?? []), ...list.slice(0, tried).map(markOfThing)] },
      ...(undos.length ? { undos } : {}),
      ...(names.length ? { made: { name: namesOfItems(names.map((n) => n.split("/").pop() || n), done), ...(done === 1 && open ? { open } : {}) } } : {}),
    },
    done,
    ...(stops ? { error } : {}),
    ...(stopped ? { stopped } : {}),
    ...(noTime ? { noTime } : {}),
  };
}
