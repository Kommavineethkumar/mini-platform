// More of the Editor and of Terminal (../actions/ActionMenu.tsx) in tests: its first page is short, and most rows are in a group that opens in the same place.
import { act } from "preact/test-utils";

const rows = () => [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
export const rowName = (r: Element) => r.querySelector(".t")?.firstChild?.textContent ?? "";
const press = (el: HTMLElement) => { act(() => { el.click(); }); };

/** The row whose words `is` accepts, on the first page of the open menu or in one of its groups, which is then the one that shows. */
export function moreRow(is: string | RegExp | ((words: string) => boolean)): HTMLButtonElement | undefined {
  const fits = typeof is === "function" ? is : typeof is === "string" ? (w: string) => w.startsWith(is) : (w: string) => is.test(w);
  const here = () => rows().find((r) => !r.closest(".act-back") && fits(r.querySelector(".t")?.textContent ?? ""));
  const first = here();
  if (first) return first;
  for (const id of [...document.querySelectorAll<HTMLElement>("[data-group]")].map((g) => g.dataset.group)) {
    const group = document.querySelector<HTMLElement>(`[data-group="${id}"] [role="menuitem"]`);
    if (!group) continue;
    press(group);
    const found = here();
    if (found) return found;
    const back = document.querySelector<HTMLElement>('.act-back [role="menuitem"]');
    if (back) press(back);
  }
  return undefined;
}
/** Every action's words in the open menu, by page: the first one under "", then each group under the words of its row. */
export function morePages(): Record<string, string[]> {
  const out: Record<string, string[]> = { "": rows().map(rowName) };
  for (const id of [...document.querySelectorAll<HTMLElement>("[data-group]")].map((g) => g.dataset.group)) {
    const group = document.querySelector<HTMLElement>(`[data-group="${id}"] [role="menuitem"]`);
    if (!group) continue;
    const name = rowName(group);
    press(group);
    out[name] = rows().slice(1).map(rowName);
    const back = document.querySelector<HTMLElement>('.act-back [role="menuitem"]');
    if (back) press(back);
  }
  return out;
}
/** Like `moreRow`, by any part of the words. In a menu without groups it is just the row. */
export const menuRow = (words: string | RegExp): HTMLElement | undefined => moreRow((w) => (typeof words === "string" ? w.includes(words) : words.test(w)));
/** The words of every row of the open menu, those in its groups too. */
export const everyRow = (): string[] => Object.values(morePages()).flat();
