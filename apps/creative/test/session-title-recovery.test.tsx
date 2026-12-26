// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SessionTitle } from "../src/SessionTitle";

let root: HTMLDivElement;
beforeEach(() => {
  root = document.body.appendChild(document.createElement("div"));
});
afterEach(async () => {
  vi.restoreAllMocks();
  await act(() => render(null, root));
  root.remove();
});
const field = () => root.querySelector<HTMLInputElement>('input[aria-label="Session title"]');
const title = () => root.querySelector<HTMLButtonElement>(".title-button");
const must = <T,>(target: T | null): T => {
  if (!target) throw new Error("Missing title control");
  return target;
};
function press(node: HTMLElement, key: string) {
  return act(() => { node.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); });
}
function submit() {
  return act(() => { must(must(field()).form).dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
}

it.each(["title still focused", "another field focused", "inactive pane"] as const)("returns the refused rename draft without taking the wrong focus (%s)", async mode => {
  const fault = new Error("Fixture did not confirm the rename");
  let refuse!: () => void;
  const replied = new Promise<void>((_resolve, reject) => { refuse = () => reject(fault); });
  const rename = vi.fn<(text: string, base: string) => Promise<void>>().mockReturnValueOnce(replied).mockResolvedValue(undefined);
  const onError = vi.fn();
  await act(() => render(<><SessionTitle title="Original session title" rename={rename} save={null} onError={onError} /><input aria-label="Another draft" /></>, root));
  const outcome = "Change the session title";
  const outside = must(root.querySelector<HTMLInputElement>('input[aria-label="Another draft"]'));
  const opener = must(title());
  opener.focus();
  await press(opener, "F2");
  const editing = must(field());
  await act(() => { editing.value = outcome; editing.dispatchEvent(new Event("input", { bubbles: true })); });
  await submit();
  expect(rename.mock.calls).toEqual([[outcome, "Original session title"]]);
  expect(field()).toBeNull();
  const returned = must(title());
  expect(document.activeElement).toBe(returned);
  if (mode === "another field focused") outside.focus();
  if (mode === "inactive pane") vi.spyOn(document, "hasFocus").mockReturnValue(false);
  try {
    await act(async () => { refuse(); await replied.catch(() => {}); });
    const recovered = must(field());
    expect(recovered.value).toBe(outcome);
    expect(onError).toHaveBeenCalledExactlyOnceWith(fault);
    expect(rename).toHaveBeenCalledTimes(1);
    if (mode === "title still focused") {
      expect(document.activeElement).toBe(recovered);
      expect(recovered.selectionStart).toBe(outcome.length);
      expect(recovered.selectionEnd).toBe(outcome.length);
      await submit();
      expect(rename.mock.calls).toEqual([[outcome, "Original session title"], [outcome, "Original session title"]]);
    } else {
      if (mode === "another field focused") expect(document.activeElement).toBe(outside);
      else expect(document.activeElement).not.toBe(recovered);
    }
  } finally { refuse(); }
});

it.each(["composing", "legacy IME", "already handled"])("does not discard the rename draft on Escape already owned by %s", async mode => {
  const rename = vi.fn<(text: string, base: string) => Promise<void>>().mockResolvedValue(undefined);
  await act(() => render(<SessionTitle title="Original session title" rename={rename} save={null} onError={vi.fn()} />, root));
  await press(must(title()), "F2");
  const editing = must(field());
  const text = "Local rename draft";
  await act(() => { editing.value = text; editing.dispatchEvent(new Event("input", { bubbles: true })); });
  editing.setSelectionRange(3, 6);
  const e = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, isComposing: mode === "composing" });
  if (mode === "legacy IME") Object.defineProperty(e, "keyCode", { value: 229 });
  if (mode === "already handled") e.preventDefault();
  await act(() => { editing.dispatchEvent(e); });
  expect(field()).toBe(editing);
  expect(document.activeElement).toBe(editing);
  expect(editing.value).toBe(text);
  expect([editing.selectionStart, editing.selectionEnd]).toEqual([3, 6]);
  expect(e.defaultPrevented).toBe(mode === "already handled");
  expect(rename).not.toHaveBeenCalled();

  if (mode === "already handled") {
    await submit();
    expect(rename).toHaveBeenCalledExactlyOnceWith(text, "Original session title");
  } else {
    await press(editing, "Escape");
    expect(rename).not.toHaveBeenCalled();
  }
  expect(field()).toBeNull();
  expect(document.activeElement).toBe(title());
});
