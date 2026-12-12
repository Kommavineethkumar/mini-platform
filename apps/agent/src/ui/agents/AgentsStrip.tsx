// The strip above the composer: the sub-agents of the current run at a glance, and the way to the full list.
import type { Run } from "../../core/types";
import type { Controller, UiState } from "../controller";

/** Stub: filled in by the sub-agent viewer. Renders nothing when the run started no one. */
export function AgentsStrip(_props: { c: Controller; s: UiState; run: Run | undefined; onOpen?: (() => void) | undefined }) {
  return null;
}
