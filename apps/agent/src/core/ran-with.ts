// The settings a run started with that change how it goes on, kept on the run (`Run.ranWith`) so that it can be run again
// later the way it was (core/run-recording.ts). Switches and counts only: never a word, a name or an address.
import type { Run, RunOptions } from "./types";

export interface RanWith {
  /** How many actions it was offered: from some number on it looks for its tools first (`PROGRESSIVE_TOOL_THRESHOLD`). */
  offered?: number;
  /** It could read and keep memory. */
  memory?: true;
  /** The notes memory put in front of it, by id. Their words stay in memory, so one that is forgotten is gone from here too. */
  notes?: string[];
  verify?: "remind" | "require";
  goOn?: true;
  typed?: true;
  /** The person wants a plan before a big job. */
  planFirst?: true;
  genUi?: true;
  liveUi?: true;
  compare?: true;
  stain?: true;
  helpersAtOnce?: number;
  /** Minutes east of UTC: it is in what the run is told of the time. */
  tz?: number;
}

export function ranWith(o: Partial<RunOptions>): RanWith {
  return {
    ...(o.verify === "remind" || o.verify === "require" ? { verify: o.verify } : {}), ...(o.goOn ? { goOn: true as const } : {}), ...(o.typed ? { typed: true as const } : {}), ...(o.planFirst ? { planFirst: true as const } : {}),
    ...(o.labsGenUi ? { genUi: true as const } : {}), ...(o.labsLiveUi ? { liveUi: true as const } : {}), ...(o.labsCompare ? { compare: true as const } : {}), ...(o.labsStain ? { stain: true as const } : {}),
    ...(o.fanoutConcurrency ? { helpersAtOnce: o.fanoutConcurrency } : {}), ...(o.tzOffsetMinutes ? { tz: o.tzOffsetMinutes } : {}),
  };
}

/** The same as options for a new run. */
export function optionsFrom(w: RanWith | undefined): Partial<RunOptions> {
  if (!w) return {};
  return {
    memory: !!w.memory, ...(w.verify ? { verify: w.verify } : {}), ...(w.goOn ? { goOn: true } : {}), ...(w.typed ? { typed: true } : {}), ...(w.planFirst ? { planFirst: true } : {}),
    ...(w.genUi ? { labsGenUi: true } : {}), ...(w.liveUi ? { labsLiveUi: true } : {}), ...(w.compare ? { labsCompare: true } : {}), ...(w.stain ? { labsStain: true } : {}),
    ...(w.helpersAtOnce ? { fanoutConcurrency: w.helpersAtOnce } : {}), ...(w.tz ? { tzOffsetMinutes: w.tz } : {}),
  };
}

/** The run's last model reply so far, by its step: where a message that came in, or a check that sent it back, belongs. */
export const lastReply = (run: Pick<Run, "steps">): string | undefined => run.steps.filter((s) => s.kind === "model" && s.action !== "compact" && s.action !== "customs").at(-1)?.id;
