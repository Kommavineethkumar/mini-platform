// @vitest-environment happy-dom
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { SearchBox } from "./kitx";

it("Esc clears a search with words in it and lets Esc through when it is empty", () => {
  const root = document.body.appendChild(document.createElement("div"));
  const onInput = vi.fn();
  const outer = vi.fn();
  root.addEventListener("keydown", outer);
  const esc = () => { const e = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }); root.querySelector("input")?.dispatchEvent(e); return e; };
  act(() => render(h(SearchBox, { value: "ana", onInput, placeholder: "Find a person" }), root));
  expect(esc().defaultPrevented).toBe(true);
  expect(onInput).toHaveBeenCalledWith("");
  expect(outer).not.toHaveBeenCalled();
  onInput.mockClear();
  act(() => render(h(SearchBox, { value: "", onInput, placeholder: "Find a person" }), root));
  expect(esc().defaultPrevented).toBe(false);
  expect(onInput).not.toHaveBeenCalled();
  expect(outer).toHaveBeenCalledTimes(1);
  render(null, root);
  root.remove();
});
