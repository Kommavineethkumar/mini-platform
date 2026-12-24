// Settings › Labs, under Stain while it is on: Stain's own health check, one quiet line from the host's counts of the last
// 30 days (`GET /api/v1/trust/stain-stats`, kept only on this device, counts only). When vouches come fast or often the
// check may have become a habit, which the spec's kill criterion calls theatre, so a calm line says so.
import type { StainStats } from "@mini/types";
import { api } from "../../api/client";
import { useLoad } from "../common/hooks";

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/**
 * How long the median vouch took, in words. Whole seconds, never rounded up: the host warns under two seconds, so 1.9
 * seconds must not read as "2 seconds" beside that warning.
 */
export function vouchSpeedWords(ms: number): string {
  if (ms < 1000) return "under a second";
  return plural(Math.floor(ms / 1000), "second", "seconds");
}

/** The lines shown under the Stain lab for these counts: the summary, then the warning when it reads as theatre. */
export function stainHealthLines(s: StainStats): string[] {
  if (s.stained === 0) return ["No request has tried to send web text yet."];
  let line = `Last ${s.days} days: ${plural(s.stained, "request", "requests")} to send web text, ${s.vouched} you said were fine.`;
  if (typeof s.medianVouchMs === "number") line += ` A typical answer took ${vouchSpeedWords(s.medianVouchMs)}.`;
  const out = [line];
  if (s.theatre) out.push("Your answers are coming fast or often, so the check may have become a habit.");
  return out;
}

export function StainHealth() {
  const load = useLoad(() => api.stainStats().catch(() => null), []);
  const stats = load.data;
  if (!stats) return null;
  const [summary, warning] = stainHealthLines(stats);
  return (
    <div class="set-help" role="note" aria-label="Requests to send web text" data-stain-health>
      <div>{summary}</div>
      {warning && <div data-stain-theatre>{warning}</div>}
    </div>
  );
}
