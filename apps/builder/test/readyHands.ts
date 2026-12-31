// Hands for a ready-made app with a page of its own: press, type and fill in as a person does, and look at what is kept.
import type { Window } from "happy-dom";
import { composePage } from "../src/core/ready/made";
import { openApp } from "./smokeRun";

export type Row = Record<string, unknown> & { id: string; demo?: boolean };
export interface Kept { add(v: object): Row; update(id: string, v: object): Row; remove(id: string): Row; all(): Row[]; get(id: string): Row | null }
export const drawn = () => new Promise((r) => setTimeout(r, 20));

export async function use(page: Parameters<typeof composePage>[0], as: (by: ReturnType<typeof hands>) => Promise<void>, seed: Record<string, unknown> = {}) {
  const { win, close } = await openApp(composePage(page).html.replace(/^const TABLES = .*;$/m, (line) => `${line}\nwindow.kept = TABLES;`).replace(/<\/script>(?![\s\S]*<\/script>)/, () => "if (typeof load === \"function\") window.stored = (key) => load(key, null); if (typeof save === \"function\") window.elsewhere = (key, value) => { save(key, value); window.dispatchEvent(Object.assign(new window.Event(\"storage\"), { key: \"app:\" + key })); };\n</script>").replace("mini.onOpen(", "((fn) => { window.pressed = fn; mini.onOpen(fn); })(").replace("mini.handed?.(", "((fn) => { window.give = fn; })("), Object.fromEntries(Object.entries({ "app:me": "Tom Reed", ...seed }).map(([k, v]) => [k, JSON.stringify(v)])));
  try { await as(hands(win)); } finally { await close(); }
}
function hands(win: Window) {
  const every = (sel: string) => [...win.document.querySelectorAll(sel)] as unknown as HTMLInputElement[];
  const shown = (el: Element) => !el.closest("[hidden]") && (!el.closest("dialog") || (el.closest("dialog") as HTMLDialogElement).open);
  const tell = (el: HTMLElement, type: string) => (el as unknown as { dispatchEvent(e: unknown): void }).dispatchEvent(new win.Event(type, { bubbles: true, cancelable: true }));
  return {
    win, tell,
    type(sel: string, value: string) { const el = every(sel).find(shown); if (!el) throw new Error(`Nothing to type in: ${sel}`); el.value = value; tell(el, "input"); tell(el, "change"); },
    async send(sel: string) { tell(every(sel).find(shown) as HTMLElement, "submit"); await drawn(); },
    every: (sel: string) => every(sel).filter(shown),
    text: (sel: string) => every(sel).filter(shown).map((el) => (el.textContent ?? "").trim()).join("|"),
    kept: (win as unknown as { kept: Record<string, Kept> }).kept as Record<string, Kept>,
    give: (table: string, id: string, to: string | null) => (win as unknown as { give(t: string, i: string, w: string | null): void }).give(table, id, to),
    /** What the app keeps with save(). */
    stored: (key: string) => (win as unknown as { stored(key: string): unknown }).stored(key),
    /** Another window of the app kept this meanwhile, and Mini says so. */
    async elsewhere(key: string, value: unknown) { (win as unknown as { elsewhere(key: string, value: unknown): void }).elsewhere(key, value); await drawn(); },
    /** Pressed in Mini's search. */
    async open(table: string, id: string) { (win as unknown as { pressed(r: unknown, t: string): void }).pressed((win as unknown as { kept: Record<string, Kept> }).kept[table]?.get(id), table); await drawn(); },
    async press(words: string) {
      const el = every("button, input[type=checkbox]").find((b) => shown(b) && (b.textContent?.trim() === words || b.getAttribute("aria-label") === words));
      if (!el) throw new Error(`Nothing to press: ${words}`);
      el.click();
      await drawn();
    },
    async fill(values: Record<string, string>) {
      for (const [name, value] of Object.entries(values)) { const el = every(`[name="${name}"]`).find(shown) as HTMLInputElement; el.value = value; tell(el, "input"); tell(el, "change"); }
      tell(every("dialog form").find(shown) as HTMLElement, "submit");
      await drawn();
    },
  };
}
