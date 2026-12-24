// Opening a note with the "Add to-dos to Board" sheet up: another app asks for it with the view params `{ noteId, board: true, at }`
// (Schedule, after a meeting, also when its note holds only decisions). The view opens the note and leaves the ask here; the
// editor's sheet (useBoardSend.tsx) takes it once the note is up and Board is known to be here. Without Board, or with nothing
// in the note to add, the note is all there is.

/** View params come back with a restored window: an ask this old opens the note and no sheet. */
const ASK_LASTS = 2 * 60_000;
/** How long the editor has to take it: the note is up and the apps are asked within a moment, or the person has moved on. */
const WAITS = 10_000;

export const boardAsked = (params: unknown, now: number): boolean => {
  const p = typeof params === "object" && params !== null ? params as { board?: unknown; at?: unknown } : {};
  return p.board === true && typeof p.at === "number" && Math.abs(now - p.at) <= ASK_LASTS;
};

let ask: { noteId: string; until: number } | null = null;
const heard = new Set<() => void>();
export function askBoard(noteId: string, now = Date.now()): void {
  ask = { noteId, until: now + WAITS };
  for (const tell of [...heard]) tell();
}
/** Called when an ask is left. Returns the unsubscribe. */
export const onBoardAsk = (tell: () => void): (() => void) => { heard.add(tell); return () => { heard.delete(tell); }; };
/** Whether the sheet was asked for this note. Taken once. */
export function takeBoardAsk(noteId: string, now = Date.now()): boolean {
  if (ask?.noteId !== noteId) return false;
  const still = now <= ask.until;
  ask = null;
  return still;
}
