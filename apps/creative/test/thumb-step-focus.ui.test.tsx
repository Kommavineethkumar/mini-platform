// @vitest-environment happy-dom
// Within thumb reach: a focused lane arrow must not strand the keyboard at the end of the dock.
import { render } from "preact";
import { useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ThumbDock } from "../src/ThumbDock";
import type { DockLane } from "../src/thumbReach";

vi.mock("@mini/sdk", async (original) => ({ ...(await original<typeof import("@mini/sdk")>()), mini: { settings: {} } }));

const lanes: DockLane[] = [
  { id: "first", title: "First", add: "Add a card" },
  { id: "second", title: "Second", add: "Add a card" },
  { id: "third", title: "Third", add: "Add a card" },
];
let root: HTMLDivElement;
let outside: HTMLButtonElement;
beforeEach(() => {
  root = document.body.appendChild(document.createElement("div"));
  outside = document.body.appendChild(document.createElement("button"));
  outside.textContent = "Elsewhere";
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
});
afterEach(() => {
  act(() => { render(null, root); });
  root.remove();
  outside.remove();
  document.documentElement.removeAttribute("data-frame-hidden");
  vi.restoreAllMocks();
});

function Board({ count, start, moved }: { count: number; start: number; moved?: () => void }) {
  const [at, setAt] = useState(start);
  return <ThumbDock lanes={lanes.slice(0, count)} at={at} readonly live={null}
    onStep={(next) => { setAt(next); moved?.(); }} onAdd={() => { throw new Error("Unexpected Add"); }} />;
}
const draw = (count: number, start = 0, moved?: () => void) => act(() => { render(<Board count={count} start={start} moved={moved} />, root); });
function button(label: string) {
  const b = root.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
  if (!b) throw new Error(`Missing ${label}`);
  return b;
}
const click = (b: HTMLButtonElement) => act(() => { b.click(); });

it.each([
  [0, "On to Second", "No lane after this one", "Back to First"],
  [1, "Back to First", "No lane before this one", "On to Second"],
] as const)("returns a focused arrow at lane edge %s to the surviving direction", async (start, label, disabled, opposite) => {
  await draw(2, start);
  const source = button(label);
  source.focus();
  expect(document.activeElement).toBe(source);
  await click(source);
  expect(button(disabled)).toBe(source);
  expect(source.disabled).toBe(true);
  const reverse = button(opposite);
  expect(reverse.disabled).toBe(false);
  expect(document.activeElement).toBe(reverse);
});

it("keeps focus on the same enabled arrow when another step is available", async () => {
  await draw(3);
  const source = button("On to Second");
  source.focus();
  await click(source);
  expect(button("On to Third")).toBe(source);
  expect(source.disabled).toBe(false);
  expect(document.activeElement).toBe(source);
});

it.each(["moved", "parked", "unfocused"] as const)("does not pull focus to the dock when the source is %s", async (where) => {
  await draw(2, 0, where === "moved" ? () => outside.focus() : undefined);
  const source = button("On to Second");
  (where === "unfocused" ? outside : source).focus();
  if (where === "parked") document.documentElement.setAttribute("data-frame-hidden", "");
  await click(source);
  expect(source.disabled).toBe(true);
  if (where === "parked") expect(document.activeElement).not.toBe(button("Back to First"));
  else expect(document.activeElement).toBe(outside);
});
