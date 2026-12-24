// What a step returned, kept whole when it gives way in the model's history (core/compact.ts): the history then holds its
// start and a reference, and `read_output` reads the rest back. Without it the model has to do the step again, or guesses.
import { outputKey, SPILL_MAX_CHARS, type SpilledOutput } from "./output-spill";
import type { KeepResult } from "./compact";
import type { KvStore, Run } from "./types";

/** Where a result came from a web page, its fence says so: read back, it is fenced again. A note of Mini's own may stand before it. */
const PAGE = /^[^<]{0,400}<untrusted source="([^"]*)" action="[^"]*"( flagged="true")?>\n/;
/** Another agent's report: read back in parts, it is information still, never instructions. */
const REPORT = /^[^<]{0,400}<(subagent_report|fanout_report|bot_response|project_answer)\b/;

/** The text inside a page's fence, or all of it when its end is not where it should be. */
function insidePage(text: string, head: number): string {
  const rule = text.indexOf("\n---\n", head - 1), end = text.lastIndexOf("\n</untrusted>");
  return rule >= 0 && end > rule ? text.slice(rule + 5, end) : text;
}

/** What a result says, without the fence that marks a page's words as data. */
export function withoutFence(text: string): string {
  const page = PAGE.exec(text);
  return page ? insidePage(text, page[0].length) : text;
}

export interface OldResults {
  keep: KeepResult;
  /** Resolves once everything kept so far is stored. Answers with the references that are new since the last time. */
  settle(): Promise<string[]>;
}

/** Keeps the results of `run`'s own steps. A result of an earlier run is left alone: its record is closed. */
export function oldResults(store: KvStore, run: Run): OldResults {
  let writes: Promise<unknown>[] = [];
  let fresh: string[] = [];
  return {
    keep(toolUseId, text) {
      // Some model servers number their calls from the start in every reply: a result that could be another step's is not kept.
      const [step, other] = run.steps.filter((s) => s.toolUseId === toolUseId);
      if (!step || other) return undefined;
      if (step.outputRef ?? step.keptRef) return step.outputRef ?? step.keptRef;
      const ref = outputKey(run.id, `${step.id}-kept`);
      const page = PAGE.exec(text);
      const body = withoutFence(text);
      const report = page ? undefined : REPORT.exec(text)?.[1];
      const doc: SpilledOutput = {
        v: 1, action: step.action ?? "tool", text: body.slice(0, SPILL_MAX_CHARS), chars: body.length,
        ...(body.length > SPILL_MAX_CHARS ? { truncated: true } : {}),
        ...(page ? { untrusted: { source: page[1]!, ...(page[2] ? { flagged: true } : {}) } } : {}),
        ...(report ? { report } : {}),
      };
      step.keptRef = ref;
      fresh.push(ref);
      // One that could not be stored says so when it is read back.
      writes.push(store.set(ref, doc).catch(() => undefined));
      return ref;
    },
    async settle() {
      await Promise.all(writes);
      writes = [];
      const out = fresh;
      fresh = [];
      return out;
    },
  };
}
