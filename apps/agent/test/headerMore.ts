// The chat header keeps the pages and the rarer tools as rows of its More menu (Chat.tsx `HeaderMore`). These helpers
// reach a row by the name its button had, the way a person does: open More, and open its "More…" row when the row is
// one of the rarer ones.
import { act } from "preact/test-utils";

const menu = () => document.querySelector<HTMLElement>('[role="menu"][aria-label="More"]');
const rows = () => [...(menu()?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? [])];
const named = (label: string) => rows().find((b) => b.textContent?.trim() === label);
const press = async (el: HTMLElement) => { await act(async () => { el.click(); await Promise.resolve(); }); };

/** The More menu's row named `label`, with the menu left open; undefined when the header has no such row. */
export async function moreRow(label: string): Promise<HTMLButtonElement | undefined> {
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
  const on = row ? row.getAttribute("aria-current") === "true" : undefined;
  await closeMore();
  return on;
}

/** Picks the More menu's row named `label`, as a click on the button it replaced did. Throws when there is none. */
export async function pickMore(label: string): Promise<void> {
  const row = await moreRow(label);
  if (!row) throw new Error(`no "${label}" row in the header's More menu`);
  await press(row);
}
