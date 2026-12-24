// Board's own Labs switches: boolean settings in manifest.json, all off by default and followed live (useBoardLabs.ts).

/** Walk the board: a stand-up run from the board (walk.ts, WalkBoard.tsx). */
export const WALK_LAB = "labsWalkBoard";

/** Whether one Labs switch is on in Board's settings. Anything but a plain `true` reads as off. */
export function boardLab(settings: unknown, key: string): boolean {
  return typeof settings === "object" && settings !== null && (settings as Record<string, unknown>)[key] === true;
}
