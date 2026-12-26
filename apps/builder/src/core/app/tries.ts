// The worked example a new app's brief scripts (its TRY part, planread.ts `tryLines`), handed from the engine to the smoke
// run. The smoke run is called through the host's `smoke(html, signal)` callback (ui/usePreview.ts, the eval harness), which
// knows nothing of plans, so the engine arms the steps for the exact source it is about to smoke-run and `smokeDoc` picks
// them up for the first-launch run. Keyed by the whole source: steps never reach a different candidate.
// Pure: no DOM.
import type { TryStep } from "./planread";

const armed = new Map<string, readonly TryStep[]>();

/** Arms `steps` for `html` until the returned function is called. No steps: nothing is armed. */
export function armTries(html: string, steps: readonly TryStep[]): () => void {
  if (steps.length === 0) return () => undefined;
  armed.set(html, steps);
  return () => {
    if (armed.get(html) === steps) armed.delete(html);
  };
}

/** The steps armed for `html`, or none. */
export function armedTries(html: string): readonly TryStep[] {
  return armed.get(html) ?? [];
}
