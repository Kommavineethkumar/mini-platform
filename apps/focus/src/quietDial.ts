// A calmer timer (Labs, Focus's own `labsQuietDial` setting, off by default). While a block runs the person chooses what the
// dial and the window title show: the full clock, minutes only, or the ring with no numbers. It changes only what is drawn;
// the block is timed as ever. Pure: QuietDialView.tsx draws it.

/** The `storage.kv` key, one choice per workspace on this device. */
export const FACE_KEY = "focus.timerFace";
export type Face = "full" | "minutes" | "ring";
export type QuietFace = Exclude<Face, "full">;
export const FACES: readonly { face: Face; name: string; says: string }[] = [
  { face: "full", name: "Full clock", says: "Minutes and seconds" },
  { face: "minutes", name: "Minutes only", says: "No seconds" },
  { face: "ring", name: "Ring only", says: "No numbers" },
];

export const parseFace = (v: unknown): Face => (v === "minutes" || v === "ring" ? v : "full");

/** How often a quiet dial moves. A minute holds a whole number of steps, so minutes change exactly when they should. */
export const STEP_S = 15;

/** The seconds left as a quiet dial draws them: up to the next whole step, and 0 only once the time is up. */
export const stepped = (seconds: number): number => Math.ceil(Math.max(0, seconds) / STEP_S) * STEP_S;

/** How a quiet timer stands. The last minute, a pause and the end are always said in words. */
export type Moment = "running" | "last" | "paused" | "up";
export function momentOf(seconds: number, paused: boolean): Moment {
  if (paused) return "paused";
  return seconds <= 0 ? "up" : seconds <= 60 ? "last" : "running";
}

export const minutesLeft = (seconds: number): number => Math.ceil(Math.max(0, seconds) / 60);

/** What the dial shows: a number or none, and the words under it. */
export function dialWords(face: QuietFace, seconds: number, paused: boolean): { number: string; words: string } {
  const at = momentOf(seconds, paused);
  const words = { running: "", last: "Last minute", paused: "Paused", up: "Time is up" }[at];
  if (face === "ring" || at === "up") return { number: "", words };
  return { number: String(minutesLeft(seconds)), words: words || "min left" };
}

/** The same for a screen reader, which always gets the minutes. */
export function spokenLeft(seconds: number, paused: boolean): string {
  const at = momentOf(seconds, paused);
  if (at === "up") return "Time is up";
  if (at === "last") return "Last minute";
  return `${paused ? "Paused, " : ""}${minutesLeft(seconds)} min left`;
}

/** The window title: minutes, or no number, and never the seconds. */
export function quietTitle(name: string, face: QuietFace, seconds: number, paused: boolean): string {
  const at = momentOf(seconds, paused);
  const lead = at === "last" ? "Last minute" : at === "up" ? "Time is up" : face === "minutes" ? `${minutesLeft(seconds)} min` : "";
  return [lead, name, paused ? "Paused" : ""].filter(Boolean).join(" · ");
}
