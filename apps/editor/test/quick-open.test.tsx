// @vitest-environment happy-dom
import { expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { QuickOpen } from "../src/QuickOpen";

it("selects the first result when indexing finishes after Arrow Down", () => {
  const root = document.createElement("div"); document.body.appendChild(root);
  const pick = vi.fn();
  const draw = (files: string[]) => render(<QuickOpen files={files} open={[]} loading={!files.length} truncated={false} onPick={pick} onClose={() => {}} />, root);
  act(() => draw([]));
  const input = root.querySelector("input")!;
  act(() => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })); });
  act(() => draw(["file.txt"]));
  act(() => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
  expect(pick).toHaveBeenCalledWith("file.txt");
  act(() => render(null, root)); root.remove();
});
