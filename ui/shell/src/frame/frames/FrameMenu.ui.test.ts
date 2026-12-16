// @vitest-environment happy-dom
// FrameMenuButton (frames/FrameMenu.tsx): the theme frames' one button for what Classic shows in its sidebar and top bar.
// It lists the entries in order, leaves out the ones a frame names in `omit`, presses the same actions the palette does,
// and opens the workspace switcher and the layout picker in place of the menu.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";

const s = vi.hoisted(() => ({
  setMode: vi.fn(), openCore: vi.fn(), tearOff: vi.fn(), toggleAgentPanel: vi.fn(), toggleEditMode: vi.fn(),
}));

vi.mock("../../state/store", async () => {
  const { signal: sig } = await import("@preact/signals");
  return {
    activeLabel: sig<{ workspace: string; project?: string }>({ workspace: "Personal" }),
    agentApp: sig({ id: "dev.mini.agent" }),
    agentPanelOpen: sig(false),
    agentPanelLabel: sig("Open agent panel"),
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
vi.mock("../LayoutPicker", () => ({ LayoutPicker: () => h("div", { role: "menu", "aria-label": "Arrange and saved layouts" }) }));
vi.mock("../sidebar/WorkspaceMenu", () => ({ WorkspaceMenu: () => h("div", { role: "menu", "aria-label": "Switch workspace" }) }));

import { FRAME_MENU_LABEL, FrameMenuButton, anchorOf, type FrameMenuEntry } from "./FrameMenu";
import type { Signal } from "@preact/signals";
import { activeLabel as shellLabel, agentPanelLabel as shellAgentLabel } from "../../state/store";

const activeLabel = shellLabel as Signal<typeof shellLabel.value>;
const agentPanelLabel = shellAgentLabel as Signal<string>;

let root: HTMLElement | undefined;
beforeEach(() => {
  activeLabel.value = { workspace: "Personal", org: undefined, project: undefined, account: undefined };
  agentPanelLabel.value = "Open agent panel";
  for (const f of Object.values(s)) f.mockClear();
});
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

it("names the confirmed project with its workspace, or just the workspace when no project is known", () => {
  open(mount());
  const hint = () => item(/^Switch workspace/).querySelector(".mi-sub")?.textContent;
  expect(hint()).toContain("Now: Personal");
  act(() => { activeLabel.value = { ...activeLabel.value, workspace: "Client Work", project: "Design" }; });
  expect(hint()).toContain("Now: Design · Client Work");
  act(() => { activeLabel.value = { ...activeLabel.value, project: "Delivery" }; });
  expect(hint()).toContain("Now: Delivery · Client Work");
  expect(hint()).not.toContain("Design");
  act(() => { activeLabel.value = { ...activeLabel.value, project: undefined }; });
  expect(hint()).toContain("Now: Client Work");
  expect(hint()).not.toContain("Delivery");
});

it("leaves out what the frame already shows, and then keeps the pane rows in their place", () => {
  open(mount(["library", "settings"]));
  expect(items().some((t) => /^(Library|Settings)/.test(t))).toBe(false);
  expect(items()[0]).toMatch(/^Switch workspace/);
  expect(items()[1]).toMatch(/^1 pane/);
  expect(items()).not.toContain("More…");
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

it("uses the shared show action without marking the retained Agent panel visible", () => {
  agentPanelLabel.value = "Show agent panel";
  open(mount());
  const show = item(/^Show agent panel$/);
  expect(show.getAttribute("aria-current")).toBeNull();
  act(() => show.click());
  expect(s.toggleAgentPanel).toHaveBeenCalledTimes(1);
  expect(items()).toHaveLength(0);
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

