// The shell says only that "Undo" was pressed on a message, not on which one. Two parts of Schedule offer it: the screen, for a
// change made there, and the line typed in the Up next widget (askedEvent.ts). The one that spoke last is the one that is meant,
// so a press takes back one thing, never one of each.
type Whose = "screen" | "typed";
let whose: Whose = "screen";

export const undoOffered = (by: Whose): void => { whose = by; };
export const undoIs = (by: Whose): boolean => whose === by;
