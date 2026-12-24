// @vitest-environment happy-dom
// The Hyper map: lit by holding Hyper (here, Keep the map lit), it draws each Hyper chord on the part of the window it
// acts on, and pane chords only on the panes the window has.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";

vi.mock("./commandsLoader", () => ({
  runCommandSoon: () => true,
  loadCommands: async () => ({ PALETTE_COMMANDS: [{ name: "openInbox", title: "Open inbox" }], COMMANDS: { openInbox: () => {} } }),
}));

import { labHyper } from "../state/labs";
import { layout } from "../state/store";
import { mapKeepLit, resetShortcutsForTest } from "../state/shortcuts";
import { HyperMap } from "./HyperMap";

let root: HTMLElement;
const flush = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const pane = (id: string) => ({ id, appId: "dev.mini.notes", viewId: "main", slot: "pane" as const });

beforeEach(() => {
  resetShortcutsForTest();
  root = document.createElement("div"); document.body.appendChild(root);
  layout.value = { mode: 3, items: [pane("a"), pane("b"), pane("c")] };
  for (const id of ["a", "b", "c"]) {
    const el = document.createElement("section"); el.className = "pane"; el.dataset.pane = id;
    el.getBoundingClientRect = () => ({ left: 100 * ["a", "b", "c"].indexOf(id), top: 40, width: 100, height: 300, right: 0, bottom: 0, x: 0, y: 0, toJSON() {} }) as DOMRect;
    document.body.appendChild(el);
  }
});
afterEach(() => { act(() => render(null, root)); document.body.innerHTML = ""; labHyper.value = false; layout.value = { mode: 1, items: [] }; });

it("draws nothing until Hyper is held", () => {
  labHyper.value = true;
  act(() => render(h(HyperMap, {}), root));
  expect(root.querySelector("[data-testid=hyper-map]")).toBeNull();
});

it("lights every Hyper shortcut on what it acts on, with pane chords on the panes there are", async () => {
  labHyper.value = true;
  mapKeepLit.value = true;
  act(() => render(h(HyperMap, {}), root));
  await flush();
  const map = root.querySelector("[data-testid=hyper-map]")!;
  expect(map).not.toBeNull();
  const p3 = map.querySelector<HTMLElement>('[data-region="pane-3"]')!;
  expect(p3.textContent).toContain("Focus pane 3");
  expect(p3.style.left).toBe("200px");
  expect(map.querySelector('[data-region="pane-4"]')).toBeNull();
  expect(map.textContent).toContain("Open inbox");
  // A screen reader hears the same list.
  expect(map.querySelector("[role=status]")?.textContent).toMatch(/^Hyper shortcuts: .*Focus pane 3/);
  // Labels never take the pointer or the keyboard.
  expect(map.querySelectorAll("button, a, [tabindex]").length).toBe(0);
});
