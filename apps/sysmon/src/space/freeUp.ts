// Clearing, step by step: count, clear, count again. What it answers as freed is the difference between the two counts, never the
// size that was promised. Nothing here decides to clear: the review step calls it after the person confirmed there.
import type { MetricsDisk } from "../core/types";
import { freedBetween } from "./model";

export type Step = "count" | "clear" | "again";
export const STEPS: readonly { id: Step; label: string }[] = [
  { id: "count", label: "Counting what is there" },
  { id: "clear", label: "Clearing what you ticked" },
  { id: "again", label: "Counting again" },
];

export interface Outcome {
  /** Null when Mini could not count again, so nobody knows yet. */
  freed: number | null;
  /** Browsers that were open, by id: their caches were kept. */
  skipped: string[];
  before: MetricsDisk;
  after: MetricsDisk | null;
}

export interface FreeUpDeps {
  /** Counts Mini's folders now and answers when that is done. */
  measure(): Promise<MetricsDisk>;
  clear(kinds?: string[]): Promise<{ skippedRunning: string[] }>;
  onStep(step: Step): void;
  wait?(ms: number): Promise<void>;
}

const TRIES = 4;

/** `kinds`: null clears all of it (an older Mini). A failed first count or clearing throws; a failed second count does not, as the clearing is done. */
export async function freeUp(shown: MetricsDisk, kinds: string[] | null, { measure, clear, onStep, wait = (ms) => new Promise((r) => setTimeout(r, ms)) }: FreeUpDeps): Promise<Outcome> {
  onStep("count");
  const counted = await measure();
  const before = counted.scannedAt && !counted.scanning ? counted : shown;
  onStep("clear");
  const { skippedRunning: skipped } = await clear(kinds ?? undefined);
  onStep("again");
  let after: MetricsDisk | null = null;
  for (let i = 0; i < TRIES && !after; i++) {
    if (i) await wait(700);
    try {
      const d = await measure();
      if (d.scannedAt && !d.scanning && d.scannedAt > (before.scannedAt ?? 0)) after = d;
    } catch { /* asked too often, or busy: once more, then say it is not known */ }
  }
  return { freed: after && freedBetween(before, after, kinds), skipped, before, after };
}
