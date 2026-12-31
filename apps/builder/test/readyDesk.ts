// Hands for a ready-made app that Mini composes: press, pick, tick and fill in as a person does, and look at what is kept.
import { makeReady } from "../src/core/ready";
import { drawn, type Kept } from "./readyHands";
import { openApp } from "./smokeRun";

const two = (n: number) => String(n).padStart(2, "0");
/** A day `n` days from today, as the apps keep it. */
export const day = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`; };

export type By = Awaited<ReturnType<typeof hands>>;
export async function desk(id: string, as: (by: By) => Promise<void>, seed: Record<string, unknown> = {}) {
  const html = (await makeReady(id)).html.replace(/^const TABLES = \{[\s\S]*?^\};$/m, (line) => `${line}\nwindow.kept = TABLES;\nwindow.saved = (key) => load(key, null);`);
  const { win, close } = await openApp(html, Object.fromEntries(Object.entries(seed).map(([k, v]) => [k, JSON.stringify(v)])));
  try { await as(hands(win)); } finally { await close(); }
}
function hands(win: Awaited<ReturnType<typeof openApp>>["win"]) {
  const every = (sel: string) => [...win.document.querySelectorAll(sel)] as unknown as HTMLInputElement[];
  const shown = (el: Element) => !el.closest("[hidden]") && (!el.closest("dialog") || (el.closest("dialog") as HTMLDialogElement).open);
  const tell = (el: HTMLElement, type: string) => (el as unknown as { dispatchEvent(e: unknown): void }).dispatchEvent(new win.Event(type, { bubbles: true, cancelable: true }));
  const words = (el: Element) => (el.textContent ?? "").replace(/\s+/g, " ").trim();
  const find = (sel: string, ok: (el: HTMLInputElement) => boolean, what: string) => { const el = every(sel).find((x) => shown(x) && ok(x)); if (!el) throw new Error(`Not there: ${what}`); return el; };
  const set = (el: HTMLInputElement, value: string | boolean) => { if (typeof value === "boolean") el.checked = value; else el.value = value; tell(el, "input"); tell(el, "change"); };
  return {
    win,
    kept: (win as unknown as { kept: Record<string, Kept> }).kept,
    text: (sel: string) => every(sel).filter(shown).map(words).join("|"),
    rows: () => every("main li").filter(shown).map(words),
    saved: (key: string) => (win as unknown as { saved(k: string): unknown }).saved(key),
    async press(said: string) { find("button, [role=tab]", (b) => words(b) === said || b.getAttribute("aria-label") === said, said).click(); await drawn(); },
    /** A record's own page. */
    async open(name: string) { find("li .open, .mk-card button, .mk-card", (b) => words(b).includes(name), name).click(); await drawn(); },
    async pick(label: string, value: string) { set(find("select", (s) => s.getAttribute("aria-label") === label, label), value); await drawn(); },
    async fill(values: Record<string, string | boolean>) {
      for (const [name, value] of Object.entries(values)) set(find(`dialog form [name="${name}"]`, () => true, name), value);
      tell(find("dialog form", () => true, "a form"), "submit");
      await drawn();
    },
  };
}
