// "Run" stands on several places at once: a widget in the sidebar, the same one in the top bar, the menu bar, the recipe's own page.
// Pressed on two of them, or again on a card that has not caught up, it is meant once. A run the person starts holds a place while it
// goes, and a card says when it was made (`since`), so a run that began after that is the one its press was for.
import { definitionDigest } from "@mini/sdk/runs";
import type { RunRecord } from "./core";

/** Longer than any run can take: a place held longer was left by a Mini that stopped. */
export const PRESS_HELD_MS = 11 * 60_000;
export const pressKey = (recipeId: string, values: Record<string, string>): string =>
  `run-press:${recipeId}:${definitionDigest(JSON.stringify(Object.entries(values).sort(([a], [b]) => (a < b ? -1 : 1))))}`;

const twice = (message: string): Error => Object.assign(new Error(message), { code: "conflict" });
export const RUNNING_ALREADY = "It is running already.";
export const runningAlready = (): Error => twice(RUNNING_ALREADY);

/** Refuse a press on a card made before the last run began. No `since`: not pressed on a card. */
export function checkSince(since: unknown, runs: readonly RunRecord[] | null, recipeId?: string): void {
  if (typeof since !== "number" || !Number.isFinite(since)) return;
  if (runs?.some((r) => r.at > since && !r.missed && r.status !== "skipped" && (!recipeId || r.recipeId === recipeId))) throw twice("It ran a moment ago. Press again to run it once more.");
}
