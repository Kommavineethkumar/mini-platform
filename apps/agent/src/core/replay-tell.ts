// Replay (labs, app setting `labsReplay`): tell the agent what a step take-back changed. Take back this step, Rewind
// files to here and a take-back through an app leave the chat as it is, so the agent's history still says its edits and
// notes are there. Without a word, its next run works from a world that is no longer true. This adds a line to the
// chat's file notes (`Conversation.fileNotes`), which the next message carries once, ahead of what the person typed
// (core/loop.ts, `takeFileNotes`), as a rewind's put-back files already are.
//
// Only names go in: file paths, the step's title, its turn and its app. Never a file's text or an app's own words. An
// Undo that puts back exactly what the last line took back removes that line instead of adding another, so the agent is
// told nothing when nothing changed for it. Pure: it changes only the chat it is given.
import type { AppTakeBackDone } from "./replay-to-step-apps";
import { takeFileNotes } from "./rewind-files";
import type { Conversation } from "./types";

/** A step taken back, or put back, through its app. */
export interface ToldStep {
  title: string;
  turn: number;
  appName: string;
}

/** The step a take-back's files went back to: just before it (Take back this step) or right after it (Rewind files to here). */
export interface ToldWhere {
  kind: "before" | "after";
  title: string;
  turn: number;
}

/** The steps a run of take-backs changed through their apps: one whose app answered that nothing changed is left out. */
export function toldSteps(done: readonly AppTakeBackDone[] | undefined): ToldStep[] {
  return (done ?? []).filter((d) => !d.unchanged).map((d) => ({ title: d.title, turn: d.turn, appName: d.scope.appName }));
}

export type TellTakeBack =
  | { how: "back"; where?: ToldWhere; files?: readonly string[]; steps?: readonly ToldStep[] }
  | { how: "again"; files?: readonly string[]; steps?: readonly ToldStep[] };

/** As many lines as a rewind's notes keep (core/rewind-files.ts). */
const NOTE_LINES = 6;
const NAMED_FILES = 12;
const NAMED_STEPS = 6;
const TITLE_MAX = 60;
/** The start of every files line a step take-back adds, so its Undo can find it again. */
const FILES_BACK = "The person took back some of your changes from earlier in this chat; the chat itself was not cut.";
const STEPS_BACK = "The person took back these steps of yours through their apps:";

// biome-ignore lint/suspicious/noControlCharactersInRegex: the rule is about control characters
const UNSAFE = /[\u0000-\u001f\u007f-\u009f؜‎‏‪-‮⁦-⁩]/g;

/** A step's title as one short plain line, with its quotes made plain so the note's own quotes stay whole. */
function titleOf(t: string): string {
  const s = t.replace(UNSAFE, " ").replace(/[“”"]/g, "'").replace(/\s+/g, " ").trim() || "a step";
  const chars = [...s];
  return chars.length > TITLE_MAX ? `${chars.slice(0, TITLE_MAX - 1).join("").trimEnd()}…` : s;
}

/** The files, once each and in order, so a take-back and its Undo name the same set the same way. */
const fileSet = (files: readonly string[]) => [...new Set(files.map((f) => f.trim()).filter(Boolean))].sort();
const nameFiles = (paths: readonly string[]) => (paths.length > NAMED_FILES ? `${paths.slice(0, NAMED_FILES).join(", ")} and ${paths.length - NAMED_FILES} more` : paths.join(", "));

function nameSteps(steps: readonly ToldStep[]): string {
  const named = steps.slice(0, NAMED_STEPS).map((s) => `“${titleOf(s.title)}” in turn ${s.turn} (${titleOf(s.appName)})`);
  return steps.length > NAMED_STEPS ? `${named.join(", ")} and ${steps.length - NAMED_STEPS} more` : named.join(", ");
}

/** Steps once each, in the order given. */
function stepSet(steps: readonly ToldStep[]): ToldStep[] {
  const seen = new Set<string>();
  return steps.filter((s) => {
    const k = `${s.turn}\n${s.appName}\n${s.title}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

const stepsBackLine = (steps: readonly ToldStep[]) => `${STEPS_BACK} ${nameSteps(steps)}.`;

/** Add the lines for a take-back or its Undo to the chat's notes for the agent. Nothing is added when nothing changed. */
export function tellTakeBack(conv: Conversation, what: TellTakeBack): void {
  const files = fileSet(what.files ?? []);
  const steps = stepSet(what.steps ?? []);
  if (!files.length && !steps.length) return;
  const lines = [...(conv.fileNotes ?? [])];
  if (what.how === "back") {
    if (files.length) {
      const where = what.where ? ` These files are back to how they were ${what.where.kind === "before" ? "before" : "right after"} your step “${titleOf(what.where.title)}” in turn ${what.where.turn}:` : " These files are back to how they were before:";
      lines.push(`${FILES_BACK}${where} ${nameFiles(files)}.`);
    }
    if (steps.length) lines.push(stepsBackLine(steps));
  } else {
    // The reverse order of the take-back: its steps line was added last, so it is the first an Undo can take off.
    if (steps.length) {
      // Apps are undone the last one first, so the same steps can come the other way round.
      if ([steps, [...steps].reverse()].some((s) => lines[lines.length - 1] === stepsBackLine(s))) lines.pop();
      else lines.push(`The person undid a take-back. These steps are as you left them again: ${nameSteps(steps)}.`);
    }
    if (files.length) {
      const last = lines[lines.length - 1];
      if (last?.startsWith(FILES_BACK) && last.endsWith(`: ${nameFiles(files)}.`)) lines.pop();
      else lines.push(`The person undid a take-back. These files are as you left them again: ${nameFiles(files)}.`);
    }
  }
  const kept = lines.slice(-NOTE_LINES);
  if (kept.length) conv.fileNotes = kept;
  else delete conv.fileNotes;
}

/** The note the agent's next message would carry, exactly, without taking it off the chat; undefined when there is none. */
export function pendingTell(conv: Pick<Conversation, "fileNotes"> | undefined): string | undefined {
  if (!conv?.fileNotes?.length) return undefined;
  return takeFileNotes({ fileNotes: [...conv.fileNotes] } as Conversation);
}
