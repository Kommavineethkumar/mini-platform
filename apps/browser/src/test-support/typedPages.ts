// The made-up pages of test-pages/typed in a test document, and a person typing in them: events the browser vouches for (`isTrusted`),
// which a page's own script can't make.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
export { inPage } from "./detailsPages";

/** A field is 200 by 30 unless it, or something it is in, is not drawn. */
export function layOutBoxes(): () => void {
  const was = Element.prototype.getBoundingClientRect;
  Element.prototype.getBoundingClientRect = function (this: Element) {
    let hidden = !this.isConnected;
    for (let n: Element | null = this; n; n = n.parentElement) if ((n as HTMLElement).style?.display === "none") hidden = true;
    const width = hidden ? 0 : 200, height = hidden ? 0 : 30;
    return { left: 0, top: 0, width, height, right: width, bottom: height, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
  };
  return () => { Element.prototype.getBoundingClientRect = was; };
}
export function openTypedPage(name: string): void {
  const html = readFileSync(resolve(import.meta.dirname, "../../test-pages/typed", `${name}.html`), "utf8"), page = new DOMParser().parseFromString(html, "text/html");
  const code = [...page.querySelectorAll("script")].map((s) => { s.remove(); return s.textContent ?? ""; });
  document.body.replaceChildren(...page.body.childNodes);
  const named = [...document.querySelectorAll("[id]")];
  for (const c of code) new Function(...named.map((n) => n.id), c)(...named);
}
export const area = (name: string): HTMLTextAreaElement => {
  const el = document.querySelector<HTMLTextAreaElement>(`[name="${name}"]`);
  if (!el) throw new Error(`no box ${name}`);
  return el;
};
export function byPerson(el: Element, type: string, x: Record<string, unknown> = {}): Event {
  const e = new Event(type, { bubbles: true, cancelable: true, composed: true });
  for (const [k, v] of Object.entries({ isTrusted: true, ...x })) Object.defineProperty(e, k, { value: v });
  el.dispatchEvent(e);
  return e;
}
/** The person adds `text` at the end of a box, all in one go. */
export function typeIn(el: HTMLTextAreaElement | HTMLInputElement | HTMLElement, text: string): void {
  byPerson(el, "keydown", { key: text.slice(-1) });
  byPerson(el, "beforeinput", { inputType: "insertText", data: text });
  if ("value" in el) el.value += text; else el.append(text);
  byPerson(el, "input", { inputType: "insertText", data: text });
}
export function eraseAll(el: HTMLTextAreaElement): void {
  byPerson(el, "keydown", { key: "Backspace" }); byPerson(el, "beforeinput", { inputType: "deleteContentBackward" });
  el.value = "";
  byPerson(el, "input", { inputType: "deleteContentBackward" });
}
