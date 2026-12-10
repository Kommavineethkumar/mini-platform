// @vitest-environment happy-dom
// Spell checking is on for prose and off for values that are not words.
import { afterEach, describe, expect, it } from "vitest";
import { render } from "preact";
import type { VNode } from "preact";
import { act } from "preact/test-utils";
import { Field, TextArea, fieldSpellcheck } from "./index";

// happy-dom has no `spellcheck` property (browsers reflect it); give it one so Preact sets it the way a browser would see it.
for (const C of [HTMLInputElement, HTMLTextAreaElement]) {
  Object.defineProperty(C.prototype, "spellcheck", { configurable: true, get(this: HTMLElement) { return this.getAttribute("spellcheck") !== "false"; }, set(this: HTMLElement, v: boolean) { this.setAttribute("spellcheck", String(v)); } });
}

let host: HTMLElement | undefined;
afterEach(() => { const h = host; host = undefined; if (h) { act(() => render(null, h)); h.remove(); } });
function mount(node: VNode): HTMLElement {
  const h = document.createElement("div");
  host = h;
  document.body.appendChild(h);
  act(() => render(node, h));
  return h;
}

describe("fieldSpellcheck", () => {
  it("checks free text and nothing else", () => {
    expect(fieldSpellcheck()).toBe(true);
    expect(fieldSpellcheck("text")).toBe(true);
    expect(fieldSpellcheck("textarea")).toBe(true);
    for (const t of ["password", "url", "email", "tel", "number", "search", "PASSWORD"]) expect(fieldSpellcheck(t)).toBe(false);
    expect(fieldSpellcheck("text", true)).toBe(false);
  });

  it("is set on the rendered Field and TextArea", () => {
    const el = mount(<div><Field label="Name" value="" /><Field label="Key" value="" type="password" /><Field label="Id" value="" mono /><TextArea label="Notes" value="" /><TextArea label="Script" value="" mono /></div>);
    expect([...el.querySelectorAll("input")].map((i) => i.spellcheck)).toEqual([true, false, false]);
    expect([...el.querySelectorAll("textarea")].map((i) => i.spellcheck)).toEqual([true, false]);
  });
});
