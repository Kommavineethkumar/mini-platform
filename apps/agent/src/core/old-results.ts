// What a step returned, kept whole when it gives way in the model's history (core/compact.ts): the history then holds its
// start and a reference, and `read_output` reads the rest back. Without it the model has to do the step again, or guesses.
import { outputKey, SPILL_MAX_CHARS, type SpilledOutput } from "./output-spill";
import type { KeepResult } from "./compact";
import type { KvStore, Run } from "./types";

/** Where a result came from a web page, its fence says so: read back, it is fenced again. */
const PAGE = /^<untrusted source="([^"]*)" action="[^"]*"( flagged="true")?>\n[\s\S]*?\n---\n([\s\S]*)\n<\/untrusted>/;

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
      const step = run.steps.find((s) => s.toolUseId === toolUseId);
      if (!step) return undefined;
      if (step.outputRef ?? step.keptRef) return step.outputRef ?? step.keptRef;
      const ref = outputKey(run.id, `${step.id}-kept`);
      const page = PAGE.exec(text);
      const body = page ? page[3]! : text;
      const doc: SpilledOutput = {
        v: 1, action: step.action ?? "tool", text: body.slice(0, SPILL_MAX_CHARS), chars: body.length,
        ...(body.length > SPILL_MAX_CHARS ? { truncated: true } : {}),
        ...(page ? { untrusted: { source: page[1]!, ...(page[2] ? { flagged: true } : {}) } } : {}),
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
