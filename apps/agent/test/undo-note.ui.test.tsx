// @vitest-environment happy-dom
// The toast with Undo stands over the message box. Opening another chat puts another box on the page: measured against the one
// that is gone, the toast used to jump over the top of the window, and Undo with it.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import type { Controller, UiState } from "../src/ui/controller";
import { UndoNote } from "../src/ui/UndoNote";

const seen: { on: Set<Element>; tell: () => void }[] = [];
class Watch {
  on = new Set<Element>();
  constructor(public tell: () => void) { seen.push(this); }
  observe(el: Element) { this.on.add(el); }
  unobserve(el: Element) { this.on.delete(el); }
  disconnect() { this.on.clear(); }
}
const box = (top: number) => {
  const el = document.body.appendChild(Object.assign(document.createElement("div"), { className: "composer-inner" }));
  el.getBoundingClientRect = () => ({ top: el.isConnected ? top : 0 }) as DOMRect;
  return el;
};
const root = document.body.appendChild(document.createElement("div"));
afterEach(() => { act(() => render(null, root)); vi.unstubAllGlobals(); seen.length = 0; for (const b of document.querySelectorAll(".composer-inner")) b.remove(); });

it("stays over the message box when another chat is opened", async () => {
  vi.stubGlobal("ResizeObserver", Watch);
  const first = box(500), high = window.innerHeight;
  const s = { undoNote: { id: 1, text: "Added 8 chats from Claude.", undo: () => "" } } as unknown as UiState;
  await act(() => { render(<UndoNote c={{ state: s, set: () => {} } as unknown as Controller} s={s} />, root); });
  const bottom = () => root.querySelector<HTMLElement>('[style*="--toast-bottom"]')?.style.getPropertyValue("--toast-bottom");
  expect(bottom()).toBe(`${high - 500 + 8}px`);
  first.remove();
  const second = box(600);
  await act(() => { for (const w of seen) if (w.on.has(first)) w.tell(); });
  expect(bottom()).toBe(`${high - 600 + 8}px`);
  expect(seen.some((w) => w.on.has(second)) && !seen.some((w) => w.on.has(first))).toBe(true);
});
