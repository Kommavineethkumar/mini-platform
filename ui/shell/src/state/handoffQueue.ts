// What was handed to a view whose frame is still starting. Its `init` carries one set of params, so of two links pressed while the Browser
// opened only the last arrived, and the app that sent the first was told it had opened. The first goes in the `init`, the others follow it as
// they would have reached an open view, in the order they were sent. Pure: store.ts says what was handed over, AppFrame.tsx when a frame is there.

/** Far more than anybody presses while an app starts. What comes after that takes the place of the last. */
const MOST = 20;
const waiting = new Map<string, unknown[]>();
/** Params a frame has had. The pane may still hold them (a file it shows), and they are not handed over a second time. */
const had = new WeakSet<object>();
const isObject = (v: unknown): v is object => typeof v === "object" && v !== null;

/** `next` came for a view that has not started. `before` is what its pane held, when that was a hand-off (state/agentHandoff.ts `isHandoff`). */
export function waitFor(itemId: string, before: unknown, next: unknown): void {
  const line = waiting.get(itemId);
  if (line) { if (line.length >= MOST) line.pop(); line.push(next); }
  else if (isObject(before) && !had.has(before) && before !== next) waiting.set(itemId, [before, next]);
}
/** The params for a document's `init`: the first that waits, or what the pane holds. */
export const firstFor = (itemId: string, params: unknown): unknown => waiting.get(itemId)?.[0] ?? params;
/** The document has its `init`: everything after the first, once. */
export function restFor(itemId: string): unknown[] {
  const line = waiting.get(itemId);
  waiting.delete(itemId);
  return line?.slice(1) ?? [];
}
export function hasHad(params: unknown): void { if (isObject(params)) had.add(params); }
/** An earlier document of the view had these params, so the next one is told (`init.view.resume`) and does nothing twice. */
export const wasHad = (params: unknown): boolean => isObject(params) && had.has(params);
