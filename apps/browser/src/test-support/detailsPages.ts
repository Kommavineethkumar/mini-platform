// The made-up pages of test-pages/details in a jsdom document, with just enough of a layout for the page script to tell what a
// person could see: a field is 200 by 30, one under the other, unless its style says otherwise.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const px = (v: string) => (/^(-?[\d.]+px|0)$/.test(v) ? Number.parseFloat(v) : undefined);
export function layOut(): () => void {
  const was = { rect: Element.prototype.getBoundingClientRect, width: Object.getOwnPropertyDescriptor(Element.prototype, "scrollWidth"), height: Object.getOwnPropertyDescriptor(Element.prototype, "scrollHeight") };
  Element.prototype.getBoundingClientRect = function (this: Element) {
    let hidden = false;
    for (let n: Element | null = this; n; n = n.parentElement) if (getComputedStyle(n).display === "none") hidden = true;
    const s = getComputedStyle(this), field = /^(INPUT|SELECT|TEXTAREA)$/.test(this.tagName), at = field ? [...document.querySelectorAll("input,select,textarea")].findIndex((e) => e.getAttribute("name") === this.getAttribute("name")) : 0;
    const width = hidden ? 0 : px(s.width) ?? (field ? 200 : 900), height = hidden ? 0 : px(s.height) ?? (field ? 30 : 4000);
    const left = s.position === "absolute" ? px(s.left) ?? 20 : field ? 20 : 0, top = field ? at * 40 : 0;
    return { left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) } as DOMRect;
  };
  Object.defineProperty(Element.prototype, "scrollWidth", { configurable: true, get: () => 1024 });
  Object.defineProperty(Element.prototype, "scrollHeight", { configurable: true, get: () => 4000 });
  return () => {
    Element.prototype.getBoundingClientRect = was.rect;
    if (was.width) Object.defineProperty(Element.prototype, "scrollWidth", was.width);
    if (was.height) Object.defineProperty(Element.prototype, "scrollHeight", was.height);
  };
}

/** Open one of the pages in this document, its own scripts included. */
export function openPage(name: string): void {
  const html = readFileSync(resolve(import.meta.dirname, "../../test-pages/details", `${name}.html`), "utf8"), page = new DOMParser().parseFromString(html, "text/html");
  document.documentElement.lang = page.documentElement.lang;
  document.head.replaceChildren(...[...page.querySelectorAll("style")].map((s) => { const n = document.createElement("style"); n.textContent = s.textContent; return n; }));
  const code = [...page.querySelectorAll("script")].map((s) => { s.remove(); return s.textContent ?? ""; });
  document.body.replaceChildren(...page.body.childNodes);
  const named = [...document.querySelectorAll("[id]")];
  // An inline script sees the page's elements by their ids, as in a real page.
  for (const c of code) new Function(...named.map((n) => n.id), c)(...named);
}
export const box = (name: string): HTMLInputElement => {
  const el = document.querySelector<HTMLInputElement>(`[name="${name}"]`);
  if (!el) throw new Error(`no field ${name}`);
  return el;
};
/** Every field with something in it, by name. */
export const filled = (): Record<string, string> => Object.fromEntries([...document.querySelectorAll<HTMLInputElement>("input,select,textarea")].filter((e) => e.value).map((e) => [e.name, e.value]));
/** Run a script the way the engine does: in the page, its answer copied out as data. */
// biome-ignore lint/security/noGlobalEval: the script under test is text, as the engine gets it
export const inPage = (script: string): unknown => { const v: unknown = globalThis.eval(script); return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); };
