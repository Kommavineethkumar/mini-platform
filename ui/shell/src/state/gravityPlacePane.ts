// Gravity, with Pins as places (lab `labs.gravity`; design hub sidebar.html#places, "Open app & split panes": "A pin opens in the
// focused pane, or in the pane that already shows its page"). A place an app keeps (a pinned note, file, PDF or chat) is a row
// with no `ownerInstance`, so going back to it used to show the app's first pane in the layout: with two Notes panes side by
// side, the place opened in the left one even when the right one was focused, or already showed that very note, and the note
// in the left pane was replaced. Now, with the lab on, the place opens in the pane that already shows it (Notes, the Editor, the
// Reader and the Agent say which pinned item their pane shows, `gravity.place`), else in the focused pane when it is that app's, else
// where it did before. Only on the person's press (a Places row, a pinned row or its "Back to …"); nothing opens, moves or
// closes by itself, and no pane is replaced that was not before. Kept in memory only, per frame, and dropped when the lab goes
// off or the frame reloads.
import { signal } from "@preact/signals";

/** The pinned item each app pane shows, by the pane's item id. Memory only. */
export const placePanes = signal<ReadonlyMap<string, { appId: string; id: string }>>(new Map());

/** Pane `itemId` of `appId` said which pinned item it shows (null: nothing pinned). */
export function placeShown(itemId: string, appId: string, id: string | null): void {
  const cur = placePanes.peek();
  const was = cur.get(itemId);
  if (id === null ? !was : was?.appId === appId && was.id === id) return;
  const next = new Map(cur);
  if (id === null) next.delete(itemId); else next.set(itemId, { appId, id });
  placePanes.value = next;
}

/** Forget what every pane said (the lab went off, or a test starts over). */
export function clearPlacePanes(): void {
  if (placePanes.peek().size) placePanes.value = new Map();
}

/** A pane that could take the place: an item of the layout, with whether it is on screen with a live frame. */
export interface PlacePaneCandidate { id: string; appId: string; viewId: string; onScreen: boolean }

/**
 * The pane a place opens in, or null to leave it as it was (the app's first pane, or a new one): the pane on screen that already
 * shows the item, else the focused pane when it is one of the app's main view on screen. Pure.
 */
export function paneForPlace(
  e: { appId: string; id: string },
  panes: readonly PlacePaneCandidate[],
  focusedId: string | null | undefined,
  mainView: string | undefined,
  shows: ReadonlyMap<string, { appId: string; id: string }> = placePanes.value,
): string | null {
  const mine = panes.filter((p) => p.appId === e.appId && p.onScreen && (!mainView || p.viewId === mainView));
  const showing = mine.find((p) => { const s = shows.get(p.id); return s?.appId === e.appId && s.id === e.id; });
  if (showing) return showing.id;
  return mine.find((p) => p.id === focusedId)?.id ?? null;
}
