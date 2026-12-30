// The record actions as the worker of a packaged app puts them together (src/core/app/surfaces.ts), for tests that need no package.
import { repeatRules } from "@mini/types/recordRepeat";
import { ASKED_LIMITS, recordSums, recordUndo } from "../src/core/app/asked";
import { rowTaker } from "../src/core/app/bring";
import { kvRecordStore, numberKeeper, RECORD_LIMITS, recordActions, recordTools, type RecordWorkerConfig } from "../src/core/app/records";

export function askedActions(cfg: RecordWorkerConfig) {
  const tools = recordTools(RECORD_LIMITS, cfg.tables.some((t) => t.repeats) ? repeatRules() : null);
  return recordActions(cfg, tools, kvRecordStore, rowTaker, { sums: recordSums(tools, ASKED_LIMITS.groups), undo: recordUndo(cfg, tools, kvRecordStore, ASKED_LIMITS), numbers: numberKeeper(tools, cfg.numbers) });
}
