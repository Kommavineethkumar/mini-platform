// Shared DOM + store reset harness for Palette & Half-remembered (`labs.recall`) UI tests.
// Built on `@mini/kit/src/testing` to replace per-file copies of `app`, `must`, `field`, `option`, `flush`, `open`, and lifecycle hooks.
import { flush as kitFlush, must } from "@mini/kit/src/testing";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, vi } from "vitest";
import { parked } from "../state/frames";
import { resetLabsForTest } from "../state/labs";
import { __resetRecallForTests } from "../state/layoutRecallStore";
import { layoutMode } from "../state/layoutModeModel";
import { lockedPanes } from "../state/paneLocks";
import {
  apps,
  contexts,
  focusedId,
  layout,
  newWorkspaceOpen,
  paletteOpen,
  paletteScoped,
  paletteSeed,
  peerWindows,
  titles,
  toasts,
  winW,
} from "../state/store";
import { usageInfo } from "../state/usage";
import { Palette } from "./Palette";

export { must };

/** Flush queued timers/microtasks inside Preact `act` (defaults to 0ms macrotask like Palette tests expect). */
export const flush = (ms = 0): Promise<void> => kitFlush(ms);

/** Build a minimal shell app descriptor for Palette tests. */
export const mockApp = (id: string, name: string, category = "productivity") =>
  ({
    id,
    enabled: true,
    scope: { kind: "local" },
    manifest: {
      name,
      category,
      capabilities: [],
      entry: { ui: "index.html" },
      views: [{ id: "main", title: name, slots: ["pane"] }],
    },
  }) as never;

export interface PaletteTestEnv {
  readonly root: HTMLElement;
  field: () => HTMLInputElement;
  options: () => HTMLElement[];
  option: (text: string) => HTMLElement | undefined;
  type: (text: string) => Promise<void>;
  open: (query: string, props?: Record<string, unknown>) => Promise<void>;
}

/** Registers standard Palette/Recall `beforeEach` and `afterEach` lifecycle hooks and returns DOM helpers. */
export function usePaletteRecallEnv(): PaletteTestEnv {
  let root!: HTMLElement;

  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    localStorage.clear();
    __resetRecallForTests();
    winW.value = 1400;
    layoutMode.value = "shell";
    usageInfo.value = null;
    toasts.value = [];
    root = document.createElement("div");
    document.body.appendChild(root);
  });

  afterEach(() => {
    vi.useRealTimers();
    act(() => render(null, root));
    root.remove();
    document.body.innerHTML = "";
    paletteOpen.value = false;
    paletteScoped.value = false;
    paletteSeed.value = "";
    resetLabsForTest();
    apps.value = [];
    contexts.value = null;
    layout.value = { mode: 1, items: [] };
    focusedId.value = null;
    lockedPanes.value = new Set();
    titles.value = {};
    parked.value = [];
    peerWindows.value = [];
    toasts.value = [];
    newWorkspaceOpen.value = false;
    localStorage.clear();
    __resetRecallForTests();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  const field = () => must(root.querySelector<HTMLInputElement>('[role="combobox"]'), "palette field");
  const options = () => [...root.querySelectorAll<HTMLElement>('[role="option"]')];
  const option = (text: string) => options().find((o) => o.textContent?.includes(text));
  const type = async (text: string) => {
    const el = field();
    el.value = text;
    await act(async () => {
      el.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };
  const open = async (query: string, props: Record<string, unknown> = {}) => {
    act(() => render(h(Palette, props), root));
    await flush();
    await type(query);
    await flush();
  };

  return {
    get root() {
      return root;
    },
    field,
    options,
    option,
    type,
    open,
  };
}
