// @vitest-environment happy-dom
// FrameMenuButton (frames/FrameMenu.tsx): the theme frames' one button for what Classic shows in its sidebar and top bar.
// It lists the entries in order, leaves out the ones a frame names in `omit`, presses the same actions the palette does,
// and opens the workspace switcher and the layout picker in place of the menu.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Signal } from "@preact/signals";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ShellLayout } from "../../state/layout";
import { layout, maxPanes } from "../../state/store";

const s = vi.hoisted(() => ({
  setMode: vi.fn(), openCore: vi.fn(), tearOff: vi.fn(), toggleAgentPanel: vi.fn(), toggleEditMode: vi.fn(),
}));

vi.mock("../../state/store", async () => {
  const { signal: sig } = await import("@preact/signals");
  return {
    activeLabel: sig({ workspace: "Personal" }),
    agentApp: sig({ id: "dev.mini.agent" }),
    agentPanelOpen: sig(false),
    focused: sig({ id: "v1", appId: "dev.mini.dashboard" }),
    layout: sig({ mode: 1, items: [{ id: "v1", appId: "dev.mini.dashboard", slot: "pane" }] }),
    maxPanes: sig(3),
    openCore: s.openCore, setMode: s.setMode, tearOff: s.tearOff, toggleAgentPanel: s.toggleAgentPanel,
  };
});
vi.mock("../../state/layout", () => ({ columns: (l: { items: { appId: string }[] }) => l.items }));
vi.mock("../../state/layoutEdit", async () => {
  const { signal: sig } = await import("@preact/signals");
  return { isEditing: sig(false), toggleEditMode: s.toggleEditMode, editShortcut: () => "⇧⌘E" };
});
vi.mock("../../state/stageMode", () => ({ openOnStage: (f: () => void) => f() }));
vi.mock("../LayoutPicker", () => ({ LayoutPicker: () => h("div", { role: "dialog", "aria-label": "Arrange and saved layouts" }) }));
vi.mock("../sidebar/WorkspaceMenu", () => ({ WorkspaceMenu: () => h("div", { role: "menu", "aria-label": "Switch workspace" }) }));

import { FRAME_MENU_LABEL, FrameMenuButton, anchorOf, type FrameMenuEntry } from "./FrameMenu";

let root: HTMLElement | undefined;
beforeEach(() => { for (const f of Object.values(s)) f.mockClear(); });
afterEach(() => {
  if (root) { act(() => render(null, root!)); root.remove(); root = undefined; }
  document.body.innerHTML = "";
});

function mount(omit?: FrameMenuEntry[]) {
  const el = document.createElement("div");
  document.body.append(el);
  root = el;
  act(() => render(h(FrameMenuButton, { class: "frame-hit x", omit, children: "L" }), el));
  return el.querySelector<HTMLButtonElement>("[data-frame-menu]")!;
}
const items = () => [...document.querySelectorAll('[role="menuitem"]')].map((m) => m.textContent ?? "");
const item = (name: RegExp) => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((m) => name.test(m.textContent ?? ""))!;
const open = (b: HTMLButtonElement) => act(() => { b.click(); });

it("is one labelled menu button with the frame's class and glyph", () => {
  const b = mount();
  expect(b.getAttribute("aria-label")).toBe(FRAME_MENU_LABEL);
  expect(b.getAttribute("aria-haspopup")).toBe("menu");
  expect(b.getAttribute("aria-expanded")).toBe("false");
  expect(b.classList.contains("x")).toBe(true);
  expect(b.textContent).toBe("L");
});

it("lists every entry in order when nothing is omitted, the pane rows behind More… at the end", () => {
  open(mount());
  const rest = [/^Switch workspace/, /^Library/, /^Settings/, /^Arrange and saved layouts/, /^Edit layout/, /^Pop pane out/, /^Open agent panel/, /^Add a widget/];
  const atRest = items();
  expect(atRest).toHaveLength(rest.length + 1);
  for (const [i, re] of rest.entries()) expect(atRest[i]).toMatch(re);
  expect(atRest[rest.length]).toBe("More…");
  act(() => item(/^More…/).click());
  const want = [...rest, /^1 pane/, /^2 panes/, /^3 panes/];
  const got = items();
  expect(got).toHaveLength(want.length);
  for (const [i, re] of want.entries()) expect(got[i]).toMatch(re);
  expect(document.activeElement).toBe(item(/^1 pane/));
  expect(document.querySelector('[role="menu"]')?.getAttribute("aria-label")).toBe(FRAME_MENU_LABEL);
});

it("leaves out what the frame already shows, and then keeps the pane rows in their place", () => {
  open(mount(["library", "settings"]));
  expect(items().some((t) => /^(Library|Settings)/.test(t))).toBe(false);
  expect(items()[0]).toMatch(/^Switch workspace/);
  expect(items()[1]).toMatch(/^1 pane/);
  expect(items()).not.toContain("More…");
});

it.each([1, 2, 3] as const)("marks the retained three-pane layout when the frame can choose up to %s", (limit) => {
  // The mocked capacity is writable here, whereas the live capacity is derived from the shell.
  const capacity = maxPanes as Signal<1 | 2 | 3>;
  const originalLayout = layout.peek();
  const originalCapacity = capacity.peek();
  const retained: ShellLayout = {
    mode: 3,
    items: ["research", "notes", "board"].map((id) => ({ id, appId: id, viewId: "main", slot: "pane" })),
  };
  try {
    act(() => { layout.value = retained; capacity.value = limit; });
    open(mount());
    act(() => item(/^More…/).click());
    const choices = [/^1 pane/, /^2 panes/, /^3 panes/].map((name) => item(name) as HTMLButtonElement);
    expect(choices.filter((row) => row.getAttribute("aria-current") === "true")).toEqual([choices[2]]);
    expect(choices.map((row) => row.disabled)).toEqual([false, limit < 2, limit < 3]);
    expect(document.activeElement).toBe(choices[0]);
    expect(layout.peek()).toBe(retained);
    expect(s.setMode).not.toHaveBeenCalled();
    if (limit === 2) {
      act(() => choices[1]!.click());
      expect(s.setMode).toHaveBeenCalledExactlyOnceWith(2);
    }
  } finally {
    act(() => { layout.value = originalLayout; capacity.value = originalCapacity; });
  }
});

it("presses the same actions as the palette", () => {
  const b = mount();
  open(b); act(() => item(/^More…/).click()); act(() => item(/^2 panes/).click());
  expect(s.setMode).toHaveBeenCalledWith(2);
  open(b); act(() => item(/^Library/).click());
  expect(s.openCore).toHaveBeenLastCalledWith("library");
  open(b); act(() => item(/^Settings/).click());
  expect(s.openCore).toHaveBeenLastCalledWith("settings");
  open(b); act(() => item(/^Add a widget/).click());
  expect(s.openCore).toHaveBeenLastCalledWith("widgets");
  open(b); act(() => item(/^Open agent panel/).click());
  expect(s.toggleAgentPanel).toHaveBeenCalledTimes(1);
  open(b); act(() => item(/^Edit layout/).click());
  expect(s.toggleEditMode).toHaveBeenCalledTimes(1);
  open(b); act(() => item(/^Pop pane out/).click());
  expect(s.tearOff).toHaveBeenCalledWith(["v1"]);
});

it("swaps itself for the workspace switcher or the layout picker", () => {
  const b = mount();
  open(b); act(() => item(/^Switch workspace/).click());
  expect(document.querySelector('[aria-label="Switch workspace"]')).not.toBeNull();
  expect(items()).toHaveLength(0);
  act(() => render(null, root!));
  const b2 = mount();
  open(b2); act(() => item(/^Arrange/).click());
  expect(document.querySelector('[aria-label="Arrange and saved layouts"]')).not.toBeNull();
  void b;
});

it("opens up from a button low in the window, down from one high in it, and stays inside the window", () => {
  const win = { w: 1440, h: 900 };
  expect(anchorOf({ left: 6, right: 38, top: 756, bottom: 788 }, 260, win)).toEqual({ x: 8, y: 750, up: true });
  expect(anchorOf({ left: 1398, right: 1430, top: 85, bottom: 117 }, 260, win)).toEqual({ x: 1170, y: 123, up: false });
});

