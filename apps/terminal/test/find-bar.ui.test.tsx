// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { FIND_CLOSED, FindBar, type FindState } from "../src/FindBar";

const root = document.createElement("div");
document.body.append(root);
afterEach(() => { render(null, root); });

it("does not search unfinished composition or let its keypresses move or close Find", async () => {
  const change = vi.fn(), step = vi.fn(), close = vi.fn();
  function Fixture() {
    const [state, setState] = useState<FindState>({ ...FIND_CLOSED, open: true });
    return <FindBar state={state} focusTick={0} onStep={step} onClose={close}
      onChange={(patch) => { change(patch); setState(prev => ({ ...prev, ...patch })); }} />;
  }
  await act(() => { render(<Fixture />, root); });
  const input = root.querySelector("input")!;
  const press = (key: string, extra: KeyboardEventInit = {}, fallback = false) => {
    const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...extra });
    if (fallback) Object.defineProperty(event, "keyCode", { value: 229 });
    input.dispatchEvent(event);
    return event;
  };
  await act(() => {
    input.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    input.value = "設計";
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(change).not.toHaveBeenCalled();
  expect(input.value).toBe("設計");
  await act(() => {
    expect(press("Enter", { isComposing: true }).defaultPrevented).toBe(false);
    expect(press("Escape", { isComposing: true }).defaultPrevented).toBe(false);
    input.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
    input.dispatchEvent(new Event("input", { bubbles: true }));
    expect(press("Enter", {}, true).defaultPrevented).toBe(false);
    expect(press("Escape", {}, true).defaultPrevented).toBe(false);
    expect(press("Enter", { repeat: true }).defaultPrevented).toBe(true);
  });
  expect(change).toHaveBeenCalledExactlyOnceWith({ query: "設計" });
  expect(step).not.toHaveBeenCalled();
  expect(close).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(input);
  await act(() => { press("Enter", { shiftKey: true }); press("Escape"); });
  expect(step).toHaveBeenCalledExactlyOnceWith(1); // Shift goes down, to newer output
  expect(close).toHaveBeenCalledTimes(1);
});

it.each(["Match case", "Regular expression", "Next match"])("lets Escape dismiss Terminal Find from %s", async label => {
  const pane = document.body.appendChild(document.createElement("button"));
  const bubbled = vi.fn();
  window.addEventListener("keydown", bubbled);
  const change = vi.fn(), step = vi.fn(), close = vi.fn(() => pane.focus());
  try {
    await act(() => render(<FindBar state={{ ...FIND_CLOSED, open: true, query: "fixture", count: 2 }}
      focusTick={0} onChange={change} onStep={step} onClose={close} />, root));
    const option = [...root.querySelectorAll("button")].find(button => (button.getAttribute("aria-label") ?? button.title) === label);
    if (!option) throw new Error(`Missing Find control: ${label}`);
    const press = (target: HTMLElement, extra: KeyboardEventInit = {}, prepare?: (event: KeyboardEvent) => void) => {
      const event = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, ...extra });
      prepare?.(event);
      target.dispatchEvent(event);
      return event;
    };

    pane.focus();
    const outside = press(pane);
    expect(outside.defaultPrevented).toBe(false);
    expect(bubbled).toHaveBeenLastCalledWith(outside);

    option.focus();
    expect(document.activeElement).toBe(option);
    await act(() => {
      expect(press(option, { isComposing: true }).defaultPrevented).toBe(false);
      expect(press(option, {}, event => Object.defineProperty(event, "keyCode", { value: 229 })).defaultPrevented).toBe(false);
      expect(press(option, { altKey: true }).defaultPrevented).toBe(false);
      const claimed = press(option, {}, event => event.preventDefault());
      expect(bubbled).toHaveBeenLastCalledWith(claimed);
      press(option, { repeat: true });
    });
    expect(close).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(option);

    bubbled.mockClear();
    await act(() => {
      expect(press(option).defaultPrevented).toBe(true);
      expect(bubbled).not.toHaveBeenCalled();
      press(option); // A repeat dispatch to the retiring control can't close again.
    });
    expect(close).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(pane);
    expect(change).not.toHaveBeenCalled();
    expect(step).not.toHaveBeenCalled();
  } finally {
    window.removeEventListener("keydown", bubbled);
    pane.remove();
  }
});

it("ignores input, match stepping and option clicks after closing the current Find bar", async () => {
  const change = vi.fn(), step = vi.fn(), close = vi.fn();
  const state = { ...FIND_CLOSED, open: true, query: "fixture" };
  const button = (label: string) => {
    const found = [...root.querySelectorAll("button")].find(b => b.getAttribute("aria-label") === label || b.title === label);
    if (!found) throw new Error(`Missing Find control: ${label}`);
    return found;
  };
  const mount = (key: string) => act(() => render(<FindBar key={key} state={state} focusTick={0} onStep={step} onClose={close} onChange={change} />, root));
  await mount("first");
  const input = root.querySelector("input");
  if (!input) throw new Error("Missing Find input");
  await act(() => {
    const closeButton = button("Close find");
    closeButton.click();
    input.value = "stale text";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    button("Match case").click();
    button("Next match").click();
    closeButton.click();
  });
  expect(close).toHaveBeenCalledTimes(1);
  expect(change).not.toHaveBeenCalled();
  expect(step).not.toHaveBeenCalled();
  await mount("fresh");
  await act(() => button("Next match").click());
  expect(step).toHaveBeenCalledExactlyOnceWith(1);
});


it("steps according to the Terminal Find options just chosen", async () => {
  const step = vi.fn();
  const change = vi.fn();
  function Fixture() {
    const [state, setState] = useState<FindState>({ ...FIND_CLOSED, open: true, query: "[" });
    return <FindBar state={state} focusTick={0} onStep={step} onClose={() => {}}
      onChange={patch => { change(patch); setState(value => ({ ...value, ...patch })); }} />;
  }
  await act(() => render(<Fixture />, root));
  const input = root.querySelector("input");
  const regex = root.querySelector<HTMLButtonElement>('button[title="Regular expression"]');
  if (!input || !regex) throw new Error("Missing Find input or regular expression toggle");
  const enter = () => input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  await act(() => { regex.click(); enter(); });
  expect(step).not.toHaveBeenCalled();
  expect(input.getAttribute("aria-invalid")).toBe("true");
  await act(() => { regex.click(); enter(); });
  expect(step).toHaveBeenCalledExactlyOnceWith(-1); // up, to older output
  expect(change.mock.calls).toEqual([[{ regex: true }], [{ regex: false }]]);
});

it("distinguishes an invalid Terminal regex from a valid search with no matches", async () => {
  const step = vi.fn();
  const display = (query: string) => act(() => render(<FindBar state={{ ...FIND_CLOSED, open: true, regex: true, query }}
    focusTick={0} onStep={step} onClose={() => {}} onChange={() => {}} />, root));
  await display("[");
  const input = root.querySelector("input");
  const next = root.querySelector<HTMLButtonElement>('button[aria-label="Next match"]');
  if (!input || !next) throw new Error("Missing Terminal Find controls");
  expect(root.textContent).toContain("Invalid regular expression");
  expect(root.textContent).not.toContain("No results");
  expect(input.getAttribute("aria-invalid")).toBe("true");
  expect(next.disabled).toBe(true);
  await act(() => {
    next.click();
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  });
  expect(step).not.toHaveBeenCalled();
  await display("[a]");
  expect(root.textContent).toContain("No results");
  expect(input.getAttribute("aria-invalid")).not.toBe("true");
  expect(next.disabled).toBe(false);
  await act(() => next.click());
  expect(step).toHaveBeenCalledExactlyOnceWith(1);
});

it("moves focus to Terminal Find at commit, including when reopening the existing bar", () => {
  const root = document.body.appendChild(document.createElement("div"));
  const previous = document.body.appendChild(document.createElement("button"));
  const show = (tick: number) => render(<FindBar state={{ ...FIND_CLOSED, open: true, query: "fixture" }}
    focusTick={tick} onStep={() => {}} onClose={() => {}} onChange={() => {}} />, root);
  try {
    previous.focus();
    show(1);
    const find = root.querySelector<HTMLInputElement>('input[aria-label="Find in terminal output"]');
    if (!find) throw new Error("Missing Terminal Find input");
    expect(document.activeElement).toBe(find);
    expect([find.selectionStart, find.selectionEnd]).toEqual([0, "fixture".length]);
    previous.focus();
    show(2);
    expect(document.activeElement).toBe(find);
  } finally {
    act(() => render(null, root));
    root.remove();
    previous.remove();
  }
});

it("shows a magnifier and a keycap hint: Esc while empty, Enter once something is typed", async () => {
  function Fixture() {
    const [state, setState] = useState<FindState>({ ...FIND_CLOSED, open: true });
    return <FindBar state={state} focusTick={0} onStep={() => {}} onClose={() => {}} onChange={(patch) => setState(prev => ({ ...prev, ...patch }))} />;
  }
  await act(() => { render(<Fixture />, root); });
  expect(root.querySelector(".findicon svg, .findicon *")).not.toBeNull();
  expect(root.querySelector(".findkey")?.textContent).toBe("Esc");
  const input = root.querySelector("input")!;
  await act(() => { input.value = "error"; input.dispatchEvent(new Event("input", { bubbles: true })); });
  expect(root.querySelector(".findkey")?.textContent).toBe("Enter");
});

it("gives both symbolic Terminal Find toggles plain accessible names and retains their behavior", async () => {
  const change = vi.fn(), step = vi.fn(), close = vi.fn();
  function Fixture() {
    const [state, setState] = useState<FindState>({ ...FIND_CLOSED, open: true, query: "test text" });
    return <FindBar state={state} focusTick={0} onStep={step} onClose={close}
      onChange={patch => { change(patch); setState(prev => ({ ...prev, ...patch })); }} />;
  }
  await act(() => render(<Fixture />, root));
  const options = [...root.querySelectorAll<HTMLButtonElement>("button[aria-pressed]")];
  expect(options.map(b => b.textContent)).toEqual(["Aa", ".*"]);
  expect(options.map(b => b.getAttribute("aria-label"))).toEqual(["Match case", "Regular expression"]);
  expect(options.map(b => b.title)).toEqual(["Match case", "Regular expression"]);
  expect(options.map(b => b.getAttribute("aria-pressed"))).toEqual(["false", "false"]);
  for (const option of options) {
    option.focus();
    await act(() => option.click());
    expect(document.activeElement).toBe(option);
    expect(option.getAttribute("aria-pressed")).toBe("true");
  }
  expect(change.mock.calls).toEqual([[{ caseSensitive: true }], [{ regex: true }]]);
  expect(step).not.toHaveBeenCalled();
  expect(close).not.toHaveBeenCalled();
  expect(root.querySelector("input")?.value).toBe("test text");
});
