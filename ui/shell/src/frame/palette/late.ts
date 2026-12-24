// What the launcher does not need to be drawn or to answer a key comes after it, in a file of its own (lateParts.ts), so the
// launcher itself is read sooner. It is fetched while the window is idle, before anybody can press for it. A press that is
// faster still leaves the list and the field as they are until the part is here, so nothing empty is ever shown.
import { signal } from "@preact/signals";
import { whenIdle } from "../../state/idle";

type LateParts = typeof import("./lateParts");
/** Null until the file is here. */
export const lateParts = signal<LateParts | null>(null);
let reading: Promise<void> | null = null;

/** Reads the parts once. Refused when the file cannot be read; the next call tries again. */
export function loadLateParts(): Promise<void> {
  reading ??= import("./lateParts").then((m) => { lateParts.value = m; }, (e) => { reading = null; throw e; });
  return reading;
}

// Tests press at once, where a person has the window idle first. Left out of the build.
if (import.meta.env.MODE === "test") await loadLateParts();
// The launcher itself is read while the window is idle (main.tsx), and these right after it.
else whenIdle(() => { loadLateParts().catch(() => { /* a press tries again, and says so */ }); });
