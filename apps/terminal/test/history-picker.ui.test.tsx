// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { HistoryPicker } from "../src/HistoryPicker";

const root = document.createElement("div");
afterEach(() => { act(() => render(null, root)); root.remove(); });

it("does not insert old, composing or repeated history choices", async () => {
  document.body.append(root);
  const pick = vi.fn();
  const close = vi.fn();
  const search = (q: string) => ["echo other", "echo fixture first", "echo fixture second"].filter(line => line.includes(q));
  await act(() => { render(<HistoryPicker search={search} ended={false} onPick={pick} onClose={close} />, root); });
  const input = root.querySelector<HTMLInputElement>('input[aria-label="Search command history"]') as HTMLInputElement;
  const key = (name: string, init: KeyboardEventInit = {}) =>
    input.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...init }));
  const old = root.querySelector<HTMLElement>('[role="option"]') as HTMLElement;
  await act(() => {
    input.value = "fixture";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    old.click();
  });
  expect(pick).not.toHaveBeenCalled();
  await act(() => {
    key("Enter", { isComposing: true });
    key("Escape", { isComposing: true });
    key("Enter", { repeat: true });
  });
  expect(pick).not.toHaveBeenCalled();
  expect(close).not.toHaveBeenCalled();
  const previous = root.querySelector<HTMLElement>('[role="option"]') as HTMLElement;
  await act(() => { key("ArrowDown"); key("Enter"); key("Enter"); previous.click(); });
  expect(pick).toHaveBeenCalledExactlyOnceWith("echo fixture second");
});


it("inserts the current history match once before repaint", async () => {
  document.body.append(root);
  const pick = vi.fn();
  const search = (q: string) => ["fixture old", "work first", "work second"].filter(line => line.includes(q));
  await act(() => render(<HistoryPicker search={search} ended={false} onPick={pick} onClose={() => {}} />, root));
  const input = root.querySelector<HTMLInputElement>('input[aria-label="Search command history"]');
  const old = root.querySelector<HTMLElement>('[role="option"]');
  if (!input || !old) throw new Error("Missing history picker");
  const key = (name: string) => input.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true }));
  await act(() => {
    input.value = "work";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    old.dispatchEvent(new MouseEvent("mousemove", { bubbles: true }));
    old.click();
    key("ArrowDown"); key("Enter"); key("Enter");
  });
  expect(pick).toHaveBeenCalledExactlyOnceWith("work second");
});
