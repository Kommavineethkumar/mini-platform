// Shared Preact/DOM test harness for Mini UI tests (`@mini/kit/src/testing`).
// Replaces per-file copies of `mount`, `flush`, `settle`, `click`, `press`, `key`, `typeText`, `button`, and `must`.
// For tests only — never imported by runtime kit entries.
import { type ComponentChild, render } from "preact";
import { act } from "preact/test-utils";

const activeRoots = new Set<HTMLElement>();

/** Narrow a query result or optional value, throwing with a clear label when absent. */
export function must<T>(value: T | null | undefined, what = "value"): T {
  if (value == null) throw new Error(`missing ${what}`);
  return value;
}

/** Flush queued microtasks (or a short timer when `ms >= 0`) inside Preact `act`. */
export async function flush(ms?: number): Promise<void> {
  await act(async () => {
    if (ms === undefined) await Promise.resolve();
    else await new Promise((r) => setTimeout(r, ms));
  });
}

/** Flush several microtask turns inside Preact `act` so chained async effects settle. */
export async function settle(ticks = 4): Promise<void> {
  for (let i = 0; i < ticks; i++) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

/** Find a `<button>` inside `root` whose text or `aria-label` matches `label`. */
export function button(root: ParentNode, label: string | RegExp): HTMLButtonElement {
  const match = (s: string | null | undefined) =>
    s ? (typeof label === "string" ? s.trim() === label : label.test(s.trim())) : false;
  for (const b of root.querySelectorAll("button")) {
    if (match(b.textContent) || match(b.getAttribute("aria-label"))) return b;
  }
  throw new Error(`button not found: ${String(label)}`);
}

/** Click an element inside Preact `act`. */
export async function click(el: HTMLElement): Promise<void> {
  await act(async () => {
    el.click();
    await Promise.resolve();
  });
}

/** Dispatch a keyboard event on `target` inside Preact `act`. */
export async function key(
  target: EventTarget,
  k: string,
  init: KeyboardEventInit = {},
): Promise<KeyboardEvent> {
  const ev = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...init });
  await act(async () => {
    target.dispatchEvent(ev);
    await Promise.resolve();
  });
  return ev;
}

/** Set an input or textarea's value and dispatch an `input` event inside Preact `act`. */
export async function typeText(
  el: HTMLInputElement | HTMLTextAreaElement,
  value: string,
): Promise<void> {
  await act(async () => {
    el.value = value;
    el.dispatchEvent(new Event("input", { bubbles: true }));
    await Promise.resolve();
  });
}

export interface MountedView {
  root: HTMLElement;
  rerender: (node: ComponentChild) => void;
  unmount: () => void;
  q: <T extends Element = HTMLElement>(selector: string) => T | null;
  qa: <T extends Element = HTMLElement>(selector: string) => T[];
  button: (label: string | RegExp) => HTMLButtonElement;
}

/** Mount a Preact VNode into a fresh `<div>` on `document.body` and track it for cleanup. */
export function mount(node: ComponentChild): MountedView {
  const root = document.createElement("div");
  document.body.appendChild(root);
  activeRoots.add(root);
  act(() => render(node, root));
  return {
    root,
    rerender: (next) => act(() => render(next, root)),
    unmount: () => {
      if (!activeRoots.delete(root)) return;
      act(() => render(null, root));
      root.remove();
    },
    q: <T extends Element = HTMLElement>(selector: string) => root.querySelector<T>(selector),
    qa: <T extends Element = HTMLElement>(selector: string) => [...root.querySelectorAll<T>(selector)],
    button: (label) => button(root, label),
  };
}

/** Unmount and remove every root created with [`mount`]. Safe to call in `afterEach`. */
export function cleanupMounted(): void {
  for (const root of [...activeRoots]) {
    activeRoots.delete(root);
    act(() => render(null, root));
    root.remove();
  }
}
