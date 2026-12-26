// @vitest-environment happy-dom
// Looking for a word on the start screen while the workspace folder holds no PDF: the way on is there, and only then.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { FindAll } from "../src/findall/FindAll";
import type { FindAllApi } from "../src/findall/useFindAll";

const root = document.body.appendChild(document.createElement("div"));
afterEach(() => { act(() => render(null, root)); });
const find = (total: number, asking = true) => ({ typed: asking ? "soil" : "", asking, current: true, looking: false, progress: { done: true, total, looked: total, found: [], unread: [], part: 0 }, terms: [], rows: 10, failed: "" }) as unknown as FindAllApi;
const open = () => [...root.querySelectorAll("button")].find((b) => b.textContent === "Open a PDF…");

it("offers to open a PDF when the folder has none, not when a word is not found", () => {
  const onPick = vi.fn();
  act(() => render(<FindAll find={find(0)} onPick={onPick} />, root));
  expect(root.textContent).toContain("There is no PDF in your workspace folder yet.");
  act(() => open()?.click());
  expect(onPick).toHaveBeenCalledOnce();
  act(() => render(<FindAll find={find(3)} onPick={onPick} />, root));
  expect([root.textContent?.includes("No PDF has these words."), open()]).toEqual([true, undefined]);
  act(() => render(<FindAll find={find(0, false)} onPick={onPick} />, root));
  expect(open()).toBeUndefined();
});
