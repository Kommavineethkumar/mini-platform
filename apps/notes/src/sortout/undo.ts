// The one Undo of "Sort this out…": Mini's toast sends its press back to the app, and App.tsx asks here whether it was about this.
let last: (() => Promise<void>) | null = null;
export const keepSortUndo = (undo: () => Promise<void>): void => { last = undo; };
/** Another change with an Undo of its own was made since. */
export const forgetSortUndo = (): void => { last = null; };
/** Whether the Undo that was pressed was about this. Once. */
export function undoSorted(): boolean {
  const it = last;
  last = null;
  if (it) void it();
  return !!it;
}
