// Undo under a reply, for what the reply changed through apps. The copies a run keeps cover files and whole notes
// (core/rewind-files.ts); an event, a to-do or a button on the Dashboard goes back through its app's own action, as the
// app's answer named it (CONTRACT "Undo from the bar"), the way "Go back" takes it back (core/replay-to-step-apps.ts).
import { findCheckpointForItem } from "./branch";
import { staysDone, type Stay } from "./going-back";
import type { ReplayTurn } from "./replay";
import { appTakeBackable } from "./replay-turn-apps";
import { appName, worldSteps, type WorldStep } from "./replay-world";
import type { Conversation, Run, Step } from "./types";

/** The run by itself, as a turn: nothing else in the chat is looked at. */
export const turnOf = (run: Pick<Run, "id">): ReplayTurn => ({ itemId: "", index: 0, text: "", at: 0, runIds: [run.id] });

/** Steps of a list of changes the person said yes to together: its own card has the Undo for them (core/together.ts). */
const grouped = (run: Run) => new Set(run.steps.flatMap((s) => s.together?.changes.flatMap((c) => (c.stepId ? [c.stepId] : [])) ?? []));

/** The steps of this run that their apps can take back, oldest first. Pure. */
export function replyAppSteps(conv: Conversation, run: Run): WorldStep[] {
  if (!run.steps.some((s) => s.kind === "tool" && s.risk && s.risk !== "read")) return [];
  const own = grouped(run);
  return worldSteps(conv, { [run.id]: run }, [turnOf(run)]).filter((s) => appTakeBackable(s) && !own.has(s.stepId));
}

/** The apps where the person took something of this run back, by name. */
export function takenBackIn(run: Run): string[] {
  const own = grouped(run);
  return [...new Set(run.steps.filter((s: Step) => s.takenBack && s.kind === "tool" && s.action && !own.has(s.id)).map((s) => appName(s.action?.split(".")[0] ?? "")))];
}

/** What the run did that no Undo takes back, `going` (`WorldStep.id`) left out. */
export function replyStays(conv: Conversation, runs: Readonly<Record<string, Run | undefined>>, run: Run, going: ReadonlySet<string>): Stay[] {
  const own = grouped(run);
  const copied = (id: string) => new Set((findCheckpointForItem(conv, id)?.files ?? []).map((f) => f.action));
  return staysDone(runs, [run.id], copied, new Set([...going, ...[...own].map((id) => `${run.id}:${id}`)]));
}

/** "Schedule", "Notes and Schedule", "Notes, Schedule and Dashboard". */
export const listed = (names: readonly string[]): string => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);
