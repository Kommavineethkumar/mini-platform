// "Tell me when Mini takes too much…": System Monitor only answers while somebody looks at it. Recipes has a ready-made recipe that
// asks `sysmon.check.v1` once a week and speaks only when Mini is over what the person allows. This hands it over filled in, as the
// `recipe.run` intent (CONTRACT § 3.8); nothing is saved and nothing runs until the person presses Save there. Pure.
import type { MetricsSnapshot } from "./types";

export const WATCH_INTENT = "recipe.run";
/** The recipe and its choices, as Recipes names them (apps/recipes/src/ready/tidy.ts, `mini-size`). */
export const WATCH_RECIPE = "mini-size";
export const DISK_CHOICES = [5, 10, 20, 50, 100] as const;
/** What Recipes starts with by itself. */
const USUAL_GB = 10;
/** Room to grow: a limit just above what Mini takes now would speak every week. */
const ROOM = 1.5;
const GB = 1024 ** 3;

/** The limit to start with: the usual one, or the next that leaves room over what Mini takes now. */
export function diskLimit(disk: Pick<MetricsSnapshot["disk"], "scannedAt" | "totalBytes">): number {
  const used = disk.scannedAt === null ? 0 : disk.totalBytes / GB;
  return DISK_CHOICES.find((gb) => gb >= USUAL_GB && gb >= used * ROOM) ?? DISK_CHOICES[DISK_CHOICES.length - 1] ?? USUAL_GB;
}

export function watchRequest(snap: Pick<MetricsSnapshot, "disk">): { intent: string; data: Record<string, unknown> } {
  return { intent: WATCH_INTENT, data: { kind: "recipe", title: "Tell me when Mini takes too much", recipeId: WATCH_RECIPE, inputs: { disk: `${diskLimit(snap.disk)} GB` }, routine: { onlyOne: true } } };
}
