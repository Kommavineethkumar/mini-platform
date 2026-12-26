import { act } from "preact/test-utils";

/** Folder actions live in the bar's More; file actions in the preview header's "More for <file>". */
const FILE_ROWS = new Set(["Find in this file", "Copy file name", "Rename file", "Create checkpoint", "Duplicate", "Copy to…", "Move to…", "Send to…", "Move to Trash"]);

/** A row of an open menu by its name (the menu is portalled to the overlay host, outside the app root). */
export function menuItem(text: string): HTMLButtonElement | null {
  return [...document.body.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')]
    .find((row) => (row.querySelector(".t")?.firstChild?.textContent ?? row.textContent ?? "").trim() === text) ?? null;
}

/** The More button: the bar's folder More (`"More"`) or the preview header's (`"file"`). */
export function moreButton(root: ParentNode, scope: "folder" | "file" = "folder"): HTMLButtonElement | null {
  return scope === "folder" ? root.querySelector<HTMLButtonElement>('[aria-label="More"]') : root.querySelector<HTMLButtonElement>('[aria-label^="More for "]');
}

/** Opens a More menu (no-op when it is already open). */
export async function openMore(root: ParentNode, scope: "folder" | "file" = "folder"): Promise<void> {
  const button = moreButton(root, scope);
  if (!button) throw new Error(`missing the ${scope} More button`);
  if (button.getAttribute("aria-expanded") !== "true") await act(() => { button.click(); });
}

/** Closes any open More menu without choosing a row. */
export async function closeMore(root: ParentNode): Promise<void> {
  for (const button of root.querySelectorAll<HTMLButtonElement>('[aria-haspopup="menu"][aria-expanded="true"]')) await act(() => { button.click(); });
}

const FOLDER_ROWS = new Set(["New folder", "Add files…", "Open checkpoints", "Rename folder", "Bookmark this folder", "Remove folder bookmark", "Sort by name", "Sort by date", "Sort by size", "Open Trash"]);

/**
 * A folder or file action by its name, at once: opens the More that holds it (closing the other) and returns the row,
 * or null when it is not offered. Call it outside an `act` callback, so the menu can render.
 */
export function moreRow(root: ParentNode, text: string): HTMLButtonElement | null {
  const open = menuItem(text);
  if (open) return open;
  const scope = FILE_ROWS.has(text) ? "file" : FOLDER_ROWS.has(text) ? "folder" : undefined;
  const button = scope && moreButton(root, scope);
  if (!button) return null;
  act(() => {
    for (const other of root.querySelectorAll<HTMLButtonElement>('[aria-haspopup="menu"][aria-expanded="true"]')) other.click();
  });
  act(() => { button.click(); });
  // The rarer rows wait behind "More…" in the same menu.
  if (!menuItem(text) && menuItem("More…")) act(() => { menuItem("More…")!.click(); });
  return menuItem(text);
}

/** `moreRow`, for code that awaits. */
export async function moreAction(root: ParentNode, text: string): Promise<HTMLButtonElement | null> {
  return moreRow(root, text);
}

/** Clicks a control found before the `act` starts (a menu row cannot render inside a running `act`). */
export function press(button: HTMLElement | null | undefined) {
  return act(() => { button?.click(); });
}
