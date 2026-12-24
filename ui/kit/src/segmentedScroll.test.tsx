// @vitest-environment happy-dom
// A segmented control with more choices than its place is wide says so (the CSS then lets it scroll and fades its edge) and keeps
// the chosen one in sight.
import { afterEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { Segmented } from "./components";

const root = document.createElement("div");
document.body.append(root);
afterEach(() => { act(() => render(null, root)); vi.restoreAllMocks(); });

const ITEMS = ["Meeting", "Brainstorm", "Build session", "Review"].map((v) => ({ value: v, label: v }));
const seg = () => root.querySelector<HTMLElement>(".mini-seg");
/** Each choice 100 px wide, in a place `room` px wide. */
function show(value: string, room: number) {
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(room);
  vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockReturnValue(400);
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(100);
  vi.spyOn(HTMLElement.prototype, "offsetLeft", "get").mockImplementation(function (this: HTMLElement) { return 100 * Math.max(0, ITEMS.findIndex((i) => i.value === this.textContent)); });
  act(() => render(<Segmented label="Kind" items={ITEMS} value={value} onChange={() => {}} />, root));
}

it("marks its cut edge and scrolls the chosen choice into sight", () => {
  show("Meeting", 250);
  expect(seg()?.dataset.moreX).toBe("end");
  expect(seg()?.scrollLeft).toBe(0);
  show("Review", 250);
  expect(seg()?.scrollLeft).toBeGreaterThanOrEqual(150);
});

it("is left alone where it fits", () => {
  show("Review", 400);
  expect(seg()?.dataset.moreX).toBeUndefined();
  expect(seg()?.scrollLeft).toBe(0);
});
