// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { useState } from "preact/hooks";
import { RadioGroup, radioStep } from "./radioGroup";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); });

function Sizes({ start }: { start: string }) {
  const [v, set] = useState(start);
  return <RadioGroup label="Size">{["S", "M", "L"].map((s) =>
    // biome-ignore lint/a11y/useSemanticElements: the hand-made radio this group is for
    <button type="button" role="radio" key={s} aria-checked={v === s} onClick={() => set(s)}>{s}</button>)}</RadioGroup>;
}
const stops = () => [...root.querySelectorAll<HTMLElement>("[role=radio]")].filter((b) => b.tabIndex === 0).map((b) => b.textContent);
const press = (key: string) => act(() => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); });

it("is one Tab stop, the chosen one, and the arrow keys choose the next, round at the ends", () => {
  act(() => render(<Sizes start="M" />, root));
  expect(stops()).toEqual(["M"]);
  root.querySelectorAll("button")[1]?.focus();
  press("ArrowRight");
  expect(document.activeElement?.textContent).toBe("L");
  expect(document.activeElement?.getAttribute("aria-checked")).toBe("true");
  expect(stops()).toEqual(["L"]);
  press("ArrowDown");
  expect(stops()).toEqual(["S"]);
  press("End");
  expect(stops()).toEqual(["L"]);
});

it("starts at the first while nothing is chosen", () => {
  act(() => render(<Sizes start="" />, root));
  expect(stops()).toEqual(["S"]);
});

it("follows the eye right to left, and leaves other keys alone", () => {
  expect(radioStep("ArrowLeft", 0, 3, true)).toBe(1);
  expect(radioStep("ArrowRight", 0, 3, true)).toBe(2);
  expect(radioStep("a", 0, 3)).toBeNull();
});
