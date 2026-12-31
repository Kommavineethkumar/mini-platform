// What a screen reader is told about the open chat's run, one short sentence per event: it started, it runs a step, it
// waits for the person, it answered, finished, failed, stopped. The reply itself is never spoken as it is written, only
// whether it is there (a short one is said whole once it is complete). Pure: `RunAnnouncer` decides when to say it.
import type { Run, Step } from "../core/types";
import { childAskLine, shownRunStatus } from "./childRequests";
import type { FamilyView } from "./agents/family";
import { haltedSummary } from "./halted";
import { plainTextOf } from "./MessageMenu";
import { noAnswer, runFailure } from "./runFailure";
import { shownMasked, stepTitleMasked } from "./numbersShown";
import { numbersMasked } from "../core/stain-number";
import { askedOf } from "./waitingCard";

export interface RunSaid {
  /** Names the event: the same key is never said twice in a row. */
  key: string;
  text: string;
  /** "step": may be skipped when steps come fast. "live": said also when a chat is opened on it. "end": only when it was seen to happen. */
  kind: "step" | "live" | "end";
  /** The step whose card answers it, when the run waits on the person. */
  step?: string;
}

/** A finished reply up to this length is said whole; a longer one is only said to be there. */
export const SHORT_REPLY = 200;

const cut = (text: string, max = 160) => {
  const t = text.replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
};
const sentence = (text: string) => (/[.!?…]$/.test(text) ? text : `${text}.`);

/** Who needs the person and for what: "The agent needs your approval: Create a note." */
export function waitSaid(req: { name: string; step: Step }): string {
  const { step } = req;
  const what = step.ask ? numbersMasked(step.ask.prompt ?? "") : (stepTitleMasked(step).split(" · ")[0] ?? "");
  return sentence(what.trim() ? `${childAskLine(req)}: ${cut(what)}` : childAskLine(req));
}

/** Everything a run wrote after its last step: the answer, without the lines it wrote on the way. */
function answerOf(run: Run): string {
  let from = 0;
  run.segments.forEach((x, i) => { if (x.type === "step") from = i + 1; });
  return run.segments.slice(from).map((x) => (x.type === "text" ? x.text : "")).join("\n\n").trim();
}

export function runSaid(view: FamilyView, run: Run | undefined, name = "The agent", now = Date.now()): RunSaid | undefined {
  if (!run) return undefined;
  const id = run.id;
  const status = shownRunStatus(view, run, now) ?? run.status;
  if (status === "waiting") {
    const req = askedOf(view, run, name, now);
    return { key: `${id}:waiting:${req?.step.id ?? ""}`, text: req ? waitSaid(req) : `${name} is waiting for you.`, kind: "live", ...(req ? { step: req.step.id } : {}) };
  }
  if (status === "running") {
    if (run.paused) return { key: `${id}:paused`, text: `${name} is paused.`, kind: "live" };
    const step = [...run.steps].reverse().find((x) => x.kind === "tool" && x.status === "running");
    if (step) return { key: `${id}:step:${step.id}`, text: sentence(cut(stepTitleMasked(step))), kind: "step" };
    // Said once for each wait, without the seconds, which change all the time.
    if (run.modelWait) return { key: `${id}:model:${run.modelWait.since}`, text: `The model does not answer yet. ${name} keeps trying.`, kind: "live" };
    return { key: `${id}:working`, text: `${name} is working.`, kind: "live" };
  }
  const end = (text: string): RunSaid => ({ key: `${id}:${status}`, text, kind: "end" });
  const failure = status === "error" ? runFailure(run) : undefined;
  if (failure) return end(`${name} could not answer. ${failure.text}`);
  if (status === "error") return end(sentence(`${name === "The agent" ? "The run" : `${name}'s run`} failed: ${cut(run.error ?? "unknown error")}`));
  if (status === "interrupted") return end("The run was interrupted. You can resume it.");
  if (status === "stopped") return end(`The run stopped. ${haltedSummary(run, 0, shownMasked)?.lead ?? ""}`.trim());
  const answer = answerOf(run);
  return end(answer ? answerSaid(answer, name) : noAnswer(run) ?? `${name} finished.`);
}

/** That an answer is there: a short one in full, a long one (or one with code) by name only. */
export function answerSaid(answer: string, name: string): string {
  const plain = answer.length <= SHORT_REPLY * 2 ? plainTextOf(answer.replace(/\[([^\]\n]+)\]\([^)\s]+\)/g, "$1")).replace(/\s+/g, " ").trim() : "";
  return plain && plain.length <= SHORT_REPLY && !answer.includes("```") ? `${name} answered: ${plain}` : `${name} finished its answer.`;
}
