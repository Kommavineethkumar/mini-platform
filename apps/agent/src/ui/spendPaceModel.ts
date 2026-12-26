// Labs: Where today's spending is heading (app setting `labsSpendPace`, off by default; Settings › Labs;
// docs/design/agent-spend-pace.md). From affectUI's spend forecast: under today's background AI spend line, a sentence and a
// thin bar say where the day is heading at the pace so far, against the daily limit. Pure: no storage, no model, nothing sent.
import { money } from "./backgroundWords";

export const SPEND_PACE_SETTING = "labsSpendPace";
/** The lab's switch as the app's settings carry it. */
export const spendPaceOn = (settings: Record<string, unknown> | null | undefined): boolean => settings?.[SPEND_PACE_SETTING] === true;

/** Before this share of the day has passed, the pace is too young to mean anything (an hour). */
export const PACE_MIN_SHARE = 1 / 24;

export type SpendPace =
  /** At this pace the day ends under the limit, at about `endUsd`. */
  | { kind: "under"; usedUsd: number; capUsd: number; endUsd: number }
  /** At this pace the limit is reached at `at`, before the day ends. */
  | { kind: "cap"; usedUsd: number; capUsd: number; at: Date };

const DAY_MS = 24 * 60 * 60 * 1000;

/** The share of the local day that has passed at `now`, 0 to 1. */
export function dayShare(now: Date): number {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime();
  const len = end - start > 0 ? end - start : DAY_MS; // a day that a clock change made 23 or 25 hours long is still measured as it is
  return Math.min(1, Math.max(0, (now.getTime() - start) / len));
}

/**
 * Where today is heading, from what was spent so far and how much of the day has passed. Null when there is nothing honest to
 * say: no limit, nothing spent yet, the spend unknown, the limit already reached (the spend line says so), or under an hour in.
 */
export function spendPace(usedUsd: number | undefined, capUsd: number, now: Date): SpendPace | null {
  if (!(capUsd > 0) || usedUsd === undefined || !(usedUsd > 0) || usedUsd >= capUsd) return null;
  const share = dayShare(now);
  if (share < PACE_MIN_SHARE || share >= 1) return null;
  const endUsd = usedUsd / share;
  if (endUsd < capUsd) return { kind: "under", usedUsd, capUsd, endUsd };
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  return { kind: "cap", usedUsd, capUsd, at: new Date(start + (now.getTime() - start) * (capUsd / usedUsd)) };
}

const clock = (d: Date): string => d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });

/** The sentence under the spend line. */
export function paceWords(p: SpendPace): string {
  return p.kind === "under"
    ? `At today's pace, about ${money(p.endUsd)} by midnight, under the ${money(p.capUsd)} limit.`
    : `At today's pace, it reaches the ${money(p.capUsd)} limit around ${clock(p.at)}, and background AI then waits until tomorrow.`;
}

/** The bar's two parts as shares of the limit, 0 to 1: what was spent, and what the rest of the day adds at this pace. */
export function paceBar(p: SpendPace): { spent: number; ahead: number } {
  const spent = Math.min(1, p.usedUsd / p.capUsd);
  const end = p.kind === "under" ? Math.min(1, p.endUsd / p.capUsd) : 1;
  return { spent, ahead: Math.max(0, end - spent) };
}
