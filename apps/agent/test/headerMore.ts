// The chat header keeps the pages and the rarer tools as rows of its More menu (Chat.tsx `HeaderMore`). These helpers
// reach a row by the name its button had, the way a person does: open More, and open its "More…" row when the row is
// one of the rarer ones. Tasks, Bots and Shared chats are rows of the chat list while it is open, and of More while it is closed.
import { act } from "preact/test-utils";

const menu = () => document.querySelector<HTMLElement>('[role="menu"][aria-label="More"]');
const rows = () => [...(menu()?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? [])];
const named = (label: string) => rows().find((b) => b.textContent?.trim() === label);
const press = async (el: HTMLElement) => { await act(async () => { el.click(); await Promise.resolve(); }); };

/** The chat list's own row for a page (Tasks, Bots, Shared chats), while the list is open. */
export const placeRow = (label: string) => [...document.querySelectorAll<HTMLButtonElement>(".ag-place")].find((b) => b.querySelector(".ag-place-word")?.textContent === label);

/** Something made from the arrow beside New in the chat list ("New bot", "Import chats"). */
export async function makeFromList(label: string): Promise<void> {
  await press(document.querySelector<HTMLButtonElement>('.ag-start button[aria-label="More ways to start"]') as HTMLButtonElement);
  await press([...document.querySelectorAll<HTMLButtonElement>('[role="menu"][aria-label="More ways to start"] [role="menuitem"]')].find((b) => b.textContent?.trim() === label) as HTMLButtonElement);
}

/** The row named `label`: the chat list's, or the More menu's, with the menu left open; undefined when there is no such row. */
export async function moreRow(label: string): Promise<HTMLButtonElement | undefined> {
  const place = placeRow(label);
  if (place) return place;
  if (!menu()) {
    const more = document.querySelector<HTMLButtonElement>('header button[aria-label="More"]');
    if (!more) return undefined;
    await press(more);
  }
  if (named(label)) return named(label);
  const fold = named("More…");
  if (fold) await press(fold);
  return named(label);
}

/** Closes the More menu if it is open. */
export async function closeMore(): Promise<void> {
  const more = document.querySelector<HTMLButtonElement>('header button[aria-label="More"]');
  if (menu() && more) await press(more);
}

/** Whether the row named `label` is checked (its page or tool is open), then closes the menu; undefined when there is no row. */
export async function moreOn(label: string): Promise<boolean | undefined> {
  const row = await moreRow(label);
  const on = row ? ["true", "page"].includes(row.getAttribute("aria-current") ?? "") : undefined;
  await closeMore();
  return on;
}

/** Picks the More menu's row named `label`, as a click on the button it replaced did. Throws when there is none. */
export async function pickMore(label: string): Promise<void> {
  const row = await moreRow(label);
  if (!row) throw new Error(`no "${label}" row in the header's More menu`);
  await press(row);
}

/** A row's name: its words, without the shortcut shown at its end. */
export const rowName = (b: Element) => (b.querySelector(".t")?.textContent ?? b.textContent ?? "").trim();
/** The names of the rows of the header's More menu as it is open now (none while it is closed). */
export const headerMoreNames = () => rows().map(rowName);

/** The header's More button. */
export const headerMoreButton = (scope: ParentNode = document) => scope.querySelector<HTMLButtonElement>('header [aria-label="More"]');

/** Opens the header's More menu (if it is closed) and every row of it ("More…"). */
export async function openHeaderMore(scope: ParentNode = document): Promise<void> {
  const more = headerMoreButton(scope);
  if (!more) throw new Error("the header has no More button");
  if (more.getAttribute("aria-expanded") !== "true") await act(async () => { more.click(); });
  const rest = rows().find((b) => rowName(b) === "More…");
  if (rest) await act(async () => { rest.click(); });
}

/**
 * A header action by its name: the header's own button when it has one, else the row under More, with More (and
 * "More…") opened as needed. Undefined when it is not offered. Clicking it does what the header's button did.
 */
export async function headerAction(name: string, scope: ParentNode = document): Promise<HTMLButtonElement | undefined> {
  const own = [...scope.querySelectorAll<HTMLButtonElement>("header button")].find((b) => b.getAttribute("aria-label") === name);
  if (own) return own;
  const find = () => rows().find((b) => rowName(b) === name);
  if (!find()) await openHeaderMore(scope);
  return find();
}

/** Closes the header's More menu if it is open. */
export async function closeHeaderMore(scope: ParentNode = document): Promise<void> {
  const more = headerMoreButton(scope);
  if (more?.getAttribute("aria-expanded") === "true") await act(async () => { more.click(); });
}
