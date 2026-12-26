// The keyboard on the board: all of it is one Tab stop. Up and Down go through a column (its menu, its cards, "Add a card"), Left and Right
// to the same place in the next one, Alt with Left or Right takes the card along.
export interface KeyActs { /** To the column before (-1) or after (1). */ move(row: number, by: number): void; menu(row: number, el: HTMLElement): void }

const stopsIn = (lane: Element): HTMLElement[] => [...lane.querySelectorAll<HTMLElement>("[data-stop]")];
const cardsIn = (lane: Element): HTMLElement[] => [...lane.querySelectorAll<HTMLElement>("[data-stop][data-row]")];

export function onKeys(e: KeyboardEvent, root: HTMLElement | null, a: KeyActs): void {
  const at = (e.target as Element).closest<HTMLElement>("[data-stop]"), lane = at?.closest<HTMLElement>("[data-lane]");
  if (e.defaultPrevented || e.ctrlKey || e.metaKey || !at || !lane || !root) return;
  const row = at.dataset.row === undefined ? -1 : Number(at.dataset.row), side = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0, up = e.key === "ArrowUp" ? -1 : e.key === "ArrowDown" ? 1 : 0;
  const done = (to?: HTMLElement): void => { e.preventDefault(); e.stopPropagation(); to?.focus(); };
  if (e.altKey) { if (side && row >= 0) { done(); a.move(row, side); } return; }
  if (e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey)) { if (row >= 0) { done(); a.menu(row, at); } return; }
  if (up) { const all = stopsIn(lane); done(all[all.indexOf(at) + up]); return; }
  if (e.key === "Home" || e.key === "End") { const all = cardsIn(lane); done(e.key === "Home" ? all[0] : all.at(-1)); return; }
  if (!side) return;
  const lanes = [...root.querySelectorAll<HTMLElement>("[data-lane]")], next = lanes[lanes.indexOf(lane) + side];
  if (!next) { done(); return; }
  const cards = cardsIn(next), stops = stopsIn(next), mine = row >= 0 ? cardsIn(lane).indexOf(at) : 0;
  // From a column's menu to the next one's menu, from a card to the card beside it.
  done(row < 0 && stopsIn(lane)[0] === at ? stops[0] : cards[Math.min(mine, cards.length - 1)] ?? stops.at(-1));
}
