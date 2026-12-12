// @vitest-environment happy-dom
// useNarrow (frames/narrow.ts): follows the narrow-width media query, reports real changes only, and lets go of it on unmount.
import { afterEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { NARROW_MAX } from "./drawer";
import { useNarrow } from "./narrow";

type Listener = () => void;

/** A stand-in media query list whose `matches` the test sets, counting its listeners. */
function fakeQuery(initial: boolean) {
  const listeners = new Set<Listener>();
  const mq = {
    matches: initial,
    media: "",
    addEventListener: (_: string, l: Listener) => { listeners.add(l); },
    removeEventListener: (_: string, l: Listener) => { listeners.delete(l); },
  };
  const set = (m: boolean) => { mq.matches = m; for (const l of [...listeners]) l(); };
  return { mq, listeners, set };
}

let root: HTMLElement | undefined;
function unmount() {
  const el = root;
  if (!el) return;
  act(() => render(null, el));
  el.remove();
  root = undefined;
}
afterEach(() => { unmount(); vi.unstubAllGlobals(); });

function mount(onChange?: (narrow: boolean) => void) {
  const seen: boolean[] = [];
  function Probe() { seen.push(useNarrow(onChange)); return null; }
  const el = document.createElement("div");
  document.body.append(el);
  root = el;
  act(() => render(h(Probe, {}), el));
  return seen;
}

it("asks for the shell's narrow width and follows it", () => {
  const q = fakeQuery(true);
  const matchMedia = vi.fn(() => q.mq);
  vi.stubGlobal("matchMedia", matchMedia);
  const seen = mount();
  expect(matchMedia).toHaveBeenCalledWith(`(max-width: ${NARROW_MAX}px)`);
  expect(seen.at(-1)).toBe(true);
  act(() => q.set(false));
  expect(seen.at(-1)).toBe(false);
});

it("calls onChange on a crossing, not on mount", () => {
  const q = fakeQuery(false);
  vi.stubGlobal("matchMedia", vi.fn(() => q.mq));
  const onChange = vi.fn();
  mount(onChange);
  expect(onChange).not.toHaveBeenCalled();
  act(() => q.set(true));
  expect(onChange).toHaveBeenCalledWith(true);
});

it("removes its listener on unmount", () => {
  const q = fakeQuery(false);
  vi.stubGlobal("matchMedia", vi.fn(() => q.mq));
  mount();
  expect(q.listeners.size).toBe(1);
  unmount();
  expect(q.listeners.size).toBe(0);
});

it("is wide when the window has no matchMedia", () => {
  vi.stubGlobal("matchMedia", undefined);
  expect(mount().at(-1)).toBe(false);
});
