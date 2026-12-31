// @vitest-environment happy-dom
// A request that waits for an answer keeps the front of the stack for as long as it takes. The newest plain notice, an Undo
// most of all, stands whole right above it: read and pressed at once, with nothing of the request moving for it.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ToastStack, standsAbove, type StackToast } from "./toasts";

let root: HTMLElement;
beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockImplementation(function (this: HTMLElement) { return this.classList.contains("needs") ? 160 : 44; });
  root = document.createElement("div");
  document.body.append(root);
});
afterEach(() => { act(() => { render(null, root); }); root.remove(); vi.restoreAllMocks(); });

const show = (items: StackToast[]) => act(() => { render(<ToastStack items={items} onDismiss={() => {}} />, root); });
const card = (text: string) => {
  const el = [...root.querySelectorAll<HTMLElement>(".mini-toast")].find((c) => c.textContent?.includes(text));
  if (!el) throw new Error(`no card ${text}`);
  return el;
};
const stack = () => root.querySelector<HTMLElement>("section.mini-toasts") as HTMLElement;
const over = (el: HTMLElement) => act(() => { stack().dispatchEvent(new MouseEvent("mouseenter")); el.dispatchEvent(new MouseEvent("pointerover", { bubbles: true })); });
const ask = (n: number): StackToast => ({ id: `req:${n}`, text: `Request ${n}`, kind: "needs", dismissible: false, actions: [{ label: "Allow once", kind: "primary", run: () => {} }] });
const undo = vi.fn();
const deleted: StackToast = { id: 7, text: "Note deleted", actions: [{ label: "Undo", run: undo }] };

describe("a notice while a request waits", () => {
  it("stands whole above the request, not folded behind it", () => {
    show([deleted, ask(1)]);
    const c = card("Note deleted");
    expect(c.classList.contains("above")).toBe(true);
    expect(c.classList.contains("behind")).toBe(false);
    expect(c.hasAttribute("inert")).toBe(false);
    expect(c.style.getPropertyValue("--y")).toBe("168"); // the request's 160 and the gap
    act(() => { c.querySelector<HTMLButtonElement>("button")?.click(); });
    expect(undo).toHaveBeenCalledTimes(1);
  });
  it("leaves the request in front, where it was, with the other requests folded behind it", () => {
    show([ask(2), ask(1)]);
    const at = () => ["Request 1", "Request 2"].map((t) => { const c = card(t); return [c.style.getPropertyValue("--i"), c.style.getPropertyValue("--y"), c.className, c.hasAttribute("inert")]; });
    const before = at();
    show([deleted, ask(2), ask(1)]);
    expect(at()).toEqual(before);
    expect(card("Note deleted").style.getPropertyValue("--y")).toBe("178"); // over the edge of the folded one too
    show([ask(2), ask(1)]);
    expect(at()).toEqual(before);
  });
  it("does not fan the stack out from under a pointer that is on the notice; the request still does", () => {
    show([deleted, ask(3), ask(2), ask(1)]);
    over(card("Note deleted"));
    expect(stack().classList.contains("open")).toBe(false);
    act(() => { card("Request 1").dispatchEvent(new MouseEvent("pointerover", { bubbles: true })); });
    expect(stack().classList.contains("open")).toBe(true);
    expect(card("Note deleted").classList.contains("above")).toBe(false);
  });
  it("only the newest notice stands up, and only over a request", () => {
    show([{ id: 5, text: "Saved" }, deleted, ask(1)]);
    expect([...root.querySelectorAll(".above")].map((c) => c.querySelector(".tt")?.textContent)).toEqual(["Note deleted"]);
    expect(card("Saved").classList.contains("behind")).toBe(true);
    expect(standsAbove([{ kind: "neutral" }, { kind: "needs" }])).toBe(-1);
    expect(standsAbove([{ kind: "needs" }, { kind: "needs" }])).toBe(-1);
  });
});
