// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { useRef } from "preact/hooks";
import { act } from "preact/test-utils";
import { must } from "../../testSupport";
import { LET_GO_MS, useHeldHeight } from "./heldHeight";

let root: HTMLElement, tell: ((height: number) => void) | null = null;
class Seen { constructor(private f: (e: { contentRect: { height: number } }[]) => void) {} observe() { tell = (height) => this.f([{ contentRect: { height } }]); } disconnect() { tell = null; } }
function Bar({ hold }: { hold: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useHeldHeight(ref, hold);
  return h("div", { ref }, h("div", { class: "pal-root" }, h("div", { class: "pal-body" })));
}
const draw = (hold: boolean) => act(() => render(h(Bar, { hold }), root));
const basis = () => must(root.querySelector<HTMLElement>(".pal-body"), "body").style.flexBasis;

beforeEach(() => { vi.useFakeTimers(); vi.stubGlobal("ResizeObserver", Seen); root = document.createElement("div"); document.body.append(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); vi.useRealTimers(); vi.unstubAllGlobals(); });

it("keeps the height of before while the apps are asked, through a letter typed in between, and lets go once", () => {
  draw(false); tell?.(440);
  expect(basis()).toBe("");
  draw(true);
  expect(basis()).toBe("440px");
  // An answer, and the next letter before the list has settled.
  draw(false); vi.advanceTimersByTime(LET_GO_MS - 50);
  expect(basis()).toBe("440px");
  draw(true); vi.advanceTimersByTime(LET_GO_MS * 2);
  expect(basis()).toBe("440px");
  draw(false); vi.advanceTimersByTime(LET_GO_MS);
  expect(basis()).toBe("");
});
