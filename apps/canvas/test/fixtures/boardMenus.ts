// The board toolbar's menus, as a person reaches them: the More menu (and its "More…" rows), the shape picker and Arrange.
// The menus are kit pop-ups, drawn in the document's overlay, so rows are looked up in `document`.
import { act } from "preact/test-utils";

const settle = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };

/** The words of a menu row, without its muted sub words or its shortcut. */
export const rowLabel = (b: Element): string => {
  const t = b.querySelector(".t");
  if (!t) return (b.textContent ?? "").trim();
  return [...t.childNodes].filter((n) => !(n instanceof Element && n.classList.contains("mi-sub"))).map((n) => n.textContent).join("").trim();
};

/** The open menu with this name, if any. */
export const openMenu = (label: string): HTMLElement | null =>
  document.querySelector<HTMLElement>(`[role="menu"][aria-label="${label}"]`);

/** The rows of the open menu with this name. */
export const menuRows = (label: string): HTMLButtonElement[] =>
  [...(openMenu(label)?.querySelectorAll<HTMLButtonElement>('button[role="menuitem"]') ?? [])];

async function openFrom(root: ParentNode, opener: string, menu: string): Promise<void> {
  if (openMenu(menu)) return;
  const button = root.querySelector<HTMLButtonElement>(`.bar button[aria-label="${opener}"]`);
  if (!button) throw new Error(`no ${opener} button`);
  await act(async () => { button.click(); });
  await settle();
}

/** Opens the board's More menu, shows the rows behind "More…" when asked, and returns the row with these words. */
export async function moreRow(label: string, root: ParentNode = document): Promise<HTMLButtonElement | null> {
  await openFrom(root, "More", "More");
  let row = menuRows("More").find((b) => rowLabel(b) === label) ?? null;
  if (!row) {
    const fold = menuRows("More").find((b) => rowLabel(b) === "More…");
    if (fold) {
      await act(async () => { fold.click(); });
      row = menuRows("More").find((b) => rowLabel(b) === label) ?? null;
    }
  }
  if (!row) row = await zoomRow(label, root);
  return row;
}

/** The zoom menu (the zoom figure in the toolbar) and its row with these words, or null. Closes More first. */
export async function zoomRow(label: string, root: ParentNode = document): Promise<HTMLButtonElement | null> {
  const more = openMenu("More");
  if (more) { await act(async () => { more.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); }); await settle(); }
  if (!openMenu("Zoom")) {
    const button = root.querySelector<HTMLButtonElement>('.bar button[aria-label^="Zoom, now"]');
    if (!button) return null;
    await act(async () => { button.click(); });
    await settle();
  }
  return menuRows("Zoom").find((b) => rowLabel(b) === label) ?? null;
}

/** The More menu's row with these words, pressed. Throws when the row is not there. */
export async function boardAction(label: string, root: ParentNode = document): Promise<void> {
  const row = await moreRow(label, root);
  if (!row) throw new Error(`no "${label}" in More`);
  await act(async () => { row.click(); });
  await settle();
}

/** Whether the More menu offers this row now (the menu is closed again afterwards). */
export async function moreOffers(label: string, root: ParentNode = document): Promise<boolean> {
  const row = await moreRow(label, root);
  await closeMenus();
  return row !== null;
}

/** Closes any open menu the way a person does, with Escape. */
export async function closeMenus(): Promise<void> {
  for (const menu of document.querySelectorAll<HTMLElement>('[role="menu"]')) {
    await act(async () => { menu.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  }
  await settle();
}

/** Picks a shape tool from the shape picker. */
export async function pickShape(label: string, root: ParentNode = document): Promise<void> {
  await openFrom(root, "Pick a shape", "Shapes");
  const row = menuRows("Shapes").find((b) => rowLabel(b) === label);
  if (!row) throw new Error(`no ${label} shape`);
  await act(async () => { row.click(); });
  await settle();
}

/** Opens Arrange for the selection, shows the rows behind "More…" when asked, and returns the row with these words. */
export async function arrangeRow(label: string, root: ParentNode = document): Promise<HTMLButtonElement | null> {
  const found = () => menuRows("Arrange selected shapes").find((b) => rowLabel(b) === label) ?? null;
  await openFrom(root, "Arrange", "Arrange selected shapes");
  const fold = menuRows("Arrange selected shapes").find((b) => rowLabel(b) === "More…");
  if (!found() && fold) await act(async () => { fold.click(); });
  return found();
}

/**
 * What a person presses to reach a toolbar control that may have moved into a menu: a shape tool not on the tabs is a row
 * of the shape picker, anything else not on the bar is a row of More (or of the rows behind "More…"). Null when neither has it.
 */
export async function reach(label: string, root: ParentNode): Promise<HTMLButtonElement | null> {
  const picker = root.querySelector<HTMLButtonElement>('.bar button[aria-label="Pick a shape"]');
  if (picker) {
    await openFrom(root, "Pick a shape", "Shapes");
    const shape = menuRows("Shapes").find((b) => rowLabel(b) === label);
    if (shape) return shape;
    await closeMenus();
  }
  if (!root.querySelector('.bar button[aria-label="More"]')) return null;
  return moreRow(label, root);
}
